import { Business, Category, Offer, Order, Product } from '../db/db.js';
import { escapeRegex, isOfferCurrentlyValid } from '../utils/offerHelpers.js';
import { computeProductSummaryFromVariants } from '../utils/variantValidation.js';
import { validateStrictPagination } from '../utils/schema.js';

export const MAX_PRICE_BOUND = 100_000_000;
export const ALLOWED_PRODUCT_SORTS = new Set([
  'relevance',
  'recent',
  'price_asc',
  'price_desc',
  'rating',
  'popular',
]);

export function normalizeCategoryName(value: string): string {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function slugifyCategory(text: string): string {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isProductInInactiveCategory(
  product: { category?: string | null; categoryId?: string | null },
  inactiveCategories: Array<{ _id?: any; name: string; slug?: string }>
): boolean {
  if (!inactiveCategories || inactiveCategories.length === 0) return false;
  const prodCatId = product?.categoryId ? String(product.categoryId).trim() : '';
  const prodCat = product?.category ? String(product.category).trim() : '';

  return inactiveCategories.some(ic => {
    if (prodCatId && ic._id && String(ic._id) === prodCatId) return true;
    return Boolean(
      prodCat && doesCategoryMatch(prodCat, ic.name, ic.slug || slugifyCategory(ic.name))
    );
  });
}

export function doesProductMatchCategory(
  productCategory: string | undefined | null,
  businessCategory: string | undefined | null,
  targetName: string,
  targetSlug: string,
  inactiveCheck?: (cat?: string | null) => boolean
): boolean {
  const rawProdCat = (productCategory || '').trim();
  const isDefaultProdCat = !rawProdCat || rawProdCat.toLowerCase() === 'general';

  if (inactiveCheck && rawProdCat && inactiveCheck(rawProdCat)) {
    return false;
  }

  if (!isDefaultProdCat) {
    return doesCategoryMatch(rawProdCat, targetName, targetSlug);
  }

  if (inactiveCheck && businessCategory && inactiveCheck(businessCategory)) {
    return false;
  }
  return doesCategoryMatch(businessCategory, targetName, targetSlug);
}

export function doesCategoryMatch(value: string | undefined | null, targetName: string, targetSlug: string): boolean {
  if (!value) return false;
  const vLower = value.toLowerCase().trim();
  const vSlug = slugifyCategory(vLower);
  const tLower = targetName.toLowerCase().trim();
  const tSlug = targetSlug.toLowerCase().trim();
  return (
    vLower === tLower ||
    (tSlug !== '' && (vSlug === tSlug || vLower === tSlug))
  );
}

function buildActiveOfferMaps(offers: any[], now = new Date()) {
  const storeWideOfferMap = new Map<string, any>();
  const productOfferMap = new Map<string, any>();
  const categoryOfferMap = new Map<string, Map<string, any>>();

  for (const offer of offers) {
    if (!isOfferCurrentlyValid(offer, now)) continue;
    const bizId = String(offer.business);
    const targetedProdIds = Array.isArray(offer.applicableProducts)
      ? offer.applicableProducts.map((id: any) => String(id)).filter(Boolean)
      : [];
    const targetedCats = Array.isArray(offer.applicableCategories)
      ? offer.applicableCategories.map((c: any) => String(c).trim().toLowerCase()).filter(Boolean)
      : [];
    const effectiveScope =
      offer.scope === 'products' || (targetedProdIds.length > 0 && offer.scope !== 'categories')
        ? 'products'
        : offer.scope === 'categories' || targetedCats.length > 0
          ? 'categories'
          : 'storewide';

    if (effectiveScope === 'products') {
      for (const prodId of targetedProdIds) {
        if (!productOfferMap.has(prodId)) {
          productOfferMap.set(prodId, offer);
        }
      }
    } else if (effectiveScope === 'categories') {
      let bizCatMap = categoryOfferMap.get(bizId);
      if (!bizCatMap) {
        bizCatMap = new Map<string, any>();
        categoryOfferMap.set(bizId, bizCatMap);
      }
      for (const catToken of targetedCats) {
        if (!bizCatMap.has(catToken)) {
          bizCatMap.set(catToken, offer);
        }
      }
    } else {
      if (!storeWideOfferMap.has(bizId)) {
        storeWideOfferMap.set(bizId, offer);
      }
    }
  }

  return { storeWideOfferMap, productOfferMap, categoryOfferMap };
}

function formatOfferLabel(offer: any): string {
  if (!offer) return '';
  return offer.discountType === 'percentage'
    ? `${offer.discountValue}% Off${offer.couponCode ? ` (${offer.couponCode})` : ''}`
    : `₹${offer.discountValue} Off${offer.couponCode ? ` (${offer.couponCode})` : ''}`;
}

export interface MarketplaceProductQueryParams {
  q?: any;
  category?: any;
  business?: any;
  businessId?: any;
  minPrice?: any;
  maxPrice?: any;
  minRating?: any;
  inStock?: any;
  onSale?: any;
  sort?: any;
  limit?: any;
  page?: any;
  includeFacets?: any;
}

export interface MarketplaceProductQueryResult {
  statusCode: number;
  body: Record<string, any>;
}

/**
 * Shared MongoDB aggregation query for public marketplace product search,
 * category browsing, filtering, sorting, and pagination.
 */
function computeEffectivePriceFromDoc(doc: any): number {
  const variants = Array.isArray(doc?.variants) ? doc.variants : [];
  if (doc?.hasVariants && variants.length > 0) {
    const activePrices = variants
      .filter((v: any) => v?.isActive === true)
      .map((av: any) =>
        av.discountPrice !== null && av.discountPrice !== undefined && av.discountPrice >= 0
          ? Number(av.discountPrice)
          : Number(av.price)
      )
      .filter((n: number) => Number.isFinite(n));
    if (activePrices.length > 0) {
      return Math.min(...activePrices);
    }
  }
  if (doc?.discountPrice !== null && doc?.discountPrice !== undefined && doc.discountPrice >= 0) {
    return Number(doc.discountPrice);
  }
  return Number(doc?.price || 0);
}

export async function queryMarketplaceProducts(
  params: MarketplaceProductQueryParams
): Promise<MarketplaceProductQueryResult> {
  const {
    q,
    category,
    business,
    businessId,
    minPrice,
    maxPrice,
    minRating,
    inStock = 'true',
    onSale,
    sort,
    limit = '12',
    page = '1',
    includeFacets,
  } = params;

  if (q !== undefined && typeof q !== 'string') {
    return {
      statusCode: 400,
      body: { success: false, code: 'INVALID_QUERY', message: 'Search query must be a string.' },
    };
  }
  const trimmedQ = typeof q === 'string' ? q.trim().replace(/\s+/g, ' ') : '';
  if (trimmedQ.length > 150) {
    return {
      statusCode: 400,
      body: { success: false, code: 'QUERY_TOO_LONG', message: 'Search query cannot exceed 150 characters.' },
    };
  }

  const pag = validateStrictPagination({ page, limit }, { maxLimit: 50, defaultLimit: 12, maxPage: 2000 });
  if (!pag.ok) {
    return {
      statusCode: 400,
      body: { success: false, code: pag.code, message: pag.message },
    };
  }
  const requestedBusinessId =
    typeof business === 'string' && business.trim()
      ? business.trim()
      : typeof businessId === 'string' && businessId.trim()
        ? businessId.trim()
        : '';

  // Validate numeric price bounds strictly
  let parsedMinPrice: number | null = null;
  if (minPrice !== undefined && String(minPrice).trim() !== '') {
    const val = Number(minPrice);
    if (!Number.isFinite(val) || val < 0 || val > MAX_PRICE_BOUND) {
      return {
        statusCode: 400,
        body: { success: false, message: 'Minimum price must be a valid non-negative number.' },
      };
    }
    parsedMinPrice = val;
  }

  let parsedMaxPrice: number | null = null;
  if (maxPrice !== undefined && String(maxPrice).trim() !== '') {
    const val = Number(maxPrice);
    if (!Number.isFinite(val) || val < 0 || val > MAX_PRICE_BOUND) {
      return {
        statusCode: 400,
        body: { success: false, message: 'Maximum price must be a valid non-negative number.' },
      };
    }
    parsedMaxPrice = val;
  }

  if (parsedMinPrice !== null && parsedMaxPrice !== null && parsedMinPrice > parsedMaxPrice) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Minimum price cannot be greater than maximum price.' },
    };
  }

  // Validate optional seller minimum rating
  let parsedMinRating: number | null = null;
  if (minRating !== undefined && String(minRating).trim() !== '') {
    const val = Number(minRating);
    if (!Number.isFinite(val) || val < 1 || val > 5) {
      return {
        statusCode: 400,
        body: { success: false, message: 'Minimum rating must be between 1 and 5.' },
      };
    }
    parsedMinRating = val;
  }

  // Validate sort key
  const rawSort = typeof sort === 'string' ? sort.trim() : '';
  if (rawSort && !ALLOWED_PRODUCT_SORTS.has(rawSort)) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Invalid sort option requested.' },
    };
  }
  let effectiveSort = rawSort || (trimmedQ ? 'relevance' : 'recent');
  if (effectiveSort === 'relevance' && !trimmedQ) {
    effectiveSort = 'recent';
  }

  const parsedLimit = Math.min(48, pag.limit);
  const parsedPage = pag.page;
  const onlyInStock = inStock !== 'false' && inStock !== 'all';

  // Load approved active businesses and inactive categories in parallel
  const [activeBusinesses, inactiveCategories] = await Promise.all([
    Business.find({
      status: 'active',
      isDeleted: { $ne: true },
    })
      .select('_id name slug category city state rating reviewCount')
      .lean(),
    Category.find({ isActive: false }).select('_id name slug').lean(),
  ]);

  const bizMap = new Map<string, any>();
  for (const biz of activeBusinesses) {
    bizMap.set(String(biz._id), biz);
  }
  const allActiveBizIds = Array.from(bizMap.keys());
  const inactiveCategoryIds = inactiveCategories.map(ic => String(ic._id)).filter(Boolean);

  const isCategoryInactive = (catVal?: string | null): boolean => {
    if (!catVal || inactiveCategories.length === 0) return false;
    return inactiveCategories.some(ic =>
      doesCategoryMatch(catVal, ic.name, ic.slug || slugifyCategory(ic.name))
    );
  };

  const emptyFacets =
    includeFacets === 'true'
      ? {
          categories: [] as string[],
          businesses: [] as Array<{ _id: string; name: string; slug: string }>,
          hasRatings: false,
          hasOffers: false,
          priceRange: { min: 0, max: 0 },
        }
      : undefined;

  if (allActiveBizIds.length === 0) {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: [],
        count: 0,
        total: 0,
        totalPages: 0,
        page: parsedPage,
        limit: parsedLimit,
        ...(emptyFacets ? { facets: emptyFacets } : {}),
      },
    };
  }

  // Fetch currently valid offers across approved stores
  const now = new Date();
  const rawActiveOffers = await Offer.find({
    business: { $in: allActiveBizIds },
    isActive: true,
  })
    .select(
      '_id business title discountType discountValue scope couponCode applicableProducts applicableCategories usageLimit usedCount isActive startDate endDate'
    )
    .lean();
  const { storeWideOfferMap, productOfferMap, categoryOfferMap } = buildActiveOfferMaps(
    rawActiveOffers,
    now
  );
  const storeWideOfferBizIds = Array.from(storeWideOfferMap.keys());
  const specificOfferProductIds = Array.from(productOfferMap.keys());

  // Determine exact category values present in products that correspond to inactive Category records
  const allDistinctProductCats = (await Product.distinct('category', {
    business: { $in: allActiveBizIds },
    isDeleted: { $ne: true },
    isAvailable: true,
    moderationStatus: { $ne: 'hidden' },
  })) as string[];
  const inactiveProductCatValues = allDistinctProductCats.filter(c => isCategoryInactive(c));

  // Resolve requested category filter (checking for inactive category exposure)
  let requestedCatTarget = '';
  let requestedCatSlug = '';
  if (typeof category === 'string' && category.trim() && category !== 'all' && category !== 'All Categories') {
    requestedCatTarget = decodeURIComponent(category).trim().toLowerCase();
    requestedCatSlug = slugifyCategory(requestedCatTarget);
  }

  // Build optional sidebar facets dynamically from real approved inventory (excluding inactive categories)
  let facets: any = undefined;
  if (includeFacets === 'true') {
    const scopeBizIdsForFacets = requestedCatTarget
      ? activeBusinesses
          .filter(b => doesCategoryMatch(b.category, requestedCatTarget, requestedCatSlug))
          .map(b => String(b._id))
      : allActiveBizIds;

    const facetBizFilter =
      requestedBusinessId && bizMap.has(requestedBusinessId)
        ? requestedBusinessId
        : { $in: allActiveBizIds };

    const facetAnd: Record<string, any>[] = [
      { business: facetBizFilter },
      { isDeleted: { $ne: true } },
      { isAvailable: true },
      { moderationStatus: { $ne: 'hidden' } },
    ];
    if (onlyInStock) {
      facetAnd.push({
        $or: [
          { hasVariants: { $ne: true }, trackInventory: false },
          { hasVariants: { $ne: true }, stock: { $gt: 0 } },
          { variants: { $elemMatch: { isActive: true, stock: { $gt: 0 } } } },
        ],
      });
    }
    if (inactiveProductCatValues.length > 0) {
      facetAnd.push({ category: { $nin: inactiveProductCatValues } });
    }
    if (inactiveCategoryIds.length > 0) {
      facetAnd.push({ categoryId: { $nin: inactiveCategoryIds } });
    }
    if (requestedCatTarget) {
      const catMatches = allDistinctProductCats.filter(
        c => !isCategoryInactive(c) && doesCategoryMatch(c, requestedCatTarget, requestedCatSlug)
      );
      const catOr: any[] = [];
      if (catMatches.length > 0) catOr.push({ category: { $in: catMatches } });
      if (scopeBizIdsForFacets.length > 0) {
        catOr.push({
          business: { $in: scopeBizIdsForFacets },
          category: { $in: ['', 'General', 'general', null] },
        });
      }
      if (catOr.length > 0) facetAnd.push({ $or: catOr });
      else facetAnd.push({ _id: null });
    }
    const facetProductMatch: Record<string, any> = { $and: facetAnd };

    const [scopedDistinctCats, distinctBizIds, priceAgg, discountedCount] = await Promise.all([
      Product.distinct('category', facetProductMatch),
      Product.distinct('business', facetProductMatch),
      Product.aggregate([
        { $match: facetProductMatch },
        {
          $addFields: {
            _activeVariantPrices: {
              $map: {
                input: {
                  $filter: {
                    input: { $ifNull: ['$variants', []] },
                    as: 'v',
                    cond: { $eq: ['$$v.isActive', true] },
                  },
                },
                as: 'av',
                in: {
                  $cond: [
                    { $and: [{ $ne: ['$$av.discountPrice', null] }, { $gte: ['$$av.discountPrice', 0] }] },
                    '$$av.discountPrice',
                    '$$av.price',
                  ],
                },
              },
            },
          },
        },
        {
          $addFields: {
            effectiveMinPrice: {
              $cond: [
                { $and: [{ $eq: ['$hasVariants', true] }, { $gt: [{ $size: '$_activeVariantPrices' }, 0] }] },
                { $min: '$_activeVariantPrices' },
                {
                  $cond: [
                    { $and: [{ $ne: ['$discountPrice', null] }, { $gte: ['$discountPrice', 0] }] },
                    '$discountPrice',
                    '$price',
                  ],
                },
              ],
            },
            effectiveMaxPrice: {
              $cond: [
                { $and: [{ $eq: ['$hasVariants', true] }, { $gt: [{ $size: '$_activeVariantPrices' }, 0] }] },
                { $max: '$_activeVariantPrices' },
                {
                  $cond: [
                    { $and: [{ $ne: ['$discountPrice', null] }, { $gte: ['$discountPrice', 0] }] },
                    '$discountPrice',
                    '$price',
                  ],
                },
              ],
            },
          },
        },
        {
          $group: {
            _id: null,
            minPrice: { $min: '$effectiveMinPrice' },
            maxPrice: { $max: '$effectiveMaxPrice' },
          },
        },
      ]),
      Product.countDocuments({
        $and: [
          ...facetAnd,
          {
            $or: [
              { discountPrice: { $ne: null }, $expr: { $lt: ['$discountPrice', '$price'] } },
              { variants: { $elemMatch: { isActive: true, discountPrice: { $ne: null } } } },
            ],
          },
        ],
      }),
    ]);

    const categories = (scopedDistinctCats as string[])
      .map(c => (c || '').trim())
      .filter(c => c && !isCategoryInactive(c))
      .sort((a, b) => a.localeCompare(b));

    const storeSet = new Set((distinctBizIds as string[]).map(String));
    const businesses = activeBusinesses
      .filter(b => storeSet.has(String(b._id)))
      .map(b => ({ _id: String(b._id), name: b.name, slug: b.slug }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const hasRatings = activeBusinesses.some(
      b =>
        storeSet.has(String(b._id)) &&
        (b.reviewCount || 0) > 0 &&
        (b.rating || 0) > 0
    );
    const hasOffers =
      storeWideOfferBizIds.some(id => storeSet.has(id)) ||
      specificOfferProductIds.length > 0 ||
      Array.from(categoryOfferMap.keys()).some(id => storeSet.has(id)) ||
      discountedCount > 0;
    const stats = priceAgg[0] || { minPrice: 0, maxPrice: 0 };

    facets = {
      categories,
      businesses,
      hasRatings,
      hasOffers,
      priceRange: {
        min: Math.floor(Number(stats.minPrice) || 0),
        max: Math.ceil(Number(stats.maxPrice) || 0),
      },
    };
  }

  // Prevent inactive categories from exposing products through direct ?category=... requests
  if (requestedCatTarget && isCategoryInactive(requestedCatTarget)) {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: [],
        count: 0,
        total: 0,
        totalPages: 0,
        page: parsedPage,
        limit: parsedLimit,
        inactiveCategory: true,
        ...(facets ? { facets } : {}),
      },
    };
  }

  // Apply business filter and reliable seller rating filter before querying products
  let eligibleBizIds = allActiveBizIds;
  if (requestedBusinessId) {
    if (!bizMap.has(requestedBusinessId)) {
      return {
        statusCode: 200,
        body: {
          success: true,
          data: [],
          count: 0,
          total: 0,
          totalPages: 0,
          page: parsedPage,
          limit: parsedLimit,
          ...(facets ? { facets } : {}),
        },
      };
    }
    eligibleBizIds = [requestedBusinessId];
  }

  if (parsedMinRating !== null) {
    eligibleBizIds = eligibleBizIds.filter(id => {
      const b = bizMap.get(id);
      return b && (b.reviewCount || 0) > 0 && (b.rating || 0) >= parsedMinRating!;
    });
  }

  if (eligibleBizIds.length === 0) {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: [],
        count: 0,
        total: 0,
        totalPages: 0,
        page: parsedPage,
        limit: parsedLimit,
        ...(facets ? { facets } : {}),
      },
    };
  }

  // Build MongoDB match stages without loading the full catalog into memory
  const matchAnd: Record<string, any>[] = [
    { business: { $in: eligibleBizIds } },
    { isDeleted: { $ne: true } },
    { isAvailable: true },
    { moderationStatus: { $ne: 'hidden' } },
  ];
  if (onlyInStock) {
    matchAnd.push({
      $or: [
        { hasVariants: { $ne: true }, trackInventory: false },
        { hasVariants: { $ne: true }, stock: { $gt: 0 } },
        { variants: { $elemMatch: { isActive: true, stock: { $gt: 0 } } } },
      ],
    });
  }
  if (inactiveProductCatValues.length > 0) {
    matchAnd.push({ category: { $nin: inactiveProductCatValues } });
  }
  if (inactiveCategoryIds.length > 0) {
    matchAnd.push({ categoryId: { $nin: inactiveCategoryIds } });
  }

  // If sorting by popular sales, aggregate real non-cancelled Order quantities in MongoDB
  const soldCounts = new Map<string, number>();
  if (effectiveSort === 'popular') {
    const orderSales = await Order.aggregate([
      {
        $match: {
          business: { $in: eligibleBizIds },
          orderStatus: { $nin: ['Cancelled', 'Rejected'] },
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.product',
          soldCount: { $sum: { $ifNull: ['$items.quantity', 1] } },
        },
      },
      { $match: { soldCount: { $gt: 0 } } },
    ]);

    for (const row of orderSales) {
      if (row._id) {
        soldCounts.set(String(row._id), Number(row.soldCount) || 0);
      }
    }

    if (soldCounts.size === 0) {
      return {
        statusCode: 200,
        body: {
          success: true,
          data: [],
          count: 0,
          total: 0,
          totalPages: 0,
          page: parsedPage,
          limit: parsedLimit,
          ...(facets ? { facets } : {}),
        },
      };
    }

    matchAnd.push({ _id: { $in: Array.from(soldCounts.keys()) } });
  }

  // Category filter matching either product category or owning storefront category (for default/general items or category match)
  if (requestedCatTarget) {
    const matchedProductCats = allDistinctProductCats.filter(
      cat => !isCategoryInactive(cat) && doesCategoryMatch(cat, requestedCatTarget, requestedCatSlug)
    );
    const catMatchingBizIds = eligibleBizIds.filter(id =>
      doesCategoryMatch(bizMap.get(id)?.category, requestedCatTarget, requestedCatSlug)
    );

    const catClauses: Record<string, any>[] = [];
    if (matchedProductCats.length > 0) {
      catClauses.push({ category: { $in: matchedProductCats } });
    }
    if (catMatchingBizIds.length > 0) {
      catClauses.push({
        business: { $in: catMatchingBizIds },
        category: { $in: ['', 'General', 'general', null] },
      });
    }

    if (catClauses.length === 0) {
      return {
        statusCode: 200,
        body: {
          success: true,
          data: [],
          count: 0,
          total: 0,
          totalPages: 0,
          page: parsedPage,
          limit: parsedLimit,
          ...(facets ? { facets } : {}),
        },
      };
    }
    matchAnd.push({ $or: catClauses });
  }

  // Offers / discounts filter
  if (onSale === 'true') {
    const saleClauses: Record<string, any>[] = [
      {
        $and: [
          { discountPrice: { $ne: null } },
          { $expr: { $lt: ['$discountPrice', '$price'] } },
        ],
      },
      {
        variants: { $elemMatch: { isActive: true, discountPrice: { $ne: null } } },
      },
    ];
    if (storeWideOfferBizIds.length > 0) {
      saleClauses.push({ business: { $in: storeWideOfferBizIds } });
    }
    if (specificOfferProductIds.length > 0) {
      saleClauses.push({ _id: { $in: specificOfferProductIds } });
    }
    for (const [catBizId, bizCatMap] of categoryOfferMap.entries()) {
      const catTargets = Array.from(bizCatMap.keys());
      if (catTargets.length > 0) {
        const catOr: Record<string, any>[] = [{ categoryId: { $in: catTargets } }];
        for (const t of catTargets) {
          catOr.push({ category: new RegExp(`^${escapeRegex(t)}$`, 'i') });
        }
        saleClauses.push({ business: catBizId, $or: catOr });
      }
    }
    matchAnd.push({ $or: saleClauses });
  }

  // Case-insensitive partial keyword search across name, description, sku, variant SKU/name, tags, category, and seller name
  let namePhraseMatchBizIds: string[] = [];
  if (trimmedQ) {
    const phraseRx = new RegExp(escapeRegex(trimmedQ), 'i');
    namePhraseMatchBizIds = eligibleBizIds.filter(id => phraseRx.test(bizMap.get(id)?.name || ''));

    const terms = trimmedQ.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const term of terms) {
      const termRx = new RegExp(escapeRegex(term), 'i');
      const termBizIds = eligibleBizIds.filter(id => termRx.test(bizMap.get(id)?.name || ''));
      const termClauses: Record<string, any>[] = [
        { name: termRx },
        { shortDescription: termRx },
        { description: termRx },
        { brand: termRx },
        { sku: termRx },
        { 'variants.sku': termRx },
        { 'variants.name': termRx },
        { category: termRx },
        { tags: termRx },
      ];
      if (termBizIds.length > 0) {
        termClauses.push({ business: { $in: termBizIds } });
      }
      matchAnd.push({ $or: termClauses });
    }
  }

  const baseMatchFilter: Record<string, any> = { $and: matchAnd };
  const skip = (parsedPage - 1) * parsedLimit;
  const needsPriceStage =
    parsedMinPrice !== null ||
    parsedMaxPrice !== null ||
    effectiveSort === 'price_asc' ||
    effectiveSort === 'price_desc';

  let total = 0;
  let rawItems: any[] = [];

  if (!needsPriceStage && effectiveSort === 'recent') {
    const [countRes, findRes] = await Promise.all([
      Product.countDocuments(baseMatchFilter),
      Product.find(baseMatchFilter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(parsedLimit)
        .select('-moderationHistory -skuKeys')
        .lean(),
    ]);
    total = countRes;
    rawItems = findRes.map((doc: any) => ({
      ...doc,
      effectivePrice: computeEffectivePriceFromDoc(doc),
    }));
  } else {
    const pipeline: any[] = [{ $match: baseMatchFilter }];

    if (needsPriceStage) {
      pipeline.push(
        {
          $addFields: {
            _activeVariantPrices: {
              $map: {
                input: {
                  $filter: {
                    input: { $ifNull: ['$variants', []] },
                    as: 'v',
                    cond: { $eq: ['$$v.isActive', true] },
                  },
                },
                as: 'av',
                in: {
                  $cond: [
                    { $and: [{ $ne: ['$$av.discountPrice', null] }, { $gte: ['$$av.discountPrice', 0] }] },
                    '$$av.discountPrice',
                    '$$av.price',
                  ],
                },
              },
            },
          },
        },
        {
          $addFields: {
            _hasActiveVariantPrices: {
              $and: [{ $eq: ['$hasVariants', true] }, { $gt: [{ $size: '$_activeVariantPrices' }, 0] }],
            },
            effectivePrice: {
              $cond: [
                { $and: [{ $eq: ['$hasVariants', true] }, { $gt: [{ $size: '$_activeVariantPrices' }, 0] }] },
                { $min: '$_activeVariantPrices' },
                {
                  $cond: [
                    { $and: [{ $ne: ['$discountPrice', null] }, { $gte: ['$discountPrice', 0] }] },
                    '$discountPrice',
                    '$price',
                  ],
                },
              ],
            },
          },
        }
      );
    }

    if (parsedMinPrice !== null || parsedMaxPrice !== null) {
      const priceCond: Record<string, number> = {};
      if (parsedMinPrice !== null) priceCond.$gte = parsedMinPrice;
      if (parsedMaxPrice !== null) priceCond.$lte = parsedMaxPrice;
      pipeline.push({
        $match: {
          $or: [
            { _hasActiveVariantPrices: false, effectivePrice: priceCond },
            { _hasActiveVariantPrices: true, _activeVariantPrices: { $elemMatch: priceCond } },
          ],
        },
      });
    }

    if (effectiveSort === 'relevance' && trimmedQ) {
      const phraseRegexStr = escapeRegex(trimmedQ);
      const exactLower = trimmedQ.toLowerCase();
      const searchTerms = trimmedQ.split(/\s+/).filter(Boolean).slice(0, 6);
      const tokenBoosts = searchTerms.flatMap(term => {
        const termRegexStr = escapeRegex(term);
        return [
          {
            $cond: [
              { $regexMatch: { input: { $ifNull: ['$name', ''] }, regex: termRegexStr, options: 'i' } },
              18,
              0,
            ],
          },
          {
            $cond: [
              { $regexMatch: { input: { $ifNull: ['$sku', ''] }, regex: termRegexStr, options: 'i' } },
              10,
              0,
            ],
          },
        ];
      });
      pipeline.push({
        $addFields: {
          relevanceScore: {
            $add: [
              { $cond: [{ $eq: [{ $toLower: { $ifNull: ['$name', ''] } }, exactLower] }, 120, 0] },
              {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ['$name', ''] }, regex: `^${phraseRegexStr}`, options: 'i' } },
                  60,
                  0,
                ],
              },
              {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ['$name', ''] }, regex: phraseRegexStr, options: 'i' } },
                  35,
                  0,
                ],
              },
              {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ['$sku', ''] }, regex: phraseRegexStr, options: 'i' } },
                  28,
                  0,
                ],
              },
              ...tokenBoosts,
              {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ['$category', ''] }, regex: phraseRegexStr, options: 'i' } },
                  15,
                  0,
                ],
              },
              {
                $cond: [
                  {
                    $gt: [
                      {
                        $size: {
                          $filter: {
                            input: { $ifNull: ['$tags', []] },
                            as: 'tagItem',
                            cond: {
                              $regexMatch: {
                                input: { $toString: '$$tagItem' },
                                regex: phraseRegexStr,
                                options: 'i',
                              },
                            },
                          },
                        },
                      },
                      0,
                    ],
                  },
                  15,
                  0,
                ],
              },
              ...(namePhraseMatchBizIds.length > 0
                ? [{ $cond: [{ $in: ['$business', namePhraseMatchBizIds] }, 12, 0] }]
                : []),
              {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ['$description', ''] }, regex: phraseRegexStr, options: 'i' } },
                  6,
                  0,
                ],
              },
            ],
          },
        },
      });
      pipeline.push({ $sort: { relevanceScore: -1, createdAt: -1, _id: -1 } });
    } else if (effectiveSort === 'price_asc') {
      pipeline.push({ $sort: { effectivePrice: 1, _id: -1 } });
    } else if (effectiveSort === 'price_desc') {
      pipeline.push({ $sort: { effectivePrice: -1, _id: -1 } });
    } else if (effectiveSort === 'rating') {
      if (eligibleBizIds.length <= 1000) {
        const ratingGroups = new Map<string, { score: number; ids: string[] }>();
        for (const id of eligibleBizIds) {
          const b = bizMap.get(id);
          const rc = Number(b?.reviewCount || 0);
          const r = rc > 0 ? Number(b?.rating || 0) : -1;
          const compositeScore = rc > 0 ? r * 1_000_000 + Math.min(rc, 999_999) : -1;
          const key = String(compositeScore);
          const group = ratingGroups.get(key);
          if (group) group.ids.push(id);
          else ratingGroups.set(key, { score: compositeScore, ids: [id] });
        }
        const branches = Array.from(ratingGroups.values()).map(g => ({
          case: g.ids.length === 1 ? { $eq: ['$business', g.ids[0]] } : { $in: ['$business', g.ids] },
          then: g.score,
        }));
        pipeline.push(
          {
            $addFields: {
              _storeRatingSortKey: {
                $switch: {
                  branches,
                  default: -1,
                },
              },
            },
          },
          { $sort: { _storeRatingSortKey: -1, createdAt: -1, _id: -1 } },
          { $project: { _storeRatingSortKey: 0 } }
        );
      } else {
        pipeline.push(
          {
            $lookup: {
              from: Business.collection.name,
              localField: 'business',
              foreignField: '_id',
              as: '_bizArr',
            },
          },
          {
            $addFields: {
              _bizObj: { $arrayElemAt: ['$_bizArr', 0] },
            },
          },
          {
            $addFields: {
              storeRating: {
                $cond: [
                  { $gt: [{ $ifNull: ['$_bizObj.reviewCount', 0] }, 0] },
                  { $ifNull: ['$_bizObj.rating', 0] },
                  -1,
                ],
              },
              storeReviewCount: { $ifNull: ['$_bizObj.reviewCount', 0] },
            },
          },
          { $project: { _bizArr: 0, _bizObj: 0 } },
          { $sort: { storeRating: -1, storeReviewCount: -1, createdAt: -1, _id: -1 } }
        );
      }
    } else if (effectiveSort === 'popular') {
      const branches = Array.from(soldCounts.entries()).map(([prodId, count]) => ({
        case: { $eq: ['$_id', prodId] },
        then: count,
      }));
      pipeline.push(
        {
          $addFields: {
            soldCount: {
              $switch: {
                branches,
                default: 0,
              },
            },
          },
        },
        { $sort: { soldCount: -1, createdAt: -1, _id: -1 } }
      );
    } else {
      pipeline.push({ $sort: { createdAt: -1, _id: -1 } });
    }

    pipeline.push({
      $facet: {
        metadata: [{ $count: 'total' }],
        items: [
          { $skip: skip },
          { $limit: parsedLimit },
          { $project: { moderationHistory: 0, skuKeys: 0 } },
        ],
      },
    });

    const aggResult = await Product.aggregate(pipeline);
    total = Number(aggResult[0]?.metadata?.[0]?.total || 0);
    const facetItems = aggResult[0]?.items || [];
    rawItems = needsPriceStage
      ? facetItems
      : facetItems.map((doc: any) => ({
          ...doc,
          effectivePrice: computeEffectivePriceFromDoc(doc),
        }));
  }

  const enriched = rawItems.map((doc: any) => {
    const biz = bizMap.get(String(doc.business));
    const bizIdStr = String(doc.business);
    const bizCats = categoryOfferMap.get(bizIdStr);
    const catOffer =
      bizCats &&
      ((doc.categoryId && bizCats.get(String(doc.categoryId).toLowerCase())) ||
        (doc.category &&
          (bizCats.get(String(doc.category).trim().toLowerCase()) ||
            bizCats.get(slugifyCategory(String(doc.category))))));
    const prodOffer =
      productOfferMap.get(String(doc._id)) ||
      catOffer ||
      storeWideOfferMap.get(bizIdStr);
    const hasRatingData = (biz?.reviewCount || 0) > 0 && (biz?.rating || 0) > 0;
    const soldCount = soldCounts.get(String(doc._id)) || doc.soldCount || 0;
    const { _activeVariantPrices, _hasActiveVariantPrices, ...cleanDoc } = doc;
    const allVariants = Array.isArray(cleanDoc.variants) ? cleanDoc.variants : [];
    const hasVariants = Boolean(cleanDoc.hasVariants && allVariants.length > 0);
    const activeVariants = hasVariants ? allVariants.filter((v: any) => v.isActive !== false) : [];
    const summary = hasVariants ? computeProductSummaryFromVariants(allVariants) : null;

    return {
      ...cleanDoc,
      hasVariants,
      variants: activeVariants,
      variantAttributes: summary ? summary.variantAttributes : [],
      minVariantPrice: summary ? summary.minVariantPrice : null,
      maxVariantPrice: summary ? summary.maxVariantPrice : null,
      businessName: biz?.name || 'Local Store',
      businessSlug: biz?.slug || '',
      businessCity: biz?.city || '',
      businessState: biz?.state || '',
      businessRating: hasRatingData ? Number(biz.rating) : 0,
      businessReviewCount: hasRatingData ? Number(biz.reviewCount) : 0,
      activeOfferTitle: prodOffer ? formatOfferLabel(prodOffer) : null,
      activeOfferCode: prodOffer?.couponCode || null,
      soldCount,
    };
  });

  const totalPages = Math.ceil(total / parsedLimit);

  return {
    statusCode: 200,
    body: {
      success: true,
      data: enriched,
      count: enriched.length,
      total,
      totalPages,
      page: parsedPage,
      limit: parsedLimit,
      sort: effectiveSort,
      ...(facets ? { facets } : {}),
    },
  };
}

/**
 * Shared batch hydration for publicly accessible products (used by Recently Viewed
 * and stateless guest lookup). Filters out deleted, inactive, inactive-category,
 * and non-active/suspended-store products while keeping current prices, variants, and ratings.
 */
export async function hydrateAccessibleProductsByIds(orderedIds: string[]) {
  const uniqueIds = Array.from(
    new Set(orderedIds.map(id => String(id || '').trim()).filter(Boolean))
  ).slice(0, 50);

  if (uniqueIds.length === 0) {
    return new Map<string, any>();
  }

  const [products, inactiveCategories] = await Promise.all([
    Product.find({
      _id: { $in: uniqueIds },
      isDeleted: { $ne: true },
      isAvailable: true,
      moderationStatus: { $ne: 'hidden' },
    })
      .select('-moderationHistory -skuKeys')
      .lean(),
    Category.find({ isActive: false }).select('_id name slug').lean(),
  ]);

  if (products.length === 0) {
    return new Map<string, any>();
  }

  const bizIds = Array.from(
    new Set(products.map((p: any) => String(p.business || '')).filter(Boolean))
  );

  const businesses =
    bizIds.length > 0
      ? await Business.find({
          _id: { $in: bizIds },
          status: 'active',
          isDeleted: { $ne: true },
        })
          .select('_id name slug city state rating reviewCount')
          .lean()
      : [];

  const bizMap = new Map(businesses.map((b: any) => [String(b._id), b]));
  const resultMap = new Map<string, any>();

  for (const prod of products as any[]) {
    const biz = bizMap.get(String(prod.business));
    if (!biz) continue;
    if (isProductInInactiveCategory(prod, inactiveCategories)) continue;

    const allVariants = Array.isArray(prod.variants) ? prod.variants : [];
    const hasVariants = Boolean(prod.hasVariants && allVariants.length > 0);
    const activeVariants = hasVariants ? allVariants.filter((v: any) => v.isActive !== false) : [];
    const variantSummary = hasVariants ? computeProductSummaryFromVariants(allVariants) : null;

    const hasBizRating = (biz.reviewCount || 0) > 0 && (biz.rating || 0) > 0;
    const hasProdRating = (prod.reviewCount || 0) > 0 && (prod.rating || 0) > 0;

    resultMap.set(String(prod._id), {
      _id: String(prod._id),
      business: String(prod.business),
      name: prod.name,
      shortDescription: prod.shortDescription || '',
      description: prod.description || '',
      brand: prod.brand || '',
      price: Number(prod.price),
      discountPrice:
        prod.discountPrice !== null && prod.discountPrice !== undefined
          ? Number(prod.discountPrice)
          : null,
      category: prod.category || 'General',
      images: Array.isArray(prod.images) ? prod.images : [],
      attributes: prod.attributes || {},
      weight: prod.weight || '',
      dimensions: prod.dimensions || '',
      trackInventory: prod.trackInventory !== false,
      stock: variantSummary ? variantSummary.totalActiveStock : Number(prod.stock ?? 0),
      isAvailable: Boolean(prod.isAvailable),
      sku: prod.sku || '',
      hasVariants,
      variantAttributes: variantSummary ? variantSummary.variantAttributes : [],
      variants: activeVariants,
      minVariantPrice: variantSummary ? variantSummary.minVariantPrice : null,
      maxVariantPrice: variantSummary ? variantSummary.maxVariantPrice : null,
      rating: hasProdRating ? Number(prod.rating) : 0,
      reviewCount: hasProdRating ? Number(prod.reviewCount) : 0,
      businessName: biz.name || 'Local Store',
      businessSlug: biz.slug || '',
      businessCity: biz.city || '',
      businessState: biz.state || '',
      businessRating: hasBizRating ? Number(biz.rating) : 0,
      businessReviewCount: hasBizRating ? Number(biz.reviewCount) : 0,
      createdAt: prod.createdAt,
      updatedAt: prod.updatedAt,
    });
  }

  return resultMap;
}
