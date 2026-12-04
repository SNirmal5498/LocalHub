import { Router, Response } from 'express';
import mongoose from 'mongoose';
import { Business, Category, Product, User, Wishlist } from '../db/db.js';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { doesCategoryMatch, slugifyCategory } from '../services/productQuery.js';
import { computeProductSummaryFromVariants } from '../utils/variantValidation.js';

const router = Router();

function rejectCrossUserOverride(req: AuthRequest, res: Response): boolean {
  const actorId = String(req.user?._id || '');
  const suppliedUser = req.body?.userId ?? req.body?.user ?? req.query?.userId ?? req.query?.user;
  if (suppliedUser !== undefined && String(suppliedUser).trim() !== actorId) {
    res.status(403).json({
      success: false,
      message: 'Forbidden. You can only read or manage your own wishlist.',
    });
    return true;
  }
  return false;
}

function validateProductIdParam(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed || trimmed.length > 100) return null;
  // Reject wildcard / operator / whitespace inputs cleanly
  if (/\s|\$|\./.test(trimmed)) return null;
  return trimmed;
}

async function buildWishlistResponseData(userId: string) {
  const entries = await Wishlist.find({ user: userId }).sort({ createdAt: -1 }).lean();
  const productIds = entries.map(e => String(e.product));

  if (productIds.length === 0) {
    return {
      items: [],
      productIds: [],
      count: 0,
    };
  }

  const [products, inactiveCategories] = await Promise.all([
    Product.find({ _id: { $in: productIds } }).lean(),
    Category.find({ isActive: false }).select('name slug').lean(),
  ]);

  const productMap = new Map(products.map(p => [String(p._id), p]));
  const businessIds = Array.from(
    new Set(products.map(p => String(p.business || '')).filter(Boolean))
  );

  const businesses =
    businessIds.length > 0
      ? await Business.find({ _id: { $in: businessIds } })
          .select('_id name slug city state category status isDeleted rating reviewCount pickupAvailable deliveryAvailable')
          .lean()
      : [];
  const businessMap = new Map(businesses.map(b => [String(b._id), b]));

  const isCategoryInactive = (catVal?: string | null) =>
    Boolean(catVal) &&
    inactiveCategories.some(ic =>
      doesCategoryMatch(catVal, ic.name, ic.slug || slugifyCategory(ic.name))
    );

  const items = entries.map((entry: any) => {
    const pid = String(entry.product);
    const prod: any = productMap.get(pid);

    if (!prod || prod.isDeleted) {
      return {
        _id: String(entry._id),
        productId: pid,
        addedAt: entry.createdAt,
        exists: false,
        isAvailable: false,
        isPurchasable: false,
        availabilityStatus: 'deleted' as const,
        availabilityReason: 'This product is no longer listed.',
        product: null,
      };
    }

    const biz: any = businessMap.get(String(prod.business));
    const bizIsActive = Boolean(biz && !biz.isDeleted && biz.status === 'active');
    const categoryBlocked = isCategoryInactive(prod.category);

    const rawVariants = Array.isArray(prod.variants) ? prod.variants : [];
    const hasVariants = Boolean(prod.hasVariants && rawVariants.length > 0);
    const activeVariants = hasVariants
      ? rawVariants.filter((v: any) => v.isActive !== false)
      : [];
    const variantSummary = hasVariants ? computeProductSummaryFromVariants(rawVariants) : null;

    const totalStock = hasVariants
      ? activeVariants.reduce((sum: number, v: any) => sum + Number(v.stock || 0), 0)
      : Number(prod.stock ?? 0);
    const hasStock = hasVariants
      ? activeVariants.some((v: any) => Number(v.stock || 0) > 0)
      : prod.trackInventory === false || Number(prod.stock ?? 0) > 0;

    let availabilityStatus: 'in_stock' | 'out_of_stock' | 'unavailable' | 'store_unavailable' = 'in_stock';
    let availabilityReason = 'In stock and ready to order';
    let isPurchasable = true;

    if (!bizIsActive) {
      isPurchasable = false;
      availabilityStatus = 'store_unavailable';
      availabilityReason = 'Store is currently unavailable or suspended.';
    } else if (!prod.isAvailable || categoryBlocked) {
      isPurchasable = false;
      availabilityStatus = 'unavailable';
      availabilityReason = 'Currently unavailable from seller.';
    } else if (!hasStock) {
      isPurchasable = false;
      availabilityStatus = 'out_of_stock';
      availabilityReason = 'Currently out of stock.';
    }

    const hasRatingData = Boolean(biz && (biz.reviewCount || 0) > 0 && (biz.rating || 0) > 0);

    const safeProductPayload = {
      _id: String(prod._id),
      business: String(prod.business),
      name: prod.name,
      description: prod.description || '',
      price: Number(prod.price),
      discountPrice:
        prod.discountPrice !== null && prod.discountPrice !== undefined
          ? Number(prod.discountPrice)
          : null,
      category: prod.category || 'General',
      images: Array.isArray(prod.images) ? prod.images : [],
      stock: totalStock,
      isAvailable: Boolean(prod.isAvailable),
      sku: prod.sku || '',
      hasVariants,
      variantAttributes: variantSummary ? variantSummary.variantAttributes : [],
      variants: activeVariants,
      minVariantPrice: variantSummary ? variantSummary.minVariantPrice : null,
      maxVariantPrice: variantSummary ? variantSummary.maxVariantPrice : null,
      businessName: biz?.name || 'Local Store',
      businessSlug: bizIsActive ? biz?.slug || '' : '',
      businessCity: biz?.city || '',
      businessState: biz?.state || '',
      businessRating: hasRatingData ? Number(biz.rating) : 0,
      businessReviewCount: hasRatingData ? Number(biz.reviewCount) : 0,
      createdAt: prod.createdAt,
      updatedAt: prod.updatedAt,
    };

    return {
      _id: String(entry._id),
      productId: pid,
      addedAt: entry.createdAt,
      exists: true,
      isAvailable: bizIsActive && Boolean(prod.isAvailable) && !categoryBlocked,
      isPurchasable,
      availabilityStatus,
      availabilityReason,
      product: safeProductPayload,
    };
  });

  return {
    items,
    productIds,
    count: entries.length,
  };
}

// Get authenticated user's wishlist (enriched with current live backend product & store data)
router.get(
  '/',
  authenticateToken,
  requirePermission('favorites:manage'),
  async (req: AuthRequest, res: Response) => {
    try {
      if (rejectCrossUserOverride(req, res)) return;
      const userId = String(req.user!._id);
      const data = await buildWishlistResponseData(userId);
      return res.json({
        success: true,
        data,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }
);

async function handleAddWishlistItem(req: AuthRequest, res: Response) {
  try {
    if (rejectCrossUserOverride(req, res)) return;

    const userId = String(req.user!._id);
    const rawProductId = req.params.productId ?? req.body?.productId;
    const productId = validateProductIdParam(rawProductId);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Valid productId is required.' });
    }

    const user = await User.findById(userId).select('_id status');
    if (!user || (user.status && user.status !== 'active')) {
      return res.status(403).json({ success: false, message: 'Account unavailable for wishlist actions.' });
    }

    const product = await Product.findById(productId).lean();
    if (!product || product.isDeleted) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const business = await Business.findById(product.business)
      .select('_id status isDeleted')
      .lean();
    if (!business || business.isDeleted || business.status !== 'active') {
      return res.status(400).json({
        success: false,
        message: 'This product belongs to an inactive storefront and cannot be added to wishlist.',
      });
    }

    if (!product.isAvailable) {
      return res.status(400).json({
        success: false,
        message: 'This product is currently unavailable and cannot be added to wishlist.',
      });
    }

    if (product.category) {
      const inactiveCategories = await Category.find({ isActive: false }).select('name slug').lean();
      if (
        inactiveCategories.some(ic =>
          doesCategoryMatch(product.category, ic.name, ic.slug || slugifyCategory(ic.name))
        )
      ) {
        return res.status(400).json({
          success: false,
          message: 'This product category is currently unavailable.',
        });
      }
    }

    const existing = await Wishlist.findOne({ user: userId, product: productId }).lean();
    let added = false;

    if (!existing) {
      try {
        await Wishlist.create({
          _id: new mongoose.Types.ObjectId().toString(),
          user: userId,
          product: productId,
        });
        added = true;
      } catch (err: any) {
        // Concurrent insert caught safely by unique { user, product } index
        if (err?.code !== 11000) {
          throw err;
        }
      }
    }

    const data = await buildWishlistResponseData(userId);
    return res.status(added ? 201 : 200).json({
      success: true,
      alreadyInWishlist: !added,
      message: added ? 'Product added to your wishlist.' : 'Product is already in your wishlist.',
      data,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

router.post('/', authenticateToken, requirePermission('favorites:manage'), handleAddWishlistItem);
router.post('/:productId', authenticateToken, requirePermission('favorites:manage'), handleAddWishlistItem);

// Remove a single product from authenticated user's wishlist
router.delete(
  '/:productId',
  authenticateToken,
  requirePermission('favorites:manage'),
  async (req: AuthRequest, res: Response) => {
    try {
      if (rejectCrossUserOverride(req, res)) return;
      const userId = String(req.user!._id);
      const productId = validateProductIdParam(req.params.productId);
      if (!productId) {
        return res.status(400).json({ success: false, message: 'Valid productId is required.' });
      }

      const deleteResult = await Wishlist.deleteOne({ user: userId, product: productId });
      const data = await buildWishlistResponseData(userId);

      return res.json({
        success: true,
        removed: deleteResult.deletedCount > 0,
        message:
          deleteResult.deletedCount > 0
            ? 'Product removed from your wishlist.'
            : 'Product was not in your wishlist.',
        data,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }
);

export default router;
