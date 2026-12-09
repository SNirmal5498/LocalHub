import './e2eEnvBootstrap.js';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import type { Page } from '@playwright/test';
import {
  Business,
  Category,
  Dispute,
  Offer,
  Order,
  Product,
  Review,
  Service,
  User,
} from '../../../server/db/db.js';
import { getJwtSecret } from '../../../server/middleware/auth.js';
import { clearAllRateLimitsForTesting } from '../../../server/middleware/rateLimit.js';

let e2eSeq = 0;

export function nextE2eId(prefix = 'e2e'): string {
  e2eSeq += 1;
  return `${prefix}_${Date.now()}_${e2eSeq}`;
}

export const E2E_MONGO_URI =
  process.env.MONGO_URI?.trim() || 'mongodb://127.0.0.1:27017/localhub_test_e2e';

export async function connectE2eDb(): Promise<void> {
  if (!/_test_/i.test(E2E_MONGO_URI)) {
    throw new Error(`Refusing E2E DB connection to non-test URI: ${E2E_MONGO_URI}`);
  }
  if (mongoose.connection.readyState === 1) {
    return;
  }
  await mongoose.connect(E2E_MONGO_URI, { serverSelectionTimeoutMS: 8000 });
}

export async function resetE2eDb(): Promise<void> {
  await connectE2eDb();
  await clearAllRateLimitsForTesting();
  if (mongoose.connection.readyState === 1 && /_test_/i.test(mongoose.connection.name)) {
    const cols = Object.values(mongoose.connection.collections);
    await Promise.all(cols.map(c => c.deleteMany({})));
  }
}

export async function disconnectE2eDb(): Promise<void> {
  if (mongoose.connection.readyState === 1) {
    await mongoose.disconnect();
  }
}

export async function captureMilestoneScreenshot(page: Page, filename: string): Promise<string> {
  const dir = path.resolve(process.cwd(), 'test-results', 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${filename}.png`);
  await page.screenshot({ path: target, fullPage: false });
  return target;
}

export function signE2eToken(
  userId: string,
  options: { expiresIn?: jwt.SignOptions['expiresIn']; tokenVersion?: number } = {}
): string {
  return jwt.sign(
    {
      id: userId,
      type: 'access',
      tokenVersion: options.tokenVersion ?? 0,
    },
    getJwtSecret(),
    { algorithm: 'HS256', expiresIn: options.expiresIn ?? '2h' }
  );
}

export async function seedE2eUser(overrides: {
  name?: string;
  email?: string;
  phone?: string;
  password?: string;
  role?: 'customer' | 'owner' | 'business_owner' | 'delivery_person' | 'admin' | 'superadmin';
  status?: 'active' | 'suspended' | 'disabled';
} = {}) {
  await connectE2eDb();
  const uid = nextE2eId('usr');
  const plainPassword = overrides.password ?? 'LocalHubTest123!';
  const hashedPassword = await bcrypt.hash(plainPassword, 10);
  const role = overrides.role ?? 'customer';
  const email = (overrides.email ?? `${uid}@e2e.localhub.test`).toLowerCase();

  const user = await User.create({
    name: overrides.name ?? `E2E User ${uid}`,
    email,
    phone: overrides.phone ?? '+919876543210',
    password: hashedPassword,
    role,
    status: overrides.status ?? 'active',
    tokenVersion: 0,
  });

  const token = signE2eToken(String(user._id), {
    tokenVersion: Number(user.tokenVersion || 0),
  });

  return { user, plainPassword, token };
}

export async function seedE2eCategory(name?: string) {
  await connectE2eDb();
  const uid = nextE2eId('cat');
  const finalName = name ?? `Bakery & Cafe ${uid}`;
  const slug = finalName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return Category.create({
    name: finalName,
    slug,
    isActive: true,
  });
}

export async function seedE2eBusiness(params: {
  ownerId: string;
  name?: string;
  category?: string;
  status?:
    | 'draft'
    | 'pending'
    | 'under_review'
    | 'active'
    | 'changes_requested'
    | 'rejected'
    | 'suspended';
  pickupAvailable?: boolean;
  deliveryAvailable?: boolean;
}) {
  await connectE2eDb();
  const uid = nextE2eId('biz');
  const name = params.name ?? `Artisan Hub ${uid}`;
  return Business.create({
    owner: params.ownerId,
    name,
    slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${uid}`,
    category: params.category ?? 'Bakery & Cafe',
    description: 'Neighborhood craft goods and freshly prepared essentials.',
    phone: '+919876500001',
    email: `${uid}@store.localhub.test`,
    address: '42 Market Street',
    city: 'Pune',
    state: 'Maharashtra',
    postalCode: '411001',
    status: params.status ?? 'active',
    pickupAvailable: params.pickupAvailable ?? true,
    deliveryAvailable: params.deliveryAvailable ?? true,
  });
}

export async function seedE2eProduct(params: {
  businessId: string;
  categoryId?: string;
  categoryName?: string;
  name?: string;
  shortDescription?: string;
  description?: string;
  price?: number;
  discountPrice?: number | null;
  stock?: number;
}) {
  await connectE2eDb();
  const uid = nextE2eId('prd');
  return Product.create({
    business: params.businessId,
    name: params.name ?? `Craft Item ${uid}`,
    shortDescription: params.shortDescription ?? 'Verified local marketplace item.',
    description: params.description ?? 'Offered by a verified neighbourhood storefront.',
    price: params.price ?? 320,
    discountPrice: params.discountPrice ?? null,
    category: params.categoryName ?? 'Bakery & Cafe',
    categoryId: params.categoryId ?? undefined,
    stock: params.stock ?? 25,
    trackInventory: true,
    isAvailable: true,
    moderationStatus: 'approved',
  });
}

export async function seedE2eService(params: {
  businessId: string;
  name?: string;
  price?: number;
  duration?: string;
}) {
  await connectE2eDb();
  const uid = nextE2eId('srv');
  return Service.create({
    business: params.businessId,
    name: params.name ?? `Express Consultation ${uid}`,
    description: 'Dedicated local consultation service.',
    price: params.price ?? 450,
    duration: params.duration ?? '45 mins',
    isAvailable: true,
  });
}

export async function seedE2eOffer(params: {
  businessId: string;
  couponCode: string;
  discountType?: 'percentage' | 'fixed';
  discountValue?: number;
  title?: string;
}) {
  await connectE2eDb();
  return Offer.create({
    ownershipType: 'merchant',
    business: params.businessId,
    title: params.title ?? `E2E Offer ${params.couponCode}`,
    description: 'Special E2E promotional offer',
    discountType: params.discountType ?? 'percentage',
    discountValue: params.discountValue ?? 10,
    scope: 'storewide',
    couponCode: params.couponCode.toUpperCase(),
    minimumOrder: 100,
    isActive: true,
    usedCount: 0,
    totalDiscountGiven: 0,
  });
}

export async function seedE2eOrder(params: {
  customerId: string;
  customerName: string;
  customerEmail: string;
  businessId: string;
  businessName: string;
  productId: string;
  productName: string;
  unitPrice: number;
  quantity?: number;
  orderStatus?:
    | 'Pending'
    | 'Accepted'
    | 'Preparing'
    | 'Ready'
    | 'Out for Delivery'
    | 'Completed'
    | 'Cancelled'
    | 'Rejected';
  paymentMethod?: 'cod' | 'pay_at_store' | 'online';
  paymentStatus?: 'pending' | 'paid' | 'failed' | 'refunded';
  deliveryType?: 'pickup' | 'delivery';
}) {
  await connectE2eDb();
  const qty = params.quantity ?? 1;
  const total = params.unitPrice * qty;
  const orderNumber = `LH-E2E-${Date.now().toString().slice(-6)}-${e2eSeq + 1}`;
  e2eSeq += 1;
  const finalStatus = params.orderStatus ?? 'Completed';
  return Order.create({
    orderNumber,
    customer: params.customerId,
    customerName: params.customerName,
    customerEmail: params.customerEmail,
    business: params.businessId,
    businessName: params.businessName,
    items: [
      {
        product: params.productId,
        name: params.productName,
        price: params.unitPrice,
        quantity: qty,
        totalPrice: total,
      },
    ],
    subtotal: total,
    discount: 0,
    taxAmount: 0,
    deliveryFee: 0,
    totalAmount: total,
    deliveryType: params.deliveryType ?? 'pickup',
    phone: '+919876543210',
    paymentMethod: params.paymentMethod ?? 'online',
    paymentStatus: params.paymentStatus ?? 'paid',
    orderStatus: finalStatus,
    completedAt: finalStatus === 'Completed' ? new Date() : undefined,
  });
}

export async function seedE2eReview(params: {
  customerId: string;
  customerName: string;
  businessId: string;
  productId?: string;
  orderId?: string;
  rating?: number;
  comment?: string;
}) {
  await connectE2eDb();
  return Review.create({
    customer: params.customerId,
    customerName: params.customerName,
    business: params.businessId,
    product: params.productId ?? null,
    order: params.orderId ?? null,
    reviewType: params.productId ? 'product' : 'business',
    rating: params.rating ?? 5,
    title: 'Great neighbourhood quality',
    comment: params.comment ?? 'Fresh items, friendly pickup, and accurate pricing.',
    verifiedPurchase: true,
    status: 'published',
    helpfulCount: 0,
    reportCount: 0,
  });
}

export async function seedE2eDispute(params: {
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  businessId: string;
  businessName: string;
  merchantOwnerId: string;
  merchantName: string;
  orderTotal?: number;
}) {
  await connectE2eDb();
  const disputeNumber = `DSP-E2E-${Date.now().toString().slice(-6)}-${e2eSeq + 1}`;
  e2eSeq += 1;
  return Dispute.create({
    disputeNumber,
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    paymentMethod: 'online',
    paymentStatusAtFiling: 'paid',
    orderTotalAtFiling: params.orderTotal ?? 420,
    customer: params.customerId,
    customerName: params.customerName,
    customerEmail: params.customerEmail,
    openedBy: params.customerId,
    openedByRole: 'customer',
    business: params.businessId,
    businessName: params.businessName,
    merchantOwner: params.merchantOwnerId,
    merchantName: params.merchantName,
    category: 'incorrect_or_damaged',
    priority: 'high',
    status: 'open',
    subject: 'Missing pastry box item in pickup bag',
    description: 'One sourdough roll was missing from the pickup parcel.',
    messages: [
      {
        messageId: `msg_${Date.now()}`,
        senderId: params.customerId,
        senderName: params.customerName,
        senderRole: 'customer',
        body: 'Requesting replacement or partial refund for missing item.',
        createdAt: new Date(),
      },
    ],
  });
}
