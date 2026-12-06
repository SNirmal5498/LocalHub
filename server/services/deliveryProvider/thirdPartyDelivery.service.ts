import { AuditLog, Business, Notification, Order, User } from '../../db/db.js';
import { calculateIsOpenNow, getNextOpeningWindowLabel } from '../../db/mongo.js';
import { isAdminRole, isMerchantRole } from '../../middleware/rbac.js';
import { buildDeliveryEstimateSummary } from '../deliveryZone.service.js';
import {
  buildProviderDropoffAddress,
  buildProviderPickupAddress,
  serializeThirdPartyDeliveryForCaller,
} from './helpers.js';
import {
  getActiveDeliveryProviderAdapter,
  getDeliveryProviderConfigStatus,
} from './registry.js';
import { ProviderWebhookNormalizedEvent, ThirdPartyBookingStatus } from './types.js';
import { DeliveryFailureCode } from '../../models/Order.js';
import { reportDeliveryFailureOrDelay } from '../deliveryFailure.service.js';

const VALID_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

export class ThirdPartyDeliveryError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'THIRD_PARTY_DELIVERY_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'ThirdPartyDeliveryError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const BOOKING_STAGE_RANK: Record<ThirdPartyBookingStatus, number> = {
  not_requested: 0,
  quote_fetched: 1,
  booking_pending: 2,
  booked: 3,
  pickup_assigned: 4,
  picked_up: 5,
  in_transit: 6,
  delayed: 6,
  delivered: 7,
  cancelled: -1,
  failed: -1,
};

function sanitizeErrorMessage(raw: unknown, fallback: string): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return fallback;
  return text.replace(/bearer\s+\S+/gi, 'Bearer [REDACTED]').slice(0, 300);
}

async function resolveBusinessAndAuthorizeOrder(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
  requireActiveBusiness?: boolean;
}) {
  const orderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!orderId || !VALID_ORDER_ID_RE.test(orderId)) {
    throw new ThirdPartyDeliveryError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }

  const isAdmin = isAdminRole(params.actorRole);
  const isMerchant = isMerchantRole(params.actorRole);
  if (!isAdmin && !isMerchant) {
    throw new ThirdPartyDeliveryError(
      403,
      'Forbidden. Only the owning merchant or an administrator can manage third-party delivery bookings.',
      'FORBIDDEN_ROLE'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new ThirdPartyDeliveryError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const business = await Business.findById(String(order.business));
  if (!business || business.isDeleted) {
    throw new ThirdPartyDeliveryError(404, 'Associated business not found.', 'BUSINESS_NOT_FOUND');
  }

  if (!isAdmin) {
    if (String(business.owner) !== String(params.actorId)) {
      throw new ThirdPartyDeliveryError(
        403,
        'Forbidden. You do not own the business associated with this order.',
        'OWNERSHIP_MISMATCH'
      );
    }
    if (params.requireActiveBusiness !== false && business.status !== 'active') {
      throw new ThirdPartyDeliveryError(
        403,
        'Storefront must be approved and active to manage third-party deliveries.',
        'BUSINESS_NOT_ACTIVE'
      );
    }
  }

  return { order, business, isAdmin };
}

function validateOrderEligibleForThirdPartyQuoteOrBooking(order: any) {
  if (order.deliveryType !== 'delivery') {
    throw new ThirdPartyDeliveryError(
      400,
      'Pickup orders cannot use third-party delivery booking.',
      'PICKUP_ORDER_INELIGIBLE'
    );
  }

  if (['Completed', 'Cancelled', 'Rejected', 'Out for Delivery'].includes(order.orderStatus)) {
    throw new ThirdPartyDeliveryError(
      400,
      `Cannot initiate third-party delivery while order status is "${order.orderStatus}".`,
      'INVALID_ORDER_STATUS'
    );
  }

  if (order.orderStatus === 'Pending') {
    throw new ThirdPartyDeliveryError(
      400,
      'Order must be confirmed (Accepted, Preparing, or Ready) before creating a third-party delivery booking.',
      'ORDER_NOT_CONFIRMED'
    );
  }

  if (order.paymentStatus === 'failed' || order.paymentStatus === 'refunded') {
    throw new ThirdPartyDeliveryError(
      400,
      `Cannot book third-party delivery when payment status is "${order.paymentStatus}".`,
      'INVALID_PAYMENT_STATUS'
    );
  }

  if (order.paymentMethod !== 'cod' && order.paymentStatus !== 'paid') {
    throw new ThirdPartyDeliveryError(
      400,
      'Prepaid order must reach paid status before third-party delivery booking.',
      'PAYMENT_REQUIRED_BEFORE_BOOKING'
    );
  }

  if (order.deliveryAssignment?.deliveryPersonId) {
    throw new ThirdPartyDeliveryError(
      400,
      'This order already has an active internal delivery assignment.',
      'MERCHANT_DRIVER_ALREADY_ASSIGNED'
    );
  }
}

export async function checkThirdPartyServiceabilityAndQuote(params: {
  businessId: unknown;
  addressId?: unknown;
  address?: Record<string, any> | null;
  userId?: string | null;
  subtotal?: unknown;
  itemsCount?: unknown;
}) {
  const businessId = typeof params.businessId === 'string' ? params.businessId.trim() : '';
  if (!businessId || !VALID_ORDER_ID_RE.test(businessId)) {
    throw new ThirdPartyDeliveryError(400, 'Valid businessId is required.', 'INVALID_BUSINESS_ID');
  }

  const business: any = await Business.findById(businessId).lean();
  if (!business || business.isDeleted || business.status !== 'active') {
    throw new ThirdPartyDeliveryError(404, 'Active storefront not found.', 'BUSINESS_NOT_FOUND');
  }

  const configStatus = getDeliveryProviderConfigStatus();
  if (business.deliveryAvailable !== true) {
    return {
      available: false,
      serviceable: false,
      configStatus,
      reasonCode: 'DELIVERY_DISABLED',
      message: 'Delivery is currently disabled for this store.',
    };
  }

  if (!business.deliveryConfig?.thirdPartyDeliveryEnabled) {
    return {
      available: false,
      serviceable: false,
      configStatus,
      reasonCode: 'THIRD_PARTY_DISABLED_FOR_STORE',
      message: 'This merchant has not enabled third-party delivery partner fulfillment.',
    };
  }

  const provider = getActiveDeliveryProviderAdapter();
  if (!provider) {
    return {
      available: false,
      serviceable: false,
      configStatus,
      reasonCode: 'PROVIDER_NOT_CONFIGURED',
      message: configStatus.message,
    };
  }

  let resolvedAddress: Record<string, any> =
    params.address && typeof params.address === 'object' && !Array.isArray(params.address)
      ? { ...params.address }
      : {};

  if (params.addressId !== undefined && params.addressId !== null) {
    if (typeof params.addressId !== 'string') {
      throw new ThirdPartyDeliveryError(400, 'Invalid addressId format.', 'INVALID_ADDRESS_ID');
    }
    const cleanAddrId = params.addressId.trim();
    if (cleanAddrId) {
      if (!params.userId) {
        throw new ThirdPartyDeliveryError(
          401,
          'Authentication required to use a saved delivery address.',
          'AUTH_REQUIRED'
        );
      }
      const userDoc: any = await User.findById(params.userId).select('addresses').lean();
      const saved = Array.isArray(userDoc?.addresses)
        ? userDoc.addresses.find((a: any) => String(a._id) === cleanAddrId)
        : null;
      if (!saved) {
        throw new ThirdPartyDeliveryError(
          404,
          'Selected delivery address was not found in your account.',
          'ADDRESS_NOT_FOUND'
        );
      }
      resolvedAddress = {
        fullName: saved.fullName || '',
        phone: saved.phone || '',
        street: [saved.houseNumber, saved.street].filter(Boolean).join(', '),
        area: saved.area || '',
        landmark: saved.landmark || '',
        city: saved.city || '',
        state: saved.state || '',
        postalCode: saved.postalCode || '',
        country: saved.country || 'India',
        latitude: saved.latitude ?? null,
        longitude: saved.longitude ?? null,
      };
    }
  }

  const pickup = buildProviderPickupAddress(business);
  const dropoff = buildProviderDropoffAddress(resolvedAddress);

  const svc = await provider.checkServiceability({ pickup, dropoff });
  if (!svc.serviceable) {
    return {
      available: true,
      serviceable: false,
      configStatus,
      providerKey: svc.providerKey,
      providerLabel: svc.providerLabel,
      isMockAdapter: svc.isMockAdapter,
      reasonCode: svc.reasonCode,
      message: svc.message,
    };
  }

  const subtotalNum = Number(params.subtotal || 0);
  const itemsCount = Math.max(1, Number(params.itemsCount || 1) || 1);
  const quote = await provider.getQuote({
    pickup,
    dropoff,
    orderSubtotal: Number.isFinite(subtotalNum) && subtotalNum >= 0 ? subtotalNum : 0,
    itemsCount,
  });

  const isOpenNow = business.openingHours
    ? calculateIsOpenNow(business.openingHours, business.timezone)
    : true;
  const nextWindow = business.openingHours
    ? getNextOpeningWindowLabel(business.openingHours, business.timezone)
    : null;
  const estSummary = buildDeliveryEstimateSummary(
    quote.estimatedTimeMin,
    quote.estimatedTimeMax,
    isOpenNow,
    nextWindow
  );

  return {
    available: true,
    serviceable: true,
    configStatus,
    providerKey: quote.providerKey,
    providerLabel: quote.providerLabel,
    isMockAdapter: quote.isMockAdapter,
    quoteId: quote.quoteId,
    currency: quote.currency,
    deliveryCharge: quote.deliveryCharge,
    estimatedTimeMin: estSummary.estimatedTimeMin,
    estimatedTimeMax: estSummary.estimatedTimeMax,
    estimatedDeliveryTime: estSummary.estimatedDeliveryTime,
    estimateAvailable: estSummary.estimateAvailable,
    estimateStatus: estSummary.estimateStatus,
    estimateDisplay: estSummary.estimateDisplay,
    estimateDisclaimer: estSummary.estimateDisclaimer,
    isStoreOpenNow: isOpenNow,
    nextOperatingWindow: nextWindow,
    quoteExpiresAt: quote.expiresAt,
    message: svc.message,
  };
}

export async function fetchThirdPartyQuoteForOrder(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const { order, business, isAdmin } = await resolveBusinessAndAuthorizeOrder(params);
  validateOrderEligibleForThirdPartyQuoteOrBooking(order);

  if (
    !business.deliveryConfig?.thirdPartyDeliveryEnabled &&
    order.deliveryFulfillmentMode !== 'third_party'
  ) {
    throw new ThirdPartyDeliveryError(
      400,
      'Third-party delivery is not enabled for this business.',
      'THIRD_PARTY_DISABLED_FOR_STORE'
    );
  }

  if (
    order.thirdPartyDelivery?.bookingId &&
    ['booked', 'pickup_assigned', 'picked_up', 'in_transit', 'delivered'].includes(
      order.thirdPartyDelivery.status
    )
  ) {
    throw new ThirdPartyDeliveryError(
      409,
      'An active third-party delivery booking already exists for this order.',
      'BOOKING_ALREADY_EXISTS'
    );
  }

  const provider = getActiveDeliveryProviderAdapter();
  if (!provider) {
    throw new ThirdPartyDeliveryError(
      503,
      getDeliveryProviderConfigStatus().message,
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const pickup = buildProviderPickupAddress(business);
  const dropoff = buildProviderDropoffAddress(
    order.deliveryAddress,
    order.customerName,
    order.phone
  );

  const svc = await provider.checkServiceability({ pickup, dropoff });
  if (!svc.serviceable) {
    throw new ThirdPartyDeliveryError(400, svc.message, svc.reasonCode);
  }

  const itemsCount = Array.isArray(order.items)
    ? order.items.reduce((sum: number, item: any) => sum + Number(item.quantity || 1), 0)
    : 1;
  const quote = await provider.getQuote({
    pickup,
    dropoff,
    orderSubtotal: Number(order.subtotal || 0),
    itemsCount,
  });

  const now = new Date();
  const nextTp = {
    ...(order.thirdPartyDelivery
      ? typeof (order.thirdPartyDelivery as any).toObject === 'function'
        ? (order.thirdPartyDelivery as any).toObject()
        : order.thirdPartyDelivery
      : {}),
    providerKey: quote.providerKey,
    providerLabel: quote.providerLabel,
    isMockAdapter: quote.isMockAdapter,
    status: 'quote_fetched',
    quoteId: quote.quoteId,
    quotedCharge: quote.deliveryCharge,
    deliveryCharge: quote.deliveryCharge,
    currency: 'INR',
    quotedAt: now,
    quoteExpiresAt: quote.expiresAt,
    lastError: '',
    bookingAttemptCount: Number(order.thirdPartyDelivery?.bookingAttemptCount || 0),
    processedEventIds: Array.isArray(order.thirdPartyDelivery?.processedEventIds)
      ? order.thirdPartyDelivery.processedEventIds
      : [],
    events: [
      ...(Array.isArray(order.thirdPartyDelivery?.events) ? order.thirdPartyDelivery.events : []),
      {
        source: 'merchant',
        providerStatus: 'quote_fetched',
        normalizedStatus: 'quote_fetched',
        mappedOrderStatus: null,
        note: `Fetched quote ${quote.quoteId} (${quote.providerLabel}): INR ${quote.deliveryCharge}`,
        timestamp: now,
      },
    ],
  };

  const updated = await Order.findOneAndUpdate(
    {
      _id: String(order._id),
      orderStatus: order.orderStatus,
    },
    { $set: { thirdPartyDelivery: nextTp } },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new ThirdPartyDeliveryError(409, 'Order was concurrently modified.', 'CONCURRENT_UPDATE');
  }

  return {
    quote,
    order: serializeThirdPartyDeliveryForCaller(
      updated.thirdPartyDelivery,
      isAdmin ? 'admin' : 'merchant'
    ),
    updatedOrder: updated,
  };
}

export async function bookThirdPartyDeliveryForOrder(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
  note?: unknown;
}) {
  const { order, business } = await resolveBusinessAndAuthorizeOrder(params);
  validateOrderEligibleForThirdPartyQuoteOrBooking(order);

  if (
    !business.deliveryConfig?.thirdPartyDeliveryEnabled &&
    order.deliveryFulfillmentMode !== 'third_party'
  ) {
    throw new ThirdPartyDeliveryError(
      400,
      'Enable third-party delivery in Store Delivery Settings before booking a courier.',
      'THIRD_PARTY_DISABLED_FOR_STORE'
    );
  }

  const existingTp = order.thirdPartyDelivery;
  if (
    existingTp?.bookingId &&
    ['booked', 'pickup_assigned', 'picked_up', 'in_transit', 'delivered'].includes(
      existingTp.status
    )
  ) {
    return {
      order,
      idempotentReplay: true,
    };
  }

  const provider = getActiveDeliveryProviderAdapter();
  if (!provider) {
    throw new ThirdPartyDeliveryError(
      503,
      getDeliveryProviderConfigStatus().message,
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const attemptNum = Number(existingTp?.bookingAttemptCount || 0) + 1;
  const bookingIdempotencyKey =
    existingTp?.bookingIdempotencyKey && existingTp.status === 'failed'
      ? existingTp.bookingIdempotencyKey
      : `lh-${order._id}-book-${attemptNum}`;

  // Atomic reservation prevents concurrent double bookings
  const locked = await Order.findOneAndUpdate(
    {
      _id: String(order._id),
      deliveryType: 'delivery',
      orderStatus: { $in: ['Accepted', 'Preparing', 'Ready'] },
      $or: [
        { thirdPartyDelivery: null },
        {
          'thirdPartyDelivery.status': {
            $in: ['not_requested', 'quote_fetched', 'failed', 'cancelled'],
          },
        },
      ],
    },
    {
      $set: {
        deliveryFulfillmentMode: 'third_party',
        'thirdPartyDelivery.providerKey': provider.providerKey,
        'thirdPartyDelivery.providerLabel': provider.providerLabel,
        'thirdPartyDelivery.isMockAdapter': provider.isMockAdapter,
        'thirdPartyDelivery.status': 'booking_pending',
        'thirdPartyDelivery.currency': 'INR',
        'thirdPartyDelivery.bookingIdempotencyKey': bookingIdempotencyKey,
        'thirdPartyDelivery.lastError': '',
      },
      $inc: {
        'thirdPartyDelivery.bookingAttemptCount': 1,
      },
    },
    { returnDocument: 'after' }
  );

  if (!locked) {
    const fresh: any = await Order.findById(String(order._id));
    if (
      fresh?.thirdPartyDelivery?.bookingId &&
      ['booked', 'pickup_assigned', 'picked_up', 'in_transit', 'delivered'].includes(
        fresh.thirdPartyDelivery.status
      )
    ) {
      return { order: fresh, idempotentReplay: true };
    }
    throw new ThirdPartyDeliveryError(
      409,
      'A delivery booking attempt is already in progress or the order state changed.',
      'BOOKING_CONFLICT'
    );
  }

  const pickup = buildProviderPickupAddress(business);
  const dropoff = buildProviderDropoffAddress(
    locked.deliveryAddress,
    locked.customerName,
    locked.phone
  );
  const itemsCount = Array.isArray(locked.items)
    ? locked.items.reduce((sum: number, item: any) => sum + Number(item.quantity || 1), 0)
    : 1;

  const cleanNote = typeof params.note === 'string' ? params.note.trim().slice(0, 300) : '';
  const combinedNotes = [locked.notes || '', cleanNote].filter(Boolean).join(' | ');

  let bookingResult;
  try {
    bookingResult = await provider.createBooking({
      orderId: String(locked._id),
      orderNumber: String(locked.orderNumber),
      businessId: String(locked.business),
      pickup,
      dropoff,
      quoteId: locked.thirdPartyDelivery?.quoteId || null,
      expectedCharge:
        typeof locked.thirdPartyDelivery?.quotedCharge === 'number'
          ? locked.thirdPartyDelivery.quotedCharge
          : null,
      itemsCount,
      orderTotal: Number(locked.totalAmount || 0),
      paymentMethod: String(locked.paymentMethod || 'cod'),
      idempotencyKey: bookingIdempotencyKey,
      notes: combinedNotes,
    });
  } catch (err: any) {
    bookingResult = {
      success: false,
      providerKey: provider.providerKey,
      providerLabel: provider.providerLabel,
      isMockAdapter: provider.isMockAdapter,
      bookingId: '',
      trackingReference: '',
      trackingUrl: null,
      status: 'failed' as const,
      deliveryCharge: Number(locked.thirdPartyDelivery?.quotedCharge || 0),
      bookedAt: new Date(),
      errorCode: 'PROVIDER_REQUEST_ERROR',
      errorMessage: sanitizeErrorMessage(err?.message, 'Third-party delivery booking request failed.'),
    };
  }

  const now = new Date();
  if (!bookingResult.success || !bookingResult.bookingId) {
    const errMessage = sanitizeErrorMessage(
      bookingResult.errorMessage,
      'Third-party delivery provider could not create booking.'
    );
    await Order.updateOne(
      { _id: String(locked._id), 'thirdPartyDelivery.status': 'booking_pending' },
      {
        $set: {
          'thirdPartyDelivery.status': 'failed',
          'thirdPartyDelivery.failedAt': now,
          'thirdPartyDelivery.lastError': errMessage,
          'thirdPartyDelivery.lastProviderStatus': 'FAILED',
        },
        $push: {
          'thirdPartyDelivery.events': {
            source: 'merchant',
            providerStatus: 'FAILED',
            normalizedStatus: 'failed',
            mappedOrderStatus: null,
            note: errMessage,
            timestamp: now,
          },
        },
      }
    );

    try {
      await AuditLog.create({
        actor: String(params.actorId),
        actorRole: params.actorRole,
        action: 'order.third_party_booking_failed',
        targetType: 'order',
        targetId: String(locked._id),
        details: {
          orderNumber: locked.orderNumber,
          providerKey: provider.providerKey,
          errorCode: bookingResult.errorCode || 'BOOKING_FAILED',
          errorMessage: errMessage,
        },
      });
    } catch {
      // Non-blocking audit log fallback
    }

    throw new ThirdPartyDeliveryError(
      502,
      errMessage,
      bookingResult.errorCode || 'PROVIDER_BOOKING_FAILED'
    );
  }

  const verifiedTrackingUrl =
    typeof bookingResult.trackingUrl === 'string' &&
    /^https?:\/\//i.test(bookingResult.trackingUrl.trim())
      ? bookingResult.trackingUrl.trim()
      : null;

  const updated = await Order.findOneAndUpdate(
    { _id: String(locked._id), 'thirdPartyDelivery.status': 'booking_pending' },
    {
      $set: {
        'thirdPartyDelivery.providerKey': bookingResult.providerKey,
        'thirdPartyDelivery.providerLabel': bookingResult.providerLabel,
        'thirdPartyDelivery.isMockAdapter': bookingResult.isMockAdapter,
        'thirdPartyDelivery.status': bookingResult.status,
        'thirdPartyDelivery.bookingId': bookingResult.bookingId,
        'thirdPartyDelivery.trackingReference': bookingResult.trackingReference,
        'thirdPartyDelivery.trackingUrl': verifiedTrackingUrl,
        'thirdPartyDelivery.quoteId':
          bookingResult.quoteId || locked.thirdPartyDelivery?.quoteId || null,
        'thirdPartyDelivery.deliveryCharge': bookingResult.deliveryCharge,
        'thirdPartyDelivery.bookedAt': bookingResult.bookedAt || now,
        'thirdPartyDelivery.failedAt': null,
        'thirdPartyDelivery.lastError': '',
        'thirdPartyDelivery.lastProviderStatus': bookingResult.status.toUpperCase(),
      },
      $push: {
        'thirdPartyDelivery.events': {
          source: 'merchant',
          providerStatus: bookingResult.status.toUpperCase(),
          normalizedStatus: bookingResult.status,
          mappedOrderStatus: null,
          note: `Booked ${bookingResult.providerLabel} (Tracking: ${bookingResult.trackingReference})`,
          timestamp: now,
        },
        statusHistory: {
          previousStatus: locked.orderStatus,
          newStatus: locked.orderStatus,
          actor: String(params.actorId),
          actorRole: params.actorRole,
          source: 'merchant',
          reason: `Third-party delivery booked with ${bookingResult.providerLabel} (${bookingResult.trackingReference})`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new ThirdPartyDeliveryError(
      409,
      'Order updated concurrently while finalizing delivery booking.',
      'CONCURRENT_UPDATE'
    );
  }

  try {
    await AuditLog.create({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: 'order.third_party_booking_created',
      targetType: 'order',
      targetId: String(updated._id),
      details: {
        orderNumber: updated.orderNumber,
        providerKey: bookingResult.providerKey,
        bookingId: bookingResult.bookingId,
        trackingReference: bookingResult.trackingReference,
        deliveryCharge: bookingResult.deliveryCharge,
      },
    });
  } catch {
    // Non-blocking audit log fallback
  }

  try {
    await Notification.create({
      user: String(updated.customer),
      title: `Delivery Partner Booked for #${updated.orderNumber}`,
      message: `${business.name || updated.businessName} booked ${bookingResult.providerLabel} (Ref: ${bookingResult.trackingReference}) for your order.`,
      type: 'order',
      relatedId: String(updated._id),
      isRead: false,
    });
  } catch {
    // Non-blocking notification fallback
  }

  return {
    order: updated,
    idempotentReplay: false,
  };
}

export async function cancelThirdPartyDeliveryBooking(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
  reason?: unknown;
}) {
  const { order, business } = await resolveBusinessAndAuthorizeOrder(params);
  const tp = order.thirdPartyDelivery;

  if (!tp || !tp.bookingId) {
    throw new ThirdPartyDeliveryError(
      400,
      'No third-party delivery booking exists for this order.',
      'BOOKING_NOT_FOUND'
    );
  }

  if (tp.status === 'cancelled') {
    return { order, idempotentReplay: true };
  }

  if (!['booked', 'pickup_assigned'].includes(tp.status)) {
    throw new ThirdPartyDeliveryError(
      400,
      `Cannot cancel third-party booking while status is "${tp.status}".`,
      'BOOKING_NOT_CANCELLABLE'
    );
  }

  const provider = getActiveDeliveryProviderAdapter();
  if (!provider) {
    throw new ThirdPartyDeliveryError(
      503,
      getDeliveryProviderConfigStatus().message,
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const cleanReason =
    typeof params.reason === 'string' && params.reason.trim()
      ? params.reason.trim().slice(0, 300)
      : 'Cancelled by merchant';

  const cancelRes = await provider.cancelBooking({
    bookingId: tp.bookingId,
    trackingReference: tp.trackingReference || undefined,
    reason: cleanReason,
  });

  if (!cancelRes.cancelled) {
    const cancelOutcome = cancelRes.cancelStatus || 'rejected';
    const safeCancelMsg = sanitizeErrorMessage(
      cancelRes.message,
      'Provider did not confirm booking cancellation.'
    );
    const prevFailure = order.deliveryFailure;
    const nowTs = new Date();
    if (prevFailure) {
      await Order.findOneAndUpdate(
        { _id: String(order._id) },
        {
          $set: {
            'deliveryFailure.providerCancellationStatus': cancelOutcome,
            'deliveryFailure.providerCancellationMessage': safeCancelMsg,
          },
        }
      );
    } else {
      await Order.findOneAndUpdate(
        { _id: String(order._id), deliveryFailure: null },
        {
          $set: {
            deliveryFailure: {
              status: 'temporary_failure',
              code: 'provider_cancelled_booking',
              category: 'temporary',
              reason: safeCancelMsg,
              note: cleanReason,
              nextAction: `Provider cancellation returned "${cancelOutcome}". Confirm directly with courier partner.`,
              source: 'merchant',
              attemptCount: 0,
              maxAttempts: 3,
              retryCount: 0,
              maxRetries: 3,
              canRetry: false,
              requiresManualAction: cancelOutcome !== 'pending',
              providerCancellationStatus: cancelOutcome,
              providerCancellationMessage: safeCancelMsg,
              reportedBy: String(params.actorId),
              reportedByRole: params.actorRole,
              reportedAt: nowTs,
              history: [],
            },
          },
        }
      );
    }
    throw new ThirdPartyDeliveryError(
      cancelOutcome === 'unavailable' ? 503 : 502,
      safeCancelMsg,
      'CANCEL_FAILED',
      { providerCancellationStatus: cancelOutcome }
    );
  }

  const now = cancelRes.cancelledAt || new Date();
  const updated = await Order.findOneAndUpdate(
    {
      _id: String(order._id),
      'thirdPartyDelivery.bookingId': tp.bookingId,
      'thirdPartyDelivery.status': { $in: ['booked', 'pickup_assigned', 'delayed'] },
    },
    {
      $set: {
        'thirdPartyDelivery.status': 'cancelled',
        'thirdPartyDelivery.cancelledAt': now,
        'thirdPartyDelivery.lastProviderStatus': 'CANCELLED',
        ...(order.deliveryFailure
          ? {
              'deliveryFailure.providerCancellationStatus': 'accepted',
              'deliveryFailure.providerCancellationMessage': cancelRes.message || 'Booking cancelled.',
            }
          : {}),
      },
      $push: {
        'thirdPartyDelivery.events': {
          source: 'merchant',
          providerStatus: 'CANCELLED',
          normalizedStatus: 'cancelled',
          mappedOrderStatus: null,
          note: cleanReason,
          timestamp: now,
        },
        statusHistory: {
          previousStatus: order.orderStatus,
          newStatus: order.orderStatus,
          actor: String(params.actorId),
          actorRole: params.actorRole,
          source: 'merchant',
          reason: `Third-party delivery booking cancelled (${cleanReason})`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new ThirdPartyDeliveryError(
      409,
      'Booking state was concurrently modified during cancellation.',
      'CONCURRENT_UPDATE'
    );
  }

  try {
    await AuditLog.create({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: 'order.third_party_booking_cancelled',
      targetType: 'order',
      targetId: String(updated._id),
      details: {
        orderNumber: updated.orderNumber,
        bookingId: tp.bookingId,
        reason: cleanReason,
      },
    });
  } catch {
    // Non-blocking audit log fallback
  }

  try {
    await Notification.create({
      user: String(updated.customer),
      title: `Delivery Booking Update for #${updated.orderNumber}`,
      message: `${business.name || updated.businessName} cancelled the courier booking (${tp.trackingReference || tp.bookingId}).`,
      type: 'order',
      relatedId: String(updated._id),
      isRead: false,
    });
  } catch {
    // Non-blocking notification fallback
  }

  return { order: updated, idempotentReplay: false };
}

async function applyNormalizedProviderEvent(params: {
  order: any;
  normalized: ProviderWebhookNormalizedEvent;
  source: 'provider_webhook' | 'provider_poll';
  actorId: string;
}) {
  const { order, normalized, source, actorId } = params;
  const tp = order.thirdPartyDelivery;
  if (order.deliveryType !== 'delivery' || !tp) {
    throw new ThirdPartyDeliveryError(
      400,
      'Order does not have an active third-party delivery workflow.',
      'NO_THIRD_PARTY_DELIVERY'
    );
  }

  const existingIds: string[] = Array.isArray(tp.processedEventIds) ? tp.processedEventIds : [];
  if (normalized.eventId && existingIds.includes(normalized.eventId)) {
    return { duplicate: true, ignoredOutOfOrder: false, order };
  }

  const currentStatus = tp.status as ThirdPartyBookingStatus;
  const incomingStatus = normalized.normalizedStatus;
  const currentRank = BOOKING_STAGE_RANK[currentStatus] ?? 0;
  const incomingRank = BOOKING_STAGE_RANK[incomingStatus] ?? 0;

  let ignoredOutOfOrder = false;
  if (
    currentStatus === 'delivered' ||
    ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)
  ) {
    ignoredOutOfOrder = true;
  } else if (currentStatus === 'cancelled' && incomingRank >= 0) {
    ignoredOutOfOrder = true;
  } else if (
    incomingStatus !== 'delayed' &&
    incomingRank > 0 &&
    currentRank > 0 &&
    incomingRank < currentRank
  ) {
    ignoredOutOfOrder = true;
  } else if (
    typeof normalized.sequenceNumber === 'number' &&
    typeof tp.lastSequenceNumber === 'number' &&
    normalized.sequenceNumber < tp.lastSequenceNumber
  ) {
    ignoredOutOfOrder = true;
  }

  const now = normalized.eventTimestamp || new Date();
  const safeReasonNote =
    normalized.failureReason ||
    normalized.note ||
    `Provider status update: ${normalized.providerStatus}`;

  if (ignoredOutOfOrder) {
    const recorded = await Order.findOneAndUpdate(
      { _id: String(order._id) },
      {
        ...(normalized.eventId
          ? { $addToSet: { 'thirdPartyDelivery.processedEventIds': normalized.eventId } }
          : {}),
        $push: {
          'thirdPartyDelivery.events': {
            eventId: normalized.eventId || undefined,
            source,
            providerStatus: normalized.providerStatus,
            normalizedStatus: incomingStatus,
            mappedOrderStatus: null,
            sequenceNumber: normalized.sequenceNumber ?? null,
            note: `Ignored out-of-order update (${normalized.providerStatus} received while ${currentStatus})`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );
    return { duplicate: false, ignoredOutOfOrder: true, order: recorded || order };
  }

  const setPayload: Record<string, any> = {
    'thirdPartyDelivery.status': incomingStatus,
    'thirdPartyDelivery.lastProviderStatus': normalized.providerStatus,
    'thirdPartyDelivery.lastProviderEventAt': now,
  };
  if (typeof normalized.sequenceNumber === 'number') {
    setPayload['thirdPartyDelivery.lastSequenceNumber'] = normalized.sequenceNumber;
  }
  if (normalized.trackingReference) {
    setPayload['thirdPartyDelivery.trackingReference'] = normalized.trackingReference;
  }
  if (normalized.trackingUrl) {
    setPayload['thirdPartyDelivery.trackingUrl'] = normalized.trackingUrl;
  }
  if (incomingStatus === 'failed') {
    setPayload['thirdPartyDelivery.failedAt'] = now;
    setPayload['thirdPartyDelivery.lastError'] = safeReasonNote;
  } else if (incomingStatus === 'cancelled') {
    setPayload['thirdPartyDelivery.cancelledAt'] = now;
    if (order.deliveryFailure?.providerCancellationStatus === 'pending') {
      setPayload['deliveryFailure.providerCancellationStatus'] = 'accepted';
      setPayload['deliveryFailure.providerCancellationMessage'] =
        'Courier partner confirmed booking cancellation via webhook.';
    }
  } else if (incomingStatus === 'delivered') {
    setPayload['thirdPartyDelivery.deliveredAt'] = now;
    if (
      order.deliveryFailure &&
      ['delayed', 'temporary_failure', 'retry_scheduled', 'final_failure'].includes(
        String(order.deliveryFailure.status || '')
      )
    ) {
      setPayload['deliveryFailure.status'] = 'resolved';
      setPayload['deliveryFailure.canRetry'] = false;
      setPayload['deliveryFailure.requiresManualAction'] = false;
      setPayload['deliveryFailure.resolvedAt'] = now;
      setPayload['deliveryFailure.nextAction'] = 'Delivered by third-party delivery partner.';
    }
  }

  const pushPayload: Record<string, any> = {
    'thirdPartyDelivery.events': {
      eventId: normalized.eventId || undefined,
      source,
      providerStatus: normalized.providerStatus,
      normalizedStatus: incomingStatus,
      mappedOrderStatus: normalized.mappedOrderStatus,
      sequenceNumber: normalized.sequenceNumber ?? null,
      note: safeReasonNote,
      timestamp: now,
    },
  };

  let didUpdateOrderStatus: string | null = null;
  if (
    normalized.mappedOrderStatus === 'Out for Delivery' &&
    ['Accepted', 'Preparing', 'Ready'].includes(order.orderStatus)
  ) {
    setPayload.orderStatus = 'Out for Delivery';
    setPayload.dispatchedAt = order.dispatchedAt || now;
    setPayload.outForDeliveryAt = order.outForDeliveryAt || now;
    didUpdateOrderStatus = 'Out for Delivery';
    pushPayload.statusHistory = {
      previousStatus: order.orderStatus,
      newStatus: 'Out for Delivery',
      actor: actorId,
      actorRole: 'system',
      source: 'delivery_provider',
      reason: `${tp.providerLabel}: ${safeReasonNote}`,
      timestamp: now,
    };
  } else if (
    normalized.mappedOrderStatus === 'Completed' &&
    !['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)
  ) {
    // Delivered via verified provider update (keeps unpaid COD paymentStatus separate)
    setPayload.orderStatus = 'Completed';
    setPayload.dispatchedAt = order.dispatchedAt || order.outForDeliveryAt || now;
    setPayload.deliveredAt = now;
    setPayload.deliveryHandover = {
      completedAt: now,
      completedBy: actorId,
      completedByName: tp.providerLabel || 'Third-Party Courier',
      completedByRole: 'system',
      note: safeReasonNote,
    };
    didUpdateOrderStatus = 'Completed';
    pushPayload.statusHistory = {
      previousStatus: order.orderStatus,
      newStatus: 'Completed',
      actor: actorId,
      actorRole: 'system',
      source: 'delivery_provider',
      reason: `${tp.providerLabel}: Delivered (${safeReasonNote})`,
      timestamp: now,
    };
  } else if (incomingStatus === 'pickup_assigned' || incomingStatus === 'failed' || incomingStatus === 'cancelled') {
    pushPayload.statusHistory = {
      previousStatus: order.orderStatus,
      newStatus: order.orderStatus,
      actor: actorId,
      actorRole: 'system',
      source: 'delivery_provider',
      reason: `${tp.providerLabel}: ${safeReasonNote}`,
      timestamp: now,
    };
  }

  if (pushPayload.statusHistory) {
    setPayload.lastStatusUpdateAt = now;
  }

  const updateFilter: Record<string, any> = {
    _id: String(order._id),
    'thirdPartyDelivery.status': currentStatus,
  };
  if (normalized.eventId) {
    updateFilter['thirdPartyDelivery.processedEventIds'] = { $ne: normalized.eventId };
  }

  const updated = await Order.findOneAndUpdate(
    updateFilter,
    {
      $set: setPayload,
      ...(normalized.eventId
        ? { $addToSet: { 'thirdPartyDelivery.processedEventIds': normalized.eventId } }
        : {}),
      $push: pushPayload,
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    const fresh = await Order.findById(String(order._id));
    if (
      normalized.eventId &&
      Array.isArray(fresh?.thirdPartyDelivery?.processedEventIds) &&
      fresh.thirdPartyDelivery.processedEventIds.includes(normalized.eventId)
    ) {
      return { duplicate: true, ignoredOutOfOrder: false, order: fresh };
    }
    throw new ThirdPartyDeliveryError(409, 'Order was concurrently modified by another event.', 'CONCURRENT_EVENT');
  }

  try {
    await AuditLog.create({
      actor: actorId,
      actorRole: 'system',
      action:
        source === 'provider_webhook'
          ? 'order.third_party_webhook_processed'
          : 'order.third_party_status_polled',
      targetType: 'order',
      targetId: String(updated._id),
      details: {
        orderNumber: updated.orderNumber,
        eventId: normalized.eventId || null,
        providerKey: tp.providerKey,
        providerStatus: normalized.providerStatus,
        normalizedStatus: incomingStatus,
        mappedOrderStatus: didUpdateOrderStatus,
      },
    });
  } catch {
    // Non-blocking audit log fallback
  }

  if (didUpdateOrderStatus && !['failed', 'cancelled', 'delayed'].includes(incomingStatus)) {
    try {
      await Notification.create({
        user: String(updated.customer),
        title:
          didUpdateOrderStatus === 'Completed'
            ? `Order #${updated.orderNumber} Delivered`
            : `Order #${updated.orderNumber} is Out for Delivery`,
        message: `${tp.providerLabel} updated order #${updated.orderNumber}: ${didUpdateOrderStatus}.`,
        type: 'order',
        relatedId: String(updated._id),
        isRead: false,
      });
    } catch {
      // Non-blocking notification fallback
    }
  }

  let syncedOrder = updated;
  if (
    (incomingStatus === 'failed' || incomingStatus === 'cancelled' || incomingStatus === 'delayed') &&
    !['Completed', 'Cancelled', 'Rejected'].includes(updated.orderStatus)
  ) {
    let mappedCode: DeliveryFailureCode = 'third_party_booking_failed';
    if (incomingStatus === 'delayed') {
      mappedCode = 'delivery_delayed';
    } else if (incomingStatus === 'cancelled') {
      mappedCode = 'provider_cancelled_booking';
    } else {
      const lowerReason = safeReasonNote.toLowerCase();
      if (lowerReason.includes('customer') && (lowerReason.includes('unavail') || lowerReason.includes('reach'))) {
        mappedCode = 'customer_unavailable';
      } else if (
        ['picked_up', 'in_transit', 'delayed'].includes(currentStatus) ||
        order.orderStatus === 'Out for Delivery'
      ) {
        mappedCode = 'provider_cannot_complete';
      } else {
        mappedCode = 'third_party_booking_failed';
      }
    }

    try {
      const syncRes = await reportDeliveryFailureOrDelay({
        orderId: String(updated._id),
        actorId,
        actorName: tp.providerLabel || 'Third-Party Delivery Partner',
        actorRole: 'system',
        source,
        code: mappedCode,
        reason: safeReasonNote,
      });
      syncedOrder = syncRes.order;
    } catch (syncErr) {
      console.warn('[Third-Party Webhook Delivery Failure Sync Warning]:', syncErr);
    }
  }

  return { duplicate: false, ignoredOutOfOrder: false, order: syncedOrder };
}

export async function refreshThirdPartyDeliveryStatus(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const { order } = await resolveBusinessAndAuthorizeOrder(params);
  const tp = order.thirdPartyDelivery;
  if (!tp || !tp.bookingId) {
    throw new ThirdPartyDeliveryError(
      400,
      'No third-party booking exists on this order to refresh.',
      'BOOKING_NOT_FOUND'
    );
  }

  const provider = getActiveDeliveryProviderAdapter();
  if (!provider) {
    throw new ThirdPartyDeliveryError(
      503,
      getDeliveryProviderConfigStatus().message,
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const poll = await provider.getBookingStatus({
    bookingId: tp.bookingId,
    trackingReference: tp.trackingReference || undefined,
  });

  return applyNormalizedProviderEvent({
    order,
    source: 'provider_poll',
    actorId: 'delivery_provider_poll',
    normalized: {
      eventId: '',
      providerKey: poll.providerKey,
      bookingId: poll.bookingId,
      trackingReference: poll.trackingReference,
      trackingUrl: poll.trackingUrl,
      providerStatus: poll.providerStatus,
      normalizedStatus: poll.normalizedStatus,
      mappedOrderStatus: poll.mappedOrderStatus,
      sequenceNumber: null,
      eventTimestamp: poll.updatedAt || new Date(),
      note: poll.message || `Synced status: ${poll.providerStatus}`,
    },
  });
}

export async function handleThirdPartyDeliveryWebhook(params: {
  rawBody: string;
  signatureHeader: string;
  headers: Record<string, string | string[] | undefined>;
  payload: Record<string, any> | undefined;
}) {
  const provider = getActiveDeliveryProviderAdapter();
  if (!provider) {
    throw new ThirdPartyDeliveryError(
      503,
      'Third-party delivery provider is not configured on this server.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }

  const sigValid = provider.verifyWebhookSignature({
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
    headers: params.headers,
  });
  if (!sigValid) {
    throw new ThirdPartyDeliveryError(
      401,
      'Invalid third-party delivery webhook signature.',
      'INVALID_WEBHOOK_SIGNATURE'
    );
  }

  if (!params.payload || typeof params.payload !== 'object' || Array.isArray(params.payload)) {
    throw new ThirdPartyDeliveryError(400, 'Invalid webhook payload.', 'INVALID_WEBHOOK_PAYLOAD');
  }

  let normalized: ProviderWebhookNormalizedEvent;
  try {
    normalized = provider.parseAndNormalizeWebhook(params.payload);
  } catch (err: any) {
    throw new ThirdPartyDeliveryError(
      400,
      err?.message || 'Malformed webhook payload.',
      'INVALID_WEBHOOK_PAYLOAD'
    );
  }

  if (!normalized.bookingId && !normalized.orderId) {
    throw new ThirdPartyDeliveryError(
      400,
      'Webhook payload must include bookingId or orderId.',
      'MISSING_BOOKING_IDENTIFIER'
    );
  }

  const order = normalized.bookingId
    ? await Order.findOne({ 'thirdPartyDelivery.bookingId': normalized.bookingId })
    : await Order.findById(normalized.orderId);

  if (!order) {
    throw new ThirdPartyDeliveryError(
      404,
      'No matching order found for delivery webhook event.',
      'ORDER_NOT_FOUND'
    );
  }

  if (
    normalized.bookingId &&
    normalized.orderId &&
    String(order._id) !== String(normalized.orderId)
  ) {
    throw new ThirdPartyDeliveryError(
      400,
      'Webhook bookingId and orderId do not reference the same order.',
      'BOOKING_ORDER_MISMATCH'
    );
  }

  return applyNormalizedProviderEvent({
    order,
    normalized,
    source: 'provider_webhook',
    actorId: 'delivery_provider_webhook',
  });
}
