import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import {
  Business,
  Notification,
  Offer,
  Order,
  Product,
  supportsMongoTransactions,
} from '../db/db.js';
import { formatCurrency } from '../utils/currency.js';
import { formatVariantLabel } from '../utils/variantValidation.js';

export class OrderError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'OrderError';
    this.statusCode = statusCode;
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
  deliveryAddress?: {
    street?: unknown;
    city?: unknown;
    state?: unknown;
    postalCode?: unknown;
  } | null;
  phone: unknown;
  notes?: unknown;
  paymentMethod?: unknown;
  couponCode?: unknown;
}

export interface CreateOrderOptions {
  /** Optional persistence override used to test failure recovery after stock reservation. */
  persistOrder?: (orderPayload: Record<string, any>, session?: ClientSession) => Promise<any>;
}

export const MAX_ITEM_QUANTITY = 100;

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

/**
 * Strictly validates that a quantity is a positive safe integer number within allowed limits.
 * Does not coerce strings or invalid values.
 */
function validateItemQuantity(rawQuantity: unknown, itemLabel: string): number {
  if (rawQuantity === undefined || rawQuantity === null) {
    throw new OrderError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity is required and must be a positive integer.`
    );
  }

  if (typeof rawQuantity !== 'number' || !Number.isFinite(rawQuantity)) {
    throw new OrderError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity must be a valid finite number.`
    );
  }

  if (!Number.isInteger(rawQuantity)) {
    throw new OrderError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity must be a whole integer.`
    );
  }

  if (rawQuantity <= 0) {
    throw new OrderError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity must be greater than zero.`
    );
  }

  if (rawQuantity > MAX_ITEM_QUANTITY) {
    throw new OrderError(
      400,
      `Invalid quantity for "${itemLabel}". Maximum allowed quantity per product is ${MAX_ITEM_QUANTITY}.`
    );
  }

  return rawQuantity;
}

/**
 * Validates raw order item entries and merges duplicate (productId, variantId) lines by summing quantities.
 */
function normalizeAndAggregateItems(rawItems: unknown): NormalizedOrderItem[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new OrderError(400, 'Valid businessId and non-empty items array are required.');
  }

  const aggregated = new Map<string, { productId: string; variantId: string | null; quantity: number }>();

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new OrderError(400, 'Each order item must be a valid object.');
    }

    const item = entry as OrderItemInput;
    if (
      typeof item.productId === 'string' &&
      typeof item.product === 'string' &&
      item.productId.trim() &&
      item.product.trim() &&
      item.productId.trim() !== item.product.trim()
    ) {
      throw new OrderError(400, 'Conflicting productId and product fields in order item.');
    }

    const rawId = item.productId ?? item.product;
    if (typeof rawId !== 'string' || !rawId.trim()) {
      throw new OrderError(400, 'Each order item must include a valid productId.');
    }

    const productId = rawId.trim();
    const label = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : productId;

    let variantId: string | null = null;
    if (item.variantId !== undefined && item.variantId !== null && item.variantId !== '') {
      if (typeof item.variantId !== 'string') {
        throw new OrderError(400, `Invalid variantId for "${label}".`);
      }
      variantId = item.variantId.trim() || null;
    }

    const qty = validateItemQuantity(item.quantity, label);
    const aggKey = variantId ? `${productId}::${variantId}` : productId;

    const currentEntry = aggregated.get(aggKey);
    const combined = (currentEntry?.quantity || 0) + qty;
    if (!Number.isSafeInteger(combined) || combined > MAX_ITEM_QUANTITY) {
      throw new OrderError(
        400,
        `Combined quantity for "${label}" exceeds the maximum allowed limit of ${MAX_ITEM_QUANTITY} per order.`
      );
    }
    aggregated.set(aggKey, { productId, variantId, quantity: combined });
  }

  return Array.from(aggregated.values());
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
        { _id: prodId },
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

  if (!current) {
    return new OrderError(400, `Product "${productId}" no longer exists.`);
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
  normalizedItems: NormalizedOrderItem[],
  session?: ClientSession
) {
  const businessId = String(input.businessId).trim();
  const businessQuery = Business.findById(businessId);
  const business = session ? await businessQuery.session(session) : await businessQuery;

  if (!business) {
    throw new OrderError(404, 'Business not found.');
  }
  if (business.status !== 'active') {
    throw new OrderError(400, 'This business is currently inactive or unavailable.');
  }

  const deliveryType = input.deliveryType === undefined ? 'pickup' : input.deliveryType;
  if (deliveryType !== 'pickup' && deliveryType !== 'delivery') {
    throw new OrderError(400, 'Invalid deliveryType. Must be "pickup" or "delivery".');
  }

  const pickupSupported = business.pickupAvailable === true;
  const deliverySupported = business.deliveryAvailable === true;

  if (!pickupSupported && !deliverySupported) {
    throw new OrderError(
      400,
      `${business.name} currently has no fulfillment methods (pickup or delivery) available.`
    );
  }

  if (deliveryType === 'pickup') {
    if (!pickupSupported) {
      throw new OrderError(400, `In-store pickup is not available for ${business.name}.`);
    }
    if (typeof business.address !== 'string' || !business.address.trim()) {
      throw new OrderError(400, `Pickup location is currently unavailable for ${business.name}.`);
    }
  }

  if (deliveryType === 'delivery') {
    if (!deliverySupported) {
      throw new OrderError(400, `Local delivery is not available for ${business.name}.`);
    }
    if (
      !input.deliveryAddress ||
      typeof input.deliveryAddress !== 'object' ||
      Array.isArray(input.deliveryAddress) ||
      typeof input.deliveryAddress.street !== 'string' ||
      !input.deliveryAddress.street.trim()
    ) {
      throw new OrderError(400, 'Delivery address is required for delivery orders.');
    }
  }

  const productIds = Array.from(new Set(normalizedItems.map(i => i.productId)));
  const productsQuery = Product.find({ _id: { $in: productIds } });
  const products = session ? await productsQuery.session(session) : await productsQuery;
  const productMap = new Map(products.map(p => [String(p._id), p]));

  let subtotal = 0;
  const verifiedItems: Array<{
    product: string;
    variantId: string | null;
    variantName: string;
    variantOptions: Record<string, string> | null;
    variantSku: string;
    name: string;
    price: number;
    quantity: number;
    image: string;
  }> = [];

  for (const item of normalizedItems) {
    const prod = productMap.get(item.productId);
    if (!prod) {
      throw new OrderError(400, `Product "${item.productId}" does not exist.`);
    }
    if (typeof prod.business !== 'string' || !prod.business.trim()) {
      throw new OrderError(400, `Product "${prod.name}" does not have a valid business association.`);
    }
    if (prod.business.trim() !== String(business._id)) {
      throw new OrderError(400, `Product "${prod.name}" does not belong to the selected business.`);
    }
    if (!prod.isAvailable) {
      throw new OrderError(400, `Item "${prod.name}" is currently unavailable.`);
    }

    const prodHasVariants = Boolean(
      prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0
    );

    if (prodHasVariants) {
      if (!item.variantId) {
        throw new OrderError(
          400,
          `Please select a valid variant for "${prod.name}" before ordering.`
        );
      }

      const matchedVariant = prod.variants.find((v: any) => String(v._id) === item.variantId);
      if (!matchedVariant) {
        throw new OrderError(400, `Selected variant for "${prod.name}" no longer exists.`);
      }
      if (matchedVariant.isActive === false) {
        throw new OrderError(
          400,
          `Selected variant "${matchedVariant.name}" for "${prod.name}" is currently unavailable.`
        );
      }

      const availableStock =
        typeof matchedVariant.stock === 'number' && Number.isFinite(matchedVariant.stock)
          ? matchedVariant.stock
          : 0;
      if (availableStock < item.quantity) {
        throw new OrderError(
          400,
          `Insufficient stock for "${prod.name}" (${matchedVariant.name}). Only ${Math.max(0, availableStock)} remaining.`
        );
      }

      const rawPrice =
        matchedVariant.discountPrice !== null && matchedVariant.discountPrice !== undefined
          ? matchedVariant.discountPrice
          : matchedVariant.price;
      if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice < 0) {
        throw new OrderError(400, `Invalid pricing configured for "${prod.name}" (${matchedVariant.name}).`);
      }

      const itemPrice = Number(rawPrice.toFixed(2));
      subtotal += itemPrice * item.quantity;

      verifiedItems.push({
        product: String(prod._id),
        variantId: String(matchedVariant._id),
        variantName: formatVariantLabel(matchedVariant.options || {}, matchedVariant.name),
        variantOptions:
          matchedVariant.options && typeof matchedVariant.options === 'object'
            ? { ...matchedVariant.options }
            : null,
        variantSku: matchedVariant.sku || '',
        name: prod.name,
        price: itemPrice,
        quantity: item.quantity,
        image:
          (Array.isArray(matchedVariant.images) && matchedVariant.images[0]) ||
          prod.images?.[0] ||
          '',
      });
    } else {
      if (item.variantId) {
        throw new OrderError(
          400,
          `Selected variant "${item.variantId}" does not belong to "${prod.name}".`
        );
      }

      const availableStock =
        typeof prod.stock === 'number' && Number.isFinite(prod.stock) ? prod.stock : 0;
      if (availableStock < item.quantity) {
        throw new OrderError(
          400,
          `Insufficient stock for "${prod.name}". Only ${Math.max(0, availableStock)} remaining.`
        );
      }

      const rawPrice =
        prod.discountPrice !== null && prod.discountPrice !== undefined ? prod.discountPrice : prod.price;
      if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice < 0) {
        throw new OrderError(400, `Invalid pricing configured for "${prod.name}".`);
      }

      const itemPrice = Number(rawPrice.toFixed(2));
      subtotal += itemPrice * item.quantity;

      verifiedItems.push({
        product: String(prod._id),
        variantId: null,
        variantName: '',
        variantOptions: null,
        variantSku: '',
        name: prod.name,
        price: itemPrice,
        quantity: item.quantity,
        image: prod.images?.[0] || '',
      });
    }
  }

  if (business.minOrderAmount && subtotal < business.minOrderAmount) {
    throw new OrderError(
      400,
      `Minimum order amount for ${business.name} is ${formatCurrency(business.minOrderAmount)}. Current subtotal: ${formatCurrency(subtotal)}`
    );
  }

  let discount = 0;
  let appliedCoupon = '';
  if (typeof input.couponCode === 'string' && input.couponCode.trim()) {
    const offerQuery = Offer.findOne({
      business: business._id,
      couponCode: input.couponCode.trim().toUpperCase(),
      isActive: true,
    });
    const offer = session ? await offerQuery.session(session) : await offerQuery;

    if (offer) {
      const now = new Date();
      const afterStart = !offer.startDate || new Date(offer.startDate) <= now;
      const beforeEnd = !offer.endDate || new Date(offer.endDate) >= now;
      const meetsMin = !offer.minimumOrder || subtotal >= offer.minimumOrder;

      if (afterStart && beforeEnd && meetsMin) {
        appliedCoupon = offer.couponCode || '';
        if (offer.discountType === 'percentage') {
          discount = (subtotal * Number(offer.discountValue)) / 100;
          if (offer.maximumDiscount && discount > offer.maximumDiscount) {
            discount = Number(offer.maximumDiscount);
          }
        } else {
          discount = Math.min(Number(offer.discountValue), subtotal);
        }
      }
    }
  }

  const normalizedSubtotal = Number(subtotal.toFixed(2));
  const normalizedDiscount = Number(Math.max(0, Math.min(discount, normalizedSubtotal)).toFixed(2));
  // Delivery charge is strictly determined on the backend (currently free local fulfillment);
  // any client-supplied deliveryFee/deliveryCharge is ignored.
  const totalAmount = Math.max(0, Number((normalizedSubtotal - normalizedDiscount).toFixed(2)));
  const phone = String(input.phone).trim();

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

  const orderPayload: Record<string, any> = {
    orderNumber: generateOrderNumber(),
    customer: input.userId,
    customerName: input.userName,
    business: String(business._id),
    businessName: business.name,
    items: verifiedItems,
    subtotal: normalizedSubtotal,
    discount: normalizedDiscount,
    couponCode: appliedCoupon || null,
    totalAmount,
    deliveryType,
    deliveryAddress:
      deliveryType === 'delivery' && input.deliveryAddress
        ? {
            street: String(input.deliveryAddress.street || '').trim(),
            city: String(input.deliveryAddress.city || '').trim(),
            state: String(input.deliveryAddress.state || '').trim(),
            postalCode: String(input.deliveryAddress.postalCode || '').trim(),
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

  return { business, orderPayload };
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
  if (typeof input.businessId !== 'string' || !input.businessId.trim()) {
    throw new OrderError(400, 'Valid businessId and non-empty items array are required.');
  }

  const normalizedItems = normalizeAndAggregateItems(input.items);

  if (typeof input.phone !== 'string' || !input.phone.trim()) {
    throw new OrderError(400, 'Contact phone number is required for fulfillment.');
  }

  const deliveryType = input.deliveryType === undefined ? 'pickup' : input.deliveryType;
  if (deliveryType !== 'pickup' && deliveryType !== 'delivery') {
    throw new OrderError(400, 'Invalid deliveryType. Must be "pickup" or "delivery".');
  }

  const persistOrder = options.persistOrder || defaultPersistOrder;
  // Sort deterministically by (productId, variantId) to prevent multi-item lock ordering issues
  const reservationOrder = [...normalizedItems].sort((a, b) =>
    `${a.productId}::${a.variantId || ''}`.localeCompare(`${b.productId}::${b.variantId || ''}`)
  );

  const useTransactions = await supportsMongoTransactions();
  let createdOrder: any;
  let businessOwnerId: string | null = null;
  let deliveryMode = deliveryType;

  if (useTransactions) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const { business, orderPayload } = await validateAndPrepareOrder(
          input,
          normalizedItems,
          session
        );
        businessOwnerId = String(business.owner);
        deliveryMode = orderPayload.deliveryType;

        for (const item of reservationOrder) {
          const updated = item.variantId
            ? await Product.findOneAndUpdate(
                {
                  _id: item.productId,
                  business: business._id,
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
            : await Product.findOneAndUpdate(
                {
                  _id: item.productId,
                  business: business._id,
                  isAvailable: true,
                  hasVariants: { $ne: true },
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
        }

        createdOrder = await persistOrder(orderPayload, session);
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
    const { business, orderPayload } = await validateAndPrepareOrder(input, normalizedItems);
    businessOwnerId = String(business.owner);
    deliveryMode = orderPayload.deliveryType;

    const reservedItems: ReservedStockItem[] = [];

    for (const item of reservationOrder) {
      const updated = item.variantId
        ? await Product.findOneAndUpdate(
            {
              _id: item.productId,
              business: business._id,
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
        : await Product.findOneAndUpdate(
            {
              _id: item.productId,
              business: business._id,
              isAvailable: true,
              hasVariants: { $ne: true },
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

      reservedItems.push({
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
      });
    }

    try {
      createdOrder = await persistOrder(orderPayload);
    } catch (err: any) {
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
    } catch (notifyErr) {
      console.warn('[Order Notification Warning] Order created, but failed to notify business owner:', notifyErr);
    }
  }

  return createdOrder;
}
