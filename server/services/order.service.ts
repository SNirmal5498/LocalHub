import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import {
  Cart,
  Notification,
  Order,
  Product,
  supportsMongoTransactions,
} from '../db/db.js';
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
  rawBody?: Record<string, any>;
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
    resolvedDeliveryAddress,
    verifiedItems: pricingLines,
    untrackedNonVariantProductIds,
    deliveryEvaluation,
    offerEvaluation,
    pricing,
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
    resolvedPaymentMethod = deliveryType === 'pickup' ? 'pay_at_store' : 'cod';
  } else if (typeof input.paymentMethod !== 'string') {
    throw new OrderError(400, 'Invalid paymentMethod.');
  } else {
    resolvedPaymentMethod = input.paymentMethod.trim();
  }

  if (resolvedPaymentMethod !== 'cod' && resolvedPaymentMethod !== 'pay_at_store') {
    throw new OrderError(
      400,
      `Unsupported payment method "${resolvedPaymentMethod}". Only offline methods (cod, pay_at_store) are currently supported.`
    );
  }

  if (deliveryType === 'pickup' && resolvedPaymentMethod !== 'pay_at_store') {
    throw new OrderError(400, 'Pickup orders must use "pay_at_store" payment method.');
  }

  if (deliveryType === 'delivery' && resolvedPaymentMethod !== 'cod') {
    throw new OrderError(400, 'Delivery orders must use "cod" payment method.');
  }

  const commissionRule = await resolveCommissionAndPayoutConfig(business as any);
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
    statusHistory: [
      {
        previousStatus: null,
        newStatus: 'Pending',
        actor: input.userId,
        actorRole: 'customer',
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
export async function createOrderWithInventory(
  input: CreateOrderInput,
  options: CreateOrderOptions = {}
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
        message: `${input.userName} placed an order for ${formatCurrency(createdOrder.totalAmount)} (${deliveryMode}).`,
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

  if (createdOrder && input.fromCart === true) {
    try {
      await Cart.findOneAndUpdate(
        { customer: input.userId },
        {
          $set: {
            businessId: null,
            businessName: null,
            couponCode: null,
            items: [],
          },
          $inc: { __v: 1 },
        }
      );
    } catch (clearCartErr) {
      console.warn('[Cart Clear Warning] Order created, failed clearing DB cart:', clearCartErr);
    }
  }

  return createdOrder;
}
