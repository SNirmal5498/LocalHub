import crypto from 'node:crypto';
import { AuditLog, Business, Notification, Order, User } from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import {
  IPickupHandover,
  IPickupOtp,
  PickupOtpDeliveryStatus,
} from '../models/Order.js';
import {
  buildPickupOtpEmailContent,
  buildOrderStatusCustomerEmailContent,
  dispatchTransactionalEmail,
  EmailDeliveryResult,
  sendEmail,
} from './email.service.js';
import { formatPickupAddressLine } from './pickup.service.js';
import { sanitizeDeliveryAssignmentForCustomer } from './delivery.service.js';
import { serializeThirdPartyDeliveryForCaller } from './deliveryProvider/helpers.js';
import {
  serializePaymentGatewayForCaller,
  serializeRefundForCaller,
} from './paymentProvider/helpers.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import { dispatchOrderStatusMessaging } from './messagingNotifications.service.js';
import { processOrderLoyaltyAndReferralOnStateChange } from './referral.service.js';

export class PickupOtpError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'PICKUP_OTP_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'PickupOtpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const VALID_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const SIX_DIGIT_OTP_RE = /^\d{6}$/;

const OTP_VERIFY_WINDOW_MS = 15 * 60 * 1000;
const OTP_VERIFY_BURST_MAX = 20;
const OTP_RESEND_WINDOW_MS = 15 * 60 * 1000;
const OTP_RESEND_BURST_MAX = 10;

const verifyRateBuckets = new Map<string, number[]>();
const resendRateBuckets = new Map<string, number[]>();

export function clearPickupOtpRateLimitsForTesting() {
  verifyRateBuckets.clear();
  resendRateBuckets.clear();
}

function hitRateBucket(
  bucket: Map<string, number[]>,
  key: string,
  maxHits: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const recent = (bucket.get(key) || []).filter(ts => now - ts < windowMs);
  if (recent.length >= maxHits) {
    bucket.set(key, recent);
    return false;
  }
  recent.push(now);
  bucket.set(key, recent);
  return true;
}

export function getPickupOtpExpiryMinutes(): number {
  const raw = Number(process.env.PICKUP_OTP_EXPIRY_MINUTES);
  if (Number.isFinite(raw) && raw > 0 && raw <= 1440) {
    return raw;
  }
  return 15;
}

export function getPickupOtpMaxAttempts(): number {
  const raw = Number(process.env.PICKUP_OTP_MAX_ATTEMPTS);
  if (Number.isInteger(raw) && raw >= 1 && raw <= 20) {
    return raw;
  }
  return 5;
}

export function getPickupOtpLockMinutes(): number {
  const raw = Number(process.env.PICKUP_OTP_LOCK_MINUTES);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 1440) {
    return raw;
  }
  return 15;
}

export function getPickupOtpResendCooldownSeconds(): number {
  const raw = Number(process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 3600) {
    return raw;
  }
  return 60;
}

export function getPickupOtpMaxResends(): number {
  const raw = Number(process.env.PICKUP_OTP_MAX_RESENDS);
  if (Number.isInteger(raw) && raw >= 0 && raw <= 20) {
    return raw;
  }
  return 3;
}

function getPickupOtpHmacSecret(): string {
  const configured = process.env.PICKUP_OTP_SECRET?.trim();
  if (configured) return configured;
  return crypto
    .createHash('sha256')
    .update(`localhub-pickup-otp:${getJwtSecret()}`)
    .digest('hex');
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashPickupOtp(orderId: string, salt: string, otp: string): string {
  return crypto
    .createHmac('sha256', getPickupOtpHmacSecret())
    .update(`${orderId}:${salt}:${otp}`)
    .digest('hex');
}

function timingSafeHexEquals(expectedHex: string, candidateHex: string): boolean {
  if (typeof expectedHex !== 'string' || typeof candidateHex !== 'string') return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const candidateBuf = Buffer.from(candidateHex, 'hex');
  if (expectedBuf.length === 0 || expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

function maskEmailAddress(email?: string | null): string {
  if (typeof email !== 'string' || !email.includes('@')) return '';
  const [local, domain] = email.trim().split('@');
  if (!local || !domain) return '';
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function formatExpiryLabel(minutes: number): number {
  return Math.max(1, Math.round(minutes));
}

export function createInitialPickupOtpRecord(orderId: string, now = new Date()): {
  otp: string;
  pickupOtp: IPickupOtp;
} {
  const otp = generateSixDigitOtp();
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashPickupOtp(orderId, salt, otp);
  const expiresAt = new Date(now.getTime() + getPickupOtpExpiryMinutes() * 60 * 1000);

  const pickupOtp: IPickupOtp = {
    otpHash,
    salt,
    generatedAt: now,
    expiresAt,
    attemptCount: 0,
    maxAttempts: getPickupOtpMaxAttempts(),
    lastAttemptAt: null,
    lockedUntil: null,
    resendCount: 0,
    maxResends: getPickupOtpMaxResends(),
    lastResendAt: null,
    resendHistory: [],
    usedAt: null,
    verifiedAt: null,
    verifiedBy: null,
    verifiedByName: null,
    verifiedByRole: null,
    delivery: {
      channel: 'email',
      status: 'not_configured',
      provider: null,
      destinationHint: '',
      attemptedAt: now,
      deliveredAt: null,
      error: '',
    },
  };

  return { otp, pickupOtp };
}

export function serializePickupOtpForViewer(
  rawOtp: any,
  viewer: 'customer' | 'merchant' | 'admin'
) {
  if (!rawOtp || typeof rawOtp !== 'object') return null;

  const nowMs = Date.now();
  const expiresMs = rawOtp.expiresAt ? new Date(rawOtp.expiresAt).getTime() : 0;
  const lockedMs = rawOtp.lockedUntil ? new Date(rawOtp.lockedUntil).getTime() : 0;
  const cooldownMs = getPickupOtpResendCooldownSeconds() * 1000;
  const lastResendAnchorMs = rawOtp.lastResendAt
    ? new Date(rawOtp.lastResendAt).getTime()
    : rawOtp.generatedAt
      ? new Date(rawOtp.generatedAt).getTime()
      : 0;

  let status: 'not_generated' | 'active' | 'expired' | 'verified' | 'locked' = 'active';
  if (rawOtp.usedAt) {
    status = 'verified';
  } else if (lockedMs > nowMs) {
    status = 'locked';
  } else if (expiresMs && expiresMs <= nowMs) {
    status = 'expired';
  }

  const maxAttempts = Number(rawOtp.maxAttempts || getPickupOtpMaxAttempts());
  const attemptCount = Number(rawOtp.attemptCount || 0);
  const remainingAttempts = Math.max(0, maxAttempts - attemptCount);
  const resendCount = Number(rawOtp.resendCount || 0);
  const maxResends = Number(rawOtp.maxResends ?? getPickupOtpMaxResends());
  const nextResendAvailableAt =
    !rawOtp.usedAt &&
    !(lockedMs > nowMs) &&
    resendCount < maxResends &&
    lastResendAnchorMs > 0
      ? new Date(lastResendAnchorMs + cooldownMs).toISOString()
      : null;

  const delivery = rawOtp.delivery
    ? {
        channel: rawOtp.delivery.channel || 'email',
        status: rawOtp.delivery.status || 'not_configured',
        provider: rawOtp.delivery.provider || null,
        destinationHint:
          viewer === 'customer' ? rawOtp.delivery.destinationHint || '' : '',
        attemptedAt: rawOtp.delivery.attemptedAt || null,
        deliveredAt: rawOtp.delivery.deliveredAt || null,
        error: rawOtp.delivery.error || '',
      }
    : null;

  if (viewer === 'customer') {
    return {
      status,
      generatedAt: rawOtp.generatedAt || null,
      expiresAt: rawOtp.expiresAt || null,
      usedAt: rawOtp.usedAt || null,
      verifiedAt: rawOtp.verifiedAt || null,
      lockedUntil: rawOtp.lockedUntil || null,
      resendCount,
      maxResends,
      lastResendAt: rawOtp.lastResendAt || null,
      nextResendAvailableAt,
      delivery,
    };
  }

  return {
    status,
    generatedAt: rawOtp.generatedAt || null,
    expiresAt: rawOtp.expiresAt || null,
    usedAt: rawOtp.usedAt || null,
    verifiedAt: rawOtp.verifiedAt || null,
    verifiedBy: rawOtp.verifiedBy || null,
    verifiedByName: rawOtp.verifiedByName || null,
    verifiedByRole: rawOtp.verifiedByRole || null,
    attemptCount,
    maxAttempts,
    remainingAttempts,
    lockedUntil: rawOtp.lockedUntil || null,
    delivery: delivery
      ? {
          channel: delivery.channel,
          status: delivery.status,
          provider: delivery.provider,
        }
      : null,
  };
}

export function sanitizeOrderForCaller(
  order: any,
  viewer: 'customer' | 'merchant' | 'admin'
) {
  if (!order) return order;
  const obj = typeof order.toObject === 'function' ? order.toObject() : { ...order };
  if (viewer !== 'admin') {
    delete obj.adminNotes;
    delete obj.investigation;
  }
  if (viewer === 'customer') {
    delete obj.financialSnapshot;
    delete obj.settlementId;
    delete obj.settlementStatus;
    delete obj.idempotencyRequestHash;
    if (obj.deliveryAssignment) {
      obj.deliveryAssignment = sanitizeDeliveryAssignmentForCustomer(obj.deliveryAssignment);
    }
    if (obj.offlinePayment && typeof obj.offlinePayment === 'object') {
      obj.offlinePayment = {
        paymentMethod: obj.offlinePayment.paymentMethod,
        collectionStatus: obj.offlinePayment.collectionStatus,
        outstandingAmount: Number(obj.offlinePayment.outstandingAmount || 0),
        collectedAmount: Number(obj.offlinePayment.collectedAmount || 0),
        collectorName: obj.offlinePayment.collectorName || '',
        collectorRole: obj.offlinePayment.collectorRole || '',
        collectionReference: obj.offlinePayment.collectionReference || '',
        collectionNotes: obj.offlinePayment.collectionNotes || '',
        collectedAt: obj.offlinePayment.collectedAt || null,
        issueReported: Boolean(obj.offlinePayment.issueReported),
        issueCode: obj.offlinePayment.issueCode || '',
        issueReason: obj.offlinePayment.issueReason || '',
        issueReportedAt: obj.offlinePayment.issueReportedAt || null,
        history: Array.isArray(obj.offlinePayment.history)
          ? obj.offlinePayment.history.slice(-10).map((entry: any) => ({
              eventType: entry.eventType,
              previousStatus: entry.previousStatus,
              newStatus: entry.newStatus,
              paymentMethod: entry.paymentMethod,
              amount: Number(entry.amount || 0),
              currency: entry.currency || 'INR',
              actorName: entry.actorName || '',
              actorRole: entry.actorRole,
              reference: entry.reference || '',
              note: entry.note || '',
              timestamp: entry.timestamp,
            }))
          : [],
      };
    }
  }
  if (obj.pickupOtp !== undefined) {
    obj.pickupOtp = obj.pickupOtp ? serializePickupOtpForViewer(obj.pickupOtp, viewer) : null;
  }
  if (obj.thirdPartyDelivery !== undefined) {
    obj.thirdPartyDelivery = obj.thirdPartyDelivery
      ? serializeThirdPartyDeliveryForCaller(obj.thirdPartyDelivery, viewer)
      : null;
  }
  if (obj.paymentGateway !== undefined) {
    obj.paymentGateway = obj.paymentGateway
      ? serializePaymentGatewayForCaller(obj.paymentGateway, viewer)
      : null;
  }
  if (obj.refundRequest !== undefined) {
    obj.refundRequest = obj.refundRequest
      ? serializeRefundForCaller(obj.refundRequest, viewer)
      : null;
  }
  if (Array.isArray(obj.refunds)) {
    obj.refunds = obj.refunds
      .map((entry: any) => serializeRefundForCaller(entry, viewer))
      .filter(Boolean);
  }
  if (obj.deliveryFailure !== undefined) {
    const df = obj.deliveryFailure;
    obj.deliveryFailure = df
      ? {
          status: df.status || 'none',
          code: df.code || null,
          category: df.category || null,
          reason: df.reason || '',
          note: df.note || '',
          nextAction: df.nextAction || '',
          attemptCount: Number(df.attemptCount || 0),
          maxAttempts: Number(df.maxAttempts || 3),
          retryCount: Number(df.retryCount || 0),
          maxRetries: Number(df.maxRetries || 3),
          canRetry: Boolean(df.canRetry),
          requiresManualAction: Boolean(df.requiresManualAction),
          providerCancellationStatus: df.providerCancellationStatus || 'not_applicable',
          providerCancellationMessage: df.providerCancellationMessage || '',
          reportedAt: df.reportedAt || null,
          lastAttemptAt: df.lastAttemptAt || null,
          lastRetryAt: df.lastRetryAt || null,
          scheduledRetryFor: df.scheduledRetryFor || null,
          resolvedAt: df.resolvedAt || null,
          cancelledAt: df.cancelledAt || null,
          ...(viewer === 'customer'
            ? {
                history: Array.isArray(df.history)
                  ? df.history.slice(-10).map((entry: any) => ({
                      eventType: entry.eventType,
                      code: entry.code,
                      category: entry.category,
                      statusAfter: entry.statusAfter,
                      reason: entry.reason || '',
                      timestamp: entry.timestamp,
                    }))
                  : [],
              }
            : {
                source: df.source || 'system',
                reportedBy: df.reportedBy || null,
                reportedByName: df.reportedByName || '',
                reportedByRole: df.reportedByRole || null,
                history: Array.isArray(df.history) ? df.history : [],
              }),
        }
      : null;
  }
  if (!obj.lastStatusUpdateAt) {
    const history = Array.isArray(obj.statusHistory) ? obj.statusHistory : [];
    const latestHist = history.length > 0 ? history[history.length - 1]?.timestamp : null;
    obj.lastStatusUpdateAt =
      latestHist ||
      obj.deliveredAt ||
      obj.pickedUpAt ||
      obj.outForDeliveryAt ||
      obj.readyForPickupAt ||
      obj.updatedAt ||
      obj.createdAt ||
      null;
  }
  return obj;
}

async function deliverPickupOtpNotification(params: {
  order: any;
  business: any;
  otp: string;
  actorId: string;
  actorRole: string;
  now: Date;
  isResend: boolean;
}): Promise<{ deliveryMeta: IPickupOtp['delivery']; updatedOrder: any }> {
  const { order, business, otp, actorId, actorRole, now, isResend } = params;
  const customerDoc: any = await User.findById(String(order.customer))
    .select('name email')
    .lean();
  const recipientEmail = typeof customerDoc?.email === 'string' ? customerDoc.email.trim() : '';
  const destinationHint = maskEmailAddress(recipientEmail);
  const expiresMinutes = formatExpiryLabel(getPickupOtpExpiryMinutes());
  const pickupLocation = formatPickupAddressLine(order.pickupSnapshot || business);
  const pickupInstructions =
    order.pickupSnapshot?.pickupInstructions || business?.pickupInstructions || '';

  let emailResult: EmailDeliveryResult;
  if (recipientEmail) {
    const emailContent = buildPickupOtpEmailContent({
      recipientName: customerDoc?.name || order.customerName || 'Customer',
      orderNumber: String(order.orderNumber),
      businessName: business?.name || order.businessName || 'LocalHub Store',
      pickupLocation,
      pickupInstructions,
      otp,
      expiresMinutes,
    });
    emailResult = await sendEmail({
      to: recipientEmail,
      ...emailContent,
    });
  } else {
    emailResult = {
      sent: false,
      configured: false,
      error: 'Customer account does not have an email address for OTP delivery.',
    };
  }

  const deliveryStatus: PickupOtpDeliveryStatus = emailResult.sent
    ? 'sent'
    : emailResult.configured
      ? 'failed'
      : 'not_configured';

  const deliveryMeta: IPickupOtp['delivery'] = {
    channel: 'email',
    status: deliveryStatus,
    provider: emailResult.provider || null,
    destinationHint,
    attemptedAt: now,
    deliveredAt: emailResult.sent ? now : null,
    error: emailResult.sent ? '' : emailResult.error || 'Email delivery unavailable.',
  };

  const updatedOrder = await Order.findOneAndUpdate(
    { _id: order._id, orderStatus: 'Ready' },
    {
      $set: {
        'pickupOtp.delivery': deliveryMeta,
        ...(isResend ? { 'pickupOtp.resendHistory.0.deliveryStatus': deliveryStatus } : {}),
      },
    },
    { returnDocument: 'after' }
  );

  try {
    await AuditLog.create({
      actor: actorId,
      actorRole,
      action: isResend ? 'order.pickup_otp_resent' : 'order.pickup_otp_generated',
      targetType: 'order',
      targetId: String(order._id),
      details: {
        orderNumber: order.orderNumber,
        expiresAt: order.pickupOtp?.expiresAt ? new Date(order.pickupOtp.expiresAt).toISOString() : null,
        deliveryStatus,
        deliveryProvider: deliveryMeta.provider,
      },
    });
  } catch {
    // Non-blocking audit log fallback
  }

  try {
    const locationPart = pickupLocation ? ` at ${pickupLocation}` : '';
    const instrPart = pickupInstructions ? ` Instructions: ${pickupInstructions}` : '';
    const deliveryNote =
      deliveryStatus === 'sent'
        ? ` Your pickup verification OTP was sent to ${destinationHint || 'your registered email'}.`
        : ' Pickup verification OTP is required at counter handover (external OTP delivery is not configured on this server).';

    await createSafeOrderNotification({
      userId: String(order.customer),
      recipientRole: 'customer',
      title: isResend
        ? `Pickup OTP Re-issued: Order #${order.orderNumber}`
        : `Order #${order.orderNumber} Status: Ready for Pickup`,
      message: `${business?.name || order.businessName || 'The store'} marked your order #${order.orderNumber} Ready for Pickup${locationPart}.${deliveryNote}${instrPart}`,
      type: 'order',
      eventType: isResend ? 'pickup_otp_reissued' : 'order_ready_for_pickup',
      orderId: String(order._id),
      businessId: order.business ? String(order.business) : '',
      metadata: { orderNumber: order.orderNumber, orderStatus: 'Ready', isResend },
    });

    if (!isResend) {
      await dispatchOrderStatusMessaging({
        order: updatedOrder || order,
        businessName: business?.name || order.businessName || 'The store',
        targetStatus: 'Ready',
        statusSequence: 'ready_pickup_otp',
      });
    }
  } catch {
    // Non-blocking notification fallback
  }

  return { deliveryMeta, updatedOrder: updatedOrder || order };
}

export async function dispatchReadyForPickupOtpDelivery(params: {
  order: any;
  business: any;
  otp: string;
  actorId: string;
  actorRole: string;
  now: Date;
}) {
  const { updatedOrder } = await deliverPickupOtpNotification({
    ...params,
    isResend: false,
  });
  return updatedOrder;
}

export async function resendCustomerPickupOtp(params: {
  orderId: unknown;
  customerId: string;
  actorRole: string;
}) {
  const orderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!orderId || !VALID_ORDER_ID_RE.test(orderId)) {
    throw new PickupOtpError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }

  const rateKey = `${params.customerId}:${orderId}`;
  if (!hitRateBucket(resendRateBuckets, rateKey, OTP_RESEND_BURST_MAX, OTP_RESEND_WINDOW_MS)) {
    throw new PickupOtpError(
      429,
      'Too many OTP resend requests. Please wait a few minutes before retrying.',
      'OTP_RESEND_RATE_LIMITED'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new PickupOtpError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (String(order.customer) !== String(params.customerId)) {
    throw new PickupOtpError(
      403,
      'Forbidden. You do not have permission to request an OTP for this order.',
      'FORBIDDEN_OTP_RESEND'
    );
  }

  if (order.deliveryType !== 'pickup') {
    throw new PickupOtpError(
      400,
      'Pickup OTP verification is only available for pickup orders.',
      'PICKUP_ONLY_ACTION'
    );
  }

  if (order.orderStatus !== 'Ready') {
    throw new PickupOtpError(
      400,
      `Pickup OTP can only be resent when the order is in Ready for Pickup status (current status: "${order.orderStatus}").`,
      'INVALID_PICKUP_STATE'
    );
  }

  const existingOtp: any = order.pickupOtp;
  if (existingOtp?.usedAt) {
    throw new PickupOtpError(
      409,
      'Pickup OTP has already been verified for handover.',
      'PICKUP_ALREADY_COMPLETED'
    );
  }

  const now = new Date();
  if (existingOtp?.lockedUntil && new Date(existingOtp.lockedUntil).getTime() > now.getTime()) {
    throw new PickupOtpError(
      429,
      'Pickup OTP verification is temporarily locked due to too many failed attempts. Please try again later.',
      'OTP_LOCKED',
      { lockedUntil: existingOtp.lockedUntil }
    );
  }

  const currentResendCount = Number(existingOtp?.resendCount || 0);
  const maxResends = Number(existingOtp?.maxResends ?? getPickupOtpMaxResends());
  if (currentResendCount >= maxResends) {
    throw new PickupOtpError(
      400,
      `Maximum pickup OTP resend limit (${maxResends}) reached for this order.`,
      'OTP_RESEND_LIMIT_REACHED'
    );
  }

  const cooldownSeconds = getPickupOtpResendCooldownSeconds();
  const lastAnchor = existingOtp?.lastResendAt || existingOtp?.generatedAt;
  if (lastAnchor && cooldownSeconds > 0) {
    const elapsedMs = now.getTime() - new Date(lastAnchor).getTime();
    const cooldownMs = cooldownSeconds * 1000;
    if (elapsedMs < cooldownMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
      throw new PickupOtpError(
        429,
        `Please wait ${retryAfterSeconds} second(s) before requesting a new pickup OTP.`,
        'OTP_RESEND_COOLDOWN',
        { retryAfterSeconds }
      );
    }
  }

  const otp = generateSixDigitOtp();
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashPickupOtp(String(order._id), salt, otp);
  const newExpiresAt = new Date(now.getTime() + getPickupOtpExpiryMinutes() * 60 * 1000);
  const prevExpiresAt = existingOtp?.expiresAt || null;

  const updated = await Order.findOneAndUpdate(
    {
      _id: order._id,
      customer: String(params.customerId),
      deliveryType: 'pickup',
      orderStatus: 'Ready',
      'pickupOtp.usedAt': null,
      ...(existingOtp ? { 'pickupOtp.resendCount': currentResendCount } : {}),
    },
    {
      $set: {
        'pickupOtp.otpHash': otpHash,
        'pickupOtp.salt': salt,
        'pickupOtp.generatedAt': existingOtp?.generatedAt || now,
        'pickupOtp.expiresAt': newExpiresAt,
        'pickupOtp.attemptCount': 0,
        'pickupOtp.maxAttempts': getPickupOtpMaxAttempts(),
        'pickupOtp.lockedUntil': null,
        'pickupOtp.resendCount': currentResendCount + 1,
        'pickupOtp.maxResends': maxResends,
        'pickupOtp.lastResendAt': now,
        'pickupOtp.usedAt': null,
        'pickupOtp.verifiedAt': null,
        'pickupOtp.verifiedBy': null,
        'pickupOtp.verifiedByName': null,
        'pickupOtp.verifiedByRole': null,
      },
      $push: {
        'pickupOtp.resendHistory': {
          $each: [
            {
              requestedAt: now,
              actor: String(params.customerId),
              previousExpiresAt: prevExpiresAt,
              newExpiresAt,
              deliveryStatus: 'not_configured',
              deliveryProvider: null,
            },
          ],
          $position: 0,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new PickupOtpError(
      409,
      'Pickup OTP state changed concurrently. Please refresh and try again.',
      'OTP_STATE_CONFLICT'
    );
  }

  const business = await Business.findById(updated.business);
  const { updatedOrder } = await deliverPickupOtpNotification({
    order: updated,
    business,
    otp,
    actorId: String(params.customerId),
    actorRole: params.actorRole,
    now,
    isResend: true,
  });

  return sanitizeOrderForCaller(updatedOrder, 'customer');
}

export interface VerifyPickupOtpAndCompleteInput {
  orderId: unknown;
  otp: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  note?: unknown;
  adminOverride?: boolean;
}

export async function verifyPickupOtpAndCompleteHandover(
  input: VerifyPickupOtpAndCompleteInput
) {
  const orderId = typeof input.orderId === 'string' ? input.orderId.trim() : '';
  if (!orderId || !VALID_ORDER_ID_RE.test(orderId)) {
    throw new PickupOtpError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }

  const rateKey = `${input.actorId}:${orderId}`;
  if (!hitRateBucket(verifyRateBuckets, rateKey, OTP_VERIFY_BURST_MAX, OTP_VERIFY_WINDOW_MS)) {
    throw new PickupOtpError(
      429,
      'Too many verification requests. Please wait before trying again.',
      'OTP_VERIFY_RATE_LIMITED'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new PickupOtpError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const isAdmin = isAdminRole(input.actorRole);
  const business = await Business.findById(order.business);
  const isOwningMerchant = Boolean(
    business && !business.isDeleted && String(business.owner) === String(input.actorId)
  );

  if (!isAdmin && !isOwningMerchant) {
    throw new PickupOtpError(
      403,
      'Forbidden. Only the owning store merchant or admin can verify pickup handovers.',
      'FORBIDDEN_PICKUP_HANDOVER'
    );
  }

  if (!isAdmin && business && business.status !== 'active') {
    throw new PickupOtpError(
      403,
      'Storefront must be approved and active to complete pickup verification.',
      'STOREFRONT_INACTIVE'
    );
  }

  if (order.deliveryType !== 'pickup') {
    throw new PickupOtpError(
      400,
      'Pickup OTP verification can only be used on pickup orders.',
      'PICKUP_ONLY_ACTION'
    );
  }

  if (
    order.orderStatus === 'Completed' ||
    order.pickedUpAt ||
    order.pickupHandover?.completedAt ||
    order.pickupOtp?.usedAt
  ) {
    throw new PickupOtpError(
      409,
      'Pickup handover has already been completed for this order.',
      'PICKUP_ALREADY_COMPLETED'
    );
  }

  const isOverride = Boolean(input.adminOverride && isAdmin);
  if (!isOverride && order.orderStatus !== 'Ready') {
    throw new PickupOtpError(
      400,
      `Order must be in "Ready" (Ready for Pickup) status before verifying pickup OTP (current status: "${order.orderStatus}").`,
      'INVALID_PICKUP_STATE'
    );
  }

  if (input.note !== undefined && input.note !== null && typeof input.note !== 'string') {
    throw new PickupOtpError(400, 'Handover note must be text.', 'INVALID_HANDOVER_NOTE');
  }
  const cleanNote = typeof input.note === 'string' ? input.note.trim().slice(0, 300) : '';
  const actorDisplayName =
    typeof input.actorName === 'string' && input.actorName.trim()
      ? input.actorName.trim().slice(0, 120)
      : input.actorRole;
  const now = new Date();

  if (isOverride) {
    const handoverSnapshot: IPickupHandover = {
      completedAt: now,
      completedBy: String(input.actorId),
      completedByName: actorDisplayName,
      completedByRole: input.actorRole,
      verificationMethod: 'merchant_confirmation',
      otpVerified: false,
      verifiedAt: null,
      note: cleanNote,
    };

    const overridden = await Order.findOneAndUpdate(
      { _id: order._id, deliveryType: 'pickup', orderStatus: order.orderStatus, pickedUpAt: null },
      {
        $set: {
          orderStatus: 'Completed',
          pickedUpAt: now,
          pickupHandover: handoverSnapshot,
        },
        $push: {
          statusHistory: {
            previousStatus: order.orderStatus,
            newStatus: 'Completed',
            actor: String(input.actorId),
            actorRole: input.actorRole,
            reason: `[Admin Override] ${cleanNote || 'Pickup handover completed'}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!overridden) {
      throw new PickupOtpError(409, 'Pickup order state changed concurrently.', 'PICKUP_CONCURRENT_CONFLICT');
    }

    try {
      await processOrderLoyaltyAndReferralOnStateChange({
        order: overridden,
        actorId: String(input.actorId),
        actorRole: input.actorRole,
      });
    } catch (loyaltyErr) {
      console.warn('[Pickup Override Loyalty Warning]:', loyaltyErr);
    }

    return sanitizeOrderForCaller(overridden, 'admin');
  }

  // Require and validate 6-digit OTP
  if (typeof input.otp !== 'string' || !input.otp.trim()) {
    throw new PickupOtpError(
      400,
      'A 6-digit Pickup OTP is required to verify counter pickup.',
      'PICKUP_OTP_REQUIRED'
    );
  }
  const cleanOtp = input.otp.trim();
  if (!SIX_DIGIT_OTP_RE.test(cleanOtp)) {
    throw new PickupOtpError(
      400,
      'Pickup OTP must be an exact 6-digit numeric code.',
      'INVALID_OTP_FORMAT'
    );
  }

  const storedOtp: any = order.pickupOtp;
  if (!storedOtp || !storedOtp.otpHash || !storedOtp.salt) {
    throw new PickupOtpError(
      400,
      'No active pickup OTP was generated for this order.',
      'PICKUP_OTP_MISSING'
    );
  }

  if (storedOtp.lockedUntil && new Date(storedOtp.lockedUntil).getTime() > now.getTime()) {
    throw new PickupOtpError(
      429,
      'Pickup OTP verification is temporarily locked due to too many incorrect attempts. Ask the customer to resend OTP after lock expires.',
      'OTP_LOCKED',
      { lockedUntil: storedOtp.lockedUntil }
    );
  }

  const maxAttempts = Number(storedOtp.maxAttempts || getPickupOtpMaxAttempts());
  const currentAttempts = Number(storedOtp.attemptCount || 0);
  if (currentAttempts >= maxAttempts) {
    throw new PickupOtpError(
      429,
      'Maximum OTP verification attempts exceeded. Verification is temporarily blocked.',
      'OTP_ATTEMPTS_EXCEEDED'
    );
  }

  if (!storedOtp.expiresAt || new Date(storedOtp.expiresAt).getTime() <= now.getTime()) {
    throw new PickupOtpError(
      400,
      'This Pickup OTP has expired. Ask the customer to request a fresh OTP.',
      'PICKUP_OTP_EXPIRED'
    );
  }

  const candidateHash = hashPickupOtp(String(order._id), String(storedOtp.salt), cleanOtp);
  const matches = timingSafeHexEquals(String(storedOtp.otpHash), candidateHash);

  if (!matches) {
    const lockUntilDate =
      currentAttempts + 1 >= maxAttempts
        ? new Date(now.getTime() + getPickupOtpLockMinutes() * 60 * 1000)
        : null;

    const failedUpdate = await Order.findOneAndUpdate(
      {
        _id: order._id,
        deliveryType: 'pickup',
        orderStatus: 'Ready',
        'pickupOtp.otpHash': storedOtp.otpHash,
        'pickupOtp.usedAt': null,
      },
      {
        $inc: { 'pickupOtp.attemptCount': 1 },
        $set: {
          'pickupOtp.lastAttemptAt': now,
          ...(lockUntilDate ? { 'pickupOtp.lockedUntil': lockUntilDate } : {}),
        },
      },
      { returnDocument: 'after' }
    );

    const newAttemptCount = Number(failedUpdate?.pickupOtp?.attemptCount ?? currentAttempts + 1);
    const remainingAttempts = Math.max(0, maxAttempts - newAttemptCount);

    try {
      await AuditLog.create({
        actor: String(input.actorId),
        actorRole: input.actorRole,
        action: 'order.pickup_otp_failed',
        targetType: 'order',
        targetId: String(order._id),
        details: {
          orderNumber: order.orderNumber,
          attemptCount: newAttemptCount,
          maxAttempts,
          locked: Boolean(lockUntilDate),
        },
      });
    } catch {
      // Non-blocking audit log
    }

    if (newAttemptCount >= maxAttempts) {
      throw new PickupOtpError(
        429,
        `Incorrect Pickup OTP. Maximum failed attempts (${maxAttempts}) reached; verification is temporarily locked.`,
        'OTP_ATTEMPTS_EXCEEDED',
        { attemptCount: newAttemptCount, maxAttempts, lockedUntil: lockUntilDate }
      );
    }

    throw new PickupOtpError(
      400,
      `Incorrect Pickup OTP. ${remainingAttempts} attempt(s) remaining.`,
      'INVALID_PICKUP_OTP',
      { remainingAttempts }
    );
  }

  const historyReason = cleanNote
    ? `Pickup OTP verified: ${cleanNote}`
    : 'Pickup OTP verified and counter handover completed';

  const handoverSnapshot: IPickupHandover = {
    completedAt: now,
    completedBy: String(input.actorId),
    completedByName: actorDisplayName,
    completedByRole: input.actorRole,
    verificationMethod: 'otp',
    otpVerified: true,
    verifiedAt: now,
    note: cleanNote,
  };

  const completed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      deliveryType: 'pickup',
      orderStatus: 'Ready',
      pickedUpAt: null,
      'pickupOtp.otpHash': storedOtp.otpHash,
      'pickupOtp.usedAt': null,
      'pickupOtp.expiresAt': { $gt: now },
      $or: [
        { 'pickupOtp.lockedUntil': null },
        { 'pickupOtp.lockedUntil': { $lte: now } },
      ],
    },
    {
      $set: {
        orderStatus: 'Completed',
        lastStatusUpdateAt: now,
        pickedUpAt: now,
        pickupHandover: handoverSnapshot,
        'pickupOtp.usedAt': now,
        'pickupOtp.verifiedAt': now,
        'pickupOtp.verifiedBy': String(input.actorId),
        'pickupOtp.verifiedByName': actorDisplayName,
        'pickupOtp.verifiedByRole': input.actorRole,
      },
      $push: {
        statusHistory: {
          previousStatus: 'Ready',
          newStatus: 'Completed',
          actor: String(input.actorId),
          actorRole: input.actorRole,
          reason: historyReason,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!completed) {
    throw new PickupOtpError(
      409,
      'Pickup order status or OTP state was concurrently modified. Please refresh.',
      'PICKUP_CONCURRENT_CONFLICT'
    );
  }

  try {
    await AuditLog.create({
      actor: String(input.actorId),
      actorRole: input.actorRole,
      action: 'order.pickup_otp_verified',
      targetType: 'order',
      targetId: String(completed._id),
      details: {
        orderNumber: completed.orderNumber,
        businessId: String(completed.business),
        verifiedAt: now.toISOString(),
        pickedUpAt: now.toISOString(),
        verifiedBy: String(input.actorId),
        note: cleanNote,
      },
    });
  } catch {
    // Non-blocking audit log
  }

  try {
    await createSafeOrderNotification({
      userId: String(completed.customer),
      recipientRole: 'customer',
      title: `Order #${completed.orderNumber} Status: Picked Up`,
      message: `${business?.name || completed.businessName || 'Store'} verified your Pickup OTP and completed counter handover for order #${completed.orderNumber}.`,
      type: 'order',
      eventType: 'order_completed',
      orderId: String(completed._id),
      businessId: completed.business ? String(completed.business) : '',
      eventKey: `pickup_completed:customer:${String(completed._id)}`,
      metadata: { orderNumber: completed.orderNumber, orderStatus: 'Completed' },
    });

    await dispatchTransactionalEmail({
      eventKey: `email:pickup_completed:customer:${String(completed._id)}`,
      eventType: 'order_completed',
      recipientRole: 'customer',
      recipientUserId: String(completed.customer),
      recipientNameFallback: completed.customerName,
      orderId: String(completed._id),
      settingToggleKey: 'orderStatusEmailsEnabled',
      buildContent: ({ recipientName, brand }) =>
        buildOrderStatusCustomerEmailContent({
          brand,
          recipientName,
          orderId: String(completed._id),
          orderNumber: String(completed.orderNumber),
          businessName: business?.name || completed.businessName || 'Store',
          statusLabel: 'Picked Up (Completed)',
          summaryText: `${business?.name || completed.businessName || 'Store'} verified your Pickup OTP and completed counter handover for order #${completed.orderNumber}.`,
          nextStepText: 'Thank you for supporting local stores on LocalHub!',
          totalAmount: Number(completed.totalAmount || 0),
        }),
    });

    await dispatchOrderStatusMessaging({
      order: completed,
      businessName: business?.name || completed.businessName || 'Store',
      targetStatus: 'Completed',
      statusSequence: 'pickup_completed',
    });
  } catch {
    // Non-blocking notification
  }

  try {
    await processOrderLoyaltyAndReferralOnStateChange({
      order: completed,
      actorId: String(input.actorId),
      actorRole: input.actorRole,
    });
  } catch (loyaltyErr) {
    console.warn('[Pickup Completion Loyalty Warning]:', loyaltyErr);
  }

  return sanitizeOrderForCaller(completed, isAdmin ? 'admin' : 'merchant');
}
