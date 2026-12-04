import { Business, Order, Product, Review } from '../db/db.js';

export const MODERATION_CATEGORIES = [
  'spam',
  'abuse',
  'threats',
  'personal_info',
  'irrelevant',
  'policy_compliant',
  'other',
] as const;

export interface RatingDistributionItem {
  stars: number;
  count: number;
  percentage: number;
}

export interface ReviewSummaryStats {
  averageRating: number;
  totalReviews: number;
  verifiedCount: number;
  distribution: RatingDistributionItem[];
  serviceAverageRating?: number;
  deliveryAverageRating?: number;
}

export interface QualifyingPurchaseResult {
  qualified: boolean;
  verifiedPurchase: boolean;
  orderId: string | null;
  variantId: string | null;
  variantName: string;
  variantOptions: Record<string, string> | null;
}

export function extractOwnerResponseText(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    return raw.trim() || null;
  }
  if (typeof raw === 'object' && raw !== null && typeof (raw as any).text === 'string') {
    return (raw as any).text.trim() || null;
  }
  return null;
}

/**
 * Strips internal moderation audit logs and reporter IDs from public review responses.
 */
export function serializePublicReview(doc: any, currentUserId?: string | null) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  const helpfulVotes: string[] = Array.isArray(plain.helpfulVotes)
    ? plain.helpfulVotes.map(String)
    : [];

  return {
    _id: String(plain._id),
    reviewType: plain.reviewType === 'product' ? 'product' : 'business',
    customer: String(plain.customer),
    customerName: plain.customerName || 'Verified Shopper',
    business: String(plain.business),
    product: plain.product ? String(plain.product) : null,
    variantId: plain.variantId ? String(plain.variantId) : null,
    variantName: plain.variantName || '',
    variantOptions: plain.variantOptions || null,
    order: plain.order ? String(plain.order) : null,
    verifiedPurchase: Boolean(plain.verifiedPurchase),
    rating: Number(plain.rating),
    customerServiceRating:
      plain.customerServiceRating !== null && plain.customerServiceRating !== undefined
        ? Number(plain.customerServiceRating)
        : null,
    deliveryRating:
      plain.deliveryRating !== null && plain.deliveryRating !== undefined
        ? Number(plain.deliveryRating)
        : null,
    title: plain.title || '',
    comment: plain.comment || '',
    images: Array.isArray(plain.images) ? plain.images : [],
    helpfulCount:
      typeof plain.helpfulCount === 'number' ? plain.helpfulCount : helpfulVotes.length,
    helpfulVotedByMe: Boolean(currentUserId && helpfulVotes.includes(String(currentUserId))),
    ownerResponse: extractOwnerResponseText(plain.ownerResponse),
    ownerRespondedAt: plain.ownerRespondedAt || null,
    ownerResponseEditedAt: plain.ownerResponseEditedAt || null,
    editedAt: plain.editedAt || null,
    status: plain.status || 'published',
    isOwnReview: Boolean(currentUserId && String(plain.customer) === String(currentUserId)),
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

/**
 * Computes exact average rating, verified count, sub-ratings, and 5->1 star distribution
 * from published reviews ONLY (excluding pending, flagged, rejected, and hidden reviews).
 */
export async function computePublishedRatingSummary(params: {
  businessId?: string;
  productId?: string;
  reviewType: 'business' | 'product';
}): Promise<ReviewSummaryStats> {
  const match: Record<string, any> =
    params.reviewType === 'product'
      ? {
          product: String(params.productId),
          reviewType: 'product',
          status: 'published',
        }
      : {
          business: String(params.businessId),
          reviewType: { $ne: 'product' },
          status: 'published',
        };

  const [agg] = await Review.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        totalReviews: { $sum: 1 },
        sumRating: { $sum: '$rating' },
        verifiedCount: {
          $sum: { $cond: [{ $eq: ['$verifiedPurchase', true] }, 1, 0] },
        },
        s5: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } },
        s4: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
        s3: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
        s2: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
        s1: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
        serviceSum: {
          $sum: {
            $cond: [{ $gt: ['$customerServiceRating', 0] }, '$customerServiceRating', 0],
          },
        },
        serviceCount: {
          $sum: {
            $cond: [{ $gt: ['$customerServiceRating', 0] }, 1, 0],
          },
        },
        deliverySum: {
          $sum: {
            $cond: [{ $gt: ['$deliveryRating', 0] }, '$deliveryRating', 0],
          },
        },
        deliveryCount: {
          $sum: {
            $cond: [{ $gt: ['$deliveryRating', 0] }, 1, 0],
          },
        },
      },
    },
  ]);

  const totalReviews = Number(agg?.totalReviews || 0);
  const averageRating =
    totalReviews > 0 ? Number((Number(agg.sumRating) / totalReviews).toFixed(1)) : 0;

  const starCounts: Record<number, number> = {
    5: Number(agg?.s5 || 0),
    4: Number(agg?.s4 || 0),
    3: Number(agg?.s3 || 0),
    2: Number(agg?.s2 || 0),
    1: Number(agg?.s1 || 0),
  };

  const distribution: RatingDistributionItem[] = [5, 4, 3, 2, 1].map(stars => ({
    stars,
    count: starCounts[stars],
    percentage: totalReviews > 0 ? Math.round((starCounts[stars] / totalReviews) * 100) : 0,
  }));

  const serviceCount = Number(agg?.serviceCount || 0);
  const deliveryCount = Number(agg?.deliveryCount || 0);

  return {
    averageRating,
    totalReviews,
    verifiedCount: Number(agg?.verifiedCount || 0),
    distribution,
    ...(params.reviewType === 'business'
      ? {
          serviceAverageRating:
            serviceCount > 0 ? Number((Number(agg.serviceSum) / serviceCount).toFixed(1)) : 0,
          deliveryAverageRating:
            deliveryCount > 0 ? Number((Number(agg.deliverySum) / deliveryCount).toFixed(1)) : 0,
        }
      : {}),
  };
}

export async function recalculateBusinessRating(businessId: string): Promise<ReviewSummaryStats> {
  const summary = await computePublishedRatingSummary({
    businessId,
    reviewType: 'business',
  });
  await Business.findByIdAndUpdate(businessId, {
    rating: summary.averageRating,
    reviewCount: summary.totalReviews,
  });
  return summary;
}

export async function recalculateProductRating(productId: string): Promise<ReviewSummaryStats> {
  const summary = await computePublishedRatingSummary({
    productId,
    reviewType: 'product',
  });
  await Product.findByIdAndUpdate(productId, {
    rating: summary.averageRating,
    reviewCount: summary.totalReviews,
  });
  return summary;
}

export async function recalculateReviewTargetRating(review: {
  reviewType?: string;
  business: string;
  product?: string | null;
}) {
  if (review.reviewType === 'product' && review.product) {
    return recalculateProductRating(String(review.product));
  }
  return recalculateBusinessRating(String(review.business));
}

/**
 * Determines strictly from backend Order records whether a customer has a qualifying
 * completed, non-refunded order for a given product or business.
 */
export async function findQualifyingCompletedPurchase(params: {
  customerId: string;
  businessId?: string;
  productId?: string;
}): Promise<QualifyingPurchaseResult> {
  const baseQuery: Record<string, any> = {
    customer: String(params.customerId),
    orderStatus: 'Completed',
    paymentStatus: { $ne: 'refunded' },
  };

  if (params.productId) {
    baseQuery['items.product'] = String(params.productId);
  }
  if (params.businessId) {
    baseQuery.business = String(params.businessId);
  }

  const order: any = await Order.findOne(baseQuery).sort({ createdAt: -1 }).lean();
  if (!order) {
    return {
      qualified: false,
      verifiedPurchase: false,
      orderId: null,
      variantId: null,
      variantName: '',
      variantOptions: null,
    };
  }

  if (params.productId) {
    const matchedItem = Array.isArray(order.items)
      ? order.items.find((it: any) => String(it.product) === String(params.productId))
      : null;

    if (!matchedItem) {
      return {
        qualified: false,
        verifiedPurchase: false,
        orderId: null,
        variantId: null,
        variantName: '',
        variantOptions: null,
      };
    }

    return {
      qualified: true,
      verifiedPurchase: true,
      orderId: String(order._id),
      variantId: matchedItem.variantId ? String(matchedItem.variantId) : null,
      variantName: matchedItem.variantName || '',
      variantOptions: matchedItem.variantOptions || null,
    };
  }

  return {
    qualified: true,
    verifiedPurchase: true,
    orderId: String(order._id),
    variantId: null,
    variantName: '',
    variantOptions: null,
  };
}
