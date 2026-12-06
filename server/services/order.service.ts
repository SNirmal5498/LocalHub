import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import {
  Cart,
  Notification,
  Order,
  OrderIdempotency,
  Product,
  supportsMongoTransactions,
} from '../db/db.js';
import { getCustomerCart } from './cart.service.js';
import { buildOrderFinancialSnapshot, resolveCommissionAndPayoutConfig } from './earnings.service.js';
import { formatCurrency } from '../utils/currency.js';
import {
  calculateAuthoritativeCheckoutPricing,
  enforceClientPriceTamperProtection,
  MAX_ITEM_QUANTITY,
  normalizeAndAggregatePricingItems,
  PricingError,
} from './pricing.service.js';
import {
  recordInventoryMovementEntry,
  syncLowStockAlertForProduct,
} from './inventory.service.js';
import {
  OfferServiceError,
  ReservedOfferRedemption,
  reserveOfferRedemption,
  rollbackReservedOfferRedemption,
} from './offer.service.js';
import { buildVerifiedPickupSnapshot } from './pickup.service.js';
import { buildVerifiedDispatchSnapshot } from './delivery.service.js';
import { isOnlineGatewayConfigured } from './payment.service.js';
import { getPaymentProviderConfigStatus } from './paymentProvider/registry.js';
import { toPaise } from './earnings.service.js';
import { ensureOrderInvoiceDocument } from './document.service.js';

export { MAX_ITEM_QUANTITY };

export class OrderError extends Error {
  statusCode: number;
  code?: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code?: string,
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'OrderError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface OrderItemInput {
  productId?: unknown;
  product?: unknown;
  variantId?: unknown;
  name?: unknown;
  quantity?: unknown;
  price?: unknown;
}

export interface CreateOrderInput {
  userId: string;
  userName: string;
  businessId: unknown;
  items: unknown;
  deliveryType?: unknown;
  deliveryFulfillmentMode?: unknown;
  deliveryAddressId?: unknown;
  deliveryAddress?: {
    fullName?: unknown;
    phone?: unknown;
    houseNumber?: unknown;
    street?: unknown;
    area?: unknown;
    landmark?: unknown;
    city?: unknown;
    state?: unknown;
    postalCode?: unknown;
    country?: unknown;
    latitude?: unknown;
    longitude?: unknown;
  } | null;
  phone?: unknown;
  notes?: unknown;
  paymentMethod?: unknown;
  couponCode?: unknown;
  fromCart?: boolean;
  clearPurchasedFromCart?: boolean;
  idempotencyKey?: unknown;
  rawBody?: Record<string, any>;
}

export interface OrderCreationOutcome {
  order: any;
  idempotentReplay: boolean;
  updatedCart: Record<string, any> | null;
}

const VALID_IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{8,128}$/;

export function normalizeIdempotencyKey(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new OrderError(400, 'Invalid Idempotency-Key format.', 'INVALID_IDEMPOTENCY_KEY');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (!VALID_IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw new OrderError(
      400,
      'Idempotency-Key must be 8 to 128 characters using letters, digits, ".", "_", ":", or "-".',
      'INVALID_IDEMPOTENCY_KEY'
    );
  }
  return trimmed;
}

function buildOrderSubmissionHash(input: CreateOrderInput): string {
  const normalizedRawItems = Array.isArray(input.items)
    ? input.items
        .map((it: any) => ({
          productId: String(it?.productId ?? it?.product ?? '').trim(),
          variantId: it?.variantId ? String(it.variantId).trim() : null,
          quantity: Number(it?.quantity ?? 0),
        }))
        .sort((a, b) =>
          `${a.productId}::${a.variantId || ''}`.localeCompare(`${b.productId}::${b.variantId || ''}`)
        )
    : null;

  const addr =
    input.deliveryAddress && typeof input.deliveryAddress === 'object'
      ? {
          houseNumber: String(input.deliveryAddress.houseNumber || '').trim(),
          street: String(input.deliveryAddress.street || '').trim(),
          area: String(input.deliveryAddress.area || '').trim(),
          landmark: String(input.deliveryAddress.landmark || '').trim(),
          city: String(input.deliveryAddress.city || '').trim(),
          state: String(input.deliveryAddress.state || '').trim(),
          postalCode: String(input.deliveryAddress.postalCode || '').trim(),
          country: String(input.deliveryAddress.country || 'India').trim(),
        }
      : null;

  const canonical = {
    userId: String(input.userId),
    fromCart: Boolean(input.fromCart),
    businessId: typeof input.businessId === 'string' ? input.businessId.trim() : '',
    deliveryType: input.deliveryType === 'delivery' ? 'delivery' : 'pickup',
    deliveryAddressId:
      typeof input.deliveryAddressId === 'string' ? input.deliveryAddressId.trim() : null,
    deliveryAddress: addr,
    phone: typeof input.phone === 'string' ? input.phone.trim() : '',
    notes: typeof input.notes === 'string' ? input.notes.trim() : '',
    paymentMethod: typeof input.paymentMethod === 'string' ? input.paymentMethod.trim() : '',
    couponCode: typeof input.couponCode === 'string' ? input.couponCode.trim().toUpperCase() : '',
    items: normalizedRawItems,
  };

  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

async function acquireOrAwaitOrderIdempotencyClaim(params: {
  userId: string;
  key: string;
  requestHash: string;
}): Promise<{ acquired: true } | { acquired: false; existingOrder: any }> {
  const claimId = `${params.userId}::${params.key}`;

  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await OrderIdempotency.create({
        _id: claimId,
        customer: params.userId,
        key: params.key,
        requestHash: params.requestHash,
        status: 'in_progress',
        orderId: null,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      return { acquired: true };
    } catch (err: any) {
      if (err?.code !== 11000) {
        throw err;
      }

      const existingOrder = await Order.findOne({
        customer: params.userId,
        idempotencyKey: params.key,
      });
      if (existingOrder) {
        if (
          existingOrder.idempotencyRequestHash &&
          existingOrder.idempotencyRequestHash !== params.requestHash
        ) {
          throw new OrderError(
            409,
            'This checkout idempotency key was already used with different order details.',
            'IDEMPOTENCY_KEY_REUSE_CONFLICT'
          );
        }
        return { acquired: false, existingOrder };
      }

      const existingClaim: any = await OrderIdempotency.findOne({
        customer: params.userId,
        key: params.key,
      }).lean();

      if (existingClaim) {
        if (existingClaim.requestHash !== params.requestHash) {
          throw new OrderError(
            409,
            'This checkout idempotency key is currently associated with a different order request.',
            'IDEMPOTENCY_KEY_REUSE_CONFLICT'
          );
        }
        if (existingClaim.status === 'completed' && existingClaim.orderId) {
          const completedOrder = await Order.findById(existingClaim.orderId);
          if (completedOrder) {
            return { acquired: false, existingOrder: completedOrder };
          }
        }
      }

      await new Promise(resolve => setTimeout(resolve, 60));
    }
  }

  throw new OrderError(
    409,
    'Your previous order placement request is still completing. Please wait a moment and check My Orders before retrying.',
    'CHECKOUT_IN_PROGRESS'
  );
}

async function removePurchasedItemsFromCustomerCart(
  userId: string,
  createdOrder: any
): Promise<Record<string, any> | null> {
  const orderedItems = Array.isArray(createdOrder?.items) ? createdOrder.items : [];
  if (orderedItems.length === 0) return null;

  const orderBizId = String(createdOrder.business || '').trim();
  const orderCoupon = typeof createdOrder.couponCode === 'string' && createdOrder.couponCode.trim()
    ? createdOrder.couponCode.trim().toUpperCase()
    : null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const cart: any = await Cart.findOne({ customer: userId }).lean();
    if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
      return null;
    }

    // Do not modify a cart that has already switched to a different merchant.
    if (cart.businessId && orderBizId && String(cart.businessId).trim() !== orderBizId) {
      return null;
    }

    const subtractMap = new Map<string, number>();
    for (const oi of orderedItems) {
      const pid = String(oi.product || oi.productId || '').trim();
      const vid = oi.variantId ? String(oi.variantId).trim() : null;
      const qty = Number(oi.quantity || 0);
      if (!pid || !Number.isInteger(qty) || qty <= 0) continue;
      const key = `${pid}::${vid || ''}`;
      subtractMap.set(key, (subtractMap.get(key) || 0) + qty);
    }

    let removedAny = false;
    const remainingItems: any[] = [];
    for (const ci of cart.items) {
      const pid = String(ci.productId || '').trim();
      const vid = ci.variantId ? String(ci.variantId).trim() : null;
      const key = `${pid}::${vid || ''}`;
      const pendingSub = subtractMap.get(key) || 0;
      if (pendingSub > 0) {
        const ciQty = Number(ci.quantity || 0);
        const consumed = Math.min(ciQty, pendingSub);
        const left = ciQty - consumed;
        subtractMap.set(key, pendingSub - consumed);
        removedAny = true;
        if (left > 0) {
          remainingItems.push({ ...ci, quantity: left });
        }
      } else {
        remainingItems.push(ci);
      }
    }

    if (!removedAny) {
      return null;
    }

    const nextCoupon =
      remainingItems.length === 0
        ? null
        : orderCoupon && String(cart.couponCode || '').trim().toUpperCase() === orderCoupon
          ? null
          : cart.couponCode || null;

    const updated = await Cart.findOneAndUpdate(
      { _id: cart._id, __v: cart.__v },
      {
        $set: {
          businessId: remainingItems.length > 0 ? cart.businessId : null,
          businessName: remainingItems.length > 0 ? cart.businessName : null,
          couponCode: nextCoupon,
          items: remainingItems,
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after' }
    ).lean();

    if (updated) {
      return getCustomerCart(userId);
    }
  }

  return null;
}

export interface CreateOrderOptions {
  /** Optional persistence override used to test failure recovery after stock reservation. */
  persistOrder?: (orderPayload: Record<string, any>, session?: ClientSession) => Promise<any>;
}

interface NormalizedOrderItem {
  productId: string;
  variantId: string | null;
  quantity: number;
}

interface ReservedStockItem {
  productId: string;
  variantId: string | null;
  quantity: number;
}

function generateOrderNumber(): string {
  const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
  const timeSuffix = Date.now().toString(36).toUpperCase().slice(-3);
  return `LH-${timeSuffix}${randomHex}`;
}

export async function restoreOrderInventory(
  items: Array<{ product?: string; productId?: string; variantId?: string | null; quantity: number }>,
  session?: ClientSession
): Promise<void> {
  for (const item of items) {
    const prodId = String(item.product || item.productId || '').trim();
    const qty = Number(item.quantity);
    if (!prodId || !Number.isInteger(qty) || qty <= 0) continue;

    if (item.variantId) {
      const activeUpdated = await Product.findOneAndUpdate(
        {
          _id: prodId,
          variants: { $elemMatch: { _id: item.variantId, isActive: true } },
        },
        {
          $inc: {
            'variants.$.stock': qty,
            stock: qty,
          },
        },
        { returnDocument: 'after', ...(session ? { session } : {}) }
      );
      if (!activeUpdated) {
        await Product.updateOne(
          { _id: prodId, 'variants._id': item.variantId },
          { $inc: { 'variants.$.stock': qty } },
          session ? { session } : undefined
        );
      }
    } else {
      await Product.updateOne(
        { _id: prodId, trackInventory: { $ne: false } },
        { $inc: { stock: qty } },
        session ? { session } : undefined
      );
    }
  }
}

async function rollbackReservedStock(reservedItems: ReservedStockItem[]): Promise<void> {
  for (const item of reservedItems) {
    try {
      await restoreOrderInventory([
        { productId: item.productId, variantId: item.variantId, quantity: item.quantity },
      ]);
    } catch (rollbackErr) {
      console.error(
        `[Order Rollback Error] Failed to restore ${item.quantity} unit(s) for product ${item.productId} (variant=${item.variantId || 'none'}):`,
        rollbackErr
      );
    }
  }
}

async function buildInsufficientOrUnavailableError(
  productId: string,
  variantId: string | null,
  businessId: string,
  requestedQty: number,
  session?: ClientSession
): Promise<OrderError> {
  const query = Product.findById(productId);
  const current = session ? await query.session(session) : await query;

  if (!current || current.isDeleted) {
    return new OrderError(400, `Product "${productId}" is no longer available.`);
  }
  if (typeof current.business !== 'string' || !current.business.trim()) {
    return new OrderError(400, `Product "${current.name}" does not have a valid business association.`);
  }
  if (current.business.trim() !== String(businessId).trim()) {
    return new OrderError(400, `Product "${current.name}" does not belong to the selected business.`);
  }
  if (!current.isAvailable) {
    return new OrderError(400, `Item "${current.name}" is currently unavailable.`);
  }

  if (variantId) {
    const matchedVariant = Array.isArray(current.variants)
      ? current.variants.find((v: any) => String(v._id) === variantId)
      : null;
    if (!matchedVariant) {
      return new OrderError(400, `Selected variant for "${current.name}" no longer exists.`);
    }
    if (matchedVariant.isActive === false) {
      return new OrderError(
        400,
        `Variant "${matchedVariant.name}" of "${current.name}" is currently unavailable.`
      );
    }
    const vRemaining =
      typeof matchedVariant.stock === 'number' && Number.isFinite(matchedVariant.stock)
        ? Math.max(0, matchedVariant.stock)
        : 0;
    return new OrderError(
      400,
      `Insufficient stock for "${current.name}" (${matchedVariant.name}). Only ${vRemaining} remaining (requested ${requestedQty}).`
    );
  }

  const remaining = typeof current.stock === 'number' && Number.isFinite(current.stock)
    ? Math.max(0, current.stock)
    : 0;
  return new OrderError(
    400,
    `Insufficient stock for "${current.name}". Only ${remaining} remaining (requested ${requestedQty}).`
  );
}

async function defaultPersistOrder(orderPayload: Record<string, any>, session?: ClientSession) {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const payloadWithNumber = {
      ...orderPayload,
      orderNumber: attempt === 1 ? orderPayload.orderNumber : generateOrderNumber(),
    };

    try {
      if (session) {
        const [created] = await Order.create([payloadWithNumber], { session });
        return created;
      }
      return await Order.create(payloadWithNumber);
    } catch (err: any) {
      const isDuplicateOrderNumber =
        err?.code === 11000 && (err?.keyPattern?.orderNumber || String(err?.message).includes('orderNumber'));
      if (isDuplicateOrderNumber && attempt < maxAttempts) {
        continue;
      }
      throw err;
    }
  }
  throw new OrderError(500, 'Order creation failed while generating a unique order number.');
}

async function validateAndPrepareOrder(
  input: CreateOrderInput,
  _normalizedItems: NormalizedOrderItem[],
  session?: ClientSession
) {
  let evaluated: Awaited<ReturnType<typeof calculateAuthoritativeCheckoutPricing>>;
  try {
    evaluated = await calculateAuthoritativeCheckoutPricing({
      businessId: input.businessId,
      items: input.items,
      deliveryType: input.deliveryType,
      deliveryFulfillmentMode: input.deliveryFulfillmentMode,
      deliveryAddressId: input.deliveryAddressId,
      deliveryAddress: input.deliveryAddress,
      couponCode: input.couponCode,
      userId: input.userId,
      strictStock: true,
      session,
    });

    await enforceClientPriceTamperProtection({
      rawBody: input.rawBody,
      normalizedItems: evaluated.normalizedItems,
      verifiedItems: evaluated.verifiedItems,
      pricing: evaluated.pricing,
      userId: input.userId,
      businessId: String(evaluated.business._id),
      route: 'POST /api/orders',
    });
  } catch (err: any) {
    if (err instanceof PricingError) {
      throw new OrderError(err.statusCode, err.message, err.code, err.details);
    }
    throw err;
  }

  const {
    business,
    deliveryType,
    deliveryFulfillmentMode,
    thirdPartyQuote,
    resolvedDeliveryAddress,
    verifiedItems: pricingLines,
    untrackedNonVariantProductIds,
    deliveryEvaluation,
    offerEvaluation,
    pricing,
    paymentOptions,
  } = evaluated;

  const verifiedItems = pricingLines.map(v => ({
    product: v.product,
    variantId: v.variantId,
    variantName: v.variantName,
    variantOptions: v.variantOptions,
    variantSku: v.variantSku,
    sku: v.sku,
    name: v.name,
    price: v.price,
    originalPrice: v.originalPrice,
    lineSubtotal: v.lineSubtotal,
    quantity: v.quantity,
    image: v.image,
  }));

  const normalizedSubtotal = pricing.subtotal;
  const normalizedDiscount = pricing.discount;
  const appliedCoupon = pricing.appliedCoupon || '';
  const normalizedDeliveryFee = pricing.deliveryFee;
  const normalizedTaxAmount = pricing.taxAmount;
  const totalAmount = pricing.totalAmount;
  const resolvedPhone =
    typeof input.phone === 'string' && input.phone.trim()
      ? input.phone.trim()
      : deliveryType === 'delivery' && resolvedDeliveryAddress?.phone
        ? resolvedDeliveryAddress.phone
        : '';
  if (!resolvedPhone) {
    throw new OrderError(400, 'Contact phone number is required for fulfillment.');
  }
  const phone = resolvedPhone;

  let resolvedPaymentMethod: string;
  if (input.paymentMethod === undefined || input.paymentMethod === null || input.paymentMethod === '') {
    const preferredOffline = deliveryType === 'pickup' ? 'pay_at_store' : 'cod';
    if (paymentOptions[preferredOffline].eligible) {
      resolvedPaymentMethod = preferredOffline;
    } else if (paymentOptions.online.eligible) {
      resolvedPaymentMethod = 'online';
    } else {
      throw new OrderError(
        400,
        paymentOptions[preferredOffline].reason,
        paymentOptions[preferredOffline].reasonCode || 'NO_ELIGIBLE_PAYMENT_METHOD'
      );
    }
  } else if (typeof input.paymentMethod !== 'string') {
    throw new OrderError(400, 'Invalid paymentMethod.');
  } else {
    resolvedPaymentMethod = input.paymentMethod.trim();
  }

  const onlineEnabled = isOnlineGatewayConfigured();
  const isOffline = resolvedPaymentMethod === 'cod' || resolvedPaymentMethod === 'pay_at_store';

  if (!isOffline && resolvedPaymentMethod !== 'online') {
    throw new OrderError(
      400,
      `Unsupported payment method "${resolvedPaymentMethod}". Only offline methods (cod, pay_at_store)${onlineEnabled ? ' or "online"' : ''} are currently supported.`
    );
  }

  const selectedPaymentOpt = paymentOptions[resolvedPaymentMethod as 'online' | 'cod' | 'pay_at_store'];
  if (!selectedPaymentOpt || !selectedPaymentOpt.eligible) {
    throw new OrderError(
      400,
      selectedPaymentOpt?.reason || `Payment method "${resolvedPaymentMethod}" is not available for this order.`,
      selectedPaymentOpt?.reasonCode || 'PAYMENT_METHOD_UNAVAILABLE',
      { paymentOptions }
    );
  }

  const paymentConfig = resolvedPaymentMethod === 'online' ? getPaymentProviderConfigStatus() : null;

  const commissionRule = await resolveCommissionAndPayoutConfig(business as any);
  const verifiedPickupSnapshot =
    deliveryType === 'pickup' ? buildVerifiedPickupSnapshot(business) : null;
  const verifiedDispatchSnapshot =
    deliveryType === 'delivery' ? buildVerifiedDispatchSnapshot(business) : null;
  const financialSnapshot = buildOrderFinancialSnapshot({
    subtotal: normalizedSubtotal,
    discount: normalizedDiscount,
    taxAmount: normalizedTaxAmount,
    deliveryFee: normalizedDeliveryFee,
    totalAmount,
    commissionRule,
  });

  const pricingSnapshot = {
    currency: 'INR' as const,
    itemSubtotal: normalizedSubtotal,
    discountAmount: normalizedDiscount,
    deliveryCharge: normalizedDeliveryFee,
    taxAmount: normalizedTaxAmount,
    taxConfigured: pricing.taxConfigured,
    taxRatePercent: pricing.taxRatePercent,
    totalAmount,
    capturedAt: new Date(),
  };

  const orderPayload: Record<string, any> = {
    _id: new mongoose.Types.ObjectId().toString(),
    orderNumber: generateOrderNumber(),
    customer: input.userId,
    customerName: input.userName,
    business: String(business._id),
    businessName: business.name,
    items: verifiedItems,
    subtotal: normalizedSubtotal,
    discount: normalizedDiscount,
    taxAmount: normalizedTaxAmount,
    refundedAmount: 0,
    deliveryFee: normalizedDeliveryFee,
    deliveryZoneId: deliveryEvaluation.snapshot.zoneId || null,
    deliveryZoneName: deliveryEvaluation.snapshot.zoneName || '',
    deliverySnapshot: deliveryEvaluation.snapshot,
    deliveryFulfillmentMode: deliveryType === 'delivery' ? (deliveryFulfillmentMode || 'merchant') : null,
    thirdPartyDelivery:
      deliveryType === 'delivery' && thirdPartyQuote
        ? {
            providerKey: thirdPartyQuote.providerKey,
            providerLabel: thirdPartyQuote.providerLabel,
            isMockAdapter: thirdPartyQuote.isMockAdapter,
            status: 'quote_fetched',
            quoteId: thirdPartyQuote.quoteId,
            quotedCharge: thirdPartyQuote.deliveryCharge,
            deliveryCharge: thirdPartyQuote.deliveryCharge,
            currency: 'INR',
            bookingAttemptCount: 0,
            quotedAt: new Date(),
            quoteExpiresAt: thirdPartyQuote.expiresAt,
            processedEventIds: [],
            events: [
              {
                source: 'system',
                providerStatus: 'quote_fetched',
                normalizedStatus: 'quote_fetched',
                mappedOrderStatus: null,
                note: `Provider quote locked at checkout (${thirdPartyQuote.providerLabel})`,
                timestamp: new Date(),
              },
            ],
          }
        : null,
    deliveryDispatchSnapshot: verifiedDispatchSnapshot,
    deliveryAssignment: null,
    dispatchedAt: null,
    outForDeliveryAt: null,
    deliveredAt: null,
    deliveryHandover: null,
    pickupSnapshot: verifiedPickupSnapshot,
    readyForPickupAt: null,
    pickedUpAt: null,
    pickupHandover: null,
    pricingSnapshot,
    couponCode: appliedCoupon || null,
    appliedOfferId: offerEvaluation?.offerId || null,
    appliedOfferTitle: offerEvaluation?.title || '',
    appliedOfferSnapshot: offerEvaluation?.snapshot || null,
    totalAmount,
    financialSnapshot,
    settlementId: null,
    settlementStatus: 'unsettled',
    deliveryType,
    deliveryAddress:
      deliveryType === 'delivery' && resolvedDeliveryAddress
        ? {
            addressId: resolvedDeliveryAddress.addressId || null,
            fullName: resolvedDeliveryAddress.fullName || input.userName || '',
            phone: resolvedDeliveryAddress.phone || phone,
            addressType: resolvedDeliveryAddress.addressType || 'Home',
            label: resolvedDeliveryAddress.label || '',
            houseNumber: resolvedDeliveryAddress.houseNumber || '',
            street: resolvedDeliveryAddress.street,
            area: resolvedDeliveryAddress.area || '',
            landmark: resolvedDeliveryAddress.landmark || '',
            city: resolvedDeliveryAddress.city,
            state: resolvedDeliveryAddress.state,
            postalCode: resolvedDeliveryAddress.postalCode,
            country: resolvedDeliveryAddress.country || 'India',
            latitude: resolvedDeliveryAddress.latitude ?? null,
            longitude: resolvedDeliveryAddress.longitude ?? null,
          }
        : null,
    phone,
    notes: typeof input.notes === 'string' ? input.notes : '',
    paymentMethod: resolvedPaymentMethod,
    paymentStatus: 'pending',
    paymentReference: null,
    paymentConfirmedBy: null,
    paymentConfirmedAt: null,
    paymentGateway:
      resolvedPaymentMethod === 'online'
        ? {
            providerKey: paymentConfig?.providerKey || '',
            providerLabel: paymentConfig?.providerLabel || '',
            isMockAdapter: Boolean(paymentConfig?.isMockAdapter),
            status: 'pending',
            activeProviderOrderId: null,
            activeReceiptReference: null,
            activeSessionExpiresAt: null,
            providerOrderId: null,
            providerPaymentId: null,
            providerMethod: '',
            amount: totalAmount,
            amountPaise: toPaise(totalAmount),
            currency: 'INR',
            attemptCount: 0,
            maxAttempts: Number(process.env.PAYMENT_MAX_ATTEMPTS || 5) || 5,
            verifiedAt: null,
            verifiedSource: null,
            lastError: '',
            processedEventIds: [],
            attempts: [],
          }
        : null,
    offlinePayment: isOffline
      ? {
          paymentMethod: resolvedPaymentMethod as 'cod' | 'pay_at_store',
          collectionStatus: 'pending_collection',
          outstandingAmount: totalAmount,
          collectedAmount: 0,
          collectorId: null,
          collectorName: '',
          collectorRole: '',
          collectionReference: '',
          collectionNotes: '',
          collectedAt: null,
          idempotencyKey: null,
          issueReported: false,
          issueCode: '',
          issueReason: '',
          issueReportedBy: null,
          issueReportedByName: '',
          issueReportedByRole: null,
          issueReportedAt: null,
          history: [
            {
              eventType: 'created',
              previousStatus: null,
              newStatus: 'pending_collection',
              paymentMethod: resolvedPaymentMethod as 'cod' | 'pay_at_store',
              amount: totalAmount,
              currency: 'INR',
              actor: input.userId,
              actorName: input.userName || '',
              actorRole: 'customer',
              reference: '',
              issueCode: '',
              note:
                resolvedPaymentMethod === 'cod'
                  ? 'Order placed with Cash on Delivery (pending doorstep collection)'
                  : 'Order placed with Pay at Store (pending counter payment)',
              timestamp: new Date(),
            },
          ],
        }
      : null,
    paymentHistory: [
      {
        previousStatus: null,
        newStatus: 'pending',
        actor: input.userId,
        actorRole: 'customer',
        method: resolvedPaymentMethod,
        amount: totalAmount,
        currency: 'INR',
        reference: '',
        reason: 'Order created with pending payment',
        timestamp: new Date(),
      },
    ],
    orderStatus: 'Pending',
    lastStatusUpdateAt: new Date(),
    statusHistory: [
      {
        previousStatus: null,
        newStatus: 'Pending',
        actor: input.userId,
        actorRole: 'customer',
        source: 'customer',
        reason: 'Order placed',
        timestamp: new Date(),
      },
    ],
  };

  return { business, orderPayload, untrackedNonVariantProductIds, offerEvaluation };
}

/**
 * Places an order with atomic inventory verification and deduction.
 * Uses MongoDB transactions when running on a replica set/mongos, and
 * atomic conditional updates with compensating rollback on standalone MongoDB.
 */
async function executeCreateOrderWithInventoryCore(
  input: CreateOrderInput,
  options: CreateOrderOptions,
  idempotencyKey: string | null,
  idempotencyRequestHash: string | null
) {
  let effectiveInput: CreateOrderInput = input;

  if (input.fromCart === true) {
    const savedCart: any = await Cart.findOne({ customer: input.userId }).lean();
    if (!savedCart || !Array.isArray(savedCart.items) || savedCart.items.length === 0) {
      throw new OrderError(400, 'Your cart is empty.', 'EMPTY_CART');
    }

    const cartProdIds = Array.from(
      new Set(savedCart.items.map((ci: any) => String(ci.productId || '').trim()).filter(Boolean))
    );
    const cartProds = await Product.find({ _id: { $in: cartProdIds } }).lean();
    const cartProdMap = new Map(cartProds.map(p => [String(p._id), p]));

    const resolvedBizIds = new Set<string>();
    for (const ci of savedCart.items) {
      const prod = cartProdMap.get(String(ci.productId || '').trim());
      if (!prod || prod.isDeleted) {
        throw new OrderError(400, 'One or more products in your cart are no longer available.');
      }
      const bId = String(prod.business || '').trim();
      if (bId) resolvedBizIds.add(bId);
    }

    if (resolvedBizIds.size > 1) {
      throw new OrderError(
        409,
        'Your cart contains items from multiple stores. Please resolve your cart to one store before placing an order.',
        'LEGACY_MULTI_MERCHANT_CART'
      );
    }

    const dbBizId = Array.from(resolvedBizIds)[0] || '';
    if (!dbBizId) {
      throw new OrderError(400, 'Could not determine merchant for cart items.');
    }

    if (
      typeof input.businessId === 'string' &&
      input.businessId.trim() &&
      input.businessId.trim() !== dbBizId
    ) {
      throw new OrderError(
        400,
        'Submitted store does not match the merchant owning the items in your cart.',
        'CROSS_MERCHANT_CHECKOUT_REJECTED'
      );
    }

    effectiveInput = {
      ...input,
      businessId: dbBizId,
      items: savedCart.items.map((ci: any) => ({
        productId: String(ci.productId),
        variantId: ci.variantId || null,
        quantity: Number(ci.quantity),
      })),
      couponCode:
        input.couponCode !== undefined ? input.couponCode : savedCart.couponCode || null,
    };
  }

  if (typeof effectiveInput.businessId !== 'string' || !effectiveInput.businessId.trim()) {
    throw new OrderError(400, 'Valid businessId and non-empty items array are required.');
  }

  let normalizedItems: NormalizedOrderItem[];
  try {
    normalizedItems = normalizeAndAggregatePricingItems(effectiveInput.items).map(i => ({
      productId: i.productId,
      variantId: i.variantId,
      quantity: i.quantity,
    }));
  } catch (err: any) {
    if (err instanceof PricingError) {
      throw new OrderError(err.statusCode, err.message, err.code, err.details);
    }
    throw err;
  }

  const deliveryType =
    effectiveInput.deliveryType === undefined ? 'pickup' : effectiveInput.deliveryType;
  if (deliveryType !== 'pickup' && deliveryType !== 'delivery') {
    throw new OrderError(400, 'Invalid deliveryType. Must be "pickup" or "delivery".');
  }

  const hasSavedAddressRef =
    typeof effectiveInput.deliveryAddressId === 'string' &&
    effectiveInput.deliveryAddressId.trim().length > 0;
  if (
    (typeof effectiveInput.phone !== 'string' || !effectiveInput.phone.trim()) &&
    !(deliveryType === 'delivery' && hasSavedAddressRef)
  ) {
    throw new OrderError(400, 'Contact phone number is required for fulfillment.');
  }

  const persistOrder = options.persistOrder || defaultPersistOrder;
  // Sort deterministically by (productId, variantId) to prevent multi-item lock ordering issues
  const reservationOrder = [...normalizedItems].sort((a, b) =>
    `${a.productId}::${a.variantId || ''}`.localeCompare(`${b.productId}::${b.variantId || ''}`)
  );

  const useTransactions = await supportsMongoTransactions();
  let createdOrder: any;
  let businessOwnerId: string | null = null;
  let businessIdForMovements = '';
  let deliveryMode = deliveryType;
  let deductedMovements: Array<{
    productId: string;
    productName: string;
    variantId: string | null;
    variantName: string;
    sku: string;
    quantity: number;
    previousStock: number;
    newStock: number;
  }> = [];

  if (useTransactions) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const txMovements: typeof deductedMovements = [];
        const { business, orderPayload, untrackedNonVariantProductIds, offerEvaluation } = await validateAndPrepareOrder(
          effectiveInput,
          normalizedItems,
          session
        );
        businessOwnerId = String(business.owner);
        businessIdForMovements = String(business._id);
        deliveryMode = orderPayload.deliveryType;

        for (const item of reservationOrder) {
          const isUntracked = !item.variantId && untrackedNonVariantProductIds.has(item.productId);
          const updated = item.variantId
            ? await Product.findOneAndUpdate(
                {
                  _id: item.productId,
                  business: business._id,
                  isDeleted: { $ne: true },
                  isAvailable: true,
                  hasVariants: true,
                  variants: {
                    $elemMatch: {
                      _id: item.variantId,
                      isActive: true,
                      stock: { $gte: item.quantity },
                    },
                  },
                },
                {
                  $inc: {
                    'variants.$.stock': -item.quantity,
                    stock: -item.quantity,
                  },
                },
                { returnDocument: 'after', session }
              )
            : isUntracked
              ? await Product.findOne({
                  _id: item.productId,
                  business: business._id,
                  isDeleted: { $ne: true },
                  isAvailable: true,
                  hasVariants: { $ne: true },
                  trackInventory: false,
                }).session(session)
              : await Product.findOneAndUpdate(
                  {
                    _id: item.productId,
                    business: business._id,
                    isDeleted: { $ne: true },
                    isAvailable: true,
                    hasVariants: { $ne: true },
                    trackInventory: { $ne: false },
                    stock: { $gte: item.quantity },
                  },
                  { $inc: { stock: -item.quantity } },
                  { returnDocument: 'after', session }
                );

          if (!updated) {
            throw await buildInsufficientOrUnavailableError(
              item.productId,
              item.variantId,
              String(business._id),
              item.quantity,
              session
            );
          }

          if (!isUntracked) {
            if (item.variantId) {
              const vDoc = (updated.variants || []).find(
                (v: any) => String(v._id) === item.variantId
              );
              const newStock = Math.max(0, Number(vDoc?.stock) || 0);
              txMovements.push({
                productId: item.productId,
                productName: updated.name,
                variantId: item.variantId,
                variantName: vDoc?.name || '',
                sku: vDoc?.sku || updated.sku || '',
                quantity: item.quantity,
                newStock,
                previousStock: newStock + item.quantity,
              });
            } else {
              const newStock = Math.max(0, Number(updated.stock) || 0);
              txMovements.push({
                productId: item.productId,
                productName: updated.name,
                variantId: null,
                variantName: '',
                sku: updated.sku || '',
                quantity: item.quantity,
                newStock,
                previousStock: newStock + item.quantity,
              });
            }
          }
        }

        if (offerEvaluation) {
          try {
            await reserveOfferRedemption({
              evaluation: offerEvaluation,
              businessId: String(business._id),
              customerId: input.userId,
              customerName: input.userName,
              orderId: String(orderPayload._id),
              orderNumber: String(orderPayload.orderNumber),
              session,
            });
          } catch (offerErr: any) {
            if (offerErr instanceof OfferServiceError) {
              throw new OrderError(offerErr.statusCode, offerErr.message);
            }
            throw offerErr;
          }
        }

        if (idempotencyKey) {
          orderPayload.idempotencyKey = idempotencyKey;
          orderPayload.idempotencyRequestHash = idempotencyRequestHash;
        }
        createdOrder = await persistOrder(orderPayload, session);
        deductedMovements = txMovements;
      });
    } catch (err: any) {
      if (err instanceof OrderError) {
        throw err;
      }
      if (err?.name === 'ValidationError') {
        throw new OrderError(400, err.message || 'Order validation failed.');
      }
      throw new OrderError(500, err?.message || 'Order creation failed.');
    } finally {
      await session.endSession();
    }
  } else {
    const { business, orderPayload, untrackedNonVariantProductIds, offerEvaluation } = await validateAndPrepareOrder(effectiveInput, normalizedItems);
    businessOwnerId = String(business.owner);
    businessIdForMovements = String(business._id);
    deliveryMode = orderPayload.deliveryType;

    const reservedItems: ReservedStockItem[] = [];
    const localMovements: typeof deductedMovements = [];
    let reservedOffer: ReservedOfferRedemption | null = null;

    for (const item of reservationOrder) {
      const isUntracked = !item.variantId && untrackedNonVariantProductIds.has(item.productId);
      const updated = item.variantId
        ? await Product.findOneAndUpdate(
            {
              _id: item.productId,
              business: business._id,
              isDeleted: { $ne: true },
              isAvailable: true,
              hasVariants: true,
              variants: {
                $elemMatch: {
                  _id: item.variantId,
                  isActive: true,
                  stock: { $gte: item.quantity },
                },
              },
            },
            {
              $inc: {
                'variants.$.stock': -item.quantity,
                stock: -item.quantity,
              },
            },
            { returnDocument: 'after' }
          )
        : isUntracked
          ? await Product.findOne({
              _id: item.productId,
              business: business._id,
              isDeleted: { $ne: true },
              isAvailable: true,
              hasVariants: { $ne: true },
              trackInventory: false,
            })
          : await Product.findOneAndUpdate(
              {
                _id: item.productId,
                business: business._id,
                isDeleted: { $ne: true },
                isAvailable: true,
                hasVariants: { $ne: true },
                trackInventory: { $ne: false },
                stock: { $gte: item.quantity },
              },
              { $inc: { stock: -item.quantity } },
              { returnDocument: 'after' }
            );

      if (!updated) {
        await rollbackReservedStock(reservedItems);
        throw await buildInsufficientOrUnavailableError(
          item.productId,
          item.variantId,
          String(business._id),
          item.quantity
        );
      }

      if (!isUntracked) {
        reservedItems.push({
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
        });

        if (item.variantId) {
          const vDoc = (updated.variants || []).find(
            (v: any) => String(v._id) === item.variantId
          );
          const newStock = Math.max(0, Number(vDoc?.stock) || 0);
          localMovements.push({
            productId: item.productId,
            productName: updated.name,
            variantId: item.variantId,
            variantName: vDoc?.name || '',
            sku: vDoc?.sku || updated.sku || '',
            quantity: item.quantity,
            newStock,
            previousStock: newStock + item.quantity,
          });
        } else {
          const newStock = Math.max(0, Number(updated.stock) || 0);
          localMovements.push({
            productId: item.productId,
            productName: updated.name,
            variantId: null,
            variantName: '',
            sku: updated.sku || '',
            quantity: item.quantity,
            newStock,
            previousStock: newStock + item.quantity,
          });
        }
      }
    }

    if (offerEvaluation) {
      try {
        reservedOffer = await reserveOfferRedemption({
          evaluation: offerEvaluation,
          businessId: String(business._id),
          customerId: input.userId,
          customerName: input.userName,
          orderId: String(orderPayload._id),
          orderNumber: String(orderPayload.orderNumber),
        });
      } catch (offerErr: any) {
        await rollbackReservedStock(reservedItems);
        if (offerErr instanceof OfferServiceError) {
          throw new OrderError(offerErr.statusCode, offerErr.message);
        }
        throw offerErr;
      }
    }

    try {
      if (idempotencyKey) {
        orderPayload.idempotencyKey = idempotencyKey;
        orderPayload.idempotencyRequestHash = idempotencyRequestHash;
      }
      createdOrder = await persistOrder(orderPayload);
      deductedMovements = localMovements;
    } catch (err: any) {
      await rollbackReservedOfferRedemption(reservedOffer);
      await rollbackReservedStock(reservedItems);
      if (err instanceof OrderError) {
        throw err;
      }
      if (err?.name === 'ValidationError') {
        throw new OrderError(400, err.message || 'Order validation failed.');
      }
      throw new OrderError(500, err?.message || 'Order creation failed. Inventory has been restored.');
    }
  }

  // Record order reservation ledger movements and sync low-stock alerts after order commit
  if (createdOrder && businessIdForMovements && deductedMovements.length > 0) {
    try {
      for (const mv of deductedMovements) {
        await recordInventoryMovementEntry({
          business: businessIdForMovements,
          product: mv.productId,
          productName: mv.productName,
          variantId: mv.variantId,
          variantName: mv.variantName,
          sku: mv.sku,
          movementType: 'order_reservation',
          quantityDelta: -mv.quantity,
          previousStock: mv.previousStock,
          newStock: mv.newStock,
          reason: `Order #${createdOrder.orderNumber} reservation`,
          orderId: String(createdOrder._id),
          orderNumber: createdOrder.orderNumber,
          actor: input.userId,
          actorName: input.userName,
          actorRole: 'customer',
        });
      }
    } catch (ledgerErr) {
      console.warn('[Inventory Ledger Warning] Failed to record order reservation movement:', ledgerErr);
    }
  }

  // Notify business owner without failing an already-committed order
  if (businessOwnerId && createdOrder) {
    try {
      await Notification.create({
        user: businessOwnerId,
        title: `New Order #${createdOrder.orderNumber}`,
        message: `${input.userName} placed an order for ${formatCurrency(createdOrder.totalAmount)} (${deliveryMode}${
          createdOrder.paymentMethod === 'online' ? ' · Awaiting online payment confirmation' : ''
        }).`,
        type: 'order',
        relatedId: createdOrder._id,
        isRead: false,
      });

      const orderedItems = Array.isArray(createdOrder.items) ? createdOrder.items : [];
      const distinctProductIds = Array.from(
        new Set(orderedItems.map((i: any) => String(i.product || '')).filter(Boolean))
      );

      if (distinctProductIds.length > 0) {
        const touchedProducts = await Product.find({ _id: { $in: distinctProductIds } }).select(
          'name stock isAvailable isDeleted trackInventory lowStockThreshold hasVariants variants'
        );

        for (const prod of touchedProducts) {
          await syncLowStockAlertForProduct(prod, businessOwnerId);
        }
      }
    } catch (notifyErr) {
      console.warn('[Order Notification Warning] Order created, but failed to notify business owner:', notifyErr);
    }
  }

  try {
    await ensureOrderInvoiceDocument(createdOrder, {
      actorId: String(input.userId),
      actorRole: 'customer',
    });
  } catch (docErr) {
    console.warn('[Document Generation Warning] Order created, but failed issuing initial order invoice:', docErr);
  }

  return createdOrder;
}

export async function createOrderWithConfirmationResult(
  input: CreateOrderInput,
  options: CreateOrderOptions = {}
): Promise<OrderCreationOutcome> {
  const normalizedKey = normalizeIdempotencyKey(input.idempotencyKey);

  if (!normalizedKey) {
    const createdOrder = await executeCreateOrderWithInventoryCore(input, options, null, null);
    let updatedCart: Record<string, any> | null = null;
    if (createdOrder && (input.fromCart === true || input.clearPurchasedFromCart === true)) {
      try {
        updatedCart = await removePurchasedItemsFromCustomerCart(input.userId, createdOrder);
      } catch (clearCartErr) {
        console.warn('[Cart Clear Warning] Order created, failed updating DB cart:', clearCartErr);
      }
    }
    return {
      order: createdOrder,
      idempotentReplay: false,
      updatedCart,
    };
  }

  const requestHash = buildOrderSubmissionHash(input);

  const preExisting = await Order.findOne({
    customer: input.userId,
    idempotencyKey: normalizedKey,
  });
  if (preExisting) {
    if (
      preExisting.idempotencyRequestHash &&
      preExisting.idempotencyRequestHash !== requestHash
    ) {
      throw new OrderError(
        409,
        'This checkout idempotency key cannot be reused for different order details.',
        'IDEMPOTENCY_KEY_REUSE_CONFLICT'
      );
    }
    return {
      order: preExisting,
      idempotentReplay: true,
      updatedCart: null,
    };
  }

  const claim = await acquireOrAwaitOrderIdempotencyClaim({
    userId: input.userId,
    key: normalizedKey,
    requestHash,
  });

  if (!claim.acquired) {
    return {
      order: claim.existingOrder,
      idempotentReplay: true,
      updatedCart: null,
    };
  }

  let createdOrder: any;
  try {
    createdOrder = await executeCreateOrderWithInventoryCore(
      input,
      options,
      normalizedKey,
      requestHash
    );
    await OrderIdempotency.updateOne(
      { _id: `${input.userId}::${normalizedKey}`, status: 'in_progress' },
      { $set: { status: 'completed', orderId: String(createdOrder._id) } }
    );
  } catch (err) {
    const fallbackExisting = await Order.findOne({
      customer: input.userId,
      idempotencyKey: normalizedKey,
    });
    if (fallbackExisting) {
      await OrderIdempotency.updateOne(
        { _id: `${input.userId}::${normalizedKey}`, status: 'in_progress' },
        { $set: { status: 'completed', orderId: String(fallbackExisting._id) } }
      ).catch(() => undefined);

      if (
        fallbackExisting.idempotencyRequestHash &&
        fallbackExisting.idempotencyRequestHash !== requestHash
      ) {
        throw new OrderError(
          409,
          'This checkout idempotency key cannot be reused for different order details.',
          'IDEMPOTENCY_KEY_REUSE_CONFLICT'
        );
      }
      return {
        order: fallbackExisting,
        idempotentReplay: true,
        updatedCart: null,
      };
    }

    await OrderIdempotency.deleteOne({
      _id: `${input.userId}::${normalizedKey}`,
      status: 'in_progress',
    }).catch(() => undefined);
    throw err;
  }

  let updatedCart: Record<string, any> | null = null;
  if (createdOrder && (input.fromCart === true || input.clearPurchasedFromCart === true)) {
    try {
      updatedCart = await removePurchasedItemsFromCustomerCart(input.userId, createdOrder);
    } catch (clearCartErr) {
      console.warn('[Cart Clear Warning] Order created, failed selective DB cart update:', clearCartErr);
    }
  }

  return {
    order: createdOrder,
    idempotentReplay: false,
    updatedCart,
  };
}

export async function createOrderWithInventory(
  input: CreateOrderInput,
  options: CreateOrderOptions = {}
) {
  const outcome = await createOrderWithConfirmationResult(input, options);
  return outcome.order;
}
