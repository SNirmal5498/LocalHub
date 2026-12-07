import {
  AuditLog,
  Business,
  Notification,
  Order,
  Product,
  Review,
  User,
} from '../db/db.js';
import {
  MODERATION_CATEGORIES,
  recalculateReviewTargetRating,
} from './review.service.js';

export class SuperAdminReviewError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'SUPERADMIN_REVIEW_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'SuperAdminReviewError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface SuperAdminReviewsListFilters {
  q?: unknown;
  rating?: unknown;
  businessId?: unknown;
  status?: unknown;
  reviewType?: unknown;
  verifiedPurchase?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}

const VALID_MODERATION_STATUSES = ['published', 'hidden', 'rejected', 'flagged', 'pending'] as const;
const ADMIN_ACTION_TARGET_STATUSES = ['published', 'hidden', 'rejected', 'flagged'] as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}

function buildDateRangeFilter(filters: SuperAdminReviewsListFilters): { $gte?: Date; $lte?: Date } | null {
  const range = typeof filters.range === 'string' ? filters.range.trim().toLowerCase() : 'all';
  const now = new Date();
  if (range === '7d') {
    return { $gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) };
  }
  if (range === '30d') {
    return { $gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) };
  }
  if (range === '90d') {
    return { $gte: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) };
  }

  const out: { $gte?: Date; $lte?: Date } = {};
  if (typeof filters.startDate === 'string' && filters.startDate.trim()) {
    const start = new Date(filters.startDate.trim());
    if (!Number.isNaN(start.getTime())) {
      out.$gte = start;
    }
  }
  if (typeof filters.endDate === 'string' && filters.endDate.trim()) {
    const end = new Date(filters.endDate.trim());
    if (!Number.isNaN(end.getTime())) {
      end.setHours(23, 59, 59, 999);
      out.$lte = end;
    }
  }
  return out.$gte || out.$lte ? out : null;
}

export async function listSuperAdminReviews(filters: SuperAdminReviewsListFilters = {}) {
  const page = parsePositiveInt(filters.page, 1, 1000);
  const limit = parsePositiveInt(filters.limit, 15, 50);
  const skip = (page - 1) * limit;

  const baseMatch: Record<string, any> = {};

  const statusParam = typeof filters.status === 'string' ? filters.status.trim().toLowerCase() : 'all';
  if (statusParam === 'reported') {
    baseMatch.$or = [{ reportCount: { $gt: 0 } }, { status: 'flagged' }];
  } else if (statusParam && statusParam !== 'all' && VALID_MODERATION_STATUSES.includes(statusParam as any)) {
    baseMatch.status = statusParam;
  }

  if (filters.rating !== undefined && filters.rating !== null && filters.rating !== '' && filters.rating !== 'all') {
    const parsedRating = Number(filters.rating);
    if (Number.isInteger(parsedRating) && parsedRating >= 1 && parsedRating <= 5) {
      baseMatch.rating = parsedRating;
    }
  }

  if (typeof filters.businessId === 'string' && filters.businessId.trim() && filters.businessId !== 'all') {
    baseMatch.business = filters.businessId.trim();
  }

  if (typeof filters.reviewType === 'string' && (filters.reviewType === 'product' || filters.reviewType === 'business')) {
    baseMatch.reviewType = filters.reviewType;
  }

  if (filters.verifiedPurchase === 'true' || filters.verifiedPurchase === true) {
    baseMatch.verifiedPurchase = true;
  } else if (filters.verifiedPurchase === 'false' || filters.verifiedPurchase === false) {
    baseMatch.verifiedPurchase = false;
  }

  const createdRange = buildDateRangeFilter(filters);
  if (createdRange) {
    baseMatch.createdAt = createdRange;
  }

  const searchQ = typeof filters.q === 'string' ? filters.q.trim().slice(0, 120) : '';
  const searchRegex = searchQ ? new RegExp(escapeRegex(searchQ), 'i') : null;

  const sortParam = typeof filters.sort === 'string' ? filters.sort.trim() : 'newest';
  const sortStage = ((): Record<string, 1 | -1> => {
    switch (sortParam) {
      case 'oldest':
        return { createdAt: 1, _id: 1 };
      case 'rating_desc':
        return { rating: -1, createdAt: -1 };
      case 'rating_asc':
        return { rating: 1, createdAt: -1 };
      case 'reports_desc':
        return { reportCount: -1, createdAt: -1 };
      case 'newest':
      default:
        return { createdAt: -1, _id: -1 };
    }
  })();

  const businessCol = Business.collection.name;
  const productCol = Product.collection.name;
  const userCol = User.collection.name;

  const lookupStages: any[] = [
    {
      $lookup: {
        from: businessCol,
        localField: 'business',
        foreignField: '_id',
        as: '_businessDoc',
      },
    },
    { $unwind: { path: '$_businessDoc', preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: productCol,
        localField: 'product',
        foreignField: '_id',
        as: '_productDoc',
      },
    },
    { $unwind: { path: '$_productDoc', preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCol,
        localField: 'customer',
        foreignField: '_id',
        as: '_customerDoc',
      },
    },
    { $unwind: { path: '$_customerDoc', preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: userCol,
        localField: '_businessDoc.owner',
        foreignField: '_id',
        as: '_merchantDoc',
      },
    },
    { $unwind: { path: '$_merchantDoc', preserveNullAndEmptyArrays: true } },
  ];

  const searchStage: any[] = searchRegex
    ? [
        {
          $match: {
            $or: [
              { _id: searchRegex },
              { customerName: searchRegex },
              { '_customerDoc.name': searchRegex },
              { '_customerDoc.email': searchRegex },
              { '_productDoc.name': searchRegex },
              { '_businessDoc.name': searchRegex },
              { '_merchantDoc.name': searchRegex },
              { title: searchRegex },
              { comment: searchRegex },
            ],
          },
        },
      ]
    : [];

  const projectionStage = {
    $project: {
      _id: 1,
      reviewType: { $ifNull: ['$reviewType', 'business'] },
      customer: 1,
      customerName: { $ifNull: ['$customerName', '$_customerDoc.name'] },
      customerEmail: '$_customerDoc.email',
      business: 1,
      businessName: { $ifNull: ['$_businessDoc.name', 'Unknown Business'] },
      businessStatus: '$_businessDoc.status',
      merchantOwnerId: '$_businessDoc.owner',
      merchantName: { $ifNull: ['$_merchantDoc.name', 'Unknown Merchant'] },
      product: 1,
      productName: '$_productDoc.name',
      order: 1,
      verifiedPurchase: { $ifNull: ['$verifiedPurchase', false] },
      rating: 1,
      customerServiceRating: 1,
      deliveryRating: 1,
      title: 1,
      comment: 1,
      imagesCount: { $size: { $ifNull: ['$images', []] } },
      status: { $ifNull: ['$status', 'published'] },
      reportCount: { $ifNull: ['$reportCount', 0] },
      moderationCategory: 1,
      moderationReason: 1,
      moderatedBy: 1,
      moderatedAt: 1,
      hasOwnerResponse: {
        $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$ownerResponse.text', ''] } }, 0] }, true, false],
      },
      createdAt: 1,
      updatedAt: 1,
    },
  };

  const [facetResult, globalCounts, publishedAvgAgg, businesses] = await Promise.all([
    Review.aggregate([
      ...(Object.keys(baseMatch).length > 0 ? [{ $match: baseMatch }] : []),
      ...lookupStages,
      ...searchStage,
      {
        $facet: {
          items: [
            { $sort: sortStage },
            { $skip: skip },
            { $limit: limit },
            projectionStage,
          ],
          totalCount: [{ $count: 'count' }],
        },
      },
    ]),
    Review.aggregate([
      {
        $group: {
          _id: null,
          totalReviews: { $sum: 1 },
          publishedReviews: {
            $sum: { $cond: [{ $eq: ['$status', 'published'] }, 1, 0] },
          },
          flaggedOrReportedReviews: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ['$status', 'flagged'] }, { $gt: ['$reportCount', 0] }] },
                1,
                0,
              ],
            },
          },
          hiddenOrRejectedReviews: {
            $sum: {
              $cond: [{ $in: ['$status', ['hidden', 'rejected']] }, 1, 0],
            },
          },
          pendingReviews: {
            $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] },
          },
          verifiedPurchaseReviews: {
            $sum: { $cond: [{ $eq: ['$verifiedPurchase', true] }, 1, 0] },
          },
        },
      },
    ]),
    Review.aggregate([
      { $match: { status: 'published' } },
      { $group: { _id: null, avgRating: { $avg: '$rating' } } },
    ]),
    Business.find({ isDeleted: { $ne: true } })
      .select('_id name status')
      .sort({ name: 1 })
      .lean(),
  ]);

  const firstFacet = facetResult[0] || { items: [], totalCount: [] };
  const total = firstFacet.totalCount[0]?.count || 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const summaryDoc = globalCounts[0] || {};
  const avgPublished = publishedAvgAgg[0]?.avgRating
    ? Math.round(publishedAvgAgg[0].avgRating * 10) / 10
    : 0;

  return {
    items: firstFacet.items || [],
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
    summary: {
      totalReviews: summaryDoc.totalReviews || 0,
      publishedReviews: summaryDoc.publishedReviews || 0,
      flaggedOrReportedReviews: summaryDoc.flaggedOrReportedReviews || 0,
      hiddenOrRejectedReviews: summaryDoc.hiddenOrRejectedReviews || 0,
      pendingReviews: summaryDoc.pendingReviews || 0,
      verifiedPurchaseReviews: summaryDoc.verifiedPurchaseReviews || 0,
      averagePublishedRating: avgPublished,
    },
    filterOptions: {
      businesses: businesses.map((b: any) => ({
        _id: String(b._id),
        name: b.name,
        status: b.status,
      })),
      moderationCategories: [...MODERATION_CATEGORIES],
    },
  };
}

export async function getSuperAdminReviewDetail(reviewId: string) {
  if (!reviewId || !/^[a-zA-Z0-9_-]{1,120}$/.test(reviewId.trim())) {
    throw new SuperAdminReviewError(400, 'Invalid review ID format.', 'INVALID_REVIEW_ID');
  }

  const review = await Review.findById(reviewId.trim()).lean();
  if (!review) {
    throw new SuperAdminReviewError(404, 'Review not found.', 'REVIEW_NOT_FOUND');
  }

  const [business, product, customer, order, auditLogs] = await Promise.all([
    Business.findById(review.business)
      .select('_id name category status isVerified rating reviewCount owner email phone')
      .lean(),
    review.product
      ? Product.findById(review.product)
          .select('_id name sku price stock rating reviewCount isAvailable status images')
          .lean()
      : Promise.resolve(null),
    User.findById(review.customer).select('_id name email phone status createdAt').lean(),
    review.order
      ? Order.findById(review.order)
          .select('_id orderNumber orderStatus paymentStatus totalAmount createdAt')
          .lean()
      : Promise.resolve(null),
    AuditLog.find({ targetType: 'review', targetId: String(review._id) })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean(),
  ]);

  const merchantOwner =
    business?.owner
      ? await User.findById(business.owner).select('_id name email phone status').lean()
      : null;

  return {
    review,
    customer: customer || null,
    business: business || null,
    merchantOwner: merchantOwner || null,
    product: product || null,
    order: order || null,
    auditLogs,
    moderationCategories: [...MODERATION_CATEGORIES],
  };
}

export async function moderateSuperAdminReview(params: {
  reviewId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  status: unknown;
  moderationCategory?: unknown;
  reason?: unknown;
}) {
  const cleanId = typeof params.reviewId === 'string' ? params.reviewId.trim() : '';
  if (!cleanId || !/^[a-zA-Z0-9_-]{1,120}$/.test(cleanId)) {
    throw new SuperAdminReviewError(400, 'Invalid review ID format.', 'INVALID_REVIEW_ID');
  }

  const nextStatus = typeof params.status === 'string' ? params.status.trim().toLowerCase() : '';
  if (!ADMIN_ACTION_TARGET_STATUSES.includes(nextStatus as any)) {
    throw new SuperAdminReviewError(
      400,
      'Valid moderation status required: published, hidden, rejected, or flagged.',
      'INVALID_MODERATION_STATUS'
    );
  }

  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 600) : '';
  const cleanCategory =
    typeof params.moderationCategory === 'string' ? params.moderationCategory.trim().slice(0, 120) : '';

  const review = await Review.findById(cleanId);
  if (!review) {
    throw new SuperAdminReviewError(404, 'Review not found.', 'REVIEW_NOT_FOUND');
  }

  const previousStatus = review.status;
  if (previousStatus === nextStatus) {
    throw new SuperAdminReviewError(
      409,
      `Review is already in "${nextStatus}" moderation state.`,
      'DUPLICATE_MODERATION_ACTION'
    );
  }

  if (nextStatus === 'hidden' || nextStatus === 'rejected' || nextStatus === 'flagged') {
    if (!cleanCategory || !(MODERATION_CATEGORIES as readonly string[]).includes(cleanCategory)) {
      throw new SuperAdminReviewError(
        400,
        'Select a valid moderation policy category before hiding, rejecting, or flagging a review.',
        'MODERATION_CATEGORY_REQUIRED'
      );
    }
    if (cleanReason.length < 5) {
      throw new SuperAdminReviewError(
        400,
        'Moderation reason must be at least 5 characters.',
        'MODERATION_REASON_REQUIRED'
      );
    }
  } else if (nextStatus === 'published' && cleanReason.length < 5) {
    throw new SuperAdminReviewError(
      400,
      'A brief explanation (at least 5 characters) is required when restoring or approving a review.',
      'RESTORE_REASON_REQUIRED'
    );
  }

  const effectiveCategory =
    nextStatus === 'published'
      ? cleanCategory && (MODERATION_CATEGORIES as readonly string[]).includes(cleanCategory)
        ? cleanCategory
        : 'policy_compliant'
      : cleanCategory;

  const now = new Date();
  review.status = nextStatus as any;
  review.moderationCategory = effectiveCategory as any;
  review.moderationReason = cleanReason;
  review.moderatedBy = String(params.actorId);
  review.moderatedAt = now;

  if (!Array.isArray(review.moderationHistory)) {
    review.moderationHistory = [];
  }
  review.moderationHistory.push({
    previousStatus,
    newStatus: nextStatus,
    category: review.moderationCategory,
    reason: cleanReason,
    moderator: String(params.actorId),
    moderatorRole: String(params.actorRole || 'superadmin'),
    timestamp: now,
  });

  await review.save();

  const recalculated = await recalculateReviewTargetRating(review);

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: `review.superadmin_${nextStatus}`,
    targetType: 'review',
    targetId: String(review._id),
    details: {
      reviewType: review.reviewType,
      businessId: String(review.business),
      productId: review.product ? String(review.product) : null,
      customerId: String(review.customer),
      previousStatus,
      newStatus: nextStatus,
      category: review.moderationCategory,
      reason: cleanReason,
      recalculatedRating: recalculated,
    },
  });

  try {
    const business = await Business.findById(review.business).select('name owner').lean();
    const businessLabel = business?.name || 'LocalHub Store';

    if (nextStatus === 'hidden' || nextStatus === 'rejected') {
      await Notification.create({
        user: String(review.customer),
        title: `Review ${nextStatus === 'hidden' ? 'Hidden' : 'Rejected'} (${businessLabel})`,
        message: `Your review on ${businessLabel} was ${nextStatus} by platform moderation (${review.moderationCategory}): ${cleanReason}`,
        type: 'review',
        link: review.product ? `/product/${review.product}` : `/business/${review.business}`,
        isRead: false,
      });
    } else if (nextStatus === 'published' && previousStatus !== 'published') {
      await Notification.create({
        user: String(review.customer),
        title: `Review Restored (${businessLabel})`,
        message: `Your review on ${businessLabel} has been restored to published status.`,
        type: 'review',
        link: review.product ? `/product/${review.product}` : `/business/${review.business}`,
        isRead: false,
      });
    }
  } catch (notifErr) {
    console.warn('Non-blocking review moderation notification failure:', notifErr);
  }

  return getSuperAdminReviewDetail(String(review._id));
}
