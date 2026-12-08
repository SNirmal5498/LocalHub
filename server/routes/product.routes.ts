import { Router, Response } from 'express';
import { Product, Business, Category, Order } from '../db/db.js';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import { escapeRegex } from '../utils/offerHelpers.js';
import {
  doesCategoryMatch,
  hydrateAccessibleProductsByIds,
  isProductInInactiveCategory,
  queryMarketplaceProducts,
  slugifyCategory,
} from '../services/productQuery.js';
import {
  buildVariantCombinations,
  computeProductSummaryFromVariants,
  SanitizedVariant,
  validateAndNormalizeVariant,
  validateVariantCollection,
  VariantValidationError,
} from '../utils/variantValidation.js';
import {
  computeProductSkuKeys,
  formatDuplicateSkuDbMessage,
  isDuplicateSkuKeyError,
  normalizeSku,
  SkuValidationError,
} from '../utils/skuValidation.js';
import { assertSkusUniqueAcrossCatalog } from '../services/sku.service.js';
import {
  DEFAULT_LOW_STOCK_THRESHOLD,
  parseOptionalDiscountPrice,
  parseProductPrice,
  parseWholeNonNegativeInt,
  ProductValidationError,
  resolveProductCategoryInput,
  validateOptionalText,
  validateProductAttributes,
  validateProductImages,
  validateProductName,
  validateProductTags,
} from '../utils/productValidation.js';
import {
  recordInventoryMovementEntry,
  syncLowStockAlertForProduct,
} from '../services/inventory.service.js';
import { reconcileOwnedImageReplacements } from '../services/secureUpload.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const publicSearchLimiter = createRateLimiter(RATE_LIMIT_POLICIES.publicSearch);
const merchantCatalogWriteLimiter = createRateLimiter(RATE_LIMIT_POLICIES.merchantCatalogWrite);

function formatProductPayload(doc: any, includeInactiveVariants: boolean) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  delete plain.skuKeys;
  const allVariants: SanitizedVariant[] = Array.isArray(plain.variants) ? plain.variants : [];
  const hasVariants = Boolean(plain.hasVariants && allVariants.length > 0);
  const visibleVariants = includeInactiveVariants
    ? allVariants
    : allVariants.filter(v => v.isActive !== false);

  const summary = hasVariants ? computeProductSummaryFromVariants(allVariants) : null;

  return {
    ...plain,
    shortDescription: plain.shortDescription || '',
    brand: plain.brand || '',
    categoryId: plain.categoryId || null,
    attributes: plain.attributes && typeof plain.attributes === 'object' ? plain.attributes : {},
    weight: plain.weight || '',
    dimensions: plain.dimensions || '',
    lowStockThreshold:
      typeof plain.lowStockThreshold === 'number'
        ? plain.lowStockThreshold
        : DEFAULT_LOW_STOCK_THRESHOLD,
    trackInventory: plain.trackInventory !== false,
    isDeleted: Boolean(plain.isDeleted),
    moderationStatus: plain.moderationStatus || 'approved',
    moderationReason: plain.moderationReason || '',
    moderatedAt: plain.moderatedAt || null,
    hasVariants,
    variants: visibleVariants,
    variantAttributes: summary ? summary.variantAttributes : [],
    minVariantPrice: summary ? summary.minVariantPrice : null,
    maxVariantPrice: summary ? summary.maxVariantPrice : null,
  };
}

async function authorizeProductWrite(
  productId: string,
  user: NonNullable<AuthRequest['user']>,
  unauthorizedMessage: string,
  requireActiveBusiness = true,
  allowDeleted = false
) {
  const product = await Product.findById(productId);
  if (!product) {
    return { status: 404 as const, message: 'Product not found.' };
  }

  const business = await Business.findById(product.business);
  if (!business || business.isDeleted) {
    return { status: 404 as const, message: 'Associated business not found.' };
  }

  const admin = isAdminRole(user.role);
  if (!admin && String(business.owner) !== String(user._id)) {
    return { status: 403 as const, message: unauthorizedMessage };
  }
  if (requireActiveBusiness && !admin && business.status !== 'active') {
    return {
      status: 403 as const,
      message: 'Storefront must be approved and active before managing products.',
    };
  }
  if (!allowDeleted && product.isDeleted) {
    return {
      status: 400 as const,
      message: 'This product has been deleted/archived. Restore it before modifying.',
    };
  }

  return { status: 200 as const, product, business, isAdmin: admin };
}

function applyVariantSummaryUpdate(product: any, variants: SanitizedVariant[]) {
  const summary = computeProductSummaryFromVariants(variants);
  product.variants = variants;
  product.hasVariants = summary.hasVariants;
  product.variantAttributes = summary.variantAttributes;
  if (summary.hasVariants) {
    product.stock = summary.totalActiveStock;
    product.trackInventory = true;
    if (summary.lowestEffectiveVariant) {
      product.price = summary.lowestEffectiveVariant.price;
      product.discountPrice = summary.lowestEffectiveVariant.discountPrice;
    }
  } else {
    product.stock = 0;
  }
}

function handleProductRouteError(res: Response, error: any) {
  if (
    error instanceof VariantValidationError ||
    error instanceof ProductValidationError ||
    error instanceof SkuValidationError
  ) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  if (isDuplicateSkuKeyError(error)) {
    return res.status(400).json({ success: false, message: formatDuplicateSkuDbMessage(error) });
  }
  return res.status(500).json({ success: false, message: error?.message || 'Unexpected product error.' });
}

// Marketplace product search & advanced filtering (delegates to shared MongoDB query service)
router.get('/', publicSearchLimiter, async (req, res) => {
  try {
    const result = await queryMarketplaceProducts(req.query);
    return res.status(result.statusCode).json(result.body);
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Lightweight autocomplete suggestions for marketplace search (active stores, active categories & available products only)
router.get('/suggestions', async (req, res) => {
  try {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';
    if (rawQ.length < 2) {
      return res.json({
        success: true,
        data: { products: [], categories: [], businesses: [] },
      });
    }

    const [activeBusinesses, inactiveCategories] = await Promise.all([
      Business.find({
        status: 'active',
        isDeleted: { $ne: true },
      })
        .select('_id name slug city category')
        .lean(),
      Category.find({ isActive: false }).select('name slug').lean(),
    ]);

    if (activeBusinesses.length === 0) {
      return res.json({
        success: true,
        data: { products: [], categories: [], businesses: [] },
      });
    }

    const isCategoryInactive = (catVal?: string | null) =>
      Boolean(catVal) &&
      inactiveCategories.some(ic =>
        doesCategoryMatch(catVal, ic.name, ic.slug || slugifyCategory(ic.name))
      );

    const bizMap = new Map(activeBusinesses.map(b => [String(b._id), b]));
    const activeBizIds = Array.from(bizMap.keys());
    const rx = new RegExp(escapeRegex(rawQ), 'i');

    const [matchingProducts, distinctCategories] = await Promise.all([
      Product.find({
        business: { $in: activeBizIds },
        isDeleted: { $ne: true },
        isAvailable: true,
        $or: [
          { stock: { $gt: 0 } },
          { hasVariants: { $ne: true }, trackInventory: false },
          { variants: { $elemMatch: { isActive: true, stock: { $gt: 0 } } } },
        ],
        $and: [
          {
            $or: [
              { name: rx },
              { brand: rx },
              { sku: rx },
              { 'variants.sku': rx },
              { 'variants.name': rx },
              { category: rx },
              { tags: rx },
            ],
          },
        ],
      })
        .select('_id name category price discountPrice images business sku hasVariants variants')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      Product.distinct('category', {
        business: { $in: activeBizIds },
        isDeleted: { $ne: true },
        isAvailable: true,
        category: rx,
      }),
    ]);

    const products = matchingProducts
      .filter((p: any) => !isCategoryInactive(p.category))
      .slice(0, 6)
      .map((p: any) => {
        const biz = bizMap.get(String(p.business));
        return {
          _id: String(p._id),
          name: p.name,
          category: p.category,
          price: p.discountPrice ?? p.price,
          image: Array.isArray(p.images) ? p.images[0] : '',
          businessName: biz?.name || '',
        };
      });

    const categories = (distinctCategories as string[])
      .filter(cat => Boolean(cat) && !isCategoryInactive(cat))
      .slice(0, 4);

    const businesses = activeBusinesses
      .filter(b => rx.test(b.name || ''))
      .slice(0, 4)
      .map(b => ({
        _id: String(b._id),
        name: b.name,
        slug: b.slug,
        city: b.city,
      }));

    return res.json({
      success: true,
      data: { products, categories, businesses },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Approved merchant product management listing with search, filters, sorting, counts, and pagination
router.get('/merchant', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const isAdmin = isAdminRole(req.user!.role);
    const {
      businessId,
      q,
      category,
      status = 'all',
      sort = 'recent',
      page: rawPage = '1',
      limit: rawLimit = '12',
    } = req.query;

    const parsedPage = Math.max(1, parseInt(String(rawPage), 10) || 1);
    const parsedLimit = Math.min(50, Math.max(1, parseInt(String(rawLimit), 10) || 12));

    let scopedBizIds: string[] = [];
    if (typeof businessId === 'string' && businessId.trim()) {
      const requestedBizId = businessId.trim();
      const biz = await Business.findById(requestedBizId).select('_id owner status isDeleted');
      if (!biz || biz.isDeleted) {
        return res.status(404).json({ success: false, message: 'Business not found.' });
      }
      if (!isAdmin && String(biz.owner) !== String(req.user!._id)) {
        return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
      }
      if (!isAdmin && biz.status !== 'active') {
        return res.status(403).json({
          success: false,
          message: 'Storefront must be approved and active to manage catalog products.',
        });
      }
      scopedBizIds = [String(biz._id)];
    } else if (!isAdmin) {
      const owned = await Business.find({
        owner: String(req.user!._id),
        status: 'active',
        isDeleted: { $ne: true },
      }).select('_id');
      scopedBizIds = owned.map(b => String(b._id));
      if (scopedBizIds.length === 0) {
        return res.status(403).json({
          success: false,
          message: 'An approved and active storefront is required to manage products.',
        });
      }
    }

    const baseScope: Record<string, any> =
      scopedBizIds.length > 0 ? { business: { $in: scopedBizIds } } : {};

    const andConditions: Record<string, any>[] = [];
    if (Object.keys(baseScope).length > 0) {
      andConditions.push(baseScope);
    }

    const normalizedStatus = typeof status === 'string' ? status.trim() : 'all';
    if (normalizedStatus === 'archived') {
      andConditions.push({ isDeleted: true });
    } else {
      andConditions.push({ isDeleted: { $ne: true } });
      if (normalizedStatus === 'active') {
        andConditions.push({ isAvailable: true });
      } else if (normalizedStatus === 'inactive') {
        andConditions.push({ isAvailable: false });
      } else if (normalizedStatus === 'out_of_stock') {
        andConditions.push({
          $or: [
            { hasVariants: { $ne: true }, trackInventory: { $ne: false }, stock: { $lte: 0 } },
            { hasVariants: true, stock: { $lte: 0 } },
          ],
        });
      } else if (normalizedStatus === 'low_stock') {
        andConditions.push({
          isAvailable: true,
          $expr: {
            $and: [
              { $or: [{ $eq: ['$hasVariants', true] }, { $ne: ['$trackInventory', false] }] },
              { $gt: ['$stock', 0] },
              { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK_THRESHOLD] }] },
            ],
          },
        });
      }
    }

    if (typeof category === 'string' && category.trim() && category !== 'all') {
      const rxCat = new RegExp(`^${escapeRegex(category.trim())}$`, 'i');
      andConditions.push({ category: rxCat });
    }

    if (typeof q === 'string' && q.trim()) {
      const rx = new RegExp(escapeRegex(q.trim()), 'i');
      andConditions.push({
        $or: [
          { name: rx },
          { sku: rx },
          { brand: rx },
          { tags: rx },
          { 'variants.sku': rx },
          { 'variants.name': rx },
        ],
      });
    }

    const filterQuery = andConditions.length > 1 ? { $and: andConditions } : andConditions[0] || {};

    const sortKey = typeof sort === 'string' ? sort.trim() : 'recent';
    let sortSpec: Record<string, 1 | -1> = { createdAt: -1, _id: -1 };
    if (sortKey === 'updated') sortSpec = { updatedAt: -1, _id: -1 };
    else if (sortKey === 'name_asc') sortSpec = { name: 1, _id: 1 };
    else if (sortKey === 'price_asc') sortSpec = { price: 1, _id: -1 };
    else if (sortKey === 'price_desc') sortSpec = { price: -1, _id: -1 };
    else if (sortKey === 'stock_asc') sortSpec = { stock: 1, _id: -1 };

    const skip = (parsedPage - 1) * parsedLimit;

    const [total, items, summaryAgg] = await Promise.all([
      Product.countDocuments(filterQuery),
      Product.find(filterQuery)
        .select('-moderationHistory -skuKeys')
        .sort(sortSpec)
        .skip(skip)
        .limit(parsedLimit)
        .lean(),
      Product.aggregate([
        ...(Object.keys(baseScope).length > 0 ? [{ $match: baseScope }] : []),
        {
          $group: {
            _id: null,
            total: { $sum: { $cond: [{ $ne: ['$isDeleted', true] }, 1, 0] } },
            active: {
              $sum: {
                $cond: [
                  { $and: [{ $ne: ['$isDeleted', true] }, { $eq: ['$isAvailable', true] }] },
                  1,
                  0,
                ],
              },
            },
            inactive: {
              $sum: {
                $cond: [
                  { $and: [{ $ne: ['$isDeleted', true] }, { $eq: ['$isAvailable', false] }] },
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
                      {
                        $or: [
                          { $eq: ['$hasVariants', true] },
                          { $ne: ['$trackInventory', false] },
                        ],
                      },
                      { $lte: [{ $ifNull: ['$stock', 0] }, 0] },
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
                      { $eq: ['$isAvailable', true] },
                      {
                        $or: [
                          { $eq: ['$hasVariants', true] },
                          { $ne: ['$trackInventory', false] },
                        ],
                      },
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
            archived: {
              $sum: { $cond: [{ $eq: ['$isDeleted', true] }, 1, 0] },
            },
          },
        },
      ]),
    ]);

    const countsRow = summaryAgg[0] || {};
    const totalPages = Math.max(1, Math.ceil(total / parsedLimit));
    const inactiveCategories = await Category.find({ isActive: false }).select('_id name slug').lean();

    return res.json({
      success: true,
      data: items.map(p => ({
        ...formatProductPayload(p, true),
        categoryIsInactive: isProductInInactiveCategory(p, inactiveCategories),
      })),
      counts: {
        total: Number(countsRow.total || 0),
        active: Number(countsRow.active || 0),
        inactive: Number(countsRow.inactive || 0),
        lowStock: Number(countsRow.lowStock || 0),
        outOfStock: Number(countsRow.outOfStock || 0),
        archived: Number(countsRow.archived || 0),
      },
      pagination: {
        total,
        page: parsedPage,
        limit: parsedLimit,
        totalPages,
        hasNextPage: parsedPage < totalPages,
        hasPrevPage: parsedPage > 1,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get products by business (checks storefront active status for public callers)
router.get('/business/:businessId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId)
      .select('_id owner status isDeleted')
      .lean();
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }
    const isPrivilegedViewer =
      req.user && (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));
    if (business.status !== 'active' && !isPrivilegedViewer) {
      return res.status(404).json({ success: false, message: 'Business products unavailable.' });
    }

    const queryFilter: Record<string, any> = {
      business: req.params.businessId,
      ...(isPrivilegedViewer && req.query.includeArchived === 'true'
        ? {}
        : { isDeleted: { $ne: true } }),
    };

    if (!isPrivilegedViewer) {
      queryFilter.isAvailable = true;
      queryFilter.moderationStatus = { $ne: 'hidden' };
      const inactiveCategories = await Category.find({ isActive: false }).select('_id name slug').lean();
      if (inactiveCategories.length > 0) {
        const inactiveCategoryIds = inactiveCategories.map(ic => String(ic._id)).filter(Boolean);
        if (inactiveCategoryIds.length > 0) {
          queryFilter.categoryId = { $nin: inactiveCategoryIds };
        }
        const distinctCats = (await Product.distinct('category', queryFilter)) as string[];
        const blockedCats = distinctCats.filter(cat =>
          inactiveCategories.some(ic => doesCategoryMatch(cat, ic.name, ic.slug || slugifyCategory(ic.name)))
        );
        if (blockedCats.length > 0) {
          queryFilter.category = { $nin: blockedCats };
        }
      }
    }

    const products = await Product.find(queryFilter)
      .select('-moderationHistory -skuKeys')
      .sort({ createdAt: -1 })
      .lean();
    return res.json({
      success: true,
      data: products.map(p => formatProductPayload(p, Boolean(isPrivilegedViewer))),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Stateless batch lookup of publicly accessible products by comma-separated IDs (does not record views)
router.get('/lookup', async (req, res) => {
  try {
    const rawIds = typeof req.query.ids === 'string' ? req.query.ids : '';
    const requestedIds = rawIds
      .split(',')
      .map(s => s.trim())
      .filter(s => Boolean(s) && s.length <= 100 && !/\s|\$|\./.test(s))
      .slice(0, 30);

    if (requestedIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const hydratedMap = await hydrateAccessibleProductsByIds(requestedIds);
    const ordered = requestedIds
      .map(id => hydratedMap.get(id))
      .filter(Boolean);

    return res.json({
      success: true,
      data: ordered,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get single product with storefront info (only exposes active non-deleted products from approved active storefronts to public)
router.get('/:id', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    const business = await Business.findById(product.business);
    const isPrivilegedViewer =
      req.user &&
      business &&
      (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));

    if (
      !business ||
      business.isDeleted ||
      (business.status !== 'active' && !isPrivilegedViewer) ||
      (product.isDeleted && !isPrivilegedViewer) ||
      (product.moderationStatus === 'hidden' && !isPrivilegedViewer)
    ) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const inactiveCategories = await Category.find({ isActive: false }).select('_id name slug').lean();
    const categoryIsInactive = isProductInInactiveCategory(product, inactiveCategories);
    if (!isPrivilegedViewer && categoryIsInactive) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const formatted = formatProductPayload(product, Boolean(isPrivilegedViewer));
    return res.json({
      success: true,
      data: {
        ...formatted,
        ...(isPrivilegedViewer ? { categoryIsInactive } : {}),
        businessName: business.name,
        businessSlug: business.slug,
        businessCity: business.city,
        businessState: business.state,
        businessInfo: {
          _id: String(business._id),
          name: business.name,
          slug: business.slug,
          category: business.category,
          city: business.city,
          state: business.state,
          logo: business.logo || '',
          rating: business.rating || 0,
          reviewCount: business.reviewCount || 0,
          pickupAvailable: business.pickupAvailable,
          deliveryAvailable: business.deliveryAvailable,
        },
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Create product
router.post('/', authenticateToken, requireRole('owner', 'admin'), merchantCatalogWriteLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const {
      businessId,
      name,
      shortDescription,
      description,
      brand,
      price,
      discountPrice,
      category,
      categoryId,
      images,
      attributes,
      weight,
      dimensions,
      stock,
      lowStockThreshold,
      trackInventory,
      isAvailable = true,
      isReturnable,
      returnWindowDays,
      sku,
      tags,
      variants,
    } = req.body || {};

    if (!isAdminRole(req.user!.role)) {
      const forbiddenModKeys = ['moderationStatus', 'moderationReason', 'moderatedBy', 'moderatedAt', 'moderationHistory'];
      const touched = forbiddenModKeys.find(k => req.body?.[k] !== undefined);
      if (touched) {
        return res.status(403).json({
          success: false,
          message: `Forbidden. Moderation field "${touched}" cannot be set by merchants.`,
        });
      }
    }

    const hasIncomingVariants = Array.isArray(variants) && variants.length > 0;
    if (!businessId || typeof businessId !== 'string' || !businessId.trim()) {
      return res.status(400).json({ success: false, message: 'Valid businessId is required.' });
    }

    const cleanName = validateProductName(name);
    if (!hasIncomingVariants && (price === undefined || price === null || price === '')) {
      return res.status(400).json({
        success: false,
        message: 'Product price (or at least one product variant) is required.',
      });
    }

    const business = await Business.findById(businessId.trim());
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'You are not authorized to add products to this business.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing products.' });
    }

    let sanitizedVariants: SanitizedVariant[] = [];
    if (variants !== undefined) {
      sanitizedVariants = validateVariantCollection(variants);
    }

    const summary = computeProductSummaryFromVariants(sanitizedVariants);

    let resolvedPrice = 0;
    let resolvedDiscountPrice: number | null = null;
    let resolvedStock = 0;

    if (summary.hasVariants && summary.lowestEffectiveVariant) {
      resolvedPrice = summary.lowestEffectiveVariant.price;
      resolvedDiscountPrice = summary.lowestEffectiveVariant.discountPrice;
      resolvedStock = summary.totalActiveStock;
    } else {
      resolvedPrice = parseProductPrice(price, 'Regular price');
      resolvedDiscountPrice = parseOptionalDiscountPrice(discountPrice, resolvedPrice);
      const rawStock =
        stock !== undefined && stock !== null && String(stock).trim() !== '' ? stock : 10;
      resolvedStock = parseWholeNonNegativeInt(rawStock, 'Stock quantity');
    }

    const resolvedThreshold =
      lowStockThreshold !== undefined && lowStockThreshold !== null && String(lowStockThreshold).trim() !== ''
        ? parseWholeNonNegativeInt(lowStockThreshold, 'Low stock threshold')
        : DEFAULT_LOW_STOCK_THRESHOLD;

    if (trackInventory !== undefined && typeof trackInventory !== 'boolean') {
      return res.status(400).json({ success: false, message: 'trackInventory must be a boolean.' });
    }
    if (typeof isAvailable !== 'boolean') {
      return res.status(400).json({ success: false, message: 'isAvailable must be a boolean.' });
    }

    const resolvedCategory = await resolveProductCategoryInput({ category, categoryId });
    const sanitizedImages = validateProductImages(images);
    const sanitizedTags = validateProductTags(tags);
    const sanitizedAttributes = validateProductAttributes(attributes);
    const cleanShortDescription = validateOptionalText(shortDescription, 'Short description', 300);
    const cleanDescription = validateOptionalText(description, 'Product description', 4000);
    const cleanBrand = validateOptionalText(brand, 'Brand', 100);
    const cleanSku = normalizeSku(sku, 'SKU');
    const cleanWeight = validateOptionalText(weight, 'Weight', 60);
    const cleanDimensions = validateOptionalText(dimensions, 'Dimensions', 80);

    await assertSkusUniqueAcrossCatalog({
      candidateSkus: computeProductSkuKeys({
        hasVariants: summary.hasVariants,
        sku: cleanSku,
        variants: sanitizedVariants,
      }),
    });

    let resolvedIsReturnable = true;
    if (isReturnable !== undefined) {
      if (typeof isReturnable !== 'boolean') {
        return res.status(400).json({ success: false, message: 'isReturnable must be a boolean.' });
      }
      resolvedIsReturnable = isReturnable;
    }
    let resolvedReturnWindowDays: number | null = null;
    if (returnWindowDays !== undefined && returnWindowDays !== null && returnWindowDays !== '') {
      const parsedDays = Number(returnWindowDays);
      if (!Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 90) {
        return res.status(400).json({
          success: false,
          message: 'returnWindowDays must be an integer between 0 and 90 (or null).',
        });
      }
      resolvedReturnWindowDays = parsedDays;
    }

    const newProduct = await Product.create({
      business: businessId.trim(),
      name: cleanName,
      shortDescription: cleanShortDescription,
      description: cleanDescription,
      brand: cleanBrand,
      price: resolvedPrice,
      discountPrice: resolvedDiscountPrice,
      category: resolvedCategory.category,
      categoryId: resolvedCategory.categoryId,
      images: sanitizedImages,
      attributes: sanitizedAttributes,
      weight: cleanWeight,
      dimensions: cleanDimensions,
      stock: resolvedStock,
      lowStockThreshold: resolvedThreshold,
      trackInventory: trackInventory !== undefined ? trackInventory : true,
      isAvailable,
      isReturnable: resolvedIsReturnable,
      returnWindowDays: resolvedReturnWindowDays,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      sku: cleanSku,
      tags: sanitizedTags,
      hasVariants: summary.hasVariants,
      variantAttributes: summary.variantAttributes,
      variants: sanitizedVariants,
    });

    try {
      if (newProduct.hasVariants && Array.isArray(newProduct.variants)) {
        for (const v of newProduct.variants) {
          if ((v.stock || 0) > 0) {
            await recordInventoryMovementEntry({
              business: String(business._id),
              product: String(newProduct._id),
              productName: newProduct.name,
              variantId: String(v._id),
              variantName: v.name || '',
              sku: v.sku || newProduct.sku || '',
              movementType: 'initial_stock',
              quantityDelta: v.stock,
              previousStock: 0,
              newStock: v.stock,
              reason: 'Initial variant stock on product creation',
              actor: String(req.user!._id),
              actorName: req.user!.name || req.user!.email,
              actorRole: req.user!.role,
            });
          }
        }
      } else if (newProduct.trackInventory !== false && newProduct.stock > 0) {
        await recordInventoryMovementEntry({
          business: String(business._id),
          product: String(newProduct._id),
          productName: newProduct.name,
          variantId: null,
          variantName: '',
          sku: newProduct.sku || '',
          movementType: 'initial_stock',
          quantityDelta: newProduct.stock,
          previousStock: 0,
          newStock: newProduct.stock,
          reason: 'Initial stock on product creation',
          actor: String(req.user!._id),
          actorName: req.user!.name || req.user!.email,
          actorRole: req.user!.role,
        });
      }
      await syncLowStockAlertForProduct(newProduct, String(business.owner));
    } catch (invErr) {
      console.warn('[Product Create Inventory Warning]:', invErr);
    }

    const allCreatedUrls = [
      ...(Array.isArray(newProduct.images) ? newProduct.images : []),
      ...(Array.isArray(newProduct.variants)
        ? newProduct.variants.flatMap((v: any) => (Array.isArray(v.images) ? v.images : []))
        : []),
    ];
    if (allCreatedUrls.length > 0) {
      await reconcileOwnedImageReplacements({
        previousUrls: [],
        nextUrls: allCreatedUrls,
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'product',
        entityId: String(newProduct._id),
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Product added successfully.',
      data: formatProductPayload(newProduct, true),
    });
  } catch (error: any) {
    return handleProductRouteError(res, error);
  }
});

// Update product (strictly preserves omitted optional fields and validates supplied fields)
router.put('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to modify this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product, business } = authz;
    const previousProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];
    const previousScalarStock = Math.max(0, Number(product.stock) || 0);
    const previousHadVariants = Boolean(product.hasVariants);
    const previousVariants = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const previousVariantMap = new Map<string, any>(
      previousVariants.map((v: any) => [String(v._id), v])
    );

    if (req.body?.business !== undefined && String(req.body.business) !== String(product.business)) {
      return res.status(403).json({ success: false, message: 'Forbidden. Cannot reassign product to another business.' });
    }
    if (req.body?.businessId !== undefined && String(req.body.businessId) !== String(product.business)) {
      return res.status(403).json({ success: false, message: 'Forbidden. Cannot reassign product to another business.' });
    }

    if (!authz.isAdmin) {
      const forbiddenModKeys = ['moderationStatus', 'moderationReason', 'moderatedBy', 'moderatedAt', 'moderationHistory'];
      const touchedModKey = forbiddenModKeys.find(k => req.body?.[k] !== undefined);
      if (touchedModKey) {
        return res.status(403).json({
          success: false,
          code: 'PRODUCT_MODERATION_FORBIDDEN',
          message: `Forbidden. Administrative field "${touchedModKey}" cannot be modified by merchants.`,
        });
      }
      if (product.moderationStatus === 'hidden' && req.body?.isAvailable === true) {
        return res.status(403).json({
          success: false,
          code: 'PRODUCT_MODERATED_BY_ADMIN',
          message: product.moderationReason
            ? `This product was hidden by SuperAdmin moderation (${product.moderationReason}) and cannot be republished.`
            : 'This product was hidden by SuperAdmin moderation and cannot be republished.',
        });
      }
    }

    const {
      business: _b,
      businessId: _bId,
      _id: _id,
      createdAt: _c,
      updatedAt: _u,
      variants: incomingVariants,
      variantAttributes: _va,
      hasVariants: _hv,
      skuKeys: _sk,
      isDeleted: _del,
      deletedAt: _da,
      deletedBy: _db,
      ...safeBody
    } = req.body || {};

    if (safeBody.name !== undefined) {
      product.name = validateProductName(safeBody.name);
    }
    if (safeBody.shortDescription !== undefined) {
      product.shortDescription = validateOptionalText(safeBody.shortDescription, 'Short description', 300);
    }
    if (safeBody.description !== undefined) {
      product.description = validateOptionalText(safeBody.description, 'Product description', 4000);
    }
    if (safeBody.brand !== undefined) {
      product.brand = validateOptionalText(safeBody.brand, 'Brand', 100);
    }
    if (safeBody.sku !== undefined) {
      const normalizedSku = normalizeSku(safeBody.sku, 'SKU');
      const nextHasVariants =
        incomingVariants !== undefined
          ? Array.isArray(incomingVariants) && incomingVariants.length > 0
          : Boolean(product.hasVariants);
      if (product.sku && !normalizedSku && !nextHasVariants) {
        throw new SkuValidationError(
          'Product SKU cannot be cleared once assigned. Provide a valid unique SKU or configure variants.'
        );
      }
      product.sku = normalizedSku;
    }
    if (safeBody.weight !== undefined) {
      product.weight = validateOptionalText(safeBody.weight, 'Weight', 60);
    }
    if (safeBody.dimensions !== undefined) {
      product.dimensions = validateOptionalText(safeBody.dimensions, 'Dimensions', 80);
    }
    if (safeBody.category !== undefined || safeBody.categoryId !== undefined) {
      const isKeepingSameCategory =
        (safeBody.category === undefined ||
          String(safeBody.category).trim().toLowerCase() === String(product.category || '').trim().toLowerCase()) &&
        (safeBody.categoryId === undefined ||
          String(safeBody.categoryId || '') === String(product.categoryId || ''));
      if (!isKeepingSameCategory) {
        const resolvedCategory = await resolveProductCategoryInput({
          category: safeBody.category !== undefined ? safeBody.category : product.category,
          categoryId: safeBody.categoryId !== undefined ? safeBody.categoryId : null,
        });
        product.category = resolvedCategory.category;
        product.categoryId = resolvedCategory.categoryId;
      }
    }
    if (safeBody.images !== undefined) {
      product.images = validateProductImages(safeBody.images);
    }
    if (safeBody.tags !== undefined) {
      product.tags = validateProductTags(safeBody.tags);
    }
    if (safeBody.attributes !== undefined) {
      product.attributes = validateProductAttributes(safeBody.attributes);
    }
    if (safeBody.lowStockThreshold !== undefined) {
      product.lowStockThreshold = parseWholeNonNegativeInt(
        safeBody.lowStockThreshold,
        'Low stock threshold'
      );
    }
    if (safeBody.trackInventory !== undefined) {
      if (typeof safeBody.trackInventory !== 'boolean') {
        return res.status(400).json({ success: false, message: 'trackInventory must be a boolean.' });
      }
      product.trackInventory = safeBody.trackInventory;
    }
    if (safeBody.isAvailable !== undefined) {
      if (typeof safeBody.isAvailable !== 'boolean') {
        return res.status(400).json({ success: false, message: 'isAvailable must be a boolean.' });
      }
      product.isAvailable = safeBody.isAvailable;
    }
    if (safeBody.isReturnable !== undefined) {
      if (typeof safeBody.isReturnable !== 'boolean') {
        return res.status(400).json({ success: false, message: 'isReturnable must be a boolean.' });
      }
      product.isReturnable = safeBody.isReturnable;
    }
    if (safeBody.returnWindowDays !== undefined) {
      if (safeBody.returnWindowDays === null || safeBody.returnWindowDays === '') {
        product.returnWindowDays = null;
      } else {
        const parsedDays = Number(safeBody.returnWindowDays);
        if (!Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 90) {
          return res.status(400).json({
            success: false,
            message: 'returnWindowDays must be an integer between 0 and 90 (or null).',
          });
        }
        product.returnWindowDays = parsedDays;
      }
    }

    if (incomingVariants !== undefined) {
      const mergedIncoming = Array.isArray(incomingVariants)
        ? incomingVariants.map((rawV: any) => {
            if (!rawV || typeof rawV !== 'object') return rawV;
            const prevV = rawV._id ? previousVariantMap.get(String(rawV._id)) : undefined;
            if (prevV?.sku && rawV.sku !== undefined && !normalizeSku(rawV.sku, 'Variant SKU')) {
              throw new SkuValidationError(
                `Variant SKU for "${rawV.name || prevV.name}" cannot be empty once assigned.`
              );
            }
            return {
              ...rawV,
              sku: rawV.sku !== undefined ? rawV.sku : prevV?.sku || '',
            };
          })
        : incomingVariants;

      const sanitizedVariants = validateVariantCollection(mergedIncoming);
      const removedActiveVariantIds = (product.variants || [])
        .map((v: any) => String(v._id))
        .filter((oldId: string) => !sanitizedVariants.some(nv => nv._id === oldId));

      if (removedActiveVariantIds.length > 0) {
        const activeOrderExists = await Order.exists({
          'items.product': String(product._id),
          'items.variantId': { $in: removedActiveVariantIds },
          orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
        });
        if (activeOrderExists) {
          return res.status(409).json({
            success: false,
            message: 'Cannot remove variants with active in-progress orders. Deactivate those variants instead.',
          });
        }
      }

      applyVariantSummaryUpdate(product, sanitizedVariants);
      if (!product.hasVariants) {
        if (safeBody.stock !== undefined) {
          product.stock = parseWholeNonNegativeInt(safeBody.stock, 'Stock quantity');
        }
        const targetPrice =
          safeBody.price !== undefined
            ? parseProductPrice(safeBody.price, 'Regular price')
            : Number(product.price);
        product.price = targetPrice;
        if (safeBody.discountPrice !== undefined) {
          product.discountPrice = parseOptionalDiscountPrice(safeBody.discountPrice, targetPrice);
        } else if (product.discountPrice !== null && product.discountPrice !== undefined && product.discountPrice > targetPrice) {
          return res.status(400).json({
            success: false,
            message: 'Regular price cannot be lowered below existing discount price without updating discount price.',
          });
        }
      }
    } else if (!product.hasVariants) {
      const nextPrice =
        safeBody.price !== undefined
          ? parseProductPrice(safeBody.price, 'Regular price')
          : Number(product.price);

      if (safeBody.discountPrice !== undefined) {
        product.discountPrice = parseOptionalDiscountPrice(safeBody.discountPrice, nextPrice);
      } else if (
        safeBody.price !== undefined &&
        product.discountPrice !== null &&
        product.discountPrice !== undefined &&
        product.discountPrice > nextPrice
      ) {
        return res.status(400).json({
          success: false,
          message: 'Regular price cannot be set below the current sale/discount price.',
        });
      }

      product.price = nextPrice;

      if (safeBody.stock !== undefined) {
        product.stock = parseWholeNonNegativeInt(safeBody.stock, 'Stock quantity');
      }
    }

    await assertSkusUniqueAcrossCatalog({
      candidateSkus: computeProductSkuKeys({
        hasVariants: product.hasVariants,
        sku: product.sku,
        variants: product.variants,
      }),
      excludeProductId: String(product._id),
    });

    await product.save();

    try {
      if (incomingVariants !== undefined && product.hasVariants) {
        for (const nextVar of product.variants || []) {
          const prevVar = previousVariantMap.get(String(nextVar._id));
          const nextStock = Math.max(0, Number(nextVar.stock) || 0);
          if (!prevVar) {
            if (nextStock > 0) {
              await recordInventoryMovementEntry({
                business: String(business._id),
                product: String(product._id),
                productName: product.name,
                variantId: String(nextVar._id),
                variantName: nextVar.name || '',
                sku: nextVar.sku || product.sku || '',
                movementType: 'initial_stock',
                quantityDelta: nextStock,
                previousStock: 0,
                newStock: nextStock,
                reason: 'Added variant via product update',
                actor: String(req.user!._id),
                actorName: req.user!.name || req.user!.email,
                actorRole: req.user!.role,
              });
            }
          } else {
            const prevStock = Math.max(0, Number(prevVar.stock) || 0);
            if (nextStock !== prevStock) {
              await recordInventoryMovementEntry({
                business: String(business._id),
                product: String(product._id),
                productName: product.name,
                variantId: String(nextVar._id),
                variantName: nextVar.name || '',
                sku: nextVar.sku || product.sku || '',
                movementType: 'inventory_correction',
                quantityDelta: nextStock - prevStock,
                previousStock: prevStock,
                newStock: nextStock,
                reason: 'Updated variant stock via product editor',
                actor: String(req.user!._id),
                actorName: req.user!.name || req.user!.email,
                actorRole: req.user!.role,
              });
            }
          }
        }
      } else if (!previousHadVariants && !product.hasVariants && product.trackInventory !== false) {
        const nextScalarStock = Math.max(0, Number(product.stock) || 0);
        if (nextScalarStock !== previousScalarStock) {
          await recordInventoryMovementEntry({
            business: String(business._id),
            product: String(product._id),
            productName: product.name,
            variantId: null,
            variantName: '',
            sku: product.sku || '',
            movementType: 'inventory_correction',
            quantityDelta: nextScalarStock - previousScalarStock,
            previousStock: previousScalarStock,
            newStock: nextScalarStock,
            reason: 'Updated via product editor',
            actor: String(req.user!._id),
            actorName: req.user!.name || req.user!.email,
            actorRole: req.user!.role,
          });
        }
      }
      await syncLowStockAlertForProduct(product, String(business.owner));
    } catch (invErr) {
      console.warn('[Product Update Inventory Warning]:', invErr);
    }

    const nextProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];
    await reconcileOwnedImageReplacements({
      previousUrls: previousProductImageUrls,
      nextUrls: nextProductImageUrls,
      ownerId: String(req.user!._id),
      isAdmin: authz.isAdmin,
      entityType: 'product',
      entityId: String(product._id),
    });

    return res.json({
      success: true,
      message: 'Product updated successfully.',
      data: formatProductPayload(product, true),
    });
  } catch (error: any) {
    return handleProductRouteError(res, error);
  }
});

// Publish, deactivate, or restore a product
router.patch('/:id/status', authenticateToken, requireRole('owner', 'admin'), merchantCatalogWriteLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const wantsRestore = req.body?.restore === true;
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to change status for this product.',
      true,
      wantsRestore
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product, business } = authz;
    const previousProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];

    if (!authz.isAdmin && product.moderationStatus === 'hidden' && (wantsRestore || req.body?.isAvailable === true)) {
      return res.status(403).json({
        success: false,
        code: 'PRODUCT_MODERATED_BY_ADMIN',
        message: product.moderationReason
          ? `This product was hidden by SuperAdmin moderation (${product.moderationReason}) and cannot be republished or restored by the merchant.`
          : 'This product was hidden by SuperAdmin moderation and cannot be republished or restored by the merchant.',
      });
    }

    if (wantsRestore) {
      product.isDeleted = false;
      product.deletedAt = null;
      product.deletedBy = null;
      product.isAvailable =
        typeof req.body?.isAvailable === 'boolean' ? req.body.isAvailable : true;
    } else {
      if (typeof req.body?.isAvailable !== 'boolean') {
        return res.status(400).json({
          success: false,
          message: 'Boolean isAvailable (or restore: true) is required.',
        });
      }
      product.isAvailable = req.body.isAvailable;
    }

    await product.save();
    await syncLowStockAlertForProduct(product, String(business.owner)).catch(() => undefined);

    return res.json({
      success: true,
      message: wantsRestore
        ? 'Product restored successfully.'
        : product.isAvailable
          ? 'Product published and now available for ordering.'
          : 'Product deactivated and hidden from public ordering.',
      data: formatProductPayload(product, true),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Add single variant to existing product
router.post('/:id/variants', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product, business } = authz;
    const previousProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];

    const newVariant = validateAndNormalizeVariant(req.body || {});
    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];

    const validatedCollection = validateVariantCollection([...existing, newVariant]);
    if (newVariant.sku) {
      await assertSkusUniqueAcrossCatalog({
        candidateSkus: [newVariant.sku],
        excludeProductId: String(product._id),
      });
    }
    applyVariantSummaryUpdate(product, validatedCollection);
    await product.save();

    const savedVariant = (product.variants || []).find((v: any) => v._id === newVariant._id) || newVariant;
    try {
      if ((savedVariant.stock || 0) > 0) {
        await recordInventoryMovementEntry({
          business: String(business._id),
          product: String(product._id),
          productName: product.name,
          variantId: String(savedVariant._id),
          variantName: savedVariant.name || '',
          sku: savedVariant.sku || product.sku || '',
          movementType: 'initial_stock',
          quantityDelta: savedVariant.stock,
          previousStock: 0,
          newStock: savedVariant.stock,
          reason: 'Initial stock for added variant',
          actor: String(req.user!._id),
          actorName: req.user!.name || req.user!.email,
          actorRole: req.user!.role,
        });
      }
      await syncLowStockAlertForProduct(product, String(business.owner));
    } catch (invErr) {
      console.warn('[Variant Create Inventory Warning]:', invErr);
    }

    const allCreatedUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v.images) ? v.images : []))
        : []),
    ];
    if (allCreatedUrls.length > 0) {
      await reconcileOwnedImageReplacements({
        previousUrls: [],
        nextUrls: allCreatedUrls,
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'product',
        entityId: String(product._id),
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Product variant added successfully.',
      data: formatProductPayload(product, true),
      variant: savedVariant,
    });
  } catch (error: any) {
    return handleProductRouteError(res, error);
  }
});

// Bulk-generate non-duplicate attribute combinations safely with cap enforcement
router.post('/:id/variants/generate', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product, business } = authz;
    const previousProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];

    const {
      attributes,
      defaultPrice,
      defaultDiscountPrice,
      defaultStock = 0,
      skuPrefix,
      isActive = true,
      skipExisting = true,
    } = req.body || {};

    const resolvedDefaultPrice = parseProductPrice(
      defaultPrice !== undefined ? defaultPrice : product.price,
      'Default variant price'
    );
    let resolvedDefaultDiscount: number | null = null;
    if (
      defaultDiscountPrice !== undefined &&
      defaultDiscountPrice !== null &&
      String(defaultDiscountPrice).trim() !== ''
    ) {
      resolvedDefaultDiscount = parseProductPrice(defaultDiscountPrice, 'Default variant discount price');
      if (resolvedDefaultDiscount >= resolvedDefaultPrice && resolvedDefaultPrice > 0) {
        throw new VariantValidationError(
          'Default variant discount price must be strictly lower than default variant price.'
        );
      }
      if (resolvedDefaultPrice === 0 && resolvedDefaultDiscount > 0) {
        throw new VariantValidationError('Default variant discount price cannot exceed default variant price.');
      }
    }
    const resolvedDefaultStock = parseWholeNonNegativeInt(defaultStock, 'Default variant stock');
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ success: false, message: 'isActive must be a boolean.' });
    }

    const combinations = buildVariantCombinations(attributes);
    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const existingSignatures = new Set<string>(existing.map((v: any) => String(v.optionSignature || '')));

    const cleanPrefix = skuPrefix !== undefined && skuPrefix !== null && String(skuPrefix).trim() !== ''
      ? normalizeSku(skuPrefix, 'SKU prefix')
      : '';

    const toCreate = [];
    let skippedCount = 0;

    for (const combo of combinations) {
      if (existingSignatures.has(combo.optionSignature)) {
        if (skipExisting !== false) {
          skippedCount += 1;
          continue;
        }
        throw new VariantValidationError(
          `Duplicate variant combination: "${combo.name}" already exists on this product.`
        );
      }

      let comboSku = '';
      if (cleanPrefix) {
        const optionCode = Object.values(combo.options)
          .map(val =>
            String(val || '')
              .trim()
              .replace(/[^A-Za-z0-9._-]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .toUpperCase()
          )
          .filter(Boolean)
          .join('-');
        comboSku = normalizeSku(optionCode ? `${cleanPrefix}-${optionCode}` : cleanPrefix, 'Generated variant SKU');
      }

      toCreate.push(
        validateAndNormalizeVariant({
          name: combo.name,
          sku: comboSku,
          options: combo.options,
          price: resolvedDefaultPrice,
          discountPrice: resolvedDefaultDiscount,
          stock: resolvedDefaultStock,
          isActive,
        })
      );
    }

    if (toCreate.length === 0) {
      throw new VariantValidationError(
        'All generated attribute combinations already exist on this product.'
      );
    }

    const validatedCollection = validateVariantCollection([...existing, ...toCreate]);
    const newSkus = toCreate.map(v => v.sku).filter(Boolean);
    if (newSkus.length > 0) {
      await assertSkusUniqueAcrossCatalog({
        candidateSkus: newSkus,
        excludeProductId: String(product._id),
      });
    }

    applyVariantSummaryUpdate(product, validatedCollection);
    await product.save();

    try {
      for (const createdVariant of toCreate) {
        if ((createdVariant.stock || 0) > 0) {
          await recordInventoryMovementEntry({
            business: String(business._id),
            product: String(product._id),
            productName: product.name,
            variantId: String(createdVariant._id),
            variantName: createdVariant.name || '',
            sku: createdVariant.sku || product.sku || '',
            movementType: 'initial_stock',
            quantityDelta: createdVariant.stock,
            previousStock: 0,
            newStock: createdVariant.stock,
            reason: 'Initial stock from generated variant combination',
            actor: String(req.user!._id),
            actorName: req.user!.name || req.user!.email,
            actorRole: req.user!.role,
          });
        }
      }
      await syncLowStockAlertForProduct(product, String(business.owner));
    } catch (invErr) {
      console.warn('[Variant Generate Inventory Warning]:', invErr);
    }

    const allCreatedUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v.images) ? v.images : []))
        : []),
    ];
    if (allCreatedUrls.length > 0) {
      await reconcileOwnedImageReplacements({
        previousUrls: [],
        nextUrls: allCreatedUrls,
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'product',
        entityId: String(product._id),
      });
    }

    return res.status(201).json({
      success: true,
      message: `Generated ${toCreate.length} new variant${toCreate.length === 1 ? '' : 's'}${skippedCount > 0 ? ` (${skippedCount} existing combination${skippedCount === 1 ? '' : 's'} preserved)` : ''}.`,
      createdCount: toCreate.length,
      skippedCount,
      generatedVariants: toCreate,
      data: formatProductPayload(product, true),
    });
  } catch (error: any) {
    return handleProductRouteError(res, error);
  }
});

// Update an existing product variant
router.put('/:id/variants/:variantId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product, business } = authz;
    const previousProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];

    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const targetIdx = existing.findIndex((v: any) => String(v._id) === String(req.params.variantId));
    if (targetIdx === -1) {
      return res.status(404).json({ success: false, message: 'Variant not found.' });
    }

    const previousVariantStock = Math.max(0, Number(existing[targetIdx].stock) || 0);
    if (
      existing[targetIdx].sku &&
      req.body?.sku !== undefined &&
      !normalizeSku(req.body.sku, 'Variant SKU')
    ) {
      throw new SkuValidationError(
        'Variant SKU cannot be cleared once assigned. Provide a valid unique SKU or omit SKU to keep it unchanged.'
      );
    }
    const mergedInput = {
      ...existing[targetIdx],
      ...(req.body || {}),
      _id: existing[targetIdx]._id,
    };
    const updatedVariant = validateAndNormalizeVariant(mergedInput, { existingId: existing[targetIdx]._id });
    const nextList = [...existing];
    nextList[targetIdx] = updatedVariant;

    const validatedCollection = validateVariantCollection(nextList);
    if (updatedVariant.sku) {
      await assertSkusUniqueAcrossCatalog({
        candidateSkus: [updatedVariant.sku],
        excludeProductId: String(product._id),
      });
    }
    applyVariantSummaryUpdate(product, validatedCollection);
    await product.save();

    try {
      const nextVariantStock = Math.max(0, Number(updatedVariant.stock) || 0);
      if (nextVariantStock !== previousVariantStock) {
        await recordInventoryMovementEntry({
          business: String(business._id),
          product: String(product._id),
          productName: product.name,
          variantId: String(updatedVariant._id),
          variantName: updatedVariant.name || '',
          sku: updatedVariant.sku || product.sku || '',
          movementType: 'inventory_correction',
          quantityDelta: nextVariantStock - previousVariantStock,
          previousStock: previousVariantStock,
          newStock: nextVariantStock,
          reason: 'Updated via variant editor',
          actor: String(req.user!._id),
          actorName: req.user!.name || req.user!.email,
          actorRole: req.user!.role,
        });
      }
      await syncLowStockAlertForProduct(product, String(business.owner));
    } catch (invErr) {
      console.warn('[Variant Update Inventory Warning]:', invErr);
    }

    return res.json({
      success: true,
      message: 'Product variant updated successfully.',
      data: formatProductPayload(product, true),
      variant: updatedVariant,
    });
  } catch (error: any) {
    return handleProductRouteError(res, error);
  }
});

// Toggle variant active status
router.patch('/:id/variants/:variantId/toggle', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product, business } = authz;
    const previousProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];

    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const targetIdx = existing.findIndex((v: any) => String(v._id) === String(req.params.variantId));
    if (targetIdx === -1) {
      return res.status(404).json({ success: false, message: 'Variant not found.' });
    }

    const nextActive =
      typeof req.body?.isActive === 'boolean' ? req.body.isActive : !existing[targetIdx].isActive;
    existing[targetIdx].isActive = nextActive;

    const validatedCollection = validateVariantCollection(existing);
    applyVariantSummaryUpdate(product, validatedCollection);
    await product.save();
    await syncLowStockAlertForProduct(product, String(business.owner)).catch(() => undefined);

    return res.json({
      success: true,
      message: `Variant ${nextActive ? 'activated' : 'deactivated'} successfully.`,
      data: formatProductPayload(product, true),
      variant: existing[targetIdx],
    });
  } catch (error: any) {
    if (error instanceof VariantValidationError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Safely delete a product variant (blocks deletion if active in-progress orders exist)
router.delete('/:id/variants/:variantId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product, business } = authz;
    const previousProductImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];

    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const target = existing.find((v: any) => String(v._id) === String(req.params.variantId));
    if (!target) {
      return res.status(404).json({ success: false, message: 'Variant not found.' });
    }

    const activeOrderUsingVariant = await Order.exists({
      'items.product': String(product._id),
      'items.variantId': String(req.params.variantId),
      orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
    });
    if (activeOrderUsingVariant) {
      return res.status(409).json({
        success: false,
        message:
          'Cannot delete this variant because active orders reference it. Deactivate the variant instead.',
      });
    }

    const remaining = existing.filter((v: any) => String(v._id) !== String(req.params.variantId));
    applyVariantSummaryUpdate(product, remaining);
    await product.save();
    await syncLowStockAlertForProduct(product, String(business.owner)).catch(() => undefined);

    return res.json({
      success: true,
      message: 'Variant deleted successfully.',
      data: formatProductPayload(product, true),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete product (safe archival / soft delete when referenced by orders; permanent delete when unreferenced)
router.delete('/:id', authenticateToken, requireRole('owner', 'admin'), merchantCatalogWriteLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to delete this product.',
      true,
      true
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }

    const { product } = authz;
    const referencedOrdersCount = await Order.countDocuments({
      'items.product': String(product._id),
    });

    if (referencedOrdersCount > 0) {
      if (req.query.permanent === 'true') {
        return res.status(409).json({
          success: false,
          message:
            'Cannot permanently delete this product because existing orders reference it. It has been kept archived to protect order history.',
        });
      }

      if (!product.isDeleted) {
        product.isDeleted = true;
        product.isAvailable = false;
        product.deletedAt = new Date();
        product.deletedBy = String(req.user!._id);
        await product.save();
      }

      return res.json({
        success: true,
        softDeleted: true,
        archived: true,
        preservedOrdersCount: referencedOrdersCount,
        message: `Product archived and removed from storefront catalog (${referencedOrdersCount} historical order(s) preserved).`,
        data: formatProductPayload(product, true),
      });
    }

    const deletedImageUrls = [
      ...(Array.isArray(product.images) ? product.images : []),
      ...(Array.isArray(product.variants)
        ? product.variants.flatMap((v: any) => (Array.isArray(v?.images) ? v.images : []))
        : []),
    ];
    await Product.findByIdAndDelete(req.params.id);
    if (deletedImageUrls.length > 0) {
      await reconcileOwnedImageReplacements({
        previousUrls: deletedImageUrls,
        nextUrls: [],
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'product',
        entityId: String(product._id),
      });
    }
    return res.json({
      success: true,
      softDeleted: false,
      deleted: true,
      preservedOrdersCount: 0,
      message: 'Product permanently deleted.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
