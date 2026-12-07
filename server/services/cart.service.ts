import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import {
  AuditLog,
  Business,
  Cart,
  Category,
  Order,
  OrderIdempotency,
  Product,
  supportsMongoTransactions,
} from '../db/db.js';
import { isProductInInactiveCategory } from './productQuery.js';
import { ICartItem } from '../models/Cart.js';
import { fromPaise } from '../utils/currency.js';
import { formatVariantLabel } from '../utils/variantValidation.js';
import {
  MAX_ITEM_QUANTITY,
  PricingError,
  resolveProductOrVariantPricePaise,
  validateCartStateAgainstDb,
  validateStrictQuantity,
} from './pricing.service.js';

export class CartError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'CART_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'CartError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const CROSS_MERCHANT_CONFLICT_MESSAGE =
  'You already have items from another store in your cart. To add products from this store, your current cart must be cleared.';

function buildCartItemKey(productId: string, variantId?: string | null): string {
  return variantId ? `${productId}::${variantId}` : productId;
}

function parseVariantIdInput(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    throw new CartError(400, `Invalid variantId for "${label}".`, 'INVALID_VARIANT_ID');
  }
  return raw.trim() || null;
}

async function logCrossMerchantTamperAttempt(params: {
  userId: string;
  productId: string;
  submittedBusinessId: unknown;
  actualBusinessId: string;
  route: string;
}) {
  console.warn('[SECURITY Cross-Merchant Cart Spoof Attempt]', {
    route: params.route,
    userId: params.userId,
    productId: params.productId,
    submittedBusinessId: params.submittedBusinessId,
    actualBusinessId: params.actualBusinessId,
  });
  try {
    await AuditLog.create({
      actor: params.userId,
      actorRole: 'customer',
      action: 'security.cart_merchant_spoof_attempt',
      targetType: 'business',
      targetId: params.actualBusinessId,
      details: {
        route: params.route,
        productId: params.productId,
        submittedBusinessId: params.submittedBusinessId,
        actualBusinessId: params.actualBusinessId,
      },
    });
  } catch {
    // Non-blocking audit trail
  }
}

function consolidateCartItems(rawItems: ICartItem[]): ICartItem[] {
  const byKey = new Map<string, ICartItem>();
  for (const raw of rawItems) {
    const pid = String(raw.productId || '').trim();
    if (!pid) continue;
    const vid = raw.variantId ? String(raw.variantId).trim() : null;
    const key = buildCartItemKey(pid, vid);
    const qty = Number(raw.quantity || 0);
    if (!Number.isInteger(qty) || qty <= 0) continue;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        ...existing,
        quantity: Math.min(MAX_ITEM_QUANTITY, existing.quantity + qty),
      });
    } else {
      byKey.set(key, {
        ...raw,
        productId: pid,
        variantId: vid,
        quantity: Math.min(MAX_ITEM_QUANTITY, qty),
      });
    }
  }
  return Array.from(byKey.values());
}

function formatInsufficientStockMessage(params: {
  productName: string;
  variantName?: string;
  availableStock: number;
  existingQuantity?: number;
}): string {
  const safeAvailable = Math.max(0, params.availableStock);
  const label = params.variantName
    ? `"${params.productName}" (${params.variantName})`
    : `"${params.productName}"`;
  if (safeAvailable <= 0) {
    return `${label} is currently out of stock (0 available).`;
  }
  if (params.existingQuantity && params.existingQuantity > 0) {
    return `Only ${safeAvailable} unit(s) available in stock for ${label} (you already have ${params.existingQuantity} in your cart).`;
  }
  return `Only ${safeAvailable} unit(s) available in stock for ${label}.`;
}

async function resolveAuthoritativeCartItemTarget(params: {
  productId: unknown;
  variantId?: unknown;
  quantity: unknown;
  clientBusinessId?: unknown;
  userId: string;
  route: string;
  session?: ClientSession;
}) {
  if (typeof params.productId !== 'string' || !params.productId.trim()) {
    throw new CartError(400, 'A valid productId is required.', 'INVALID_PRODUCT_ID');
  }
  const productId = params.productId.trim();
  const variantId = parseVariantIdInput(params.variantId, productId);
  let quantity: number;
  try {
    quantity = validateStrictQuantity(params.quantity, productId);
  } catch (err: any) {
    if (err instanceof PricingError) {
      throw new CartError(err.statusCode, err.message, err.code, err.details);
    }
    throw err;
  }

  const prodQ = Product.findById(productId);
  const catQ = Category.find({ isActive: false }).select('_id name slug');
  const [prod, inactiveCategories] = await Promise.all([
    params.session ? prodQ.session(params.session) : prodQ,
    params.session ? catQ.session(params.session).lean() : catQ.lean(),
  ]);
  if (!prod || prod.isDeleted) {
    throw new CartError(404, 'Product not found or no longer available.', 'PRODUCT_NOT_FOUND');
  }
  if (!prod.isAvailable || prod.moderationStatus === 'hidden') {
    throw new CartError(400, `Item "${prod.name}" is currently unavailable.`, 'PRODUCT_UNAVAILABLE');
  }
  if (isProductInInactiveCategory(prod, inactiveCategories)) {
    throw new CartError(
      400,
      `Category "${prod.category}" for "${prod.name}" is currently inactive and cannot be added to cart.`,
      'CATEGORY_INACTIVE'
    );
  }

  const actualBusinessId =
    typeof prod.business === 'string' ? prod.business.trim() : '';
  if (!actualBusinessId) {
    throw new CartError(
      400,
      `Product "${prod.name}" does not have a valid store association.`,
      'INVALID_PRODUCT_BUSINESS'
    );
  }

  // Never allow client-supplied businessId to override or bypass product's true DB store ownership
  if (
    params.clientBusinessId !== undefined &&
    params.clientBusinessId !== null &&
    params.clientBusinessId !== '' &&
    String(params.clientBusinessId).trim() !== actualBusinessId
  ) {
    await logCrossMerchantTamperAttempt({
      userId: params.userId,
      productId,
      submittedBusinessId: params.clientBusinessId,
      actualBusinessId,
      route: params.route,
    });
    throw new CartError(
      400,
      `Product "${prod.name}" does not belong to the submitted store. Store ownership is strictly verified by the server.`,
      'CROSS_MERCHANT_SPOOF'
    );
  }

  const bizQ = Business.findById(actualBusinessId);
  const business = params.session ? await bizQ.session(params.session) : await bizQ;
  if (!business || business.isDeleted) {
    throw new CartError(404, 'Storefront for this product was not found.', 'STOREFRONT_NOT_FOUND');
  }
  if (business.status !== 'active') {
    throw new CartError(
      400,
      `"${business.name}" is currently inactive or suspended and cannot accept cart items.`,
      'STOREFRONT_INACTIVE'
    );
  }

  let resolvedPrice: ReturnType<typeof resolveProductOrVariantPricePaise>;
  try {
    resolvedPrice = resolveProductOrVariantPricePaise(prod, variantId);
  } catch (err: any) {
    if (err instanceof PricingError) {
      throw new CartError(err.statusCode, err.message, err.code);
    }
    throw err;
  }

  return {
    productId: String(prod._id),
    product: prod,
    variantId: resolvedPrice.matchedVariant ? String(resolvedPrice.matchedVariant._id) : null,
    matchedVariant: resolvedPrice.matchedVariant,
    quantity,
    actualBusinessId: String(business._id),
    business,
    unitPrice: fromPaise(resolvedPrice.unitPricePaise),
    availableStock: resolvedPrice.availableStock,
    trackInventory: resolvedPrice.trackInventory,
  };
}

/**
 * Inspects persisted cart items against live MongoDB Product & Business records to detect
 * true single-merchant association, legacy multi-merchant inconsistencies, or deleted/unavailable items.
 */
async function inspectPersistedCartMerchantConsistency(
  rawItems: ICartItem[],
  session?: ClientSession
) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return {
      storeIds: [] as string[],
      hasMultiMerchantConflict: false,
      conflictingStores: [] as Array<Record<string, any>>,
      orphanedItems: [] as ICartItem[],
      productMap: new Map<string, any>(),
      businessMap: new Map<string, any>(),
    };
  }

  const productIds = Array.from(
    new Set(rawItems.map(i => String(i.productId || '').trim()).filter(Boolean))
  );
  const prodQ = Product.find({ _id: { $in: productIds } }).lean();
  const prods = session ? await prodQ.session(session) : await prodQ;
  const productMap = new Map(prods.map(p => [String(p._id), p]));

  const bizIds = Array.from(
    new Set(
      prods
        .map(p => String(p.business || '').trim())
        .concat(rawItems.map(i => String(i.businessId || '').trim()))
        .filter(Boolean)
    )
  );
  const bizQ = Business.find({ _id: { $in: bizIds } }).lean();
  const businesses = session ? await bizQ.session(session) : await bizQ;
  const businessMap = new Map(businesses.map(b => [String(b._id), b]));

  const storeBuckets = new Map<string, ICartItem[]>();
  const orphanedItems: ICartItem[] = [];

  for (const item of rawItems) {
    const pid = String(item.productId || '').trim();
    const prod = productMap.get(pid);
    const dbBizId = prod ? String(prod.business || '').trim() : String(item.businessId || '').trim();

    if (!prod && !dbBizId) {
      orphanedItems.push(item);
      continue;
    }
    if (!dbBizId) {
      orphanedItems.push(item);
      continue;
    }
    const bucket = storeBuckets.get(dbBizId) || [];
    bucket.push(item);
    storeBuckets.set(dbBizId, bucket);
  }

  const storeIds = Array.from(storeBuckets.keys());
  const hasMultiMerchantConflict = storeIds.length > 1;

  const conflictingStores = storeIds.map(sid => {
    const biz = businessMap.get(sid);
    const bucketItems = storeBuckets.get(sid) || [];
    return {
      businessId: sid,
      businessName: biz?.name || 'Local Store',
      businessStatus: biz?.status || 'unknown',
      isActive: Boolean(biz && !biz.isDeleted && biz.status === 'active'),
      itemCount: bucketItems.reduce((sum, i) => sum + Number(i.quantity || 0), 0),
      items: bucketItems.map(i => {
        const prod = productMap.get(String(i.productId));
        return {
          productId: String(i.productId),
          variantId: i.variantId || null,
          quantity: i.quantity,
          name: prod?.name || 'Product unavailable',
          image: prod?.images?.[0] || '',
        };
      }),
    };
  });

  return {
    storeIds,
    hasMultiMerchantConflict,
    conflictingStores,
    orphanedItems,
    productMap,
    businessMap,
  };
}

/**
 * Serializes a persisted cart for frontend/API responses with full DB revalidation,
 * clean single-merchant status, or structured recoverable conflict state.
 */
async function buildSerializedCartResponse(cartDoc: any | null, userId: string) {
  const rawItems: ICartItem[] = Array.isArray(cartDoc?.items) ? cartDoc.items : [];

  if (rawItems.length === 0) {
    if (cartDoc && (cartDoc.businessId || cartDoc.businessName || cartDoc.couponCode)) {
      await Cart.updateOne(
        { _id: cartDoc._id },
        { $set: { businessId: null, businessName: null, couponCode: null } }
      );
    }
    return {
      businessId: null,
      businessName: null,
      businessStatus: null,
      businessActive: true,
      oneMerchantRuleMessage: 'One merchant per checkout: your cart holds items from one store at a time.',
      couponCode: null,
      appliedOfferTitle: null,
      items: [],
      itemCount: 0,
      subtotal: 0,
      discount: 0,
      taxAmount: 0,
      taxConfigured: false,
      totalBeforeDelivery: 0,
      hasPriceChanges: false,
      priceChanges: [],
      hasUnavailableItems: false,
      unavailableItems: [],
      hasMultiMerchantConflict: false,
      conflictingStores: [],
      hasSuspendedMerchant: false,
      couponRemovedReason: null,
    };
  }

  const inspection = await inspectPersistedCartMerchantConsistency(rawItems);

  // Never silently delete items from a legacy multi-merchant cart; return structured conflict recovery info
  if (inspection.hasMultiMerchantConflict) {
    return {
      businessId: null,
      businessName: null,
      businessStatus: null,
      businessActive: false,
      oneMerchantRuleMessage:
        'Your cart contains items from multiple stores. Please choose one store to keep or clear your cart before checking out.',
      couponCode: null,
      appliedOfferTitle: null,
      items: rawItems.map(i => {
        const prod = inspection.productMap.get(String(i.productId));
        const actualBizId = prod ? String(prod.business || '') : i.businessId || null;
        const biz = actualBizId ? inspection.businessMap.get(actualBizId) : null;
        return {
          key: buildCartItemKey(String(i.productId), i.variantId),
          productId: String(i.productId),
          variantId: i.variantId || null,
          businessId: actualBizId,
          businessName: biz?.name || 'Store',
          quantity: i.quantity,
          name: prod?.name || 'Product unavailable',
          unitPrice: i.addedUnitPrice ?? prod?.discountPrice ?? prod?.price ?? 0,
          productSnapshot: prod || null,
          variantSnapshot:
            prod && i.variantId && Array.isArray(prod.variants)
              ? prod.variants.find((v: any) => String(v._id) === String(i.variantId)) || null
              : null,
        };
      }),
      itemCount: rawItems.reduce((sum, i) => sum + Number(i.quantity || 0), 0),
      subtotal: 0,
      discount: 0,
      taxAmount: 0,
      taxConfigured: false,
      totalBeforeDelivery: 0,
      hasPriceChanges: false,
      priceChanges: [],
      hasUnavailableItems: false,
      unavailableItems: [],
      hasMultiMerchantConflict: true,
      conflictingStores: inspection.conflictingStores,
      hasSuspendedMerchant: inspection.conflictingStores.some(s => !s.isActive),
      couponRemovedReason: null,
    };
  }

  const trueBusinessId = inspection.storeIds[0] || null;
  if (!trueBusinessId) {
    // Only orphaned deleted products existed
    return {
      businessId: null,
      businessName: null,
      businessStatus: null,
      businessActive: false,
      oneMerchantRuleMessage: 'One merchant per checkout: your cart holds items from one store at a time.',
      couponCode: null,
      appliedOfferTitle: null,
      items: [],
      itemCount: 0,
      subtotal: 0,
      discount: 0,
      taxAmount: 0,
      taxConfigured: false,
      totalBeforeDelivery: 0,
      hasPriceChanges: false,
      priceChanges: [],
      hasUnavailableItems: inspection.orphanedItems.length > 0,
      unavailableItems: inspection.orphanedItems.map(o => ({
        key: buildCartItemKey(String(o.productId), o.variantId),
        productId: String(o.productId),
        variantId: o.variantId || null,
        reason: 'not_found',
        message: 'Product is no longer available.',
      })),
      hasMultiMerchantConflict: false,
      conflictingStores: [],
      hasSuspendedMerchant: false,
      couponRemovedReason: null,
    };
  }

  const business = inspection.businessMap.get(trueBusinessId);
  const businessActive = Boolean(business && !business.isDeleted && business.status === 'active');

  // Reconcile stale stored businessId metadata if items unanimously point to trueBusinessId
  if (
    cartDoc &&
    (cartDoc.businessId !== trueBusinessId ||
      (business?.name && cartDoc.businessName !== business.name))
  ) {
    await Cart.updateOne(
      { _id: cartDoc._id },
      {
        $set: {
          businessId: trueBusinessId,
          businessName: business?.name || cartDoc.businessName || 'Local Store',
        },
      }
    );
  }

  const validItemsPayload = rawItems
    .filter(i => !inspection.orphanedItems.includes(i))
    .map(i => ({
      productId: String(i.productId),
      variantId: i.variantId || null,
      quantity: i.quantity,
      ...(typeof i.addedUnitPrice === 'number' ? { expectedUnitPrice: i.addedUnitPrice } : {}),
    }));

  if (validItemsPayload.length === 0) {
    return buildSerializedCartResponse({ ...cartDoc, items: [] }, userId);
  }

  const revalidated = await validateCartStateAgainstDb({
    businessId: trueBusinessId,
    items: validItemsPayload,
    couponCode: cartDoc?.couponCode || null,
    userId,
  });

  if (cartDoc?.couponCode && revalidated.couponRemovedReason) {
    await Cart.updateOne({ _id: cartDoc._id }, { $set: { couponCode: null } });
  }

  const combinedUnavailable = [
    ...inspection.orphanedItems.map(o => ({
      key: buildCartItemKey(String(o.productId), o.variantId),
      productId: String(o.productId),
      variantId: o.variantId || null,
      reason: 'not_found',
      message: 'Product is no longer available.',
    })),
    ...revalidated.unavailableItems,
  ];

  const totalCount = revalidated.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  return {
    businessId: revalidated.businessId,
    businessName: revalidated.businessName,
    businessStatus: business?.status || 'unknown',
    businessActive,
    oneMerchantRuleMessage: `One merchant per checkout: currently ordering from ${revalidated.businessName}.`,
    couponCode: revalidated.couponCode,
    appliedOfferTitle: revalidated.appliedOfferTitle,
    items: revalidated.items,
    itemCount: totalCount,
    subtotal: revalidated.subtotal,
    discount: revalidated.discount,
    taxAmount: revalidated.taxAmount,
    taxConfigured: revalidated.taxConfigured,
    totalBeforeDelivery: revalidated.totalBeforeDelivery,
    hasPriceChanges: revalidated.hasPriceChanges,
    priceChanges: revalidated.priceChanges,
    hasUnavailableItems: combinedUnavailable.length > 0,
    unavailableItems: combinedUnavailable,
    hasMultiMerchantConflict: false,
    conflictingStores: [],
    hasSuspendedMerchant: !businessActive,
    couponRemovedReason: revalidated.couponRemovedReason,
  };
}

export async function getCustomerCart(userId: string) {
  const cartDoc = await Cart.findOne({ customer: userId }).lean();
  return buildSerializedCartResponse(cartDoc, userId);
}

/**
 * Adds a product/variant to the customer's persistent cart with strict one-merchant enforcement
 * and atomic concurrency protection against concurrent multi-merchant writes.
 */
export async function addItemToCustomerCart(params: {
  userId: string;
  productId: unknown;
  variantId?: unknown;
  quantity: unknown;
  clientBusinessId?: unknown;
  replaceCart?: unknown;
}) {
  const target = await resolveAuthoritativeCartItemTarget({
    productId: params.productId,
    variantId: params.variantId,
    quantity: params.quantity,
    clientBusinessId: params.clientBusinessId,
    userId: params.userId,
    route: 'POST /api/cart/items',
  });

  if (target.trackInventory && target.quantity > target.availableStock) {
    const safeAvailable = Math.max(0, target.availableStock);
    throw new CartError(
      400,
      formatInsufficientStockMessage({
        productName: target.product.name,
        variantName: target.matchedVariant?.name,
        availableStock: safeAvailable,
      }),
      safeAvailable <= 0 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK',
      {
        availableStock: safeAvailable,
        existingQuantity: 0,
        requestedQuantity: target.quantity,
        maxQuantity: MAX_ITEM_QUANTITY,
      }
    );
  }

  const replaceCart = params.replaceCart === true;

  if (replaceCart) {
    const newItem: ICartItem = {
      productId: target.productId,
      variantId: target.variantId,
      businessId: target.actualBusinessId,
      quantity: target.quantity,
      addedUnitPrice: target.unitPrice,
      addedAt: new Date(),
    };
    const updated = await Cart.findOneAndUpdate(
      { customer: params.userId },
      {
        $setOnInsert: {
          _id: new mongoose.Types.ObjectId().toString(),
          customer: params.userId,
        },
        $set: {
          businessId: target.actualBusinessId,
          businessName: target.business.name,
          couponCode: null,
          items: [newItem],
        },
        $inc: { __v: 1 },
      },
      { upsert: true, returnDocument: 'after' }
    ).lean();

    return {
      switchedStore: true,
      cart: await buildSerializedCartResponse(updated, params.userId),
    };
  }

  // Ensure cart doc exists before atomic optimistic-concurrency update
  try {
    await Cart.updateOne(
      { customer: params.userId },
      {
        $setOnInsert: {
          _id: new mongoose.Types.ObjectId().toString(),
          customer: params.userId,
          businessId: null,
          businessName: null,
          couponCode: null,
          items: [],
        },
      },
      { upsert: true }
    );
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
  }

  // Retry loop on concurrent same-store optimistic-version conflicts;
  // immediately rejects (409) if a concurrent call claimed the cart for another store!
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const existingCart: any = await Cart.findOne({ customer: params.userId }).lean();
    const existingItems: ICartItem[] = Array.isArray(existingCart?.items)
      ? consolidateCartItems(existingCart.items)
      : [];

    if (existingItems.length > 0) {
      const consistency = await inspectPersistedCartMerchantConsistency(existingItems);
      if (consistency.hasMultiMerchantConflict) {
        throw new CartError(
          409,
          'Your saved cart contains items from multiple stores. Please resolve or clear your cart first.',
          'LEGACY_MULTI_MERCHANT_CART',
          { conflictingStores: consistency.conflictingStores }
        );
      }

      const activeBizId = consistency.storeIds[0] || existingCart.businessId || null;
      if (activeBizId && activeBizId !== target.actualBusinessId) {
        const activeBiz = consistency.businessMap.get(activeBizId);
        throw new CartError(
          409,
          CROSS_MERCHANT_CONFLICT_MESSAGE,
          'CROSS_MERCHANT_CART_CONFLICT',
          {
            currentBusiness: {
              businessId: activeBizId,
              businessName: activeBiz?.name || existingCart.businessName || 'Another Store',
              itemCount: existingItems.reduce((s, i) => s + Number(i.quantity || 0), 0),
            },
            requestedBusiness: {
              businessId: target.actualBusinessId,
              businessName: target.business.name,
              productId: target.productId,
              productName: target.product.name,
              variantId: target.variantId,
            },
          }
        );
      }
    }

    const existingIdx = existingItems.findIndex(
      i =>
        String(i.productId) === target.productId &&
        String(i.variantId || '') === String(target.variantId || '')
    );

    const existingQty = existingIdx >= 0 ? Number(existingItems[existingIdx].quantity || 0) : 0;
    const desiredTotalQty = existingQty + target.quantity;
    if (desiredTotalQty > MAX_ITEM_QUANTITY) {
      throw new CartError(
        400,
        `Quantity exceeds maximum limit of ${MAX_ITEM_QUANTITY} per item.`,
        'MAX_QUANTITY_EXCEEDED',
        {
          maxQuantity: MAX_ITEM_QUANTITY,
          existingQuantity: existingQty,
          requestedQuantity: target.quantity,
        }
      );
    }
    if (target.trackInventory && desiredTotalQty > target.availableStock) {
      const safeAvailable = Math.max(0, target.availableStock);
      throw new CartError(
        400,
        formatInsufficientStockMessage({
          productName: target.product.name,
          variantName: target.matchedVariant?.name,
          availableStock: safeAvailable,
          existingQuantity: existingQty,
        }),
        safeAvailable <= 0 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK',
        {
          availableStock: safeAvailable,
          existingQuantity: existingQty,
          requestedQuantity: target.quantity,
          combinedQuantity: desiredTotalQty,
          maxQuantity: MAX_ITEM_QUANTITY,
        }
      );
    }

    const nextItems: ICartItem[] = [...existingItems];
    if (existingIdx >= 0) {
      nextItems[existingIdx] = {
        ...nextItems[existingIdx],
        businessId: target.actualBusinessId,
        quantity: desiredTotalQty,
        addedUnitPrice: nextItems[existingIdx].addedUnitPrice ?? target.unitPrice,
      };
    } else {
      nextItems.push({
        productId: target.productId,
        variantId: target.variantId,
        businessId: target.actualBusinessId,
        quantity: target.quantity,
        addedUnitPrice: target.unitPrice,
        addedAt: new Date(),
      });
    }

    const currentVersion = Number(existingCart?.__v ?? 0);
    const atomicFilter =
      (Array.isArray(existingCart?.items) ? existingCart.items.length : 0) === 0
        ? {
            customer: params.userId,
            businessId: null,
            items: { $size: 0 },
            __v: currentVersion,
          }
        : {
            customer: params.userId,
            __v: currentVersion,
            $or: [{ businessId: target.actualBusinessId }, { businessId: null }],
          };

    const updated = await Cart.findOneAndUpdate(
      atomicFilter,
      {
        $set: {
          businessId: target.actualBusinessId,
          businessName: target.business.name,
          items: nextItems,
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after' }
    ).lean();

    if (updated) {
      return {
        switchedStore: false,
        cart: await buildSerializedCartResponse(updated, params.userId),
      };
    }
  }

  throw new CartError(
    409,
    'Your cart was concurrently modified by another tab or request. Please refresh and try again.',
    'CART_CONCURRENCY_CONFLICT'
  );
}

/**
 * Updates quantity of an existing cart item after re-verifying MongoDB ownership & consistency.
 * Removing down to 0 cleanly resets merchant association when the cart becomes empty.
 */
export async function updateCustomerCartItem(params: {
  userId: string;
  productId: unknown;
  variantId?: unknown;
  quantity: unknown;
  clientBusinessId?: unknown;
}) {
  if (typeof params.productId !== 'string' || !params.productId.trim()) {
    throw new CartError(400, 'A valid productId is required.', 'INVALID_PRODUCT_ID');
  }
  const productId = params.productId.trim();
  const variantId = parseVariantIdInput(params.variantId, productId);

  if (typeof params.quantity === 'number' && Number.isInteger(params.quantity) && params.quantity === 0) {
    return removeCustomerCartItem({ userId: params.userId, productId, variantId });
  }

  const target = await resolveAuthoritativeCartItemTarget({
    productId,
    variantId,
    quantity: params.quantity,
    clientBusinessId: params.clientBusinessId,
    userId: params.userId,
    route: 'PUT /api/cart/items',
  });

  if (target.trackInventory && target.quantity > target.availableStock) {
    const safeAvailable = Math.max(0, target.availableStock);
    throw new CartError(
      400,
      formatInsufficientStockMessage({
        productName: target.product.name,
        variantName: target.matchedVariant?.name,
        availableStock: safeAvailable,
      }),
      safeAvailable <= 0 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK',
      {
        availableStock: safeAvailable,
        requestedQuantity: target.quantity,
        maxQuantity: MAX_ITEM_QUANTITY,
      }
    );
  }

  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const existingCart: any = await Cart.findOne({ customer: params.userId }).lean();
    const existingItems: ICartItem[] = Array.isArray(existingCart?.items)
      ? consolidateCartItems(existingCart.items)
      : [];
    if (!existingCart || existingItems.length === 0) {
      throw new CartError(404, 'Cart item not found.', 'CART_ITEM_NOT_FOUND');
    }

    const consistency = await inspectPersistedCartMerchantConsistency(existingItems);
    if (consistency.hasMultiMerchantConflict) {
      throw new CartError(
        409,
        'Your cart contains items from multiple stores. Please select a single store before updating quantities.',
        'LEGACY_MULTI_MERCHANT_CART',
        { conflictingStores: consistency.conflictingStores }
      );
    }

    const existingStoreId = consistency.storeIds[0] || existingCart.businessId || null;
    if (existingStoreId && existingStoreId !== target.actualBusinessId) {
      throw new CartError(
        409,
        CROSS_MERCHANT_CONFLICT_MESSAGE,
        'CROSS_MERCHANT_CART_CONFLICT',
        {
          currentBusiness: {
            businessId: existingStoreId,
            businessName: existingCart.businessName || 'Current Store',
          },
          requestedBusiness: {
            businessId: target.actualBusinessId,
            businessName: target.business.name,
          },
        }
      );
    }

    const idx = existingItems.findIndex(
      i =>
        String(i.productId) === target.productId &&
        String(i.variantId || '') === String(target.variantId || '')
    );
    if (idx === -1) {
      throw new CartError(404, 'Item not found in cart.', 'CART_ITEM_NOT_FOUND');
    }

    const nextItems = [...existingItems];
    nextItems[idx] = {
      ...nextItems[idx],
      businessId: target.actualBusinessId,
      quantity: target.quantity,
      addedUnitPrice: nextItems[idx].addedUnitPrice ?? target.unitPrice,
    };

    const updated = await Cart.findOneAndUpdate(
      { customer: params.userId, __v: Number(existingCart.__v ?? 0) },
      {
        $set: {
          businessId: target.actualBusinessId,
          businessName: target.business.name,
          items: nextItems,
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after' }
    ).lean();

    if (updated) {
      return buildSerializedCartResponse(updated, params.userId);
    }
  }

  throw new CartError(409, 'Cart was modified concurrently. Please retry.', 'CART_CONCURRENCY_CONFLICT');
}

/**
 * Removes an item from cart. Resets businessId, businessName & couponCode to null when empty.
 */
export async function removeCustomerCartItem(params: {
  userId: string;
  productId: unknown;
  variantId?: unknown;
}) {
  if (typeof params.productId !== 'string' || !params.productId.trim()) {
    throw new CartError(400, 'A valid productId is required.', 'INVALID_PRODUCT_ID');
  }

  let productId = params.productId.trim();
  let variantId = parseVariantIdInput(params.variantId, productId);
  if (!variantId && productId.includes('::')) {
    const [p, v] = productId.split('::');
    productId = p.trim();
    variantId = v?.trim() || null;
  }

  const existingCart: any = await Cart.findOne({ customer: params.userId }).lean();
  if (!existingCart) {
    return buildSerializedCartResponse(null, params.userId);
  }

  const remaining = (existingCart.items || []).filter(
    (i: ICartItem) =>
      !(String(i.productId) === productId && String(i.variantId || '') === String(variantId || ''))
  );

  if (remaining.length === 0) {
    const cleared = await Cart.findOneAndUpdate(
      { _id: existingCart._id },
      {
        $set: {
          businessId: null,
          businessName: null,
          couponCode: null,
          items: [],
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after' }
    ).lean();
    return buildSerializedCartResponse(cleared, params.userId);
  }

  const updated = await Cart.findOneAndUpdate(
    { _id: existingCart._id, __v: Number(existingCart.__v ?? 0) },
    {
      $set: { items: remaining },
      $inc: { __v: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new CartError(409, 'Cart was concurrently modified. Please refresh.', 'CART_CONCURRENCY_CONFLICT');
  }

  return buildSerializedCartResponse(updated, params.userId);
}

export async function clearCustomerCart(userId: string) {
  const updated = await Cart.findOneAndUpdate(
    { customer: userId },
    {
      $setOnInsert: {
        _id: new mongoose.Types.ObjectId().toString(),
        customer: userId,
      },
      $set: {
        businessId: null,
        businessName: null,
        couponCode: null,
        items: [],
      },
      $inc: { __v: 1 },
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  return buildSerializedCartResponse(updated, userId);
}

export async function setCustomerCartCoupon(userId: string, couponCode: unknown) {
  const existing: any = await Cart.findOne({ customer: userId }).lean();
  if (!existing || !Array.isArray(existing.items) || existing.items.length === 0) {
    throw new CartError(400, 'Add items to your cart before applying a coupon.');
  }

  const cleanCode =
    typeof couponCode === 'string' && couponCode.trim()
      ? couponCode.trim().toUpperCase()
      : null;

  const updated = await Cart.findOneAndUpdate(
    { _id: existing._id },
    { $set: { couponCode: cleanCode }, $inc: { __v: 1 } },
    { returnDocument: 'after' }
  ).lean();

  return buildSerializedCartResponse(updated, userId);
}

/**
 * Resolves a legacy or inconsistent multi-merchant cart by keeping ONLY the user-chosen store's items
 * or explicitly clearing the cart.
 */
export async function resolveMultiMerchantCartConflict(params: {
  userId: string;
  keepBusinessId?: unknown;
  action?: unknown;
}) {
  if (params.action === 'clear' || params.keepBusinessId === 'clear') {
    return clearCustomerCart(params.userId);
  }

  if (typeof params.keepBusinessId !== 'string' || !params.keepBusinessId.trim()) {
    throw new CartError(400, 'keepBusinessId is required to resolve cart store conflict.');
  }
  const targetBizId = params.keepBusinessId.trim();

  const existingCart: any = await Cart.findOne({ customer: params.userId }).lean();
  if (!existingCart || !Array.isArray(existingCart.items) || existingCart.items.length === 0) {
    return clearCustomerCart(params.userId);
  }

  const inspection = await inspectPersistedCartMerchantConsistency(existingCart.items);
  if (!inspection.storeIds.includes(targetBizId)) {
    throw new CartError(404, 'Selected store was not found among your cart items.');
  }

  const targetBiz = inspection.businessMap.get(targetBizId);
  if (!targetBiz || targetBiz.isDeleted || targetBiz.status !== 'active') {
    throw new CartError(
      400,
      'Selected store is currently inactive or suspended. Please choose an active store or clear your cart.'
    );
  }

  const filteredItems = existingCart.items.filter((item: ICartItem) => {
    const prod = inspection.productMap.get(String(item.productId));
    return prod && String(prod.business || '').trim() === targetBizId;
  });

  if (filteredItems.length === 0) {
    return clearCustomerCart(params.userId);
  }

  const updated = await Cart.findOneAndUpdate(
    { _id: existingCart._id },
    {
      $set: {
        businessId: targetBizId,
        businessName: targetBiz.name,
        couponCode: null,
        items: filteredItems.map((i: ICartItem) => ({ ...i, businessId: targetBizId })),
      },
      $inc: { __v: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  return buildSerializedCartResponse(updated, params.userId);
}

/**
 * Safely merges anonymous localStorage guest items when a customer signs in.
 * Rejects/surfaces conflicts cleanly if guest items contain multiple stores or belong to a different store than DB cart.
 */
export async function mergeGuestCartOnLogin(params: {
  userId: string;
  items: unknown;
  couponCode?: unknown;
  replaceExisting?: unknown;
}) {
  if (!Array.isArray(params.items) || params.items.length === 0) {
    return getCustomerCart(params.userId);
  }

  const rawEntries: ICartItem[] = [];
  for (const raw of params.items) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as any;
    const productId = String(e.productId || '').trim();
    if (!productId) continue;
    const rawQty = Number(e.quantity);
    if (
      typeof e.quantity !== 'number' ||
      !Number.isFinite(rawQty) ||
      !Number.isInteger(rawQty) ||
      rawQty < 1 ||
      rawQty > MAX_ITEM_QUANTITY
    ) {
      throw new CartError(
        400,
        `Invalid quantity in guest cart for product "${productId}". Quantity must be a whole integer between 1 and ${MAX_ITEM_QUANTITY}.`,
        'INVALID_QUANTITY'
      );
    }
    rawEntries.push({
      productId,
      variantId: e.variantId ? String(e.variantId).trim() : null,
      quantity: rawQty,
      addedUnitPrice: typeof e.addedUnitPrice === 'number' ? e.addedUnitPrice : null,
      addedAt: new Date(),
    });
  }

  if (rawEntries.length === 0) {
    return getCustomerCart(params.userId);
  }

  const guestInspection = await inspectPersistedCartMerchantConsistency(rawEntries);
  if (guestInspection.hasMultiMerchantConflict) {
    throw new CartError(
      409,
      'Your local guest cart contains items from multiple stores. Please choose which store to keep.',
      'LEGACY_MULTI_MERCHANT_CART',
      { conflictingStores: guestInspection.conflictingStores }
    );
  }

  const guestBizId = guestInspection.storeIds[0] || null;
  if (!guestBizId) {
    return getCustomerCart(params.userId);
  }

  const guestBiz = guestInspection.businessMap.get(guestBizId);
  if (!guestBiz || guestBiz.isDeleted || guestBiz.status !== 'active') {
    return getCustomerCart(params.userId);
  }

  const existingCart: any = await Cart.findOne({ customer: params.userId }).lean();
  const existingItems: ICartItem[] = Array.isArray(existingCart?.items) ? existingCart.items : [];

  if (existingItems.length > 0 && params.replaceExisting !== true) {
    const dbInspection = await inspectPersistedCartMerchantConsistency(existingItems);
    const dbBizId = dbInspection.storeIds[0] || existingCart.businessId || null;
    if (dbBizId && dbBizId !== guestBizId) {
      throw new CartError(
        409,
        CROSS_MERCHANT_CONFLICT_MESSAGE,
        'CROSS_MERCHANT_CART_CONFLICT',
        {
          currentBusiness: {
            businessId: dbBizId,
            businessName: existingCart.businessName || 'Saved Cart Store',
            itemCount: existingItems.reduce((s, i) => s + Number(i.quantity || 0), 0),
          },
          requestedBusiness: {
            businessId: guestBizId,
            businessName: guestBiz.name,
            itemCount: rawEntries.reduce((s, i) => s + Number(i.quantity || 0), 0),
          },
        }
      );
    }
  }

  const mergedMap = new Map<string, ICartItem>();
  if (params.replaceExisting !== true) {
    for (const item of existingItems) {
      const k = buildCartItemKey(String(item.productId), item.variantId);
      mergedMap.set(k, { ...item, businessId: guestBizId });
    }
  }

  const inactiveCategories = await Category.find({ isActive: false }).select('_id name slug').lean();
  for (const g of rawEntries) {
    const prod = guestInspection.productMap.get(g.productId);
    if (
      !prod ||
      prod.isDeleted ||
      !prod.isAvailable ||
      prod.moderationStatus === 'hidden' ||
      isProductInInactiveCategory(prod, inactiveCategories) ||
      String(prod.business) !== guestBizId
    ) {
      continue;
    }
    const prodHasVariants = Boolean(
      prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0
    );
    const matchedVariant = prodHasVariants
      ? g.variantId
        ? prod.variants.find((v: any) => String(v._id) === g.variantId && v.isActive !== false)
        : null
      : null;
    if (prodHasVariants && !matchedVariant) {
      continue;
    }
    if (!prodHasVariants && g.variantId) {
      continue;
    }
    const normalizedVarId = matchedVariant ? String(matchedVariant._id) : null;
    const k = buildCartItemKey(g.productId, normalizedVarId);
    const prev = mergedMap.get(k);
    const nextQty = Math.min(MAX_ITEM_QUANTITY, (prev?.quantity || 0) + g.quantity);
    mergedMap.set(k, {
      productId: g.productId,
      variantId: normalizedVarId,
      businessId: guestBizId,
      quantity: nextQty,
      addedUnitPrice: prev?.addedUnitPrice ?? g.addedUnitPrice ?? null,
      addedAt: prev?.addedAt || new Date(),
    });
  }

  const mergedItems = Array.from(mergedMap.values());
  const updated = await Cart.findOneAndUpdate(
    { customer: params.userId },
    {
      $setOnInsert: { _id: new mongoose.Types.ObjectId().toString(), customer: params.userId },
      $set: {
        businessId: mergedItems.length > 0 ? guestBizId : null,
        businessName: mergedItems.length > 0 ? guestBiz.name : null,
        ...(typeof params.couponCode === 'string' && params.couponCode.trim()
          ? { couponCode: params.couponCode.trim().toUpperCase() }
          : {}),
        items: mergedItems,
      },
      $inc: { __v: 1 },
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  return buildSerializedCartResponse(updated, params.userId);
}

const VALID_REORDER_IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{8,128}$/;
const VALID_REORDER_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

function normalizeReorderIdempotencyKey(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    throw new CartError(400, 'Invalid Idempotency-Key format.', 'INVALID_IDEMPOTENCY_KEY');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!VALID_REORDER_IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw new CartError(
      400,
      'Idempotency-Key must be 8 to 128 characters using letters, digits, ".", "_", ":", or "-".',
      'INVALID_IDEMPOTENCY_KEY'
    );
  }
  return trimmed;
}

export interface ReorderAddedItem {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  requestedQuantity: number;
  addedQuantity: number;
  finalCartQuantity: number;
  unitPrice: number;
  previousOrderPrice: number;
  priceChanged: boolean;
}

export interface ReorderUnavailableItem {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  requestedQuantity: number;
  reason:
    | 'deleted'
    | 'product_unavailable'
    | 'variant_missing'
    | 'variant_unavailable'
    | 'variant_required'
    | 'out_of_stock'
    | 'insufficient_capacity'
    | 'merchant_mismatch'
    | 'store_unavailable';
  message: string;
}

export interface ReorderAdjustedItem {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  requestedQuantity: number;
  addedQuantity: number;
  availableStock: number | null;
  message: string;
}

/**
 * Reorders currently purchasable items from a customer's historical order into their active cart.
 * - Verifies order ownership strictly on backend
 * - Checks live Product / Variant availability, active store status, stock & limits
 * - Never trusts or copies historical prices, discounts, coupons, or delivery charges
 * - Enforces single-merchant cart boundary without silently overwriting another store's cart
 * - Deduplicates repeated reorder requests when an Idempotency-Key is supplied
 */
export async function reorderFromCustomerOrder(params: {
  userId: string;
  orderId: unknown;
  replaceCart?: unknown;
  idempotencyKey?: unknown;
}) {
  if (typeof params.orderId !== 'string' || !VALID_REORDER_ORDER_ID_RE.test(params.orderId.trim())) {
    throw new CartError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }
  const orderId = params.orderId.trim();
  const replaceCart = params.replaceCart === true;
  const rawIdemKey = normalizeReorderIdempotencyKey(params.idempotencyKey);
  const scopedClaimKey = rawIdemKey ? `reorder:${rawIdemKey}` : null;
  const requestHash = scopedClaimKey
    ? crypto
        .createHash('sha256')
        .update(JSON.stringify({ userId: params.userId, orderId, replaceCart }))
        .digest('hex')
    : null;

  let claimAcquired = false;
  if (scopedClaimKey && requestHash) {
    const claimId = `${params.userId}::${scopedClaimKey}`;
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        await OrderIdempotency.create({
          _id: claimId,
          customer: params.userId,
          key: scopedClaimKey,
          requestHash,
          status: 'in_progress',
          orderId,
          resultPayload: null,
          expiresAt: new Date(Date.now() + 5 * 60 * 1000),
        });
        claimAcquired = true;
        break;
      } catch (err: any) {
        if (err?.code !== 11000) throw err;
        const existingClaim: any = await OrderIdempotency.findOne({
          customer: params.userId,
          key: scopedClaimKey,
        }).lean();

        if (existingClaim) {
          if (existingClaim.requestHash !== requestHash) {
            throw new CartError(
              409,
              'This reorder idempotency key cannot be reused for a different order or replacement option.',
              'IDEMPOTENCY_KEY_REUSE_CONFLICT'
            );
          }
          if (existingClaim.status === 'completed' && existingClaim.resultPayload) {
            const latestCart = await getCustomerCart(params.userId);
            return {
              ...existingClaim.resultPayload,
              cart: latestCart,
              idempotentReplay: true,
            };
          }
        }
        await new Promise(resolve => setTimeout(resolve, 60));
      }
    }

    if (!claimAcquired) {
      throw new CartError(
        409,
        'Your reorder request is already being processed. Please wait a moment.',
        'REORDER_IN_PROGRESS'
      );
    }
  }

  try {
    const order: any = await Order.findById(orderId).lean();
    if (!order) {
      throw new CartError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    }

    if (String(order.customer) !== String(params.userId)) {
      throw new CartError(
        403,
        'Forbidden. You can only reorder from your own orders.',
        'ORDER_FORBIDDEN'
      );
    }

    const rawOrderItems: Array<Record<string, any>> = Array.isArray(order.items) ? order.items : [];
    if (rawOrderItems.length === 0) {
      throw new CartError(400, 'This order does not contain any items to reorder.', 'EMPTY_ORDER');
    }

    // Consolidate any duplicate (productId, variantId) lines inside the original order
    const consolidatedLines: Array<{
      productId: string;
      variantId: string | null;
      name: string;
      variantName: string;
      quantity: number;
      previousOrderPrice: number;
    }> = [];
    const lineIndexByKey = new Map<string, number>();

    for (const oi of rawOrderItems) {
      const pid = String(oi?.product || '').trim();
      if (!pid) continue;
      const vid = oi?.variantId ? String(oi.variantId).trim() : null;
      const key = buildCartItemKey(pid, vid);
      const qty = Math.max(1, Math.min(MAX_ITEM_QUANTITY, Number(oi?.quantity || 1)));
      const prevPrice = Number(oi?.price || 0);
      const existingIdx = lineIndexByKey.get(key);
      if (existingIdx !== undefined) {
        consolidatedLines[existingIdx].quantity = Math.min(
          MAX_ITEM_QUANTITY,
          consolidatedLines[existingIdx].quantity + qty
        );
      } else {
        lineIndexByKey.set(key, consolidatedLines.length);
        consolidatedLines.push({
          productId: pid,
          variantId: vid,
          name: String(oi?.name || 'Product'),
          variantName: String(oi?.variantName || ''),
          quantity: qty,
          previousOrderPrice: prevPrice,
        });
      }
    }

    const prodIds = Array.from(new Set(consolidatedLines.map(l => l.productId)));
    const products = await Product.find({ _id: { $in: prodIds } }).lean();
    const productMap = new Map(products.map(p => [String(p._id), p]));

    // Detect legacy multi-merchant orders defensively — never silently combine multiple merchants
    const activeLineBizIds = new Set<string>();
    for (const line of consolidatedLines) {
      const prod = productMap.get(line.productId);
      if (prod && !prod.isDeleted && typeof prod.business === 'string' && prod.business.trim()) {
        activeLineBizIds.add(prod.business.trim());
      }
    }
    const orderBizId = String(order.business || '').trim();
    if (activeLineBizIds.size > 1) {
      throw new CartError(
        409,
        'This historical order contains products from multiple merchants and cannot be reordered into a single-merchant cart together.',
        'LEGACY_MULTI_MERCHANT_ORDER_REORDER'
      );
    }

    const targetBusinessId =
      Array.from(activeLineBizIds)[0] || orderBizId;
    if (!targetBusinessId) {
      throw new CartError(400, 'Could not determine merchant for this order.', 'STOREFRONT_NOT_FOUND');
    }

    const targetBusiness = await Business.findById(targetBusinessId).lean();
    if (!targetBusiness || targetBusiness.isDeleted || targetBusiness.status !== 'active') {
      throw new CartError(
        400,
        `${order.businessName || 'This storefront'} is currently unavailable or inactive and cannot accept new cart items.`,
        'STOREFRONT_UNAVAILABLE',
        {
          unavailableItems: consolidatedLines.map(line => ({
            productId: line.productId,
            variantId: line.variantId,
            name: line.name,
            variantName: line.variantName,
            requestedQuantity: line.quantity,
            reason: 'store_unavailable' as const,
            message: `${order.businessName || 'This storefront'} is no longer accepting orders.`,
          })),
        }
      );
    }

    const unavailableItems: ReorderUnavailableItem[] = [];
    const candidateItems: Array<{
      productId: string;
      variantId: string | null;
      name: string;
      variantName: string;
      requestedQuantity: number;
      unitPrice: number;
      previousOrderPrice: number;
      trackInventory: boolean;
      availableStock: number;
    }> = [];

    for (const line of consolidatedLines) {
      const prod = productMap.get(line.productId);
      if (!prod || prod.isDeleted) {
        unavailableItems.push({
          productId: line.productId,
          variantId: line.variantId,
          name: line.name,
          variantName: line.variantName,
          requestedQuantity: line.quantity,
          reason: 'deleted',
          message: `"${line.name}" has been removed from the catalog.`,
        });
        continue;
      }

      const prodBiz = String(prod.business || '').trim();
      if (prodBiz !== targetBusinessId) {
        unavailableItems.push({
          productId: line.productId,
          variantId: line.variantId,
          name: prod.name || line.name,
          variantName: line.variantName,
          requestedQuantity: line.quantity,
          reason: 'merchant_mismatch',
          message: `"${prod.name || line.name}" no longer belongs to ${targetBusiness.name}.`,
        });
        continue;
      }

      const inactiveReorderCats = await Category.find({ isActive: false }).select('_id name slug').lean();
      if (!prod.isAvailable || prod.moderationStatus === 'hidden' || isProductInInactiveCategory(prod, inactiveReorderCats)) {
        unavailableItems.push({
          productId: line.productId,
          variantId: line.variantId,
          name: prod.name || line.name,
          variantName: line.variantName,
          requestedQuantity: line.quantity,
          reason: 'product_unavailable',
          message: `"${prod.name || line.name}" is currently unavailable.`,
        });
        continue;
      }

      const prodHasVariants = Boolean(
        prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0
      );
      if (!line.variantId && prodHasVariants) {
        unavailableItems.push({
          productId: line.productId,
          variantId: null,
          name: prod.name || line.name,
          variantName: line.variantName,
          requestedQuantity: line.quantity,
          reason: 'variant_required',
          message: `"${prod.name || line.name}" now requires selecting an option on the store page.`,
        });
        continue;
      }

      if (line.variantId) {
        const matchedVariant = Array.isArray(prod.variants)
          ? prod.variants.find((v: any) => String(v._id) === line.variantId)
          : null;
        if (!matchedVariant) {
          unavailableItems.push({
            productId: line.productId,
            variantId: line.variantId,
            name: prod.name || line.name,
            variantName: line.variantName,
            requestedQuantity: line.quantity,
            reason: 'variant_missing',
            message: `Selected option${line.variantName ? ` (${line.variantName})` : ''} for "${prod.name || line.name}" no longer exists.`,
          });
          continue;
        }
        if (matchedVariant.isActive === false) {
          unavailableItems.push({
            productId: line.productId,
            variantId: line.variantId,
            name: prod.name || line.name,
            variantName: matchedVariant.name || line.variantName,
            requestedQuantity: line.quantity,
            reason: 'variant_unavailable',
            message: `Option "${matchedVariant.name || line.variantName}" for "${prod.name || line.name}" is currently unavailable.`,
          });
          continue;
        }
      }

      let resolvedPrice: ReturnType<typeof resolveProductOrVariantPricePaise>;
      try {
        resolvedPrice = resolveProductOrVariantPricePaise(prod, line.variantId);
      } catch (priceErr: any) {
        unavailableItems.push({
          productId: line.productId,
          variantId: line.variantId,
          name: prod.name || line.name,
          variantName: line.variantName,
          requestedQuantity: line.quantity,
          reason: line.variantId ? 'variant_unavailable' : 'product_unavailable',
          message: priceErr?.message || `"${prod.name || line.name}" is unavailable.`,
        });
        continue;
      }

      const safeStock = Math.max(0, Number(resolvedPrice.availableStock || 0));
      if (resolvedPrice.trackInventory && safeStock <= 0) {
        unavailableItems.push({
          productId: line.productId,
          variantId: resolvedPrice.matchedVariant ? String(resolvedPrice.matchedVariant._id) : null,
          name: prod.name || line.name,
          variantName: resolvedPrice.matchedVariant?.name || line.variantName,
          requestedQuantity: line.quantity,
          reason: 'out_of_stock',
          message: `"${prod.name || line.name}"${resolvedPrice.matchedVariant?.name ? ` (${resolvedPrice.matchedVariant.name})` : ''} is currently out of stock.`,
        });
        continue;
      }

      candidateItems.push({
        productId: String(prod._id),
        variantId: resolvedPrice.matchedVariant ? String(resolvedPrice.matchedVariant._id) : null,
        name: prod.name || line.name,
        variantName: resolvedPrice.matchedVariant?.name || line.variantName,
        requestedQuantity: line.quantity,
        unitPrice: fromPaise(resolvedPrice.unitPricePaise),
        previousOrderPrice: line.previousOrderPrice,
        trackInventory: resolvedPrice.trackInventory,
        availableStock: safeStock,
      });
    }

    if (candidateItems.length === 0) {
      throw new CartError(
        400,
        'None of the items from this order are currently available to reorder.',
        'NO_REORDERABLE_ITEMS',
        {
          orderId,
          orderNumber: order.orderNumber,
          businessId: targetBusinessId,
          businessName: targetBusiness.name,
          addedItems: [],
          adjustedItems: [],
          unavailableItems,
          partialSuccess: false,
          allUnavailable: true,
        }
      );
    }

    // Ensure cart doc exists before atomic optimistic concurrency updates
    try {
      await Cart.updateOne(
        { customer: params.userId },
        {
          $setOnInsert: {
            _id: new mongoose.Types.ObjectId().toString(),
            customer: params.userId,
            businessId: null,
            businessName: null,
            couponCode: null,
            items: [],
          },
        },
        { upsert: true }
      );
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
    }

    const maxAttempts = 5;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const existingCart: any = await Cart.findOne({ customer: params.userId }).lean();
      const rawExistingItems: ICartItem[] = Array.isArray(existingCart?.items)
        ? consolidateCartItems(existingCart.items)
        : [];

      if (rawExistingItems.length > 0 && !replaceCart) {
        const consistency = await inspectPersistedCartMerchantConsistency(rawExistingItems);
        if (consistency.hasMultiMerchantConflict) {
          throw new CartError(
            409,
            'Your current cart contains items from multiple stores. Please resolve or clear your cart first.',
            'LEGACY_MULTI_MERCHANT_CART',
            { conflictingStores: consistency.conflictingStores }
          );
        }

        const activeCartBizId = consistency.storeIds[0] || existingCart.businessId || null;
        if (activeCartBizId && activeCartBizId !== targetBusinessId) {
          const activeBiz = consistency.businessMap.get(activeCartBizId);
          throw new CartError(
            409,
            `Your cart already has items from ${activeBiz?.name || existingCart.businessName || 'another store'}. Confirm if you want to clear your current cart and add items from ${targetBusiness.name}.`,
            'CROSS_MERCHANT_CART_CONFLICT',
            {
              currentBusiness: {
                businessId: activeCartBizId,
                businessName: activeBiz?.name || existingCart.businessName || 'Another Store',
                itemCount: rawExistingItems.reduce((s, i) => s + Number(i.quantity || 0), 0),
              },
              requestedBusiness: {
                businessId: targetBusinessId,
                businessName: targetBusiness.name,
                orderId,
                orderNumber: order.orderNumber,
              },
              unavailableItems,
            }
          );
        }
      }

      const nextItems: ICartItem[] = replaceCart ? [] : [...rawExistingItems];
      const addedItems: ReorderAddedItem[] = [];
      const adjustedItems: ReorderAdjustedItem[] = [];
      const runUnavailableItems: ReorderUnavailableItem[] = [...unavailableItems];

      for (const cand of candidateItems) {
        const existingIdx = nextItems.findIndex(
          ci =>
            String(ci.productId) === cand.productId &&
            String(ci.variantId || '') === String(cand.variantId || '')
        );
        const existingQty = existingIdx >= 0 ? Number(nextItems[existingIdx].quantity || 0) : 0;
        const maxAllowed = cand.trackInventory
          ? Math.min(MAX_ITEM_QUANTITY, cand.availableStock)
          : MAX_ITEM_QUANTITY;
        const remainingCapacity = Math.max(0, maxAllowed - existingQty);
        const qtyToAdd = Math.min(cand.requestedQuantity, remainingCapacity);

        if (qtyToAdd <= 0) {
          runUnavailableItems.push({
            productId: cand.productId,
            variantId: cand.variantId,
            name: cand.name,
            variantName: cand.variantName,
            requestedQuantity: cand.requestedQuantity,
            reason: 'insufficient_capacity',
            message:
              existingQty > 0
                ? `"${cand.name}" already has the maximum allowed (${maxAllowed}) unit(s) in your cart.`
                : `"${cand.name}" cannot be added right now.`,
          });
          continue;
        }

        const finalQty = existingQty + qtyToAdd;
        if (existingIdx >= 0) {
          nextItems[existingIdx] = {
            ...nextItems[existingIdx],
            businessId: targetBusinessId,
            quantity: finalQty,
            // Track latest authoritative live price on write, never historical order price
            addedUnitPrice: cand.unitPrice,
          };
        } else {
          nextItems.push({
            productId: cand.productId,
            variantId: cand.variantId,
            businessId: targetBusinessId,
            quantity: finalQty,
            addedUnitPrice: cand.unitPrice,
            addedAt: new Date(),
          });
        }

        if (qtyToAdd < cand.requestedQuantity) {
          adjustedItems.push({
            productId: cand.productId,
            variantId: cand.variantId,
            name: cand.name,
            variantName: cand.variantName,
            requestedQuantity: cand.requestedQuantity,
            addedQuantity: qtyToAdd,
            availableStock: cand.trackInventory ? cand.availableStock : null,
            message: `Added ${qtyToAdd} of ${cand.requestedQuantity} requested for "${cand.name}"${cand.variantName ? ` (${cand.variantName})` : ''} due to current stock/cart limits.`,
          });
        }

        addedItems.push({
          productId: cand.productId,
          variantId: cand.variantId,
          name: cand.name,
          variantName: cand.variantName,
          requestedQuantity: cand.requestedQuantity,
          addedQuantity: qtyToAdd,
          finalCartQuantity: finalQty,
          unitPrice: cand.unitPrice,
          previousOrderPrice: cand.previousOrderPrice,
          priceChanged: Math.round(cand.unitPrice * 100) !== Math.round(cand.previousOrderPrice * 100),
        });
      }

      if (addedItems.length === 0) {
        throw new CartError(
          400,
          'No additional items could be added to your cart from this order.',
          'NO_REORDERABLE_ITEMS',
          {
            orderId,
            orderNumber: order.orderNumber,
            businessId: targetBusinessId,
            businessName: targetBusiness.name,
            addedItems: [],
            adjustedItems,
            unavailableItems: runUnavailableItems,
            partialSuccess: false,
            allUnavailable: true,
          }
        );
      }

      const currentVersion = Number(existingCart?.__v ?? 0);
      // Do NOT copy historical coupons/discounts or delivery charges into the new cart.
      const nextCoupon = replaceCart ? null : existingCart?.couponCode || null;

      const updated = await Cart.findOneAndUpdate(
        { customer: params.userId, __v: currentVersion },
        {
          $set: {
            businessId: targetBusinessId,
            businessName: targetBusiness.name,
            couponCode: nextCoupon,
            items: nextItems,
          },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after' }
      ).lean();

      if (updated) {
        const serializedCart = await buildSerializedCartResponse(updated, params.userId);
        const partialSuccess = runUnavailableItems.length > 0 || adjustedItems.length > 0;
        const resultPayload = {
          orderId,
          orderNumber: order.orderNumber,
          businessId: targetBusinessId,
          businessName: targetBusiness.name,
          addedItems,
          adjustedItems,
          unavailableItems: runUnavailableItems,
          partialSuccess,
          allUnavailable: false,
          redirectUrl: '/cart',
        };

        if (scopedClaimKey) {
          await OrderIdempotency.updateOne(
            { _id: `${params.userId}::${scopedClaimKey}`, status: 'in_progress' },
            { $set: { status: 'completed', resultPayload } }
          ).catch(() => undefined);
        }

        return {
          ...resultPayload,
          cart: serializedCart,
          idempotentReplay: false,
        };
      }
    }

    throw new CartError(
      409,
      'Your cart was concurrently modified by another tab or request. Please try again.',
      'CART_CONCURRENCY_CONFLICT'
    );
  } catch (err) {
    if (claimAcquired && scopedClaimKey) {
      await OrderIdempotency.deleteOne({
        _id: `${params.userId}::${scopedClaimKey}`,
        status: 'in_progress',
      }).catch(() => undefined);
    }
    throw err;
  }
}
