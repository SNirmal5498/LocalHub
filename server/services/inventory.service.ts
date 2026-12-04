import mongoose, { ClientSession } from 'mongoose';
import {
  Business,
  InventoryMovement,
  Notification,
  Order,
  Product,
} from '../db/db.js';
import { IInventoryMovement, InventoryMovementType } from '../models/InventoryMovement.js';
import { isAdminRole } from '../middleware/rbac.js';
import { escapeRegex } from '../utils/offerHelpers.js';
import { computeProductSummaryFromVariants } from '../utils/variantValidation.js';

export const DEFAULT_LOW_STOCK_THRESHOLD = 5;

export class InventoryError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'InventoryError';
    this.statusCode = statusCode;
  }
}

export async function authorizeInventoryBusiness(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  errorMessage?: string;
}) {
  const { businessId, actorId, actorRole, errorMessage } = params;
  if (!businessId || typeof businessId !== 'string' || !businessId.trim()) {
    throw new InventoryError(400, 'Valid businessId is required.');
  }

  const business = await Business.findById(businessId.trim()).select(
    '_id name owner status isDeleted'
  );
  if (!business || business.isDeleted) {
    throw new InventoryError(404, 'Business not found.');
  }

  const isAdmin = isAdminRole(actorRole);
  if (!isAdmin && String(business.owner) !== String(actorId)) {
    throw new InventoryError(
      403,
      errorMessage || 'Forbidden. You do not own this business.'
    );
  }

  if (!isAdmin && business.status !== 'active') {
    throw new InventoryError(
      403,
      'Storefront must be approved and active to manage inventory.'
    );
  }

  return business;
}

/**
 * Computes canonical stock state for a product following Single Source of Truth:
 * - Variant product (hasVariants && variants.length > 0): derives strictly from active variants' stock.
 * - Non-variant product: derives strictly from scalar product.stock.
 */
export function resolveProductStockSnapshot(product: any) {
  const hasVariants = Boolean(
    product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0
  );
  const threshold =
    typeof product.lowStockThreshold === 'number' && Number.isInteger(product.lowStockThreshold)
      ? product.lowStockThreshold
      : DEFAULT_LOW_STOCK_THRESHOLD;

  if (hasVariants) {
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const activeVariants = variants.filter((v: any) => v.isActive !== false);
    const totalStock = activeVariants.reduce(
      (sum: number, v: any) => sum + Math.max(0, Number(v.stock) || 0),
      0
    );
    const lowVariants = activeVariants.filter(
      (v: any) => Math.max(0, Number(v.stock) || 0) <= threshold
    );

    const stockStatus = !product.isAvailable
      ? 'inactive'
      : totalStock <= 0
        ? 'out_of_stock'
        : totalStock <= threshold || lowVariants.length > 0
          ? 'low_stock'
          : 'in_stock';

    return {
      sourceOfTruth: 'variant' as const,
      hasVariants: true,
      trackInventory: true,
      currentStock: totalStock,
      threshold,
      lowVariants,
      stockStatus,
    };
  }

  const trackInventory = product.trackInventory !== false;
  const currentStock = Math.max(0, Number(product.stock) || 0);

  const stockStatus = !product.isAvailable
    ? 'inactive'
    : !trackInventory
      ? 'untracked'
      : currentStock <= 0
        ? 'out_of_stock'
        : currentStock <= threshold
          ? 'low_stock'
          : 'in_stock';

  return {
    sourceOfTruth: 'product' as const,
    hasVariants: false,
    trackInventory,
    currentStock,
    threshold,
    lowVariants: [] as any[],
    stockStatus,
  };
}

/**
 * Syncs unread low-stock / out-of-stock notification state for a business owner.
 * Deduplicates so repeated refreshes or multiple deductions never create alert spam,
 * while resolving alerts when stock rises cleanly above threshold.
 */
export async function syncLowStockAlertForProduct(
  product: any,
  businessOwnerId: string
): Promise<void> {
  if (!product || !businessOwnerId || product.isDeleted) return;

  const snap = resolveProductStockSnapshot(product);
  if (!product.isAvailable || !snap.trackInventory) return;

  const needsAlert = snap.stockStatus === 'out_of_stock' || snap.stockStatus === 'low_stock';
  const existingUnread = await Notification.findOne({
    user: businessOwnerId,
    type: 'inventory',
    relatedId: String(product._id),
    isRead: false,
  });

  if (!needsAlert) {
    if (existingUnread) {
      await Notification.updateMany(
        {
          user: businessOwnerId,
          type: 'inventory',
          relatedId: String(product._id),
          isRead: false,
        },
        { $set: { isRead: true } }
      );
    }
    return;
  }

  const isOut = snap.currentStock <= 0;
  const title = isOut
    ? `Out of Stock: ${product.name}`
    : `Low Stock Alert: ${product.name}`;

  let message: string;
  if (snap.hasVariants && snap.lowVariants.length > 0) {
    const names = snap.lowVariants
      .slice(0, 3)
      .map((v: any) => `${v.name || 'Variant'} (${Math.max(0, Number(v.stock) || 0)})`)
      .join(', ');
    message = `${names} at or below threshold (≤ ${snap.threshold}). Restock soon to avoid missed orders.`;
  } else if (isOut) {
    message = `${product.name} is now out of stock (0 remaining). Restock soon to resume sales.`;
  } else {
    message = `${product.name} has ${snap.currentStock} unit(s) remaining (threshold ≤ ${snap.threshold}).`;
  }

  if (existingUnread) {
    // Escalate unread Low Stock alert to Out of Stock without creating duplicate rows
    if (existingUnread.title !== title || existingUnread.message !== message) {
      existingUnread.title = title;
      existingUnread.message = message;
      await existingUnread.save();
    }
    return;
  }

  await Notification.create({
    user: businessOwnerId,
    title,
    message,
    type: 'inventory',
    relatedId: String(product._id),
    isRead: false,
  });
}

export async function recordInventoryMovementEntry(
  entry: {
    business: string;
    product: string;
    productName: string;
    variantId?: string | null;
    variantName?: string;
    sku?: string;
    movementType: InventoryMovementType;
    quantityDelta: number;
    previousStock: number;
    newStock: number;
    reason?: string;
    orderId?: string | null;
    orderNumber?: string;
    actor: string;
    actorName?: string;
    actorRole: string;
  },
  session?: ClientSession
): Promise<IInventoryMovement> {
  const payload = {
    business: String(entry.business),
    product: String(entry.product),
    productName: String(entry.productName || 'Product').trim(),
    variantId: entry.variantId ? String(entry.variantId) : null,
    variantName: String(entry.variantName || ''),
    sku: String(entry.sku || ''),
    movementType: entry.movementType,
    quantityDelta: Number(entry.quantityDelta),
    previousStock: Math.max(0, Number(entry.previousStock)),
    newStock: Math.max(0, Number(entry.newStock)),
    reason: String(entry.reason || '').trim().slice(0, 300),
    orderId: entry.orderId ? String(entry.orderId) : null,
    orderNumber: String(entry.orderNumber || ''),
    actor: String(entry.actor),
    actorName: String(entry.actorName || ''),
    actorRole: String(entry.actorRole || 'system'),
  };

  if (session) {
    const [created] = await InventoryMovement.create([payload], { session });
    return created;
  }
  return await InventoryMovement.create(payload);
}

/**
 * Lists inventory rows for an approved merchant business (search, filter, sort, pagination + summary counts).
 */
export async function listMerchantInventory(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  q?: unknown;
  filter?: unknown;
  category?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const business = await authorizeInventoryBusiness({
    businessId: params.businessId,
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  const normalizedBizId = String(business._id);
  const parsedPage = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const parsedLimit = Math.min(50, Math.max(1, parseInt(String(params.limit || '12'), 10) || 12));

  const queryConditions: Record<string, any>[] = [
    { business: normalizedBizId },
    { isDeleted: { $ne: true } },
  ];

  if (typeof params.category === 'string' && params.category.trim() && params.category !== 'all') {
    queryConditions.push({
      category: new RegExp(`^${escapeRegex(params.category.trim())}$`, 'i'),
    });
  }

  if (typeof params.q === 'string' && params.q.trim()) {
    const rx = new RegExp(escapeRegex(params.q.trim()), 'i');
    queryConditions.push({
      $or: [
        { name: rx },
        { sku: rx },
        { brand: rx },
        { 'variants.sku': rx },
        { 'variants.name': rx },
      ],
    });
  }

  const allScopedProducts = await Product.find(
    queryConditions.length > 1 ? { $and: queryConditions } : queryConditions[0]
  )
    .sort({ updatedAt: -1, _id: -1 })
    .lean();

  // Compute inventory snapshot cleanly using Single Source of Truth on every row
  const allUnfilteredProducts =
    queryConditions.length > 2
      ? await Product.find({ business: normalizedBizId, isDeleted: { $ne: true } }).lean()
      : allScopedProducts;

  const summaryCounts = {
    totalProducts: 0,
    inStock: 0,
    lowStock: 0,
    outOfStock: 0,
    inactive: 0,
    untracked: 0,
    variantProducts: 0,
    totalUnits: 0,
  };

  for (const prod of allUnfilteredProducts) {
    const snap = resolveProductStockSnapshot(prod);
    summaryCounts.totalProducts += 1;
    if (snap.hasVariants) summaryCounts.variantProducts += 1;
    if (snap.trackInventory) summaryCounts.totalUnits += snap.currentStock;

    if (snap.stockStatus === 'inactive') summaryCounts.inactive += 1;
    else if (snap.stockStatus === 'out_of_stock') summaryCounts.outOfStock += 1;
    else if (snap.stockStatus === 'low_stock') summaryCounts.lowStock += 1;
    else if (snap.stockStatus === 'untracked') summaryCounts.untracked += 1;
    else summaryCounts.inStock += 1;
  }

  const normalizedFilter = typeof params.filter === 'string' ? params.filter.trim() : 'all';
  const enriched = allScopedProducts
    .map((prod: any) => {
      const snap = resolveProductStockSnapshot(prod);
      const variants = snap.hasVariants
        ? (prod.variants || []).map((v: any) => {
            const vStock = Math.max(0, Number(v.stock) || 0);
            const vStatus =
              v.isActive === false
                ? 'inactive'
                : vStock <= 0
                  ? 'out_of_stock'
                  : vStock <= snap.threshold
                    ? 'low_stock'
                    : 'in_stock';
            return {
              _id: String(v._id),
              name: v.name || Object.values(v.options || {}).join(' / '),
              sku: v.sku || '',
              options: v.options || {},
              price: Number(v.price || 0),
              discountPrice: v.discountPrice ?? null,
              stock: vStock,
              isActive: v.isActive !== false,
              stockStatus: vStatus,
            };
          })
        : [];

      return {
        _id: String(prod._id),
        business: String(prod.business),
        name: prod.name,
        sku: prod.sku || '',
        brand: prod.brand || '',
        category: prod.category || 'General',
        image: Array.isArray(prod.images) ? prod.images[0] || '' : '',
        isAvailable: Boolean(prod.isAvailable),
        hasVariants: snap.hasVariants,
        sourceOfTruth: snap.sourceOfTruth,
        trackInventory: snap.trackInventory,
        currentStock: snap.currentStock,
        lowStockThreshold: snap.threshold,
        stockStatus: snap.stockStatus,
        variants,
        updatedAt: prod.updatedAt,
      };
    })
    .filter(item => {
      if (normalizedFilter === 'all') return true;
      if (normalizedFilter === 'in_stock') return item.stockStatus === 'in_stock';
      if (normalizedFilter === 'low_stock') return item.stockStatus === 'low_stock';
      if (normalizedFilter === 'out_of_stock') return item.stockStatus === 'out_of_stock';
      if (normalizedFilter === 'inactive') return item.stockStatus === 'inactive';
      return true;
    });

  const sortKey = typeof params.sort === 'string' ? params.sort.trim() : 'stock_asc';
  enriched.sort((a, b) => {
    if (sortKey === 'stock_asc') {
      return a.currentStock - b.currentStock || a.name.localeCompare(b.name);
    }
    if (sortKey === 'stock_desc') {
      return b.currentStock - a.currentStock || a.name.localeCompare(b.name);
    }
    if (sortKey === 'name_asc') {
      return a.name.localeCompare(b.name);
    }
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });

  const total = enriched.length;
  const totalPages = Math.max(1, Math.ceil(total / parsedLimit));
  const safePage = Math.min(parsedPage, totalPages);
  const start = (safePage - 1) * parsedLimit;
  const items = enriched.slice(start, start + parsedLimit);

  return {
    summary: summaryCounts,
    items,
    pagination: {
      total,
      page: safePage,
      limit: parsedLimit,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPrevPage: safePage > 1,
    },
  };
}

/**
 * Returns products/variants currently needing restocking plus unread alert count without creating duplicates.
 */
export async function getInventoryAlerts(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
}) {
  const business = await authorizeInventoryBusiness({
    businessId: params.businessId,
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  const products = await Product.find({
    business: String(business._id),
    isDeleted: { $ne: true },
    isAvailable: true,
  })
    .sort({ stock: 1, name: 1 })
    .lean();

  const lowStockItems: any[] = [];
  const outOfStockItems: any[] = [];

  for (const prod of products) {
    const snap = resolveProductStockSnapshot(prod);
    if (!snap.trackInventory) continue;

    if (snap.stockStatus === 'out_of_stock') {
      outOfStockItems.push({
        _id: String(prod._id),
        name: prod.name,
        sku: prod.sku || '',
        category: prod.category,
        image: Array.isArray(prod.images) ? prod.images[0] || '' : '',
        currentStock: snap.currentStock,
        lowStockThreshold: snap.threshold,
        hasVariants: snap.hasVariants,
        lowVariants: snap.lowVariants.map((v: any) => ({
          _id: String(v._id),
          name: v.name,
          sku: v.sku || '',
          stock: Math.max(0, Number(v.stock) || 0),
        })),
      });
    } else if (snap.stockStatus === 'low_stock') {
      lowStockItems.push({
        _id: String(prod._id),
        name: prod.name,
        sku: prod.sku || '',
        category: prod.category,
        image: Array.isArray(prod.images) ? prod.images[0] || '' : '',
        currentStock: snap.currentStock,
        lowStockThreshold: snap.threshold,
        hasVariants: snap.hasVariants,
        lowVariants: snap.lowVariants.map((v: any) => ({
          _id: String(v._id),
          name: v.name,
          sku: v.sku || '',
          stock: Math.max(0, Number(v.stock) || 0),
        })),
      });
    }
  }

  const unreadAlertsCount = await Notification.countDocuments({
    user: String(business.owner),
    type: 'inventory',
    isRead: false,
  });

  return {
    outOfStockItems,
    lowStockItems,
    unreadAlertsCount,
  };
}

/**
 * Atomically adjusts product or variant stock (add, reduce, set) with negative stock rejection,
 * stale expectedStock concurrency protection, variant total sync, movement logging, and alert sync.
 */
export async function adjustInventoryStock(params: {
  productId: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: unknown;
  quantity: unknown;
  variantId?: unknown;
  expectedStock?: unknown;
  reason?: unknown;
}) {
  const { productId, actorId, actorName, actorRole, action, quantity, variantId, expectedStock, reason } = params;

  if (action !== 'add' && action !== 'reduce' && action !== 'set') {
    throw new InventoryError(400, 'Invalid stock action. Must be "add", "reduce", or "set".');
  }

  if (typeof quantity === 'boolean' || quantity === null || quantity === undefined || String(quantity).trim() === '') {
    throw new InventoryError(400, 'Valid whole-number stock quantity is required.');
  }
  const parsedQty = Number(quantity);
  if (!Number.isFinite(parsedQty) || !Number.isInteger(parsedQty)) {
    throw new InventoryError(400, 'Stock quantity must be a whole integer.');
  }

  if ((action === 'add' || action === 'reduce') && parsedQty <= 0) {
    throw new InventoryError(400, `Quantity to ${action} must be greater than zero.`);
  }
  if (action === 'set' && parsedQty < 0) {
    throw new InventoryError(400, 'Stock quantity cannot be negative.');
  }

  let parsedExpectedStock: number | null = null;
  if (expectedStock !== undefined && expectedStock !== null && String(expectedStock).trim() !== '') {
    const exp = Number(expectedStock);
    if (!Number.isFinite(exp) || !Number.isInteger(exp) || exp < 0) {
      throw new InventoryError(400, 'expectedStock must be a valid non-negative integer.');
    }
    parsedExpectedStock = exp;
  }

  const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
  if ((action === 'reduce' || action === 'set') && cleanReason.length < 3) {
    throw new InventoryError(
      400,
      'Please provide a brief adjustment reason (at least 3 characters).'
    );
  }

  const product = await Product.findById(productId);
  if (!product || product.isDeleted) {
    throw new InventoryError(404, 'Product not found.');
  }

  const business = await authorizeInventoryBusiness({
    businessId: String(product.business),
    actorId,
    actorRole,
    errorMessage: 'Unauthorized to modify inventory for this product.',
  });

  const prodHasVariants = Boolean(
    product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0
  );

  const cleanVariantId =
    typeof variantId === 'string' && variantId.trim() ? variantId.trim() : null;

  if (prodHasVariants && !cleanVariantId) {
    throw new InventoryError(
      400,
      'This product uses variants. Please select the specific variant to adjust stock.'
    );
  }
  if (!prodHasVariants && cleanVariantId) {
    throw new InventoryError(400, 'This product does not use variants.');
  }
  if (!prodHasVariants && product.trackInventory === false) {
    throw new InventoryError(
      400,
      'Inventory tracking is disabled for this product. Enable tracking before adjusting stock.'
    );
  }

  const movementType: InventoryMovementType =
    action === 'add'
      ? 'manual_addition'
      : action === 'reduce'
        ? 'manual_reduction'
        : 'inventory_correction';

  if (prodHasVariants && cleanVariantId) {
    const variantBefore = (product.variants || []).find((v: any) => String(v._id) === cleanVariantId);
    if (!variantBefore) {
      throw new InventoryError(404, 'Variant not found.');
    }

    const currentVariantStock = Math.max(0, Number(variantBefore.stock) || 0);
    if (parsedExpectedStock !== null && currentVariantStock !== parsedExpectedStock) {
      throw new InventoryError(
        409,
        `Variant "${variantBefore.name}" stock changed from ${parsedExpectedStock} to ${currentVariantStock}. Refresh and retry.`
      );
    }

    if (action === 'reduce' && currentVariantStock < parsedQty) {
      throw new InventoryError(
        400,
        `Cannot reduce by ${parsedQty}: variant "${variantBefore.name}" only has ${currentVariantStock} in stock.`
      );
    }

    const elemMatchFilter: Record<string, any> = {
      _id: cleanVariantId,
      stock: parsedExpectedStock !== null ? parsedExpectedStock : currentVariantStock,
    };
    if (action === 'reduce') {
      elemMatchFilter.stock = {
        $gte: parsedQty,
        ...(parsedExpectedStock !== null ? { $eq: parsedExpectedStock } : { $eq: currentVariantStock }),
      };
    }

    const updateDoc =
      action === 'add'
        ? { $inc: { 'variants.$.stock': parsedQty } }
        : action === 'reduce'
          ? { $inc: { 'variants.$.stock': -parsedQty } }
          : { $set: { 'variants.$.stock': parsedQty } };

    const updatedProd = await Product.findOneAndUpdate(
      {
        _id: product._id,
        business: product.business,
        isDeleted: { $ne: true },
        hasVariants: true,
        variants: { $elemMatch: elemMatchFilter },
      },
      updateDoc,
      { returnDocument: 'after' }
    );

    if (!updatedProd) {
      throw new InventoryError(
        409,
        'Concurrent stock modification or insufficient stock prevented update. Please refresh and try again.'
      );
    }

    // Recompute parent cached total strictly from active variants
    const variantAfter = (updatedProd.variants || []).find(
      (v: any) => String(v._id) === cleanVariantId
    );
    const newVariantStock = Math.max(0, Number(variantAfter?.stock) || 0);
    const summary = computeProductSummaryFromVariants(updatedProd.variants || []);
    updatedProd.stock = summary.totalActiveStock;
    updatedProd.variantAttributes = summary.variantAttributes;
    await updatedProd.save();

    const quantityDelta = newVariantStock - currentVariantStock;
    const movement = await recordInventoryMovementEntry({
      business: String(business._id),
      product: String(updatedProd._id),
      productName: updatedProd.name,
      variantId: cleanVariantId,
      variantName: variantBefore.name || '',
      sku: variantBefore.sku || updatedProd.sku || '',
      movementType,
      quantityDelta,
      previousStock: currentVariantStock,
      newStock: newVariantStock,
      reason: cleanReason || `Merchant ${action} stock adjustment`,
      actor: actorId,
      actorName,
      actorRole,
    });

    await syncLowStockAlertForProduct(updatedProd, String(business.owner));

    return {
      product: updatedProd,
      movement,
      previousStock: currentVariantStock,
      newStock: newVariantStock,
    };
  }

  // Non-variant product stock adjustment (scalar product.stock is canonical source)
  const currentStock = Math.max(0, Number(product.stock) || 0);
  if (parsedExpectedStock !== null && currentStock !== parsedExpectedStock) {
    throw new InventoryError(
      409,
      `Product stock changed from ${parsedExpectedStock} to ${currentStock}. Refresh and retry.`
    );
  }
  if (action === 'reduce' && currentStock < parsedQty) {
    throw new InventoryError(
      400,
      `Cannot reduce by ${parsedQty}: only ${currentStock} unit(s) currently in stock.`
    );
  }

  const stockMatch =
    action === 'reduce'
      ? {
          $gte: parsedQty,
          $eq: parsedExpectedStock !== null ? parsedExpectedStock : currentStock,
        }
      : parsedExpectedStock !== null
        ? parsedExpectedStock
        : currentStock;

  const updateDoc =
    action === 'add'
      ? { $inc: { stock: parsedQty } }
      : action === 'reduce'
        ? { $inc: { stock: -parsedQty } }
        : { $set: { stock: parsedQty } };

  const updatedProd = await Product.findOneAndUpdate(
    {
      _id: product._id,
      business: product.business,
      isDeleted: { $ne: true },
      hasVariants: { $ne: true },
      stock: stockMatch,
    },
    updateDoc,
    { returnDocument: 'after' }
  );

  if (!updatedProd) {
    throw new InventoryError(
      409,
      'Concurrent stock modification or insufficient stock prevented update. Please refresh and try again.'
    );
  }

  const newStock = Math.max(0, Number(updatedProd.stock) || 0);
  const quantityDelta = newStock - currentStock;

  const movement = await recordInventoryMovementEntry({
    business: String(business._id),
    product: String(updatedProd._id),
    productName: updatedProd.name,
    variantId: null,
    variantName: '',
    sku: updatedProd.sku || '',
    movementType,
    quantityDelta,
    previousStock: currentStock,
    newStock,
    reason: cleanReason || `Merchant ${action} stock adjustment`,
    actor: actorId,
    actorName,
    actorRole,
  });

  await syncLowStockAlertForProduct(updatedProd, String(business.owner));

  return {
    product: updatedProd,
    movement,
    previousStock: currentStock,
    newStock,
  };
}

export async function updateProductThresholdSetting(params: {
  productId: string;
  actorId: string;
  actorRole: string;
  lowStockThreshold?: unknown;
  trackInventory?: unknown;
}) {
  const { productId, actorId, actorRole, lowStockThreshold, trackInventory } = params;

  const product = await Product.findById(productId);
  if (!product || product.isDeleted) {
    throw new InventoryError(404, 'Product not found.');
  }

  const business = await authorizeInventoryBusiness({
    businessId: String(product.business),
    actorId,
    actorRole,
    errorMessage: 'Unauthorized to update threshold settings for this product.',
  });

  if (lowStockThreshold !== undefined) {
    if (
      typeof lowStockThreshold === 'boolean' ||
      lowStockThreshold === null ||
      String(lowStockThreshold).trim() === ''
    ) {
      throw new InventoryError(400, 'lowStockThreshold must be a non-negative integer.');
    }
    const parsed = Number(lowStockThreshold);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 10000) {
      throw new InventoryError(400, 'lowStockThreshold must be a whole integer between 0 and 10000.');
    }
    product.lowStockThreshold = parsed;
  }

  if (trackInventory !== undefined) {
    if (typeof trackInventory !== 'boolean') {
      throw new InventoryError(400, 'trackInventory must be a boolean.');
    }
    if (product.hasVariants && !trackInventory) {
      throw new InventoryError(
        400,
        'Variant products always track inventory per variant.'
      );
    }
    product.trackInventory = trackInventory;
  }

  await product.save();
  await syncLowStockAlertForProduct(product, String(business.owner));
  return product;
}

export async function listInventoryHistory(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  productId?: unknown;
  variantId?: unknown;
  movementType?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const business = await authorizeInventoryBusiness({
    businessId: params.businessId,
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  const filter: Record<string, any> = { business: String(business._id) };
  if (typeof params.productId === 'string' && params.productId.trim()) {
    filter.product = params.productId.trim();
  }
  if (typeof params.variantId === 'string' && params.variantId.trim()) {
    filter.variantId = params.variantId.trim();
  }
  if (typeof params.movementType === 'string' && params.movementType.trim() && params.movementType !== 'all') {
    filter.movementType = params.movementType.trim();
  }

  const parsedPage = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(String(params.limit || '20'), 10) || 20));
  const skip = (parsedPage - 1) * parsedLimit;

  const [total, items] = await Promise.all([
    InventoryMovement.countDocuments(filter),
    InventoryMovement.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / parsedLimit));

  return {
    items,
    pagination: {
      total,
      page: parsedPage,
      limit: parsedLimit,
      totalPages,
      hasNextPage: parsedPage < totalPages,
      hasPrevPage: parsedPage > 1,
    },
  };
}

/**
 * Atomically claims order inventory restock (preventing duplicate restocking across concurrent/repeat cancellations
 * or payment failures) and strictly blocks restoring fulfilled (Completed) orders.
 */
export async function restockOrderInventoryOnce(params: {
  orderId: string;
  movementType: 'order_cancellation' | 'payment_failure_restock';
  reason: string;
  actorId: string;
  actorName?: string;
  actorRole: string;
  session?: ClientSession;
}): Promise<boolean> {
  const claimedOrder = await Order.findOneAndUpdate(
    {
      _id: params.orderId,
      inventoryRestored: { $ne: true },
      orderStatus: { $ne: 'Completed' },
    },
    {
      $set: {
        inventoryRestored: true,
        inventoryRestoredAt: new Date(),
        inventoryRestoredReason: params.reason.slice(0, 300),
      },
    },
    { returnDocument: 'before', ...(params.session ? { session: params.session } : {}) }
  );

  if (!claimedOrder) {
    return false;
  }

  const business = await Business.findById(claimedOrder.business).select('owner').lean();
  const businessOwnerId = business ? String(business.owner) : '';
  const items = Array.isArray(claimedOrder.items) ? claimedOrder.items : [];

  for (const item of items) {
    const prodId = String(item.product || '').trim();
    const qty = Number(item.quantity);
    if (!prodId || !Number.isInteger(qty) || qty <= 0) continue;

    if (item.variantId) {
      let updated = await Product.findOneAndUpdate(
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
        { returnDocument: 'after', ...(params.session ? { session: params.session } : {}) }
      );

      if (!updated) {
        updated = await Product.findOneAndUpdate(
          { _id: prodId, 'variants._id': item.variantId },
          { $inc: { 'variants.$.stock': qty } },
          { returnDocument: 'after', ...(params.session ? { session: params.session } : {}) }
        );
      }

      if (updated) {
        const vDoc = (updated.variants || []).find(
          (v: any) => String(v._id) === String(item.variantId)
        );
        const newVariantStock = Math.max(0, Number(vDoc?.stock) || 0);
        const prevVariantStock = Math.max(0, newVariantStock - qty);

        await recordInventoryMovementEntry(
          {
            business: String(claimedOrder.business),
            product: prodId,
            productName: updated.name || item.name,
            variantId: String(item.variantId),
            variantName: vDoc?.name || item.variantName || '',
            sku: vDoc?.sku || item.variantSku || updated.sku || '',
            movementType: params.movementType,
            quantityDelta: qty,
            previousStock: prevVariantStock,
            newStock: newVariantStock,
            reason: params.reason,
            orderId: String(claimedOrder._id),
            orderNumber: claimedOrder.orderNumber,
            actor: params.actorId,
            actorName: params.actorName || '',
            actorRole: params.actorRole,
          },
          params.session
        );

        if (businessOwnerId) {
          await syncLowStockAlertForProduct(updated, businessOwnerId);
        }
      }
    } else {
      const updated = await Product.findOneAndUpdate(
        { _id: prodId, trackInventory: { $ne: false } },
        { $inc: { stock: qty } },
        { returnDocument: 'after', ...(params.session ? { session: params.session } : {}) }
      );

      if (updated) {
        const newStock = Math.max(0, Number(updated.stock) || 0);
        const prevStock = Math.max(0, newStock - qty);

        await recordInventoryMovementEntry(
          {
            business: String(claimedOrder.business),
            product: prodId,
            productName: updated.name || item.name,
            variantId: null,
            variantName: '',
            sku: updated.sku || '',
            movementType: params.movementType,
            quantityDelta: qty,
            previousStock: prevStock,
            newStock,
            reason: params.reason,
            orderId: String(claimedOrder._id),
            orderNumber: claimedOrder.orderNumber,
            actor: params.actorId,
            actorName: params.actorName || '',
            actorRole: params.actorRole,
          },
          params.session
        );

        if (businessOwnerId) {
          await syncLowStockAlertForProduct(updated, businessOwnerId);
        }
      }
    }
  }

  return true;
}
