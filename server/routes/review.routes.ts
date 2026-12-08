import { Router, Response } from 'express';
import { Business, Notification, Order, Product, Review } from '../db/db.js';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import { escapeRegex } from '../utils/offerHelpers.js';
import { validateImageAssetInput } from './upload.routes.js';
import {
  computePublishedRatingSummary,
  findQualifyingCompletedPurchase,
  MODERATION_CATEGORIES,
  recalculateBusinessRating,
  recalculateProductRating,
  recalculateReviewTargetRating,
  serializePublicReview,
} from '../services/review.service.js';
import { getEffectivePlatformSettings } from '../services/superAdminPlatformSettings.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const reviewsWriteLimiter = createRateLimiter(RATE_LIMIT_POLICIES.reviewsWrite);

const MAX_REVIEW_IMAGES = 4;
const ALLOWED_SORTS = new Set(['recent', 'highest', 'lowest', 'helpful']);

function parseStrictStarRating(raw: unknown, fieldName = 'Rating'): number | { error: string } {
  if (typeof raw === 'boolean' || raw === null || raw === undefined || String(raw).trim() === '') {
    return { error: `${fieldName} is required (whole integer between 1 and 5).` };
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 5) {
    return { error: `${fieldName} must be a whole number from 1 to 5.` };
  }
  return num;
}

function validateReviewImages(rawImages: unknown): string[] | { error: string } {
  if (rawImages === undefined || rawImages === null) return [];
  if (!Array.isArray(rawImages)) {
    return { error: 'Review images must be provided as an array.' };
  }
  if (rawImages.length > MAX_REVIEW_IMAGES) {
    return { error: `You can attach at most ${MAX_REVIEW_IMAGES} images per review.` };
  }

  const sanitized: string[] = [];
  for (const img of rawImages) {
    const checked = validateImageAssetInput(img);
    if (!checked.valid) {
      return { error: checked.message };
    }
    if (!sanitized.includes(checked.url)) {
      sanitized.push(checked.url);
    }
  }
  return sanitized;
}

function buildReviewSort(sortParam: unknown): Record<string, 1 | -1> {
  const sort = typeof sortParam === 'string' && ALLOWED_SORTS.has(sortParam.trim())
    ? sortParam.trim()
    : 'recent';
  if (sort === 'highest') return { rating: -1, createdAt: -1, _id: -1 };
  if (sort === 'lowest') return { rating: 1, createdAt: -1, _id: -1 };
  if (sort === 'helpful') return { helpfulCount: -1, createdAt: -1, _id: -1 };
  return { createdAt: -1, _id: -1 };
}

function applyPublicReviewQueryFilters(
  baseFilter: Record<string, any>,
  query: Record<string, any>
): { error?: string } {
  if (query.rating !== undefined && String(query.rating).trim() !== '' && String(query.rating) !== 'all') {
    const parsed = parseStrictStarRating(query.rating, 'Filter rating');
    if (typeof parsed !== 'number') {
      return { error: parsed.error };
    }
    baseFilter.rating = parsed;
  }

  if (query.verifiedOnly === 'true') {
    baseFilter.verifiedPurchase = true;
  }

  if (query.withPhotos === 'true') {
    baseFilter['images.0'] = { $exists: true };
  }

  if (typeof query.q === 'string' && query.q.trim()) {
    const rx = new RegExp(escapeRegex(query.q.trim()), 'i');
    baseFilter.$or = [{ comment: rx }, { title: rx }, { variantName: rx }];
  }

  return {};
}

// Check customer's review eligibility (ownership, duplicate status, and qualifying completed purchase)
router.get('/eligibility', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const productId = typeof req.query.productId === 'string' ? req.query.productId.trim() : '';
    const businessIdParam = typeof req.query.businessId === 'string' ? req.query.businessId.trim() : '';
    const userId = String(req.user!._id);

    if (!productId && !businessIdParam) {
      return res.status(400).json({
        success: false,
        message: 'Provide either productId or businessId to check review eligibility.',
      });
    }

    if (productId) {
      const product = await Product.findById(productId).lean();
      if (!product) {
        return res.status(404).json({ success: false, message: 'Product not found.' });
      }
      const business = await Business.findById(product.business).lean();
      if (!business || business.isDeleted) {
        return res.status(404).json({ success: false, message: 'Associated store not found.' });
      }

      if (String(business.owner) === userId) {
        return res.json({
          success: true,
          data: {
            reviewType: 'product',
            canReview: false,
            isOwner: true,
            reason: 'Business owners cannot review products from their own store.',
            existingReview: null,
            verifiedPurchaseEligible: false,
          },
        });
      }

      const [existing, purchase] = await Promise.all([
        Review.findOne({ customer: userId, product: productId, reviewType: 'product' }).lean(),
        findQualifyingCompletedPurchase({ customerId: userId, productId }),
      ]);

      return res.json({
        success: true,
        data: {
          reviewType: 'product',
          canReview: !existing && purchase.qualified && business.status === 'active',
          isOwner: false,
          existingReview: existing ? serializePublicReview(existing, userId) : null,
          verifiedPurchaseEligible: purchase.qualified,
          qualifyingOrderId: purchase.orderId,
          purchasedVariant: purchase.variantName
            ? {
                variantId: purchase.variantId,
                variantName: purchase.variantName,
                variantOptions: purchase.variantOptions,
              }
            : null,
          reason: existing
            ? 'You have already reviewed this product.'
            : business.status !== 'active'
              ? 'This storefront is currently unavailable.'
              : !purchase.qualified
                ? 'Only customers who have completed a purchase of this product can leave a product review.'
                : '',
        },
      });
    }

    const business = await Business.findById(businessIdParam).lean();
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (String(business.owner) === userId) {
      return res.json({
        success: true,
        data: {
          reviewType: 'business',
          canReview: false,
          isOwner: true,
          reason: 'Business owners cannot review their own business.',
          existingReview: null,
          verifiedPurchaseEligible: false,
        },
      });
    }

    const [existing, purchase] = await Promise.all([
      Review.findOne({ customer: userId, business: businessIdParam, reviewType: { $ne: 'product' } }).lean(),
      findQualifyingCompletedPurchase({ customerId: userId, businessId: businessIdParam }),
    ]);

    return res.json({
      success: true,
      data: {
        reviewType: 'business',
        canReview: !existing && business.status === 'active',
        isOwner: false,
        existingReview: existing ? serializePublicReview(existing, userId) : null,
        verifiedPurchaseEligible: purchase.qualified,
        qualifyingOrderId: purchase.orderId,
        reason: existing
          ? 'You have already reviewed this business.'
          : business.status !== 'active'
            ? 'This storefront is currently unavailable.'
            : '',
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get paginated reviews + rating summary for a product (strictly separated from business reviews)
router.get('/product/:productId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const product = await Product.findById(req.params.productId).lean();
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const business = await Business.findById(product.business).lean();
    const isPrivilegedViewer = Boolean(
      req.user &&
        business &&
        (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id))
    );
    if (!business || business.isDeleted || (business.status !== 'active' && !isPrivilegedViewer)) {
      return res.status(404).json({ success: false, message: 'Product reviews unavailable.' });
    }

    const filter: Record<string, any> = {
      product: String(req.params.productId),
      reviewType: 'product',
      status: 'published',
    };
    const filterResult = applyPublicReviewQueryFilters(filter, req.query as Record<string, any>);
    if (filterResult.error) {
      return res.status(400).json({ success: false, message: filterResult.error });
    }

    const sortObj = buildReviewSort(req.query.sort);
    const rawLimit = req.query.limit ? parseInt(String(req.query.limit), 10) : 10;
    const limit = Math.min(50, Math.max(1, Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 10));
    const parsedPage = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const skip = (parsedPage - 1) * limit;

    const currentUserId = req.user ? String(req.user._id) : null;

    const [reviews, total, summary, myReviewDoc] = await Promise.all([
      Review.find(filter).sort(sortObj).skip(skip).limit(limit).lean(),
      Review.countDocuments(filter),
      computePublishedRatingSummary({ productId: String(req.params.productId), reviewType: 'product' }),
      currentUserId
        ? Review.findOne({
            customer: currentUserId,
            product: String(req.params.productId),
            reviewType: 'product',
          }).lean()
        : Promise.resolve(null),
    ]);

    return res.json({
      success: true,
      data: reviews.map(r => serializePublicReview(r, currentUserId)),
      count: reviews.length,
      total,
      totalPages: Math.ceil(total / limit),
      page: parsedPage,
      limit,
      summary,
      myReview: myReviewDoc ? serializePublicReview(myReviewDoc, currentUserId) : null,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get reviews + rating summary for a business
router.get('/business/:businessId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId).lean();
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }
    const isPrivilegedViewer = Boolean(
      req.user &&
        (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id))
    );
    if (business.status !== 'active' && !isPrivilegedViewer) {
      return res.status(404).json({ success: false, message: 'Business reviews unavailable.' });
    }

    const requestedScope =
      isPrivilegedViewer && typeof req.query.type === 'string'
        ? req.query.type.trim()
        : 'business';

    const filter: Record<string, any> = {
      business: String(req.params.businessId),
      status: 'published',
    };

    if (requestedScope === 'product') {
      filter.reviewType = 'product';
    } else if (requestedScope !== 'all') {
      // Strictly keep product reviews separate from storefront business ratings for public callers
      filter.reviewType = { $ne: 'product' };
    }

    const filterResult = applyPublicReviewQueryFilters(filter, req.query as Record<string, any>);
    if (filterResult.error) {
      return res.status(400).json({ success: false, message: filterResult.error });
    }

    const sortObj = buildReviewSort(req.query.sort);
    const rawLimit = req.query.limit ? parseInt(String(req.query.limit), 10) : 0;
    const parsedPage = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const currentUserId = req.user ? String(req.user._id) : null;

    const [summary, myReviewDoc] = await Promise.all([
      computePublishedRatingSummary({
        businessId: String(req.params.businessId),
        reviewType: 'business',
      }),
      currentUserId
        ? Review.findOne({
            customer: currentUserId,
            business: String(req.params.businessId),
            reviewType: { $ne: 'product' },
          }).lean()
        : Promise.resolve(null),
    ]);

    if (rawLimit > 0) {
      const limit = Math.min(50, Math.max(1, rawLimit));
      const skip = (parsedPage - 1) * limit;
      const [reviews, total] = await Promise.all([
        Review.find(filter).sort(sortObj).skip(skip).limit(limit).lean(),
        Review.countDocuments(filter),
      ]);

      // Attach product names when merchant views product reviews
      const prodIds = Array.from(new Set(reviews.map(r => r.product).filter(Boolean)));
      const prodDocs =
        prodIds.length > 0
          ? await Product.find({ _id: { $in: prodIds } }).select('_id name').lean()
          : [];
      const prodNameMap = new Map(prodDocs.map(p => [String(p._id), p.name]));

      return res.json({
        success: true,
        data: reviews.map(r => ({
          ...serializePublicReview(r, currentUserId),
          ...(r.product ? { productName: prodNameMap.get(String(r.product)) || '' } : {}),
        })),
        count: reviews.length,
        total,
        totalPages: Math.ceil(total / limit),
        page: parsedPage,
        limit,
        summary,
        myReview: myReviewDoc ? serializePublicReview(myReviewDoc, currentUserId) : null,
      });
    }

    const reviews = await Review.find(filter).sort(sortObj).lean();
    const prodIds = Array.from(new Set(reviews.map(r => r.product).filter(Boolean)));
    const prodDocs =
      prodIds.length > 0
        ? await Product.find({ _id: { $in: prodIds } }).select('_id name').lean()
        : [];
    const prodNameMap = new Map(prodDocs.map(p => [String(p._id), p.name]));

    return res.json({
      success: true,
      data: reviews.map(r => ({
        ...serializePublicReview(r, currentUserId),
        ...(r.product ? { productName: prodNameMap.get(String(r.product)) || '' } : {}),
      })),
      count: reviews.length,
      total: reviews.length,
      totalPages: 1,
      page: 1,
      summary,
      myReview: myReviewDoc ? serializePublicReview(myReviewDoc, currentUserId) : null,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Create a review (Product review requires verified completed purchase; Business review supports store & sub-ratings)
router.post('/', authenticateToken, reviewsWriteLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const {
      businessId: rawBusinessId,
      productId: rawProductId,
      rating,
      title,
      comment,
      orderId,
      images,
      customerServiceRating,
      deliveryRating,
    } = req.body || {};

    const parsedRating = parseStrictStarRating(rating, 'Rating');
    if (typeof parsedRating !== 'number') {
      return res.status(400).json({ success: false, message: parsedRating.error });
    }

    if (typeof comment !== 'string' || comment.trim().length < 3 || comment.trim().length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'Review comment must be between 3 and 2000 characters.',
      });
    }

    let cleanTitle = '';
    if (title !== undefined && title !== null) {
      if (typeof title !== 'string' || title.trim().length > 120) {
        return res.status(400).json({
          success: false,
          message: 'Review title cannot exceed 120 characters.',
        });
      }
      cleanTitle = title.trim();
    }

    const cleanImages = validateReviewImages(images);
    if (!Array.isArray(cleanImages)) {
      return res.status(400).json({ success: false, message: cleanImages.error });
    }

    const userId = String(req.user!._id);
    const productId = typeof rawProductId === 'string' ? rawProductId.trim() : '';
    const effectiveSettings = await getEffectivePlatformSettings();

    if (productId) {
      if (!effectiveSettings.marketplaceConfig.allowProductReviews) {
        return res.status(403).json({
          success: false,
          code: 'PRODUCT_REVIEWS_DISABLED',
          message: 'Product reviews are currently disabled by platform settings.',
        });
      }
      const product = await Product.findById(productId);
      if (!product) {
        return res.status(404).json({ success: false, message: 'Product not found.' });
      }
      const business = await Business.findById(product.business);
      if (!business || business.isDeleted) {
        return res.status(404).json({ success: false, message: 'Associated store not found.' });
      }
      if (business.status !== 'active') {
        return res.status(403).json({
          success: false,
          message: 'Reviews can only be submitted for active storefronts.',
        });
      }
      if (String(business.owner) === userId) {
        return res.status(403).json({
          success: false,
          message: 'Business owners cannot review their own products.',
        });
      }

      if (rawBusinessId && String(rawBusinessId).trim() !== String(business._id)) {
        return res.status(400).json({
          success: false,
          message: 'Product does not belong to the specified business.',
        });
      }

      const existing = await Review.findOne({
        customer: userId,
        product: productId,
        reviewType: 'product',
      }).lean();
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'You have already reviewed this product. Please edit your existing review instead.',
        });
      }

      // Enforce completed, non-refunded purchase of this product strictly from DB orders
      let resolvedOrderId: string | null = null;
      let resolvedVariantId: string | null = null;
      let resolvedVariantName = '';
      let resolvedVariantOptions: Record<string, string> | null = null;

      if (orderId !== undefined && orderId !== null && String(orderId).trim() !== '') {
        const order = await Order.findById(String(orderId).trim());
        if (!order) {
          return res.status(404).json({ success: false, message: 'Order not found.' });
        }
        if (String(order.customer) !== userId) {
          return res.status(403).json({ success: false, message: 'Order does not belong to you.' });
        }
        const matchedItem = Array.isArray(order.items)
          ? order.items.find((it: any) => String(it.product) === productId)
          : null;
        if (!matchedItem) {
          return res.status(400).json({
            success: false,
            message: 'The specified order does not contain this product.',
          });
        }
        if (order.orderStatus !== 'Completed' || order.paymentStatus === 'refunded') {
          return res.status(403).json({
            success: false,
            message: 'Product reviews require a delivered (Completed), non-refunded purchase.',
          });
        }
        resolvedOrderId = String(order._id);
        resolvedVariantId = matchedItem.variantId ? String(matchedItem.variantId) : null;
        resolvedVariantName = matchedItem.variantName || '';
        resolvedVariantOptions = matchedItem.variantOptions || null;
      } else {
        const purchase = await findQualifyingCompletedPurchase({ customerId: userId, productId });
        if (!purchase.qualified || !purchase.orderId) {
          return res.status(403).json({
            success: false,
            message: 'You can only review products you have received from a completed purchase.',
          });
        }
        resolvedOrderId = purchase.orderId;
        resolvedVariantId = purchase.variantId;
        resolvedVariantName = purchase.variantName;
        resolvedVariantOptions = purchase.variantOptions;
      }

      const newReview = await Review.create({
        reviewType: 'product',
        customer: userId,
        customerName: req.user!.name,
        business: String(business._id),
        product: productId,
        variantId: resolvedVariantId,
        variantName: resolvedVariantName,
        variantOptions: resolvedVariantOptions,
        order: resolvedOrderId,
        verifiedPurchase: true,
        rating: parsedRating,
        title: cleanTitle,
        comment: comment.trim(),
        images: cleanImages,
        ownerResponse: null,
        status: 'published',
      });

      const summary = await recalculateProductRating(productId);

      try {
        await Notification.create({
          user: business.owner,
          title: `New ${parsedRating}-Star Product Review`,
          message: `${req.user!.name} reviewed "${product.name}".`,
          type: 'review',
          relatedId: newReview._id,
          isRead: false,
        });
      } catch (notifyErr) {
        console.warn('[Product Review Notification Warning]:', notifyErr);
      }

      return res.status(201).json({
        success: true,
        message: 'Thank you! Your product review has been published.',
        data: serializePublicReview(newReview, userId),
        summary,
      });
    }

    // Store / Business review path
    if (!effectiveSettings.marketplaceConfig.allowCustomerReviews) {
      return res.status(403).json({
        success: false,
        code: 'CUSTOMER_REVIEWS_DISABLED',
        message: 'Store reviews and ratings are currently disabled by platform settings.',
      });
    }
    const businessId = typeof rawBusinessId === 'string' ? rawBusinessId.trim() : '';
    if (!businessId) {
      return res.status(400).json({
        success: false,
        message: 'businessId or productId is required to submit a review.',
      });
    }

    const business = await Business.findById(businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }
    if (business.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Reviews can only be submitted for active storefronts.',
      });
    }
    if (String(business.owner) === userId) {
      return res.status(403).json({
        success: false,
        message: 'Business owners cannot review their own business.',
      });
    }

    const existingStoreReview = await Review.findOne({
      customer: userId,
      business: businessId,
      reviewType: { $ne: 'product' },
    }).lean();
    if (existingStoreReview) {
      return res.status(409).json({
        success: false,
        message: 'You have already reviewed this business. Please edit your existing review instead.',
      });
    }

    let parsedServiceRating: number | null = null;
    if (customerServiceRating !== undefined && customerServiceRating !== null && String(customerServiceRating).trim() !== '') {
      const checked = parseStrictStarRating(customerServiceRating, 'Customer service rating');
      if (typeof checked !== 'number') {
        return res.status(400).json({ success: false, message: checked.error });
      }
      parsedServiceRating = checked;
    }

    let parsedDeliveryRating: number | null = null;
    if (deliveryRating !== undefined && deliveryRating !== null && String(deliveryRating).trim() !== '') {
      const checked = parseStrictStarRating(deliveryRating, 'Delivery rating');
      if (typeof checked !== 'number') {
        return res.status(400).json({ success: false, message: checked.error });
      }
      parsedDeliveryRating = checked;
    }

    // Verified purchase status strictly computed on backend from completed, non-refunded orders
    let resolvedOrderId: string | null = null;
    let verifiedPurchase = false;

    if (orderId !== undefined && orderId !== null && String(orderId).trim() !== '') {
      const order = await Order.findById(String(orderId).trim());
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }
      if (String(order.customer) !== userId) {
        return res.status(403).json({ success: false, message: 'Order does not belong to you.' });
      }
      if (String(order.business) !== businessId) {
        return res.status(400).json({ success: false, message: 'Order does not belong to this business.' });
      }
      if (order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected' || order.paymentStatus === 'refunded') {
        return res.status(400).json({
          success: false,
          message: 'Cancelled, rejected, or refunded orders cannot be used to verify a review.',
        });
      }
      resolvedOrderId = String(order._id);
      verifiedPurchase = order.orderStatus === 'Completed' && order.paymentStatus !== 'refunded';
    } else {
      const purchase = await findQualifyingCompletedPurchase({ customerId: userId, businessId });
      if (purchase.qualified && purchase.orderId) {
        resolvedOrderId = purchase.orderId;
        verifiedPurchase = true;
      }
    }

    const newReview = await Review.create({
      reviewType: 'business',
      customer: userId,
      customerName: req.user!.name,
      business: businessId,
      product: null,
      order: resolvedOrderId,
      verifiedPurchase,
      rating: parsedRating,
      customerServiceRating: parsedServiceRating,
      deliveryRating: parsedDeliveryRating,
      title: cleanTitle,
      comment: comment.trim(),
      images: cleanImages,
      ownerResponse: null,
      status: 'published',
    });

    const summary = await recalculateBusinessRating(businessId);

    try {
      await Notification.create({
        user: business.owner,
        title: `New ${parsedRating}-Star Review!`,
        message: `${req.user!.name} left a ${parsedRating}-star review for ${business.name}.`,
        type: 'review',
        relatedId: newReview._id,
        isRead: false,
      });
    } catch (notifyErr) {
      console.warn('[Business Review Notification Warning]:', notifyErr);
    }

    return res.status(201).json({
      success: true,
      message: 'Thank you! Your review has been published.',
      data: serializePublicReview(newReview, userId),
      summary,
    });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'You have already submitted a review for this item.',
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Edit own review (strictly authoring customer only; preserves verifiedPurchase & ownerResponse)
router.put('/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    const userId = String(req.user!._id);
    if (String(review.customer) !== userId) {
      return res.status(403).json({ success: false, message: 'You can only edit your own reviews.' });
    }

    const {
      rating,
      title,
      comment,
      images,
      customerServiceRating,
      deliveryRating,
    } = req.body || {};

    if (rating !== undefined) {
      const parsed = parseStrictStarRating(rating, 'Rating');
      if (typeof parsed !== 'number') {
        return res.status(400).json({ success: false, message: parsed.error });
      }
      review.rating = parsed;
    }

    if (comment !== undefined) {
      if (typeof comment !== 'string' || comment.trim().length < 3 || comment.trim().length > 2000) {
        return res.status(400).json({
          success: false,
          message: 'Review comment must be between 3 and 2000 characters.',
        });
      }
      review.comment = comment.trim();
    }

    if (title !== undefined) {
      if (title === null) {
        review.title = '';
      } else if (typeof title !== 'string' || title.trim().length > 120) {
        return res.status(400).json({
          success: false,
          message: 'Review title cannot exceed 120 characters.',
        });
      } else {
        review.title = title.trim();
      }
    }

    if (images !== undefined) {
      const validatedImgs = validateReviewImages(images);
      if (!Array.isArray(validatedImgs)) {
        return res.status(400).json({ success: false, message: validatedImgs.error });
      }
      review.images = validatedImgs;
    }

    if (review.reviewType !== 'product') {
      if (customerServiceRating !== undefined) {
        if (customerServiceRating === null || customerServiceRating === '') {
          review.customerServiceRating = null;
        } else {
          const parsedSvc = parseStrictStarRating(customerServiceRating, 'Customer service rating');
          if (typeof parsedSvc !== 'number') {
            return res.status(400).json({ success: false, message: parsedSvc.error });
          }
          review.customerServiceRating = parsedSvc;
        }
      }
      if (deliveryRating !== undefined) {
        if (deliveryRating === null || deliveryRating === '') {
          review.deliveryRating = null;
        } else {
          const parsedDel = parseStrictStarRating(deliveryRating, 'Delivery rating');
          if (typeof parsedDel !== 'number') {
            return res.status(400).json({ success: false, message: parsedDel.error });
          }
          review.deliveryRating = parsedDel;
        }
      }
    }

    review.editedAt = new Date();
    await review.save();

    const summary = await recalculateReviewTargetRating(review);

    return res.json({
      success: true,
      message: 'Review updated successfully.',
      data: serializePublicReview(review, userId),
      summary,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete review (owning customer or admin) & recalculate aggregate rating
router.delete('/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    if (String(review.customer) !== String(req.user!._id) && !isAdminRole(req.user!.role)) {
      return res.status(403).json({ success: false, message: 'You can only delete your own reviews.' });
    }

    await Review.findByIdAndDelete(req.params.id);
    const summary = await recalculateReviewTargetRating(review);

    return res.json({
      success: true,
      message: 'Review removed successfully.',
      summary,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Toggle helpful vote (authenticated users, 1 vote per user)
router.post('/:id/helpful', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const review = await Review.findById(req.params.id);
    if (!review || review.status !== 'published') {
      return res.status(404).json({ success: false, message: 'Published review not found.' });
    }

    const userId = String(req.user!._id);
    const currentVotes: string[] = Array.isArray(review.helpfulVotes)
      ? review.helpfulVotes.map(String)
      : [];

    const hasVoted = currentVotes.includes(userId);
    const nextVotes = hasVoted
      ? currentVotes.filter(id => id !== userId)
      : [...currentVotes, userId];

    review.helpfulVotes = nextVotes;
    review.helpfulCount = nextVotes.length;
    await review.save();

    return res.json({
      success: true,
      data: {
        helpfulCount: review.helpfulCount,
        helpfulVotedByMe: !hasVoted,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Report a review for moderation review queue (never auto-hides merely for being reported)
router.post('/:id/report', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    const userId = String(req.user!._id);
    if (String(review.customer) === userId) {
      return res.status(400).json({ success: false, message: 'You cannot report your own review.' });
    }

    const existingReports = Array.isArray(review.reports) ? review.reports : [];
    if (existingReports.some((r: any) => String(r.reporter) === userId)) {
      return res.status(409).json({
        success: false,
        message: 'You have already reported this review for administrator review.',
      });
    }

    const category =
      typeof req.body?.category === 'string' &&
      (MODERATION_CATEGORIES as readonly string[]).includes(req.body.category)
        ? req.body.category
        : 'other';
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';

    if (reason.length < 5) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a brief reason (at least 5 characters) explaining your report.',
      });
    }

    existingReports.push({
      reporter: userId,
      reporterRole: req.user!.role,
      category,
      reason,
      reportedAt: new Date(),
    });
    review.reports = existingReports;
    review.reportCount = existingReports.length;
    await review.save();

    return res.status(201).json({
      success: true,
      message: 'Report submitted for impartial moderator review.',
      data: { reportCount: review.reportCount },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Post initial merchant response (Business Owner or Admin; prevents uncontrolled duplicate posts)
router.post('/:id/respond', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const responseText = typeof req.body?.response === 'string' ? req.body.response.trim() : '';
    if (!responseText || responseText.length > 1500) {
      return res.status(400).json({
        success: false,
        message: 'Response text is required and cannot exceed 1500 characters.',
      });
    }

    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    const business = await Business.findById(review.business);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized to respond to reviews for this business.',
      });
    }

    if (review.ownerResponse && String(review.ownerResponse).trim() !== '') {
      return res.status(409).json({
        success: false,
        message: 'A merchant response already exists for this review. Edit or delete your existing response.',
      });
    }

    review.ownerResponse = responseText;
    review.ownerRespondedAt = new Date();
    await review.save();

    try {
      await Notification.create({
        user: review.customer,
        title: `${business.name} responded to your review`,
        message: `"${responseText.substring(0, 100)}${responseText.length > 100 ? '...' : ''}"`,
        type: 'review',
        relatedId: review._id,
        isRead: false,
      });
    } catch (notifyErr) {
      console.warn('[Response Notification Warning]:', notifyErr);
    }

    return res.json({
      success: true,
      message: 'Response posted successfully.',
      data: serializePublicReview(review, String(req.user!._id)),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Edit existing merchant response without modifying customer review or rating
router.put('/:id/respond', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const responseText = typeof req.body?.response === 'string' ? req.body.response.trim() : '';
    if (!responseText || responseText.length > 1500) {
      return res.status(400).json({
        success: false,
        message: 'Response text is required and cannot exceed 1500 characters.',
      });
    }

    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    const business = await Business.findById(review.business);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized to edit response for this business.',
      });
    }

    review.ownerResponse = responseText;
    if (!review.ownerRespondedAt) {
      review.ownerRespondedAt = new Date();
    }
    review.ownerResponseEditedAt = new Date();
    await review.save();

    return res.json({
      success: true,
      message: 'Merchant response updated successfully.',
      data: serializePublicReview(review, String(req.user!._id)),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete merchant response without affecting customer's original review
router.delete('/:id/respond', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    const business = await Business.findById(review.business);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized to remove response for this business.',
      });
    }

    review.ownerResponse = null;
    review.ownerRespondedAt = null;
    review.ownerResponseEditedAt = null;
    await review.save();

    return res.json({
      success: true,
      message: 'Merchant response removed.',
      data: serializePublicReview(review, String(req.user!._id)),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
