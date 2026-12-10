import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { Category } from '../models/Category.js';
import {
  getAppEnvironment,
  getMongoPoolConfig,
  redactConnectionUri,
} from '../config/env.js';
import { logger } from '../services/logger.service.js';
import {
  captureServerIncident,
  incrementDbDisconnectMetric,
} from '../services/monitoring.service.js';

let isConnected = false;
let cachedTxSupport: { connectionId: number; supported: boolean } | null = null;
let listenersAttached = false;

function attachMongoLifecycleListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    isConnected = true;
  });
  mongoose.connection.on('reconnected', () => {
    isConnected = true;
    cachedTxSupport = null;
    logger.info('[MongoDB] Connection restored cleanly.');
  });
  mongoose.connection.on('disconnected', () => {
    isConnected = false;
    cachedTxSupport = null;
    incrementDbDisconnectMetric();
    logger.warn('[MongoDB] Connection lost; awaiting reconnect or shutdown.');
  });
  mongoose.connection.on('error', err => {
    cachedTxSupport = null;
    const safeMsg = redactConnectionUri(err?.message || 'Unknown error');
    logger.error('[MongoDB Connection Error]', { error: safeMsg });
    captureServerIncident({
      severity: 'ERROR',
      category: 'mongodb_error',
      message: safeMsg,
      errorName: err?.name || 'MongoError',
    });
  });
}

/**
 * Checks whether the connected MongoDB deployment supports multi-document ACID transactions
 * (requires a replica set member or a mongos sharded router).
 */
export async function supportsMongoTransactions(): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    cachedTxSupport = null;
    return false;
  }

  if (cachedTxSupport && cachedTxSupport.connectionId === mongoose.connection.id) {
    return cachedTxSupport.supported;
  }

  try {
    const info = await mongoose.connection.db.admin().command({ hello: 1 });
    const supported = Boolean(info?.setName) || info?.msg === 'isdbgrid';
    cachedTxSupport = { connectionId: mongoose.connection.id, supported };
    return supported;
  } catch {
    return false;
  }
}

export async function connectMongo(): Promise<void> {
  if (isConnected && mongoose.connection.readyState === 1) {
    return;
  }
  isConnected = false;

  const mongoUri = process.env.MONGO_URI?.trim() || '';
  const mode = getAppEnvironment();

  if (!mongoUri) {
    logger.error('[Environment Error] MONGO_URI is missing or empty in server configuration.');
    throw new Error('[Environment Error] MONGO_URI is required.');
  }

  const poolConfig = getMongoPoolConfig();
  attachMongoLifecycleListeners();

  const mongooseOptions: mongoose.ConnectOptions = {
    serverSelectionTimeoutMS: poolConfig.serverSelectionTimeoutMS,
    connectTimeoutMS: poolConfig.connectTimeoutMS,
    socketTimeoutMS: poolConfig.socketTimeoutMS,
    maxPoolSize: poolConfig.maxPoolSize,
    minPoolSize: poolConfig.minPoolSize,
    maxIdleTimeMS: poolConfig.maxIdleTimeMS,
    heartbeatFrequencyMS: poolConfig.heartbeatFrequencyMS,
    autoIndex: poolConfig.autoIndex,
  };

  try {
    logger.info(`[MongoDB] Connecting to configured ${mode} database (${redactConnectionUri(mongoUri)})...`);
    await mongoose.connect(mongoUri, mongooseOptions);
    isConnected = true;
    logger.info('[MongoDB] Connected cleanly to MongoDB database.');
    await initBaseSystemData();
  } catch (err: any) {
    const safeMsg = redactConnectionUri(err?.message || 'Connection failed');
    logger.warn(`[MongoDB Connection Error] Primary connection failed: ${safeMsg}`);

    // Never silently fall back to local loopback DB in production or automated testing
    if (mode === 'development') {
      const localUri = 'mongodb://127.0.0.1:27017/localhub';
      if (mongoUri !== localUri) {
        logger.info('[MongoDB] Attempting local development MongoDB fallback...');
        try {
          await mongoose.connect(localUri, { serverSelectionTimeoutMS: 4000 });
          isConnected = true;
          logger.info('[MongoDB] Connected to local development MongoDB fallback.');
          await initBaseSystemData();
          return;
        } catch (localErr: any) {
          logger.error(`[MongoDB Local Fallback Error] ${redactConnectionUri(localErr?.message || '')}`);
        }
      }
    }
    await mongoose.disconnect().catch(() => {});
    throw new Error(`MongoDB connection failed (${mode}): ${safeMsg}`);
  }
}

/**
 * Gracefully drains active queries and closes the MongoDB connection pool.
 */
export async function disconnectMongo(): Promise<void> {
  isConnected = false;
  cachedTxSupport = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

/**
 * Controlled non-destructive index deployment utility for production migrations:
 * ensures declared schema indexes exist without deleting existing collections/records.
 */
export async function ensureDatabaseIndexes(): Promise<{
  modelsProcessed: number;
  errors: Array<{ model: string; message: string }>;
}> {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Cannot ensure database indexes before MongoDB connection is ready.');
  }
  const modelNames = mongoose.modelNames();
  const errors: Array<{ model: string; message: string }> = [];
  for (const name of modelNames) {
    try {
      await mongoose.models[name].createIndexes();
    } catch (err: any) {
      errors.push({ model: name, message: err?.message || 'Index creation failed' });
    }
  }
  return { modelsProcessed: modelNames.length, errors };
}

/**
 * Ensures system baseline records (Platform Admin, Base Categories) exist if database is completely empty.
 * Does NOT seed demo businesses, fake products, fake orders, or fake reviews.
 */
async function initBaseSystemData() {
  try {
    // 1. Ensure platform administrator exists
    const adminCount = await User.countDocuments({ role: 'admin' });
    if (adminCount === 0) {
      const adminEmail = process.env.ADMIN_EMAIL ? process.env.ADMIN_EMAIL.toLowerCase().trim() : '';
      const adminPassword = process.env.ADMIN_PASSWORD;

      if (!adminEmail || !adminPassword) {
        console.warn('[MongoDB Warning] ADMIN_EMAIL or ADMIN_PASSWORD not configured in .env. Initial SuperAdmin creation skipped.');
      } else {
        const hashedPassword = await bcrypt.hash(adminPassword, 10);

        await User.create({
          name: 'LocalHub SuperAdmin',
          email: adminEmail,
          phone: '+1 (555) 010-0000',
          password: hashedPassword,
          role: 'admin',
          profileImage: '',
          favorites: [],
        });
        console.log('[MongoDB Security] Initial Platform SuperAdmin created.');
      }
    }

    // 2. Ensure base category taxonomy exists for merchants to choose from
    const categoryCount = await Category.countDocuments();
    if (categoryCount === 0) {
      const baseCategories = [
        { name: 'Food & Bakery', slug: 'food-bakery', icon: 'Cake', description: 'Artisanal bakeries, local cafes, and specialty delicacies' },
        { name: 'Tech & Repairs', slug: 'tech-repairs', icon: 'Wrench', description: 'Mobile phone repairs, computer service, and electronics' },
        { name: 'Apparel & Boutique', slug: 'apparel-boutique', icon: 'Shirt', description: 'Independent clothing, bespoke tailors, and jewelry makers' },
        { name: 'Beauty & Wellness', slug: 'beauty-wellness', icon: 'Sparkles', description: 'Neighbourhood salons, barber shops, and wellness specialists' },
        { name: 'Home & Crafts', slug: 'home-crafts', icon: 'Store', description: 'Handcrafted furniture, pottery, florists, and home essentials' },
        { name: 'Grocery & Artisanal', slug: 'grocery-artisanal', icon: 'Store', description: 'Fresh farm produce, organic pantries, and local spices' },
      ];

      await Category.insertMany(baseCategories);
      console.log(`[MongoDB] Initialized ${baseCategories.length} core business category taxonomies.`);
    }

    // 3. Purge legacy demo accounts/businesses if present in database
    const demoEmails = [
      'customer@localhub.com',
      'owner@bakery.com',
      'owner@mobilecare.com',
      'owner@trendyfashion.com',
    ];
    await User.deleteMany({ email: { $in: demoEmails } });

    const { Business } = await import('../models/Business.js');
    const { Product } = await import('../models/Product.js');
    const { Service } = await import('../models/Service.js');
    const { Offer } = await import('../models/Offer.js');
    const { Order } = await import('../models/Order.js');
    const { Review } = await import('../models/Review.js');
    const { Message } = await import('../models/Message.js');

    const demoSlugs = ['sweet-home-bakery', 'city-mobile-care', 'trendy-fashion-boutique'];
    const demoBusinesses = await Business.find({ slug: { $in: demoSlugs } });
    const demoIds = demoBusinesses.map(b => b._id.toString());
    if (demoIds.length > 0) {
      await Business.deleteMany({ _id: { $in: demoIds } });
      await Product.deleteMany({ business: { $in: demoIds } });
      await Service.deleteMany({ business: { $in: demoIds } });
      await Offer.deleteMany({ business: { $in: demoIds } });
      await Order.deleteMany({ business: { $in: demoIds } });
      await Review.deleteMany({ business: { $in: demoIds } });
      await Message.deleteMany({ business: { $in: demoIds } });
      console.log(`[MongoDB] Cleaned up legacy demo storefronts and records.`);
    }

    // 4. Heal missing business coordinates in local development only
    if (getAppEnvironment() === 'development') {
      await healBusinessLocations();
    }
  } catch (err) {
    console.error('[MongoDB] Error during system initialization:', err);
  }
}

/**
 * Automatically inspects stored businesses and resolves actual coordinates for any
 * businesses that have missing coordinates or unintended San Francisco placeholder coordinates.
 */
export async function healBusinessLocations() {
  try {
    const { Business } = await import('../models/Business.js');
    const { geocodeAddress, isSanFranciscoPlaceholder, isValidCoordinate } = await import('../utils/geocoder.js');

    const businesses = await Business.find({ isDeleted: { $ne: true } })
      .select('_id name address city state postalCode country latitude longitude')
      .lean();
    for (const b of businesses) {
      const needsHeal =
        !isValidCoordinate(b.latitude, b.longitude) ||
        isSanFranciscoPlaceholder(b.latitude, b.longitude, b.city);

      if (needsHeal) {
        console.log(`[Location Healing] Geocoding real coordinates for business "${b.name}" in "${b.city}, ${b.state}"...`);
        const result = await geocodeAddress({
          address: b.address,
          city: b.city,
          state: b.state,
          postalCode: b.postalCode,
          country: b.country || 'India',
        });

        if (result && isValidCoordinate(result.latitude, result.longitude)) {
          await Business.updateOne(
            { _id: b._id },
            {
              $set: {
                latitude: result.latitude,
                longitude: result.longitude,
                ...(!b.country ? { country: 'India' } : {}),
              },
            }
          );
          console.log(`[Location Healing] ✅ Updated "${b.name}" coordinates to [${result.latitude}, ${result.longitude}] (${result.displayName})`);
        } else {
          // If geocoding fails, clear the misleading SF placeholder rather than leaving it pointing to San Francisco
          if (isSanFranciscoPlaceholder(b.latitude, b.longitude, b.city)) {
            await Business.updateOne(
              { _id: b._id },
              { $set: { latitude: null, longitude: null } }
            );
            console.log(`[Location Healing] ⚠️ Unset unintended placeholder coordinates for "${b.name}".`);
          }
        }
      }
    }
  } catch (err) {
    console.error('[Location Healing] Error during location auto-repair:', err);
  }
}

const SCHEDULE_DAY_NAMES = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const SCHEDULE_DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function getClockPartsInTimezone(timezone?: string): {
  dayIndex: number;
  currentMinutes: number;
} {
  const now = new Date();
  if (typeof timezone === 'string' && timezone.trim()) {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone.trim(),
        weekday: 'long',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      const parts = formatter.formatToParts(now);
      const weekdayPart = parts.find(p => p.type === 'weekday')?.value?.toLowerCase();
      const hourPart = Number(parts.find(p => p.type === 'hour')?.value);
      const minPart = Number(parts.find(p => p.type === 'minute')?.value);
      const dayIdx = weekdayPart ? SCHEDULE_DAY_NAMES.indexOf(weekdayPart as any) : -1;
      if (dayIdx >= 0 && Number.isFinite(hourPart) && Number.isFinite(minPart)) {
        return {
          dayIndex: dayIdx,
          currentMinutes: (hourPart % 24) * 60 + minPart,
        };
      }
    } catch {
      // Fallback safely to server local clock if timezone identifier is invalid
    }
  }
  return {
    dayIndex: now.getDay(),
    currentMinutes: now.getHours() * 60 + now.getMinutes(),
  };
}

/**
 * Calculates dynamically if a business is open right now based on its 7-day schedule in MongoDB
 */
export function calculateIsOpenNow(
  openingHours?: Record<string, { open?: string; close?: string; isClosed?: boolean }>,
  timezone?: string
): boolean {
  if (!openingHours) return false;

  const { dayIndex, currentMinutes } = getClockPartsInTimezone(timezone);
  const todayKey = SCHEDULE_DAY_NAMES[dayIndex];

  const todayHours = openingHours[todayKey];
  if (!todayHours || todayHours.isClosed) {
    return false;
  }

  if (!todayHours.open || !todayHours.close) {
    return false;
  }

  const [openH, openM] = todayHours.open.split(':').map(Number);
  const [closeH, closeM] = todayHours.close.split(':').map(Number);
  if (!Number.isFinite(openH) || !Number.isFinite(closeH)) {
    return false;
  }

  const openMinutes = openH * 60 + (openM || 0);
  const closeMinutes = closeH * 60 + (closeM || 0);

  if (closeMinutes > openMinutes) {
    return currentMinutes >= openMinutes && currentMinutes < closeMinutes;
  } else {
    // Overnight hours (e.g. 21:00 to 03:00)
    return currentMinutes >= openMinutes || currentMinutes < closeMinutes;
  }
}

/**
 * Returns a human-readable next opening time label (e.g. "Today at 09:00" or "Monday at 09:00")
 * when the store is currently closed, or null if open or schedule is absent.
 */
export function getNextOpeningWindowLabel(
  openingHours?: Record<string, { open?: string; close?: string; isClosed?: boolean }> | null,
  timezone?: string
): string | null {
  if (!openingHours || calculateIsOpenNow(openingHours, timezone)) {
    return null;
  }

  const { dayIndex, currentMinutes } = getClockPartsInTimezone(timezone);
  const todayKey = SCHEDULE_DAY_NAMES[dayIndex];
  const todayHours = openingHours[todayKey];
  if (todayHours && !todayHours.isClosed && todayHours.open) {
    const [openH, openM] = todayHours.open.split(':').map(Number);
    if (Number.isFinite(openH)) {
      const openMinutes = openH * 60 + (openM || 0);
      if (openMinutes > currentMinutes) {
        return `Today at ${todayHours.open}`;
      }
    }
  }

  for (let offset = 1; offset <= 7; offset++) {
    const nextIdx = (dayIndex + offset) % 7;
    const nextKey = SCHEDULE_DAY_NAMES[nextIdx];
    const nextHours = openingHours[nextKey];
    if (nextHours && !nextHours.isClosed && nextHours.open) {
      const dayLabel = offset === 1 ? 'Tomorrow' : SCHEDULE_DAY_LABELS[nextIdx];
      return `${dayLabel} at ${nextHours.open}`;
    }
  }

  return null;
}
