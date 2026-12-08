import {
  AuditLog,
  Business,
  Category,
  Notification,
  Order,
  Product,
  User,
} from '../db/db.js';
import {
  doesCategoryMatch,
  isProductInInactiveCategory,
  normalizeCategoryName,
  slugifyCategory,
} from './productQuery.js';
import { assertSkusUniqueAcrossCatalog } from './sku.service.js';
import { computeProductSkuKeys, normalizeSku, SkuValidationError } from '../utils/skuValidation.js';
import {
  DEFAULT_LOW_STOCK_THRESHOLD,
  parseOptionalDiscountPrice,
  parseProductPrice,
  parseWholeNonNegativeInt,
  ProductValidationError,
  resolveProductCategoryInput,
  validateOptionalText,
  validateProductImages,
  validateProductName,
  validateProductTags,
} from '../utils/productValidation.js';
import { validateImageAssetInput } from '../routes/upload.routes.js';
import { reconcileOwnedImageReplacements } from './secureUpload.service.js';

export class SuperAdminCatalogError extends Error {
  statusCode: number;
  code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'SuperAdminCatalogError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type SuperAdminProductModerationAction =
  | 'hide'
  | 'restore'
  | 'approve_review'
  | 'flag_review'
  | 'activate'
  | 'deactivate';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

const PROTECTED_PRODUCT_FIELDS = new Set([
  'business',
  'businessId',
  'owner',
  'ownerId',
  'merchant',
  'merchantId',
  '_id',
  'skuKeys',
  'isDeleted',
  'deletedAt',
  'deletedBy',
  'rating',
  'reviewCount',
  'moderationStatus',
  'moderationReason',
  'moderatedBy',
  'moderatedAt',
  'moderationHistory',
  'createdAt',
]);

const PERMITTED_ADMIN_EDIT_FIELDS = new Set([
  'name',
  'shortDescription',
  'description',
  'brand',
  'price',
  'discountPrice',
  'stock',
  'lowStockThreshold',
  'trackInventory',
  'category',
  'categoryId',
  'sku',
  'weight',
  'dimensions',
  'tags',
  'images',
  'isAvailable',
  'editReason',
  'expectedUpdatedAt',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateIdOrThrow(rawId: unknown, label: string): string {
  const trimmed = String(rawId || '').trim();
  if (!trimmed || !VALID_ID_RE.test(trimmed)) {
    throw new SuperAdminCatalogError(400, `Invalid ${label}.`);
  }
  return trimmed;
}

export function deriveStockStatus(product: any): 'in_stock' | 'low_stock' | 'out_of_stock' | 'untracked' {
  const hasVariants = Boolean(product?.hasVariants && Array.isArray(product?.variants) && product.variants.length > 0);
  if (!hasVariants && product?.trackInventory === false) {
    return 'untracked';
  }
  const stock = Math.max(0, Number(product?.stock || 0));
  if (stock <= 0) return 'out_of_stock';
  const threshold = Number(product?.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD);
  if (stock <= threshold) return 'low_stock';
  return 'in_stock';
}

export function deriveLifecycleStatus(
  product: any
): 'active' | 'inactive' | 'hidden' | 'pending_review' | 'archived' {
  if (product?.isDeleted) return 'archived';
  if (product?.moderationStatus === 'hidden') return 'hidden';
  if (!product?.isAvailable) return 'inactive';
  if (product?.moderationStatus === 'pending_review') return 'pending_review';
  return 'active';
}

function serializeProductSummary(
  doc: any,
  inactiveCategories: Array<{ _id?: any; name: string; slug?: string }>
) {
  const allVariants = Array.isArray(doc.variants) ? doc.variants : [];
  const hasVariants = Boolean(doc.hasVariants && allVariants.length > 0);
  const price = Number(doc.price || 0);
  const discountPrice =
    doc.discountPrice !== null && doc.discountPrice !== undefined
      ? Number(doc.discountPrice)
      : null;
  const effectivePrice =
    discountPrice !== null && discountPrice >= 0 ? discountPrice : price;
  const bizDoc = doc.bizDoc || (typeof doc.business === 'object' ? doc.business : null);
  const ownerDoc = doc.ownerDoc || null;

  return {
    _id: String(doc._id),
    name: String(doc.name || ''),
    shortDescription: String(doc.shortDescription || ''),
    brand: String(doc.brand || ''),
    sku: String(doc.sku || ''),
    category: String(doc.category || 'General'),
    categoryId: doc.categoryId ? String(doc.categoryId) : null,
    categoryIsInactive: isProductInInactiveCategory(doc, inactiveCategories),
    images: Array.isArray(doc.images) ? doc.images : [],
    price,
    discountPrice,
    effectivePrice,
    stock: Number(doc.stock || 0),
    lowStockThreshold:
      typeof doc.lowStockThreshold === 'number'
        ? doc.lowStockThreshold
        : DEFAULT_LOW_STOCK_THRESHOLD,
    trackInventory: doc.trackInventory !== false,
    stockStatus: deriveStockStatus(doc),
    hasVariants,
    variantsCount: allVariants.length,
    isAvailable: Boolean(doc.isAvailable),
    isDeleted: Boolean(doc.isDeleted),
    deletedAt: doc.deletedAt || null,
    moderationStatus: (doc.moderationStatus || 'approved') as 'approved' | 'pending_review' | 'hidden',
    moderationReason: String(doc.moderationReason || ''),
    moderatedBy: doc.moderatedBy ? String(doc.moderatedBy) : null,
    moderatedAt: doc.moderatedAt || null,
    lifecycleStatus: deriveLifecycleStatus(doc),
    rating: Number(doc.rating || 0),
    reviewCount: Number(doc.reviewCount || 0),
    business: {
      _id: String(bizDoc?._id || doc.business || ''),
      name: String(bizDoc?.name || 'Unknown Store'),
      slug: String(bizDoc?.slug || ''),
      status: String(bizDoc?.status || 'unknown'),
      city: String(bizDoc?.city || ''),
    },
    merchant: {
      _id: String(ownerDoc?._id || bizDoc?.owner || ''),
      name: String(ownerDoc?.name || 'Merchant'),
      email: String(ownerDoc?.email || ''),
      status: String(ownerDoc?.status || 'active'),
    },
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function listSuperAdminProducts(params: {
  q?: unknown;
  category?: unknown;
  merchantId?: unknown;
  businessId?: unknown;
  stockStatus?: unknown;
  status?: unknown;
  includeArchived?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const rawCategory = typeof params.category === 'string' ? params.category.trim() : '';
  const rawMerchantId = typeof params.merchantId === 'string' ? params.merchantId.trim() : '';
  const rawBusinessId = typeof params.businessId === 'string' ? params.businessId.trim() : '';
  const rawStockStatus = typeof params.stockStatus === 'string' ? params.stockStatus.trim().toLowerCase() : 'all';
  const rawStatus = typeof params.status === 'string' ? params.status.trim().toLowerCase() : 'all';
  const includeArchived =
    params.includeArchived === true || String(params.includeArchived || '').toLowerCase() === 'true';

  const pageNum = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(params.limit || '15'), 10) || 15));

  const sortByRaw = typeof params.sortBy === 'string' ? params.sortBy.trim() : 'createdAt';
  const sortOrderNum = String(params.sortOrder || 'desc').toLowerCase() === 'asc' ? 1 : -1;

  let sortStage: Record<string, 1 | -1> = { createdAt: sortOrderNum, _id: sortOrderNum };
  if (sortByRaw === 'name') {
    sortStage = { name: sortOrderNum, _id: -1 };
  } else if (sortByRaw === 'price') {
    sortStage = { effectivePrice: sortOrderNum, createdAt: -1 };
  } else if (sortByRaw === 'stock') {
    sortStage = { stock: sortOrderNum, createdAt: -1 };
  } else if (sortByRaw === 'updatedAt') {
    sortStage = { updatedAt: sortOrderNum, _id: -1 };
  }

  const preMatch: Record<string, any> = {};
  if (rawBusinessId && rawBusinessId !== 'all') {
    preMatch.business = validateIdOrThrow(rawBusinessId, 'businessId');
  }

  // Lifecycle status filter
  if (rawStatus === 'archived') {
    preMatch.isDeleted = true;
  } else if (rawStatus === 'active' || rawStatus === 'published') {
    preMatch.isDeleted = { $ne: true };
    preMatch.isAvailable = true;
    preMatch.moderationStatus = { $ne: 'hidden' };
  } else if (rawStatus === 'inactive') {
    preMatch.isDeleted = { $ne: true };
    preMatch.isAvailable = false;
    preMatch.moderationStatus = { $ne: 'hidden' };
  } else if (rawStatus === 'hidden') {
    preMatch.isDeleted = { $ne: true };
    preMatch.moderationStatus = 'hidden';
  } else if (rawStatus === 'pending_review') {
    preMatch.isDeleted = { $ne: true };
    preMatch.moderationStatus = 'pending_review';
  } else if (rawStatus === 'all') {
    if (!includeArchived) {
      preMatch.isDeleted = { $ne: true };
    }
  } else {
    throw new SuperAdminCatalogError(
      400,
      `Invalid product status filter "${rawStatus}". Allowed: all, active, inactive, hidden, pending_review, archived.`
    );
  }

  // Stock status filter
  if (rawStockStatus && rawStockStatus !== 'all') {
    if (rawStockStatus === 'untracked') {
      preMatch.hasVariants = { $ne: true };
      preMatch.trackInventory = false;
    } else if (rawStockStatus === 'out_of_stock') {
      preMatch.$and = [
        ...(preMatch.$and || []),
        {
          $or: [
            { hasVariants: true, stock: { $lte: 0 } },
            { hasVariants: { $ne: true }, trackInventory: { $ne: false }, stock: { $lte: 0 } },
          ],
        },
      ];
    } else if (rawStockStatus === 'low_stock') {
      preMatch.$and = [
        ...(preMatch.$and || []),
        {
          $expr: {
            $and: [
              { $or: [{ $eq: ['$hasVariants', true] }, { $ne: ['$trackInventory', false] }] },
              { $gt: [{ $ifNull: ['$stock', 0] }, 0] },
              {
                $lte: [
                  { $ifNull: ['$stock', 0] },
                  { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK_THRESHOLD] },
                ],
              },
            ],
          },
        },
      ];
    } else if (rawStockStatus === 'in_stock') {
      preMatch.$and = [
        ...(preMatch.$and || []),
        {
          $or: [
            { hasVariants: { $ne: true }, trackInventory: false },
            {
              $expr: {
                $gt: [
                  { $ifNull: ['$stock', 0] },
                  { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK_THRESHOLD] },
                ],
              },
            },
          ],
        },
      ];
    } else {
      throw new SuperAdminCatalogError(
        400,
        `Invalid stockStatus filter "${rawStockStatus}". Allowed: all, in_stock, low_stock, out_of_stock, untracked.`
      );
    }
  }

  // Optional category filter (supports categoryId, name, or slug)
  if (rawCategory && rawCategory !== 'all') {
    const matchedCatDoc = await Category.findOne({
      $or: [
        { _id: rawCategory },
        { slug: rawCategory.toLowerCase() },
        { name: new RegExp(`^${escapeRegex(rawCategory)}$`, 'i') },
      ],
    })
      .select('_id name slug')
      .lean();

    if (matchedCatDoc) {
      const rxCat = new RegExp(`^${escapeRegex(matchedCatDoc.name)}$`, 'i');
      preMatch.$and = [
        ...(preMatch.$and || []),
        {
          $or: [{ categoryId: String(matchedCatDoc._id) }, { category: rxCat }],
        },
      ];
    } else {
      const rxCat = new RegExp(`^${escapeRegex(rawCategory)}$`, 'i');
      preMatch.category = rxCat;
    }
  }

  const pipeline: any[] = [
    ...(Object.keys(preMatch).length > 0 ? [{ $match: preMatch }] : []),
    {
      $lookup: {
        from: 'businesses',
        localField: 'business',
        foreignField: '_id',
        as: 'bizArr',
      },
    },
    {
      $addFields: {
        bizDoc: { $arrayElemAt: ['$bizArr', 0] },
        effectivePrice: {
          $cond: [
            { $and: [{ $ne: ['$discountPrice', null] }, { $gte: ['$discountPrice', 0] }] },
            '$discountPrice',
            '$price',
          ],
        },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'bizDoc.owner',
        foreignField: '_id',
        as: 'ownerArr',
      },
    },
    {
      $addFields: {
        ownerDoc: { $arrayElemAt: ['$ownerArr', 0] },
      },
    },
  ];

  const postLookupMatch: Record<string, any> = {};
  if (rawMerchantId && rawMerchantId !== 'all') {
    const cleanMerchantId = validateIdOrThrow(rawMerchantId, 'merchantId');
    postLookupMatch['ownerDoc._id'] = cleanMerchantId;
  }
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    postLookupMatch.$or = [
      { name: rx },
      { sku: rx },
      { brand: rx },
      { 'variants.sku': rx },
      { 'bizDoc.name': rx },
      { 'ownerDoc.name': rx },
      { 'ownerDoc.email': rx },
    ];
  }
  if (Object.keys(postLookupMatch).length > 0) {
    pipeline.push({ $match: postLookupMatch });
  }

  pipeline.push({
    $project: {
      bizArr: 0,
      ownerArr: 0,
      skuKeys: 0,
    },
  });

  pipeline.push({
    $facet: {
      items: [{ $sort: sortStage }, { $skip: (pageNum - 1) * limitNum }, { $limit: limitNum }],
      totalCount: [{ $count: 'count' }],
    },
  });

  const [aggResult, summaryAgg, allCategories, allBusinesses] = await Promise.all([
    Product.aggregate(pipeline),
    Product.aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: { $cond: [{ $ne: ['$isDeleted', true] }, 1, 0] } },
          active: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$isDeleted', true] },
                    { $eq: ['$isAvailable', true] },
                    { $ne: ['$moderationStatus', 'hidden'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          inactive: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$isDeleted', true] },
                    { $eq: ['$isAvailable', false] },
                    { $ne: ['$moderationStatus', 'hidden'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          hidden: {
            $sum: {
              $cond: [
                { $and: [{ $ne: ['$isDeleted', true] }, { $eq: ['$moderationStatus', 'hidden'] }] },
                1,
                0,
              ],
            },
          },
          pendingReview: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$isDeleted', true] },
                    { $eq: ['$moderationStatus', 'pending_review'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          lowStock: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$isDeleted', true] },
                    { $or: [{ $eq: ['$hasVariants', true] }, { $ne: ['$trackInventory', false] }] },
                    { $gt: [{ $ifNull: ['$stock', 0] }, 0] },
                    {
                      $lte: [
                        { $ifNull: ['$stock', 0] },
                        { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK_THRESHOLD] },
                      ],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
          outOfStock: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$isDeleted', true] },
                    { $or: [{ $eq: ['$hasVariants', true] }, { $ne: ['$trackInventory', false] }] },
                    { $lte: [{ $ifNull: ['$stock', 0] }, 0] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          archived: {
            $sum: { $cond: [{ $eq: ['$isDeleted', true] }, 1, 0] },
          },
        },
      },
    ]),
    Category.find().select('_id name slug isActive').sort({ name: 1 }).lean(),
    Business.find({ isDeleted: { $ne: true } }).select('_id name owner status').sort({ name: 1 }).lean(),
  ]);

  const ownerIds = Array.from(new Set(allBusinesses.map((b: any) => String(b.owner)).filter(Boolean)));
  const merchantUsers =
    ownerIds.length > 0
      ? await User.find({ _id: { $in: ownerIds } }).select('_id name email').sort({ name: 1 }).lean()
      : [];

  const inactiveCategories = allCategories.filter((c: any) => !c.isActive);
  const facet = aggResult[0] || { items: [], totalCount: [] };
  const totalFiltered = Number(facet.totalCount?.[0]?.count || 0);
  const rawItems = facet.items || [];
  const sRow = summaryAgg[0] || {};

  return {
    products: rawItems.map((doc: any) => serializeProductSummary(doc, inactiveCategories)),
    pagination: {
      page: pageNum,
      limit: limitNum,
      total: totalFiltered,
      totalPages: Math.max(1, Math.ceil(totalFiltered / limitNum)),
    },
    summary: {
      total: Number(sRow.total || 0),
      active: Number(sRow.active || 0),
      inactive: Number(sRow.inactive || 0),
      hidden: Number(sRow.hidden || 0),
      pendingReview: Number(sRow.pendingReview || 0),
      lowStock: Number(sRow.lowStock || 0),
      outOfStock: Number(sRow.outOfStock || 0),
      archived: Number(sRow.archived || 0),
    },
    filterOptions: {
      categories: allCategories.map((c: any) => ({
        _id: String(c._id),
        name: String(c.name),
        slug: String(c.slug),
        isActive: Boolean(c.isActive),
      })),
      merchants: merchantUsers.map((u: any) => ({
        _id: String(u._id),
        name: String(u.name || ''),
        email: String(u.email || ''),
      })),
      businesses: allBusinesses.map((b: any) => ({
        _id: String(b._id),
        name: String(b.name || ''),
        status: String(b.status || ''),
      })),
    },
  };
}

export async function getSuperAdminProductDetail(rawProductId: string) {
  const productId = validateIdOrThrow(rawProductId, 'productId');
  const product = await Product.findById(productId).select('-skuKeys').lean();
  if (!product) {
    throw new SuperAdminCatalogError(404, 'Product not found.', 'NOT_FOUND');
  }

  const [business, inactiveCategories, referencedOrdersCount, auditLogs] = await Promise.all([
    Business.findById(product.business)
      .select('_id owner name slug category city state status isDeleted')
      .lean(),
    Category.find({ isActive: false }).select('_id name slug').lean(),
    Order.countDocuments({ 'items.product': String(product._id) }),
    AuditLog.find({ targetType: 'product', targetId: String(product._id) })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean(),
  ]);

  const owner = business?.owner
    ? await User.findById(business.owner).select('_id name email phone role status').lean()
    : null;

  const summary = serializeProductSummary(
    { ...product, bizDoc: business, ownerDoc: owner },
    inactiveCategories
  );

  return {
    product: {
      ...summary,
      description: String(product.description || ''),
      weight: String(product.weight || ''),
      dimensions: String(product.dimensions || ''),
      tags: Array.isArray(product.tags) ? product.tags : [],
      attributes: product.attributes && typeof product.attributes === 'object' ? product.attributes : {},
      variantAttributes: Array.isArray(product.variantAttributes) ? product.variantAttributes : [],
      variants: Array.isArray(product.variants) ? product.variants : [],
      moderationHistory: Array.isArray(product.moderationHistory) ? product.moderationHistory : [],
      referencedOrdersCount,
    },
    auditLogs: auditLogs.map((log: any) => ({
      _id: String(log._id),
      action: String(log.action || ''),
      actorRole: String(log.actorRole || ''),
      actorEmail: String(log.actorEmail || ''),
      details: log.details || {},
      createdAt: log.createdAt,
    })),
  };
}

export async function updateSuperAdminProduct(params: {
  productId: string;
  payload: Record<string, unknown>;
  actor: { _id: string; email?: string; role: string };
}) {
  const productId = validateIdOrThrow(params.productId, 'productId');
  const body = params.payload || {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new SuperAdminCatalogError(400, 'Invalid product update payload.');
  }

  for (const key of Object.keys(body)) {
    if (PROTECTED_PRODUCT_FIELDS.has(key)) {
      throw new SuperAdminCatalogError(
        403,
        `Forbidden. Protected field "${key}" cannot be modified via SuperAdmin product edit.`,
        'PROTECTED_FIELD_FORBIDDEN'
      );
    }
    if (!PERMITTED_ADMIN_EDIT_FIELDS.has(key)) {
      throw new SuperAdminCatalogError(
        400,
        `Unsupported product field "${key}".`
      );
    }
  }

  const product = await Product.findById(productId);
  if (!product) {
    throw new SuperAdminCatalogError(404, 'Product not found.', 'NOT_FOUND');
  }

  // Concurrency check if client supplied updatedAt timestamp
  if (body.expectedUpdatedAt) {
    const clientTs = new Date(String(body.expectedUpdatedAt)).getTime();
    const dbTs = new Date(product.updatedAt).getTime();
    if (Number.isFinite(clientTs) && Math.abs(clientTs - dbTs) > 1000) {
      throw new SuperAdminCatalogError(
        409,
        'This product was modified by another operation. Please refresh before saving.',
        'CONCURRENT_EDIT_CONFLICT'
      );
    }
  }

  // Ownership integrity verify
  const business = await Business.findById(product.business).select('_id owner name slug status city isDeleted').lean();
  if (!business || business.isDeleted) {
    throw new SuperAdminCatalogError(404, 'Associated business for this product no longer exists.');
  }

  try {
    const previousUpdatedAt = product.updatedAt;
    const setUpdates: Record<string, any> = {};

    if (body.name !== undefined) {
      setUpdates.name = validateProductName(body.name);
    }
    if (body.shortDescription !== undefined) {
      setUpdates.shortDescription = validateOptionalText(body.shortDescription, 'Short description', 300);
    }
    if (body.description !== undefined) {
      setUpdates.description = validateOptionalText(body.description, 'Product description', 4000);
    }
    if (body.brand !== undefined) {
      setUpdates.brand = validateOptionalText(body.brand, 'Brand', 100);
    }
    if (body.weight !== undefined) {
      setUpdates.weight = validateOptionalText(body.weight, 'Weight', 60);
    }
    if (body.dimensions !== undefined) {
      setUpdates.dimensions = validateOptionalText(body.dimensions, 'Dimensions', 80);
    }
    if (body.tags !== undefined) {
      setUpdates.tags = validateProductTags(body.tags);
    }
    if (body.images !== undefined) {
      setUpdates.images = validateProductImages(body.images);
    }
    if (body.lowStockThreshold !== undefined) {
      setUpdates.lowStockThreshold = parseWholeNonNegativeInt(body.lowStockThreshold, 'Low stock threshold');
    }
    if (body.trackInventory !== undefined) {
      if (typeof body.trackInventory !== 'boolean') {
        throw new SuperAdminCatalogError(400, 'trackInventory must be a boolean.');
      }
      setUpdates.trackInventory = body.trackInventory;
    }

    if (body.isAvailable !== undefined) {
      if (typeof body.isAvailable !== 'boolean') {
        throw new SuperAdminCatalogError(400, 'isAvailable must be a boolean.');
      }
      if (body.isAvailable === true && (product.isDeleted || product.moderationStatus === 'hidden')) {
        throw new SuperAdminCatalogError(
          400,
          'Hidden or archived products must be restored through the moderation workflow before activation.',
          'MODERATION_RESTORE_REQUIRED'
        );
      }
      setUpdates.isAvailable = body.isAvailable;
    }

    if (body.category !== undefined || body.categoryId !== undefined) {
      const resolvedCat = await resolveProductCategoryInput({
        category: body.category !== undefined ? body.category : product.category,
        categoryId: body.categoryId !== undefined ? body.categoryId : null,
      });
      setUpdates.category = resolvedCat.category;
      setUpdates.categoryId = resolvedCat.categoryId;
    }

    if (!product.hasVariants) {
      const nextPrice =
        body.price !== undefined
          ? parseProductPrice(body.price, 'Selling price')
          : Number(product.price);
      if (body.discountPrice !== undefined) {
        setUpdates.discountPrice = parseOptionalDiscountPrice(body.discountPrice, nextPrice);
      } else if (
        body.price !== undefined &&
        product.discountPrice !== null &&
        product.discountPrice !== undefined &&
        product.discountPrice > nextPrice
      ) {
        throw new SuperAdminCatalogError(
          400,
          'Selling price cannot be reduced below current discount price without updating discount price.'
        );
      }
      if (body.price !== undefined) {
        setUpdates.price = nextPrice;
      }
      if (body.stock !== undefined) {
        setUpdates.stock = parseWholeNonNegativeInt(body.stock, 'Stock quantity');
      }
    }

    if (body.sku !== undefined) {
      const nextSku = normalizeSku(body.sku, 'SKU');
      if (product.sku && !nextSku && !product.hasVariants) {
        throw new SkuValidationError('Product SKU cannot be cleared once assigned.');
      }
      const nextSkuKeys = computeProductSkuKeys({
        hasVariants: Boolean(product.hasVariants),
        sku: nextSku,
        variants: product.variants,
      });
      await assertSkusUniqueAcrossCatalog({
        candidateSkus: nextSkuKeys,
        excludeProductId: String(product._id),
      });
      setUpdates.sku = nextSku;
      setUpdates.skuKeys = nextSkuKeys;
    }

    const editReason = typeof body.editReason === 'string' ? body.editReason.trim().slice(0, 300) : '';
    const historyEntry = {
      action: 'edited' as const,
      reason: editReason || 'Edited by SuperAdmin',
      actor: String(params.actor._id),
      actorEmail: params.actor.email || '',
      actorRole: params.actor.role,
      createdAt: new Date(),
    };

    const updated = await Product.findOneAndUpdate(
      { _id: productId, updatedAt: previousUpdatedAt },
      {
        $set: setUpdates,
        $push: { moderationHistory: historyEntry },
      },
      { returnDocument: 'after', projection: { skuKeys: 0 } }
    );

    if (!updated) {
      throw new SuperAdminCatalogError(
        409,
        'Concurrent product update detected. Please refresh and retry.',
        'CONCURRENT_EDIT_CONFLICT'
      );
    }

    await AuditLog.create({
      actor: String(params.actor._id),
      actorRole: params.actor.role,
      actorEmail: params.actor.email || '',
      action: 'superadmin.product.update',
      targetType: 'product',
      targetId: String(updated._id),
      details: {
        productName: updated.name,
        businessId: String(business._id),
        updatedFields: Object.keys(setUpdates),
        reason: editReason,
      },
    });

    const inactiveCategories = await Category.find({ isActive: false }).select('_id name slug').lean();
    const owner = await User.findById(business.owner).select('_id name email status').lean();
    return serializeProductSummary(
      { ...(updated.toObject ? updated.toObject() : updated), bizDoc: business, ownerDoc: owner },
      inactiveCategories
    );
  } catch (err: any) {
    if (err instanceof SuperAdminCatalogError) throw err;
    if (err instanceof ProductValidationError || err instanceof SkuValidationError) {
      throw new SuperAdminCatalogError(err.statusCode || 400, err.message);
    }
    throw err;
  }
}

export async function moderateSuperAdminProduct(params: {
  productId: string;
  action: SuperAdminProductModerationAction;
  reason?: string;
  actor: { _id: string; email?: string; role: string };
}) {
  const productId = validateIdOrThrow(params.productId, 'productId');
  const action = params.action;
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 500) : '';

  const product = await Product.findById(productId);
  if (!product) {
    throw new SuperAdminCatalogError(404, 'Product not found.', 'NOT_FOUND');
  }

  const business = await Business.findById(product.business)
    .select('_id owner name slug status city isDeleted')
    .lean();
  if (!business || business.isDeleted) {
    throw new SuperAdminCatalogError(404, 'Associated business not found.');
  }

  const priorIsDeleted = Boolean(product.isDeleted);
  const priorIsAvailable = Boolean(product.isAvailable);
  const priorModerationStatus = (product.moderationStatus || 'approved') as 'approved' | 'pending_review' | 'hidden';
  const now = new Date();

  const setUpdates: Record<string, any> = {};
  let historyAction: 'hidden' | 'restored' | 'approved_review' | 'flagged_review' | 'activated' | 'deactivated';
  let notifTitle = '';
  let notifMsg = '';

  if (action === 'hide') {
    if (priorIsDeleted) {
      throw new SuperAdminCatalogError(400, 'Archived products cannot be hidden. Restore the product instead.');
    }
    if (priorModerationStatus === 'hidden') {
      throw new SuperAdminCatalogError(409, 'Product is already hidden by moderation.', 'DUPLICATE_MODERATION_ACTION');
    }
    if (cleanReason.length < 3) {
      throw new SuperAdminCatalogError(400, 'A moderation reason (at least 3 characters) is required to hide a product.', 'REASON_REQUIRED');
    }
    setUpdates.moderationStatus = 'hidden';
    setUpdates.moderationReason = cleanReason;
    setUpdates.moderatedBy = String(params.actor._id);
    setUpdates.moderatedAt = now;
    setUpdates.isAvailable = false;
    historyAction = 'hidden';
    notifTitle = 'Product Hidden by SuperAdmin Moderation';
    notifMsg = `Your product "${product.name}" (${business.name}) was hidden and removed from customer discovery. Reason: ${cleanReason}`;
  } else if (action === 'restore') {
    if (!priorIsDeleted && priorModerationStatus !== 'hidden') {
      throw new SuperAdminCatalogError(
        409,
        'Product is neither archived nor hidden by moderation.',
        'DUPLICATE_MODERATION_ACTION'
      );
    }
    if (priorModerationStatus === 'hidden' && cleanReason.length < 3) {
      throw new SuperAdminCatalogError(
        400,
        'A moderation reason (at least 3 characters) is required when restoring a hidden product.',
        'REASON_REQUIRED'
      );
    }
    if (priorIsDeleted) {
      const candidateSkus = computeProductSkuKeys({
        hasVariants: Boolean(product.hasVariants),
        sku: product.sku,
        variants: product.variants,
      });
      await assertSkusUniqueAcrossCatalog({
        candidateSkus,
        excludeProductId: String(product._id),
      });
    }
    setUpdates.moderationStatus = 'approved';
    setUpdates.moderationReason = cleanReason || '';
    setUpdates.moderatedBy = String(params.actor._id);
    setUpdates.moderatedAt = now;
    setUpdates.isDeleted = false;
    setUpdates.deletedAt = null;
    setUpdates.deletedBy = null;
    setUpdates.isAvailable = true;
    historyAction = 'restored';
    notifTitle = 'Product Restored by SuperAdmin';
    notifMsg = `Your product "${product.name}" (${business.name}) has been restored and is now active again.${cleanReason ? ` Note: ${cleanReason}` : ''}`;
  } else if (action === 'deactivate') {
    if (priorIsDeleted || priorModerationStatus === 'hidden') {
      throw new SuperAdminCatalogError(400, 'Hidden or archived products are already excluded from listing.');
    }
    if (!priorIsAvailable) {
      throw new SuperAdminCatalogError(409, 'Product is already deactivated.', 'DUPLICATE_MODERATION_ACTION');
    }
    setUpdates.isAvailable = false;
    if (cleanReason) {
      setUpdates.moderationReason = cleanReason;
    }
    setUpdates.moderatedBy = String(params.actor._id);
    setUpdates.moderatedAt = now;
    historyAction = 'deactivated';
    notifTitle = 'Product Deactivated by SuperAdmin';
    notifMsg = `Your product "${product.name}" was deactivated.${cleanReason ? ` Reason: ${cleanReason}` : ''}`;
  } else if (action === 'activate') {
    if (priorIsDeleted || priorModerationStatus === 'hidden') {
      throw new SuperAdminCatalogError(
        400,
        'Hidden or archived products must be restored before they can be activated.'
      );
    }
    if (priorIsAvailable) {
      throw new SuperAdminCatalogError(409, 'Product is already active.', 'DUPLICATE_MODERATION_ACTION');
    }
    setUpdates.isAvailable = true;
    setUpdates.moderatedBy = String(params.actor._id);
    setUpdates.moderatedAt = now;
    historyAction = 'activated';
    notifTitle = 'Product Activated by SuperAdmin';
    notifMsg = `Your product "${product.name}" is now active in the marketplace.`;
  } else if (action === 'approve_review') {
    if (priorIsDeleted || priorModerationStatus === 'hidden') {
      throw new SuperAdminCatalogError(400, 'Hidden or archived products must be restored rather than review-approved.');
    }
    setUpdates.moderationStatus = 'approved';
    if (cleanReason) setUpdates.moderationReason = cleanReason;
    setUpdates.moderatedBy = String(params.actor._id);
    setUpdates.moderatedAt = now;
    historyAction = 'approved_review';
  } else if (action === 'flag_review') {
    if (priorIsDeleted || priorModerationStatus === 'hidden') {
      throw new SuperAdminCatalogError(400, 'Cannot flag a hidden or archived product for initial review.');
    }
    setUpdates.moderationStatus = 'pending_review';
    setUpdates.moderationReason = cleanReason || 'Flagged for catalog review';
    setUpdates.moderatedBy = String(params.actor._id);
    setUpdates.moderatedAt = now;
    historyAction = 'flagged_review';
  } else {
    throw new SuperAdminCatalogError(400, `Unsupported moderation action "${action}".`);
  }

  const historyEntry = {
    action: historyAction,
    reason: cleanReason || (historyAction === 'approved_review' ? 'Reviewed and cleared by SuperAdmin' : ''),
    actor: String(params.actor._id),
    actorEmail: params.actor.email || '',
    actorRole: params.actor.role,
    createdAt: now,
  };

  // Atomic concurrency check on prior state
  const updated = await Product.findOneAndUpdate(
    {
      _id: productId,
      isDeleted: priorIsDeleted,
      isAvailable: priorIsAvailable,
      ...(priorModerationStatus === 'approved'
        ? { moderationStatus: { $in: ['approved', null] } }
        : { moderationStatus: priorModerationStatus }),
    },
    {
      $set: setUpdates,
      $push: { moderationHistory: historyEntry },
    },
    { returnDocument: 'after', projection: { skuKeys: 0 } }
  );

  if (!updated) {
    throw new SuperAdminCatalogError(
      409,
      'Product state changed concurrently. Please refresh and try again.',
      'CONCURRENT_STATE_CONFLICT'
    );
  }

  if (notifTitle && business.owner) {
    await Notification.create({
      user: String(business.owner),
      title: notifTitle,
      message: notifMsg,
      type: 'product_moderation',
      relatedId: String(updated._id),
    });
  }

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: `superadmin.product.${action}`,
    targetType: 'product',
    targetId: String(updated._id),
    details: {
      productName: updated.name,
      businessId: String(business._id),
      previousStatus: { isAvailable: priorIsAvailable, isDeleted: priorIsDeleted, moderationStatus: priorModerationStatus },
      newStatus: {
        isAvailable: updated.isAvailable,
        isDeleted: updated.isDeleted,
        moderationStatus: updated.moderationStatus,
      },
      reason: cleanReason,
    },
  });

  const inactiveCategories = await Category.find({ isActive: false }).select('_id name slug').lean();
  const owner = await User.findById(business.owner).select('_id name email status').lean();
  return serializeProductSummary(
    { ...(updated.toObject ? updated.toObject() : updated), bizDoc: business, ownerDoc: owner },
    inactiveCategories
  );
}

export async function deleteOrArchiveSuperAdminProduct(params: {
  productId: string;
  mode?: 'archive' | 'permanent';
  reason?: string;
  actor: { _id: string; email?: string; role: string };
}) {
  const productId = validateIdOrThrow(params.productId, 'productId');
  const mode = params.mode === 'permanent' ? 'permanent' : 'archive';
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 500) : '';

  const product = await Product.findById(productId);
  if (!product) {
    throw new SuperAdminCatalogError(404, 'Product not found.', 'NOT_FOUND');
  }

  const business = await Business.findById(product.business).select('_id owner name slug status city').lean();
  const referencedOrdersCount = await Order.countDocuments({
    'items.product': String(product._id),
  });

  if (mode === 'permanent' && referencedOrdersCount > 0) {
    throw new SuperAdminCatalogError(
      409,
      `Cannot permanently delete "${product.name}" because ${referencedOrdersCount} historical order(s) reference it. Archive the listing instead to preserve order records.`,
      'ORDER_REFERENCES_EXIST'
    );
  }

  if (referencedOrdersCount > 0 || mode === 'archive') {
    const now = new Date();
    const archiveNote = cleanReason || 'Listing safely archived by SuperAdmin';
    const updated = await Product.findOneAndUpdate(
      { _id: productId },
      {
        $set: {
          isDeleted: true,
          isAvailable: false,
          moderationStatus: 'hidden',
          moderationReason: archiveNote,
          moderatedBy: String(params.actor._id),
          moderatedAt: now,
          deletedAt: now,
          deletedBy: String(params.actor._id),
        },
        $push: {
          moderationHistory: {
            action: 'archived',
            reason: archiveNote,
            actor: String(params.actor._id),
            actorEmail: params.actor.email || '',
            actorRole: params.actor.role,
            createdAt: now,
          },
        },
      },
      { returnDocument: 'after', projection: { skuKeys: 0 } }
    );

    if (business?.owner) {
      await Notification.create({
        user: String(business.owner),
        title: 'Product Archived by SuperAdmin',
        message: `Your product "${product.name}" was archived and removed from storefront visibility. Reason: ${archiveNote}`,
        type: 'product_moderation',
        relatedId: String(product._id),
      });
    }

    await AuditLog.create({
      actor: String(params.actor._id),
      actorRole: params.actor.role,
      actorEmail: params.actor.email || '',
      action: 'superadmin.product.archive',
      targetType: 'product',
      targetId: String(product._id),
      details: {
        productName: product.name,
        businessId: String(product.business),
        preservedOrdersCount: referencedOrdersCount,
        reason: archiveNote,
      },
    });

    const inactiveCategories = await Category.find({ isActive: false }).select('_id name slug').lean();
    const owner = business?.owner
      ? await User.findById(business.owner).select('_id name email status').lean()
      : null;

    return {
      archived: true,
      deleted: false,
      preservedOrdersCount: referencedOrdersCount,
      product: updated
        ? serializeProductSummary(
            { ...(updated.toObject ? updated.toObject() : updated), bizDoc: business, ownerDoc: owner },
            inactiveCategories
          )
        : null,
    };
  }

  // Zero historical orders AND explicit mode === 'permanent'
  await Product.findByIdAndDelete(productId);

  if (business?.owner) {
    await Notification.create({
      user: String(business.owner),
      title: 'Product Removed by SuperAdmin',
      message: `Your unpurchased product "${product.name}" was permanently removed by SuperAdmin.${cleanReason ? ` Reason: ${cleanReason}` : ''}`,
      type: 'product_moderation',
      relatedId: String(product._id),
    });
  }

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: 'superadmin.product.delete_permanent',
    targetType: 'product',
    targetId: String(product._id),
    details: {
      productName: product.name,
      businessId: String(product.business),
      preservedOrdersCount: 0,
      reason: cleanReason,
    },
  });

  return {
    archived: false,
    deleted: true,
    preservedOrdersCount: 0,
    product: null,
  };
}

// -------------------------------------------------------------
// SuperAdmin Category Management
// -------------------------------------------------------------

function categoryMatchFilterForRefs(category: { _id: any; name: string }) {
  const safeRx = new RegExp(`^${escapeRegex(category.name.trim())}$`, 'i');
  return {
    $or: [{ categoryId: String(category._id) }, { category: category.name }, { category: safeRx }],
  };
}

export async function listSuperAdminCategories(params: {
  q?: unknown;
  status?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const q = typeof params.q === 'string' ? params.q.trim().toLowerCase() : '';
  const status = typeof params.status === 'string' ? params.status.trim().toLowerCase() : 'all';
  const sortBy = typeof params.sortBy === 'string' ? params.sortBy.trim() : 'name';
  const sortOrder = String(params.sortOrder || 'asc').toLowerCase() === 'desc' ? -1 : 1;
  const pageNum = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(params.limit || '15'), 10) || 15));

  if (!['all', 'active', 'inactive'].includes(status)) {
    throw new SuperAdminCatalogError(400, `Invalid category status filter "${status}".`);
  }

  const [allCategories, allProducts, allBusinesses] = await Promise.all([
    Category.find().lean(),
    Product.find().select('_id category categoryId isDeleted isAvailable moderationStatus').lean(),
    Business.find({ isDeleted: { $ne: true } }).select('_id category status').lean(),
  ]);

  const enriched = allCategories.map((cat: any) => {
    const catSlug = (cat.slug || slugifyCategory(cat.name)).toLowerCase();
    const catIdStr = String(cat._id);

    const matchingProducts = allProducts.filter(
      (p: any) =>
        (p.categoryId && String(p.categoryId) === catIdStr) ||
        doesCategoryMatch(p.category, cat.name, catSlug)
    );
    const nonDeletedProducts = matchingProducts.filter((p: any) => !p.isDeleted);
    const activeProductCount = nonDeletedProducts.filter(
      (p: any) => p.isAvailable && p.moderationStatus !== 'hidden'
    ).length;
    const archivedProductCount = matchingProducts.length - nonDeletedProducts.length;
    const businessCount = allBusinesses.filter((b: any) =>
      doesCategoryMatch(b.category, cat.name, catSlug)
    ).length;

    return {
      _id: catIdStr,
      name: String(cat.name || ''),
      slug: catSlug,
      description: String(cat.description || ''),
      icon: String(cat.icon || 'Tag'),
      image: String(cat.image || ''),
      commissionRate: cat.commissionRate ?? null,
      isActive: Boolean(cat.isActive),
      productCount: nonDeletedProducts.length,
      activeProductCount,
      archivedProductCount,
      totalReferencedProducts: matchingProducts.length,
      businessCount,
      createdAt: cat.createdAt,
      updatedAt: cat.updatedAt,
    };
  });

  const summary = {
    total: enriched.length,
    active: enriched.filter(c => c.isActive).length,
    inactive: enriched.filter(c => !c.isActive).length,
    totalProductsAssociated: enriched.reduce((sum, c) => sum + c.productCount, 0),
  };

  let filtered = enriched;
  if (status === 'active') filtered = filtered.filter(c => c.isActive);
  else if (status === 'inactive') filtered = filtered.filter(c => !c.isActive);

  if (q) {
    filtered = filtered.filter(
      c =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => {
    if (sortBy === 'createdAt') {
      return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * sortOrder;
    }
    if (sortBy === 'productCount') {
      return (a.productCount - b.productCount) * sortOrder;
    }
    return a.name.localeCompare(b.name) * sortOrder;
  });

  const totalFiltered = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / limitNum));
  const paged = filtered.slice((pageNum - 1) * limitNum, pageNum * limitNum);

  return {
    categories: paged,
    summary,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total: totalFiltered,
      totalPages,
    },
  };
}

export async function getSuperAdminCategoryDetail(
  rawCategoryId: string,
  params?: { productsPage?: unknown; productsLimit?: unknown }
) {
  const categoryId = validateIdOrThrow(rawCategoryId, 'categoryId');
  const category = await Category.findById(categoryId).lean();
  if (!category) {
    throw new SuperAdminCatalogError(404, 'Category not found.', 'NOT_FOUND');
  }

  const pageNum = Math.max(1, parseInt(String(params?.productsPage || '1'), 10) || 1);
  const limitNum = Math.min(50, Math.max(1, parseInt(String(params?.productsLimit || '10'), 10) || 10));

  const prodFilter = {
    ...categoryMatchFilterForRefs({ _id: category._id, name: category.name }),
    isDeleted: { $ne: true },
  };

  const [totalProducts, totalAllReferencedProducts, associatedBusinesses, products, auditLogs] =
    await Promise.all([
      Product.countDocuments(prodFilter),
      Product.countDocuments(categoryMatchFilterForRefs({ _id: category._id, name: category.name })),
      Business.countDocuments({
        isDeleted: { $ne: true },
        category: new RegExp(`^${escapeRegex(category.name.trim())}$`, 'i'),
      }),
      Product.find(prodFilter)
        .select('-skuKeys')
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      AuditLog.find({ targetType: 'category', targetId: String(category._id) })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);

  const bizIds = Array.from(new Set(products.map((p: any) => String(p.business)).filter(Boolean)));
  const businesses =
    bizIds.length > 0
      ? await Business.find({ _id: { $in: bizIds } }).select('_id name slug status').lean()
      : [];
  const bizMap = new Map(businesses.map((b: any) => [String(b._id), b]));

  return {
    category: {
      _id: String(category._id),
      name: String(category.name),
      slug: String(category.slug),
      description: String(category.description || ''),
      icon: String(category.icon || 'Tag'),
      image: String(category.image || ''),
      isActive: Boolean(category.isActive),
      commissionRate: category.commissionRate ?? null,
      productCount: totalProducts,
      totalReferencedProducts: totalAllReferencedProducts,
      businessCount: associatedBusinesses,
      createdAt: category.createdAt,
      updatedAt: category.updatedAt,
    },
    products: {
      items: products.map((p: any) => ({
        _id: String(p._id),
        name: String(p.name),
        sku: String(p.sku || ''),
        price: Number(p.price || 0),
        discountPrice: p.discountPrice ?? null,
        stock: Number(p.stock || 0),
        images: Array.isArray(p.images) ? p.images : [],
        isAvailable: Boolean(p.isAvailable),
        moderationStatus: String(p.moderationStatus || 'approved'),
        lifecycleStatus: deriveLifecycleStatus(p),
        businessName: bizMap.get(String(p.business))?.name || 'Local Store',
        businessStatus: bizMap.get(String(p.business))?.status || 'unknown',
        createdAt: p.createdAt,
      })),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: totalProducts,
        totalPages: Math.max(1, Math.ceil(totalProducts / limitNum)),
      },
    },
    auditLogs: auditLogs.map((l: any) => ({
      _id: String(l._id),
      action: String(l.action || ''),
      actorRole: String(l.actorRole || ''),
      actorEmail: String(l.actorEmail || ''),
      details: l.details || {},
      createdAt: l.createdAt,
    })),
  };
}

export async function createSuperAdminCategory(params: {
  name: unknown;
  description?: unknown;
  icon?: unknown;
  image?: unknown;
  isActive?: unknown;
  actor: { _id: string; email?: string; role: string };
}) {
  const rawName = typeof params.name === 'string' ? params.name.trim().replace(/\s+/g, ' ') : '';
  if (rawName.length < 2 || rawName.length > 80) {
    throw new SuperAdminCatalogError(400, 'Category name must be between 2 and 80 characters.');
  }

  const slug = slugifyCategory(rawName);
  if (!slug) {
    throw new SuperAdminCatalogError(400, 'Category name must contain valid alphanumeric characters.');
  }

  const normalized = normalizeCategoryName(rawName);
  const existing = await Category.find().select('_id name slug').lean();
  const duplicate = existing.find(
    c =>
      normalizeCategoryName(c.name) === normalized ||
      (c.slug && c.slug.toLowerCase() === slug)
  );
  if (duplicate) {
    throw new SuperAdminCatalogError(
      409,
      `Category "${duplicate.name}" already exists (duplicate normalized name or slug).`,
      'DUPLICATE_CATEGORY'
    );
  }

  let safeImage = '';
  if (params.image !== undefined && String(params.image).trim() !== '') {
    const imgCheck = validateImageAssetInput(params.image, { category: 'category' });
    if (!imgCheck.valid) {
      throw new SuperAdminCatalogError(400, imgCheck.message);
    }
    safeImage = imgCheck.url;
  }

  const cleanDesc =
    typeof params.description === 'string' ? params.description.trim().slice(0, 500) : '';
  const cleanIcon =
    typeof params.icon === 'string' && params.icon.trim() ? params.icon.trim().slice(0, 40) : 'Tag';
  const isActive = params.isActive !== undefined ? Boolean(params.isActive) : true;

  const created = await Category.create({
    name: rawName,
    slug,
    description: cleanDesc,
    icon: cleanIcon,
    image: safeImage,
    isActive,
  });

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: 'superadmin.category.create',
    targetType: 'category',
    targetId: String(created._id),
    details: { name: created.name, slug: created.slug, isActive: created.isActive },
  });

  return created;
}

export async function updateSuperAdminCategory(params: {
  categoryId: string;
  name?: unknown;
  description?: unknown;
  icon?: unknown;
  image?: unknown;
  isActive?: unknown;
  actor: { _id: string; email?: string; role: string };
}) {
  const categoryId = validateIdOrThrow(params.categoryId, 'categoryId');
  const category = await Category.findById(categoryId);
  if (!category) {
    throw new SuperAdminCatalogError(404, 'Category not found.', 'NOT_FOUND');
  }

  const oldName = String(category.name);
  let nameChanged = false;

  if (params.name !== undefined) {
    const cleanName = typeof params.name === 'string' ? params.name.trim().replace(/\s+/g, ' ') : '';
    if (cleanName.length < 2 || cleanName.length > 80) {
      throw new SuperAdminCatalogError(400, 'Category name must be between 2 and 80 characters.');
    }
    const nextSlug = slugifyCategory(cleanName);
    if (!nextSlug) {
      throw new SuperAdminCatalogError(400, 'Category name must contain valid alphanumeric characters.');
    }
    const normalized = normalizeCategoryName(cleanName);
    const others = await Category.find({ _id: { $ne: categoryId } }).select('_id name slug').lean();
    const duplicate = others.find(
      c =>
        normalizeCategoryName(c.name) === normalized ||
        (c.slug && c.slug.toLowerCase() === nextSlug)
    );
    if (duplicate) {
      throw new SuperAdminCatalogError(
        409,
        `Category "${duplicate.name}" already exists (duplicate normalized name or slug).`,
        'DUPLICATE_CATEGORY'
      );
    }

    nameChanged = cleanName !== oldName;
    category.name = cleanName;
    category.slug = nextSlug;
  }

  if (params.description !== undefined) {
    category.description = typeof params.description === 'string' ? params.description.trim().slice(0, 500) : '';
  }
  if (params.icon !== undefined) {
    category.icon =
      typeof params.icon === 'string' && params.icon.trim() ? params.icon.trim().slice(0, 40) : 'Tag';
  }
  const previousCatImage = String(category.image || '');
  if (params.image !== undefined) {
    if (String(params.image || '').trim() === '') {
      category.image = '';
    } else {
      const imgCheck = validateImageAssetInput(params.image, { category: 'category' });
      if (!imgCheck.valid) {
        throw new SuperAdminCatalogError(400, imgCheck.message);
      }
      category.image = imgCheck.url;
    }
  }
  if (params.isActive !== undefined) {
    if (typeof params.isActive !== 'boolean') {
      throw new SuperAdminCatalogError(400, 'isActive must be a boolean.');
    }
    category.isActive = params.isActive;
  }

  await category.save();
  if (params.image !== undefined) {
    await reconcileOwnedImageReplacements({
      previousUrls: [previousCatImage],
      nextUrls: [category.image],
      ownerId: String(params.actor._id),
      isAdmin: true,
      entityType: 'category',
      entityId: String(category._id),
    });
  }

  // Propagate category rename cleanly across linked products and businesses
  if (nameChanged) {
    const oldRx = new RegExp(`^${escapeRegex(oldName.trim())}$`, 'i');
    await Promise.all([
      Product.updateMany(
        { $or: [{ categoryId: String(category._id) }, { category: oldRx }] },
        { $set: { category: category.name, categoryId: String(category._id) } }
      ),
      Business.updateMany(
        { category: oldRx },
        { $set: { category: category.name } }
      ),
    ]);
  }

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: 'superadmin.category.update',
    targetType: 'category',
    targetId: String(category._id),
    details: {
      oldName,
      newName: category.name,
      nameChanged,
      isActive: category.isActive,
    },
  });

  return category;
}

export async function toggleSuperAdminCategoryStatus(params: {
  categoryId: string;
  isActive?: boolean;
  reason?: string;
  actor: { _id: string; email?: string; role: string };
}) {
  const categoryId = validateIdOrThrow(params.categoryId, 'categoryId');
  const category = await Category.findById(categoryId);
  if (!category) {
    throw new SuperAdminCatalogError(404, 'Category not found.', 'NOT_FOUND');
  }

  const targetActive =
    typeof params.isActive === 'boolean' ? params.isActive : !Boolean(category.isActive);

  if (targetActive === Boolean(category.isActive)) {
    throw new SuperAdminCatalogError(
      409,
      `Category "${category.name}" is already ${targetActive ? 'active' : 'inactive'}.`,
      'DUPLICATE_STATUS_TRANSITION'
    );
  }

  category.isActive = targetActive;
  await category.save();

  const affectedProductsCount = await Product.countDocuments({
    ...categoryMatchFilterForRefs({ _id: category._id, name: category.name }),
    isDeleted: { $ne: true },
  });

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: 'superadmin.category.toggle',
    targetType: 'category',
    targetId: String(category._id),
    details: {
      name: category.name,
      isActive: category.isActive,
      affectedProductsCount,
      reason: typeof params.reason === 'string' ? params.reason.trim() : '',
    },
  });

  return { category, affectedProductsCount };
}

export async function deleteSuperAdminCategory(params: {
  categoryId: string;
  reassignToCategoryId?: unknown;
  actor: { _id: string; email?: string; role: string };
}) {
  const categoryId = validateIdOrThrow(params.categoryId, 'categoryId');
  const category = await Category.findById(categoryId);
  if (!category) {
    throw new SuperAdminCatalogError(404, 'Category not found.', 'NOT_FOUND');
  }

  const refFilter = categoryMatchFilterForRefs({ _id: category._id, name: category.name });
  const safeBizRx = new RegExp(`^${escapeRegex(category.name.trim())}$`, 'i');

  const [referencedProductsCount, referencedBusinessesCount] = await Promise.all([
    Product.countDocuments(refFilter),
    Business.countDocuments({ isDeleted: { $ne: true }, category: safeBizRx }),
  ]);

  let reassignedTo: { _id: string; name: string } | null = null;

  if (referencedProductsCount > 0 || referencedBusinessesCount > 0) {
    const rawTarget =
      typeof params.reassignToCategoryId === 'string' ? params.reassignToCategoryId.trim() : '';
    if (!rawTarget) {
      throw new SuperAdminCatalogError(
        400,
        `Cannot delete category "${category.name}" because ${referencedProductsCount} product(s) and ${referencedBusinessesCount} store(s) reference it. Select an active replacement category to reassign them first, or deactivate the category instead.`,
        'CATEGORY_IN_USE'
      );
    }

    const targetId = validateIdOrThrow(rawTarget, 'reassignToCategoryId');
    if (targetId === categoryId) {
      throw new SuperAdminCatalogError(400, 'Replacement category must be different from the deleted category.');
    }

    const targetCategory = await Category.findById(targetId).lean();
    if (!targetCategory) {
      throw new SuperAdminCatalogError(404, 'Selected replacement category was not found.');
    }
    if (!targetCategory.isActive) {
      throw new SuperAdminCatalogError(
        400,
        `Replacement category "${targetCategory.name}" is inactive. Choose an active replacement category.`
      );
    }

    await Promise.all([
      Product.updateMany(refFilter, {
        $set: {
          category: targetCategory.name,
          categoryId: String(targetCategory._id),
        },
      }),
      Business.updateMany({ category: safeBizRx }, { $set: { category: targetCategory.name } }),
    ]);

    reassignedTo = {
      _id: String(targetCategory._id),
      name: String(targetCategory.name),
    };
  }

  await Category.findByIdAndDelete(categoryId);

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: reassignedTo
      ? 'superadmin.category.delete_with_reassignment'
      : 'superadmin.category.delete',
    targetType: 'category',
    targetId: String(category._id),
    details: {
      deletedName: category.name,
      referencedProductsCount,
      referencedBusinessesCount,
      reassignedTo,
    },
  });

  return {
    deleted: true,
    deletedCategoryName: category.name,
    reassignedProductsCount: reassignedTo ? referencedProductsCount : 0,
    reassignedBusinessesCount: reassignedTo ? referencedBusinessesCount : 0,
    reassignedTo,
  };
}
