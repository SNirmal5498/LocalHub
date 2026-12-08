import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import type { Express } from 'express';
import {
  Business,
  Category,
  connectMongo,
  disconnectMongo,
  Product,
  User,
} from '../../../server/db/db.js';
import { getJwtSecret } from '../../../server/middleware/auth.js';
import { clearAllRateLimitsForTesting } from '../../../server/middleware/rateLimit.js';
import {
  setEmailTransportForTesting,
  type EmailSendPayload,
} from '../../../server/services/email.service.js';
import { attachFinalErrorHandler, createServerApp } from '../../../server.js';

let seq = 0;
export function nextUid(prefix = 't'): string {
  seq += 1;
  return `${prefix}_${Date.now()}_${seq}`;
}

export const capturedEmails: EmailSendPayload[] = [];

export async function initBackendTestApp(dbSuffix = 'default'): Promise<Express> {
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URI = `mongodb://127.0.0.1:27017/localhub_test_vitest_${dbSuffix}`;
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'localhub_vitest_backend_jwt_secret_key_123456';
  process.env.REFRESH_TOKEN_SECRET =
    process.env.REFRESH_TOKEN_SECRET || 'localhub_vitest_backend_refresh_secret_123456';
  process.env.PAYMENT_GATEWAY_MODE = 'mock';
  process.env.DELIVERY_PROVIDER_MODE = 'mock';
  process.env.EMAIL_PROVIDER = 'mock';

  if (mongoose.connection.readyState === 1) {
    const currentDb = mongoose.connection.name;
    if (currentDb !== `localhub_test_vitest_${dbSuffix}`) {
      await disconnectMongo();
    }
  }

  await connectMongo();

  if (mongoose.connection.readyState === 1 && !/_test_/i.test(mongoose.connection.name)) {
    throw new Error(`Refusing to run backend tests against non-test DB "${mongoose.connection.name}"`);
  }

  setEmailTransportForTesting(async payload => {
    capturedEmails.push(payload);
    return {
      sent: true,
      configured: true,
      provider: 'custom',
      mode: 'test_transport',
      providerMessageId: `mock-email-${capturedEmails.length}`,
    };
  });

  const app = createServerApp();
  attachFinalErrorHandler(app);
  return app;
}

export async function resetBackendTestData(): Promise<void> {
  capturedEmails.length = 0;
  await clearAllRateLimitsForTesting();
  if (mongoose.connection.readyState === 1) {
    const collections = Object.values(mongoose.connection.collections);
    await Promise.all(collections.map(col => col.deleteMany({})));
  }
}

export async function teardownBackendTestApp(): Promise<void> {
  setEmailTransportForTesting(null);
  await clearAllRateLimitsForTesting();
  if (mongoose.connection.readyState === 1 && /_test_/i.test(mongoose.connection.name)) {
    await mongoose.connection.dropDatabase();
  }
  await disconnectMongo();
}

export function signUserAccessToken(
  userId: string,
  options: { expiresIn?: jwt.SignOptions['expiresIn']; type?: string; secret?: string; tokenVersion?: number } = {}
): string {
  return jwt.sign(
    {
      id: userId,
      type: options.type ?? 'access',
      tokenVersion: options.tokenVersion ?? 0,
    },
    options.secret ?? getJwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn: options.expiresIn ?? '1h',
    }
  );
}

export async function createTestUser(overrides: {
  name?: string;
  email?: string;
  phone?: string;
  password?: string;
  role?: 'customer' | 'owner' | 'business_owner' | 'delivery_person' | 'admin' | 'superadmin';
  status?: 'active' | 'suspended' | 'disabled';
} = {}) {
  const uid = nextUid('usr');
  const plainPassword = overrides.password ?? 'TestPass123!';
  const hashedPassword = await bcrypt.hash(plainPassword, 10);
  const role = overrides.role ?? 'customer';
  const email = (overrides.email ?? `${uid}@localhub.test`).toLowerCase();

  const user = await User.create({
    name: overrides.name ?? `Test User ${uid}`,
    email,
    phone: overrides.phone ?? '+919876543210',
    password: hashedPassword,
    role,
    status: overrides.status ?? 'active',
    tokenVersion: 0,
  });

  const token = signUserAccessToken(String(user._id), {
    tokenVersion: Number(user.tokenVersion || 0),
  });

  return { user, plainPassword, token };
}

export async function createTestCategory(name?: string) {
  const uid = nextUid('cat');
  const finalName = name ?? `Bakery ${uid}`;
  const slug = finalName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return Category.create({
    name: finalName,
    slug,
    isActive: true,
  });
}

export async function createTestBusiness(params: {
  ownerId: string;
  name?: string;
  category?: string;
  status?: 'draft' | 'pending' | 'under_review' | 'active' | 'changes_requested' | 'rejected' | 'suspended';
  pickupAvailable?: boolean;
  deliveryAvailable?: boolean;
}) {
  const uid = nextUid('biz');
  const name = params.name ?? `Local Store ${uid}`;
  return Business.create({
    owner: params.ownerId,
    name,
    slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${uid}`,
    category: params.category ?? 'Bakery & Cafe',
    phone: '+919876500001',
    email: `${uid}@store.localhub.test`,
    address: '42 Market Lane',
    city: 'Pune',
    state: 'Maharashtra',
    postalCode: '411001',
    status: params.status ?? 'active',
    pickupAvailable: params.pickupAvailable ?? true,
    deliveryAvailable: params.deliveryAvailable ?? true,
  });
}

export async function createTestProduct(params: {
  businessId: string;
  categoryId?: string;
  categoryName?: string;
  name?: string;
  price?: number;
  discountPrice?: number | null;
  stock?: number;
  isAvailable?: boolean;
}) {
  const uid = nextUid('prd');
  return Product.create({
    business: params.businessId,
    name: params.name ?? `Artisan Loaf ${uid}`,
    description: 'Freshly baked neighbourhood sourdough loaf.',
    price: params.price ?? 250,
    discountPrice: params.discountPrice ?? null,
    category: params.categoryName ?? 'Bakery & Cafe',
    categoryId: params.categoryId ?? undefined,
    stock: params.stock ?? 20,
    trackInventory: true,
    isAvailable: params.isAvailable ?? true,
    moderationStatus: 'approved',
  });
}
