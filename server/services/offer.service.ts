import mongoose, { ClientSession } from 'mongoose';
import {
  Business,
  Campaign,
  Category,
  Offer,
  OfferRedemption,
  Order,
  Product,
  User,
} from '../db/db.js';
import { CouponOwnershipType, OfferScope } from '../models/Offer.js';
import { formatCurrency, fromPaise, percentOfPaise, toPaise } from '../utils/currency.js';
import { createSafeAuditLog } from './auditLog.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import { clearAllRateLimitsForTesting } from '../middleware/rateLimit.js';
import {
  computeOfferLifecycleStatus,
  generateSafeCouponCodeCandidate,
  isOfferCurrentlyValid,
  isOfferExhausted,
  normalizeCouponCode,
  OfferValidationError,
} from '../utils/offerHelpers.js';

export class OfferServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'OFFER_ERROR') {
    super(message);
    this.name = 'OfferServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface EvaluatedCartLine {
  productId: string;
  category: string;
  categoryId: string | null;
  lineSubtotal: number;
}

export interface AppliedOfferSummary {
  offer: any;
  offerId: string;
  ownershipType: CouponOwnershipType;
  campaignId: string | null;
  campaignTitle: string;
  title: string;
  couponCode: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  scope: OfferScope;
  eligibleSubtotal: number;
  subtotalBeforeDiscount: number;
  discount: number;
  finalTotal: number;
  snapshot: {
    offerId: string;
    title: string;
    couponCode: string;
    ownershipType: CouponOwnershipType;
    campaignId: string | null;
    campaignTitle: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    scope: string;
    minimumOrder: number;
    maximumDiscount: number | null;
    description: string;
  };
}

// Sliding-window validation rate limit to mitigate coupon-code brute-forcing
const VALIDATE_WINDOW_MS = 60 * 1000;
const MAX_VALIDATIONS_PER_WINDOW = 30;
const validationBuckets = new Map<string, number[]>();

export function clearCouponValidationRateLimitsForTesting(): void {
  validationBuckets.clear();
  void clearAllRateLimitsForTesting();
}

export function enforceCouponValidationRateLimit(actorOrIpKey: string): void {
  const key = String(actorOrIpKey || 'anon').slice(0, 140);
  const now = Date.now();
  const timestamps = (validationBuckets.get(key) || []).filter(
    (ts) => now - ts < VALIDATE_WINDOW_MS
  );
  if (timestamps.length >= MAX_VALIDATIONS_PER_WINDOW) {
    validationBuckets.set(key, timestamps);
    throw new OfferServiceError(
      429,
      'Too many coupon validation requests. Please wait a minute before trying another code.',
      'COUPON_VALIDATION_RATE_LIMIT'
    );
  }
  timestamps.push(now);
  validationBuckets.set(key, timestamps);
}

export async function generateUniqueCouponCode(params: {
  prefix?: unknown;
  ownershipType?: CouponOwnershipType;
  businessId?: string | null;
}): Promise<string> {
  const cleanPrefix =
    typeof params.prefix === 'string' && params.prefix.trim()
      ? params.prefix.trim()
      : params.ownershipType === 'campaign'
        ? 'CMP'
        : params.ownershipType === 'platform'
          ? 'LH'
          : 'SAVE';

  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generateSafeCouponCodeCandidate(cleanPrefix);
    const conflict =
      params.ownershipType === 'merchant' && params.businessId
        ? await Offer.findOne({
            business: String(params.businessId),
            couponCode: candidate,
            isActive: true,
          })
            .select('_id')
            .lean()
        : await Offer.findOne({
            couponCode: candidate,
            isActive: true,
          })
            .select('_id')
            .lean();
    if (!conflict) return candidate;
  }

  return `${cleanPrefix.slice(0, 6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
}

function slugifyCat(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function resolveEffectiveOfferScope(offer: any): OfferScope {
  if (offer?.scope === 'products') return 'products';
  if (offer?.scope === 'categories') return 'categories';
  if (offer?.scope === 'businesses') return 'businesses';
  if (offer?.scope === 'platform_wide') return 'platform_wide';
  if (Array.isArray(offer?.applicableProducts) && offer.applicableProducts.length > 0) {
    return 'products';
  }
  if (Array.isArray(offer?.applicableCategories) && offer.applicableCategories.length > 0) {
    return 'categories';
  }
  if (Array.isArray(offer?.applicableBusinesses) && offer.applicableBusinesses.length > 0) {
    return 'businesses';
  }
  if (offer?.ownershipType === 'platform' || offer?.ownershipType === 'campaign') {
    return 'platform_wide';
  }
  return 'storewide';
}

export function computeOfferRuleDescription(offer: any): string {
  const valueStr =
    offer.discountType === 'percentage'
      ? `${offer.discountValue}% off`
      : `${formatCurrency(Number(offer.discountValue))} off`;
  const scope = resolveEffectiveOfferScope(offer);
  const scopeStr =
    scope === 'products'
      ? 'selected products'
      : scope === 'categories'
        ? 'selected categories'
        : scope === 'businesses'
          ? 'selected stores'
          : scope === 'platform_wide'
            ? 'eligible stores platform-wide'
            : 'storewide order';
  const minStr =
    Number(offer.minimumOrder || 0) > 0 ? ` above ${formatCurrency(Number(offer.minimumOrder))}` : '';
  const capStr =
    offer.maximumDiscount && Number(offer.maximumDiscount) > 0
      ? ` (max discount ${formatCurrency(Number(offer.maximumDiscount))})`
      : '';
  const audienceBits: string[] = [];
  if (offer.firstOrderOnly) audienceBits.push('First order only');
  if (offer.newCustomerOnly) audienceBits.push('New customers');
  const audienceStr = audienceBits.length > 0 ? ` • ${audienceBits.join(', ')}` : '';
  return `${valueStr} on ${scopeStr}${minStr}${capStr}${audienceStr}`;
}

export function computeEligibleSubtotalForOffer(
  offer: any,
  lines: EvaluatedCartLine[],
  fallbackSubtotal: number
): { eligibleSubtotal: number; hasEligibleItem: boolean; scope: OfferScope } {
  const scope = resolveEffectiveOfferScope(offer);
  if (!lines || lines.length === 0) {
    if (scope !== 'storewide' && scope !== 'platform_wide' && scope !== 'businesses') {
      return { eligibleSubtotal: 0, hasEligibleItem: false, scope };
    }
    const cleanFallback = fromPaise(Math.max(0, toPaise(fallbackSubtotal)));
    return { eligibleSubtotal: cleanFallback, hasEligibleItem: cleanFallback > 0, scope };
  }

  if (scope === 'storewide' || scope === 'platform_wide' || scope === 'businesses') {
    const sumPaise = lines.reduce((acc, l) => acc + toPaise(l.lineSubtotal), 0);
    return { eligibleSubtotal: fromPaise(sumPaise), hasEligibleItem: lines.length > 0, scope };
  }

  if (scope === 'products') {
    const targetIds = new Set(
      (Array.isArray(offer.applicableProducts) ? offer.applicableProducts : []).map((id: any) =>
        String(id).trim()
      )
    );
    const matching = lines.filter((l) => targetIds.has(String(l.productId)));
    const sumPaise = matching.reduce((acc, l) => acc + toPaise(l.lineSubtotal), 0);
    return { eligibleSubtotal: fromPaise(sumPaise), hasEligibleItem: matching.length > 0, scope };
  }

  // scope === 'categories'
  const rawCats = Array.isArray(offer.applicableCategories) ? offer.applicableCategories : [];
  const targetCatTokens = new Set<string>();
  for (const rawC of rawCats) {
    const clean = String(rawC || '').trim();
    if (!clean) continue;
    targetCatTokens.add(clean.toLowerCase());
    targetCatTokens.add(slugifyCat(clean));
  }

  const matching = lines.filter((l) => {
    const cId = l.categoryId ? String(l.categoryId).trim().toLowerCase() : '';
    const cName = l.category ? String(l.category).trim().toLowerCase() : '';
    const cSlug = l.category ? slugifyCat(l.category) : '';
    return (
      (cId && targetCatTokens.has(cId)) ||
      (cName && targetCatTokens.has(cName)) ||
      (cSlug && targetCatTokens.has(cSlug))
    );
  });
  const sumPaise = matching.reduce((acc, l) => acc + toPaise(l.lineSubtotal), 0);
  return { eligibleSubtotal: fromPaise(sumPaise), hasEligibleItem: matching.length > 0, scope };
}

export function computeOfferDiscountAmount(params: {
  offer: any;
  eligibleSubtotal: number;
  cartSubtotal: number;
}): number {
  const { offer, eligibleSubtotal, cartSubtotal } = params;
  const eligiblePaise = toPaise(eligibleSubtotal);
  const cartPaise = toPaise(cartSubtotal);
  if (eligiblePaise <= 0 || cartPaise <= 0) return 0;

  let rawDiscountPaise = 0;
  if (offer.discountType === 'percentage') {
    rawDiscountPaise = percentOfPaise(eligiblePaise, Number(offer.discountValue));
  } else {
    rawDiscountPaise = Math.min(toPaise(offer.discountValue), eligiblePaise);
  }

  if (
    offer.maximumDiscount !== null &&
    offer.maximumDiscount !== undefined &&
    Number(offer.maximumDiscount) > 0
  ) {
    rawDiscountPaise = Math.min(rawDiscountPaise, toPaise(offer.maximumDiscount));
  }

  const clampedPaise = Math.max(0, Math.min(rawDiscountPaise, eligiblePaise, cartPaise));
  return fromPaise(clampedPaise);
}

export async function validateAndNormalizeOfferPayload(params: {
  businessId?: string | null;
  ownershipType?: CouponOwnershipType;
  campaignId?: string | null;
  payload: Record<string, any>;
  existingOffer?: any | null;
  actorId?: string | null;
  actorName?: string;
  actorRole?: string;
}) {
  const {
    businessId = null,
    ownershipType = params.existingOffer?.ownershipType || 'merchant',
    payload,
    existingOffer,
  } = params;

  if (!['merchant', 'platform', 'campaign'].includes(ownershipType)) {
    throw new OfferServiceError(400, 'Invalid coupon ownership type.', 'INVALID_OWNERSHIP_TYPE');
  }
  if (ownershipType === 'merchant' && (!businessId || !String(businessId).trim())) {
    throw new OfferServiceError(400, 'Valid businessId is required for merchant offers.', 'BUSINESS_REQUIRED');
  }

  const resolvedCampaignId: string | null =
    ownershipType === 'campaign'
      ? String(
          params.campaignId ??
            payload.campaignId ??
            payload.campaign ??
            existingOffer?.campaign ??
            ''
        ).trim() || null
      : null;

  let linkedCampaign: any = null;
  if (ownershipType === 'campaign') {
    if (!resolvedCampaignId) {
      throw new OfferServiceError(
        400,
        'campaignId is required for campaign coupons.',
        'CAMPAIGN_REQUIRED'
      );
    }
    linkedCampaign = await Campaign.findById(resolvedCampaignId).lean();
    if (!linkedCampaign) {
      throw new OfferServiceError(404, 'Target campaign not found.', 'CAMPAIGN_NOT_FOUND');
    }
  }

  const titleRaw = payload.title !== undefined ? payload.title : existingOffer?.title;
  if (typeof titleRaw !== 'string' || !titleRaw.trim()) {
    throw new OfferServiceError(400, 'Offer title is required.');
  }
  const title = titleRaw.trim();
  if (title.length > 120) {
    throw new OfferServiceError(400, 'Offer title cannot exceed 120 characters.');
  }

  const descriptionRaw =
    payload.description !== undefined ? payload.description : existingOffer?.description || '';
  if (descriptionRaw !== null && typeof descriptionRaw !== 'string') {
    throw new OfferServiceError(400, 'Offer description must be text.');
  }
  const description = String(descriptionRaw || '').trim().slice(0, 500);

  const discountType =
    payload.discountType !== undefined ? payload.discountType : existingOffer?.discountType;
  if (discountType !== 'percentage' && discountType !== 'fixed') {
    throw new OfferServiceError(400, 'Discount type must be "percentage" or "fixed".');
  }

  const rawDiscountVal =
    payload.discountValue !== undefined ? payload.discountValue : existingOffer?.discountValue;
  const discountValue = Number(rawDiscountVal);
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    throw new OfferServiceError(400, 'Discount value must be greater than 0.');
  }
  if (discountType === 'percentage' && discountValue > 100) {
    throw new OfferServiceError(400, 'Percentage discount cannot exceed 100%.');
  }

  let couponCode = existingOffer?.couponCode || '';
  if (payload.couponCode !== undefined) {
    try {
      couponCode = normalizeCouponCode(payload.couponCode);
    } catch (err: any) {
      throw new OfferServiceError(
        400,
        err instanceof OfferValidationError ? err.message : 'Invalid coupon code.',
        err instanceof OfferValidationError ? err.code : 'OFFER_ERROR'
      );
    }
  }
  if (ownershipType !== 'merchant' && !couponCode) {
    throw new OfferServiceError(
      400,
      'A unique coupon code is required for platform and campaign coupons.',
      'COUPON_CODE_REQUIRED'
    );
  }

  const rawMin =
    payload.minimumOrder !== undefined ? payload.minimumOrder : existingOffer?.minimumOrder ?? 0;
  const minimumOrder = rawMin === '' || rawMin === null ? 0 : Number(rawMin);
  if (!Number.isFinite(minimumOrder) || minimumOrder < 0) {
    throw new OfferServiceError(400, 'Minimum order value must be a non-negative number.');
  }

  const rawMaxCap =
    payload.maximumDiscount !== undefined
      ? payload.maximumDiscount
      : existingOffer?.maximumDiscount ?? null;
  let maximumDiscount: number | null = null;
  if (rawMaxCap !== null && rawMaxCap !== undefined && String(rawMaxCap).trim() !== '') {
    const parsedCap = Number(rawMaxCap);
    if (!Number.isFinite(parsedCap) || parsedCap <= 0) {
      throw new OfferServiceError(400, 'Maximum discount cap must be greater than 0 when specified.');
    }
    maximumDiscount = Number(parsedCap.toFixed(2));
  }

  const rawUsageLimit =
    payload.usageLimit !== undefined ? payload.usageLimit : existingOffer?.usageLimit ?? null;
  let usageLimit: number | null = null;
  if (rawUsageLimit !== null && rawUsageLimit !== undefined && String(rawUsageLimit).trim() !== '') {
    const parsedLimit = Number(rawUsageLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      throw new OfferServiceError(400, 'Total usage limit must be a positive whole integer.');
    }
    if (existingOffer && parsedLimit < Number(existingOffer.usedCount || 0)) {
      throw new OfferServiceError(
        400,
        `Total usage limit (${parsedLimit}) cannot be lower than current redemptions (${existingOffer.usedCount}).`
      );
    }
    usageLimit = parsedLimit;
  }

  const rawPerCust =
    payload.perCustomerLimit !== undefined
      ? payload.perCustomerLimit
      : existingOffer?.perCustomerLimit ?? null;
  let perCustomerLimit: number | null = null;
  if (rawPerCust !== null && rawPerCust !== undefined && String(rawPerCust).trim() !== '') {
    const parsedPerCust = Number(rawPerCust);
    if (!Number.isInteger(parsedPerCust) || parsedPerCust < 1) {
      throw new OfferServiceError(400, 'Per-customer usage limit must be a positive whole integer.');
    }
    if (usageLimit !== null && parsedPerCust > usageLimit) {
      throw new OfferServiceError(400, 'Per-customer usage limit cannot exceed total usage limit.');
    }
    perCustomerLimit = parsedPerCust;
  }

  const startRaw =
    payload.startDate !== undefined
      ? payload.startDate
      : existingOffer?.startDate || linkedCampaign?.startDate;
  const endRaw =
    payload.endDate !== undefined
      ? payload.endDate
      : existingOffer?.endDate || linkedCampaign?.endDate;
  const startDate =
    startRaw && String(startRaw).trim() ? new Date(String(startRaw)) : new Date();
  const endDate =
    endRaw && String(endRaw).trim()
      ? new Date(String(endRaw))
      : new Date(startDate.getTime() + 30 * 86400000);

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new OfferServiceError(400, 'Invalid startDate or endDate format.');
  }
  if (endDate <= startDate) {
    throw new OfferServiceError(400, 'End date must be after start date.');
  }

  const defaultScope: OfferScope = ownershipType === 'merchant' ? 'storewide' : 'platform_wide';
  let scope: OfferScope =
    payload.scope !== undefined
      ? payload.scope
      : existingOffer
        ? resolveEffectiveOfferScope(existingOffer)
        : defaultScope;

  if (ownershipType === 'merchant') {
    if (scope !== 'storewide' && scope !== 'products' && scope !== 'categories') {
      throw new OfferServiceError(
        400,
        'Merchant offer scope must be "storewide", "products", or "categories".'
      );
    }
  } else if (
    !['platform_wide', 'businesses', 'categories', 'products', 'storewide'].includes(scope)
  ) {
    throw new OfferServiceError(
      400,
      'Scope must be "platform_wide", "businesses", "categories", or "products".'
    );
  }
  if (ownershipType !== 'merchant' && scope === 'storewide') {
    scope = 'platform_wide';
  }

  let applicableBusinesses: string[] = [];
  if (
    ownershipType !== 'merchant' &&
    (scope === 'businesses' ||
      (Array.isArray(payload.applicableBusinesses) && payload.applicableBusinesses.length > 0))
  ) {
    const rawBizIds =
      payload.applicableBusinesses !== undefined
        ? payload.applicableBusinesses
        : existingOffer?.applicableBusinesses || [];
    if (!Array.isArray(rawBizIds)) {
      throw new OfferServiceError(400, 'applicableBusinesses must be an array.');
    }
    const cleanBizIds = Array.from(
      new Set(rawBizIds.map((id: any) => String(id || '').trim()).filter(Boolean))
    );
    if (scope === 'businesses' && cleanBizIds.length === 0) {
      throw new OfferServiceError(
        400,
        'Select at least one business for a business-specific coupon.'
      );
    }
    if (cleanBizIds.length > 0) {
      const validBizCount = await Business.countDocuments({
        _id: { $in: cleanBizIds },
        isDeleted: { $ne: true },
      });
      if (validBizCount !== cleanBizIds.length) {
        throw new OfferServiceError(400, 'One or more selected businesses do not exist.');
      }
    }
    applicableBusinesses = cleanBizIds;
  }

  let applicableProducts: string[] = [];
  if (scope === 'products') {
    const rawIds =
      payload.applicableProducts !== undefined
        ? payload.applicableProducts
        : existingOffer?.applicableProducts || [];
    if (!Array.isArray(rawIds)) {
      throw new OfferServiceError(400, 'applicableProducts must be an array of product IDs.');
    }
    const cleanIds = Array.from(
      new Set(rawIds.map((id: any) => String(id || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) {
      throw new OfferServiceError(400, 'Select at least one product for a product-specific offer.');
    }
    const ownedCount = await Product.countDocuments({
      _id: { $in: cleanIds },
      ...(ownershipType === 'merchant' && businessId ? { business: String(businessId) } : {}),
      isDeleted: { $ne: true },
    });
    if (ownedCount !== cleanIds.length) {
      throw new OfferServiceError(
        400,
        ownershipType === 'merchant'
          ? 'All selected applicable products must belong to your active catalog for this business.'
          : 'One or more selected applicable products do not exist.'
      );
    }
    applicableProducts = cleanIds;
  }

  let applicableCategories: string[] = [];
  if (scope === 'categories') {
    const rawCats =
      payload.applicableCategories !== undefined
        ? payload.applicableCategories
        : existingOffer?.applicableCategories || [];
    if (!Array.isArray(rawCats)) {
      throw new OfferServiceError(400, 'applicableCategories must be an array.');
    }
    const cleanCats = Array.from(
      new Set(rawCats.map((c: any) => String(c || '').trim()).filter(Boolean))
    );
    if (cleanCats.length === 0) {
      throw new OfferServiceError(400, 'Select at least one category for a category-specific offer.');
    }
    const allCats = await Category.find().select('_id name slug').lean();
    const validCatTokens = new Set<string>();
    for (const c of allCats) {
      validCatTokens.add(String(c._id).toLowerCase());
      validCatTokens.add(String(c.name).trim().toLowerCase());
      validCatTokens.add(slugifyCat(c.name));
    }
    if (ownershipType === 'merchant' && businessId) {
      const bizProdCats = await Product.distinct('category', {
        business: String(businessId),
        isDeleted: { $ne: true },
      });
      for (const bc of bizProdCats) {
        if (bc) {
          validCatTokens.add(String(bc).trim().toLowerCase());
          validCatTokens.add(slugifyCat(String(bc)));
        }
      }
    }
    for (const catTarget of cleanCats) {
      if (
        !validCatTokens.has(catTarget.toLowerCase()) &&
        !validCatTokens.has(slugifyCat(catTarget))
      ) {
        throw new OfferServiceError(400, `Category "${catTarget}" is invalid or not found.`);
      }
    }
    applicableCategories = cleanCats;
  }

  const firstOrderOnly =
    payload.firstOrderOnly !== undefined
      ? Boolean(payload.firstOrderOnly)
      : Boolean(existingOffer?.firstOrderOnly ?? linkedCampaign?.firstOrderOnly ?? false);

  const newCustomerOnly =
    payload.newCustomerOnly !== undefined
      ? Boolean(payload.newCustomerOnly)
      : Boolean(existingOffer?.newCustomerOnly ?? linkedCampaign?.newCustomerOnly ?? false);

  const rawNewCustDays =
    payload.newCustomerWindowDays !== undefined
      ? Number(payload.newCustomerWindowDays)
      : Number(existingOffer?.newCustomerWindowDays ?? linkedCampaign?.newCustomerWindowDays ?? 30);
  const newCustomerWindowDays =
    Number.isInteger(rawNewCustDays) && rawNewCustDays >= 1 && rawNewCustDays <= 365
      ? rawNewCustDays
      : 30;

  const restoreOnCancel =
    payload.restoreOnCancel !== undefined
      ? Boolean(payload.restoreOnCancel)
      : Boolean(existingOffer?.restoreOnCancel ?? false);

  const restoreOnFullRefund =
    payload.restoreOnFullRefund !== undefined
      ? Boolean(payload.restoreOnFullRefund)
      : Boolean(existingOffer?.restoreOnFullRefund ?? false);

  const isActive =
    typeof payload.isActive === 'boolean'
      ? payload.isActive
      : existingOffer
        ? Boolean(existingOffer.isActive)
        : true;

  if (isActive && couponCode) {
    const duplicate =
      ownershipType === 'merchant'
        ? await Offer.findOne({
            business: String(businessId),
            couponCode,
            isActive: true,
            ...(existingOffer ? { _id: { $ne: String(existingOffer._id) } } : {}),
          })
            .select('_id title')
            .lean()
        : await Offer.findOne({
            ownershipType: { $in: ['platform', 'campaign'] },
            couponCode,
            isActive: true,
            ...(existingOffer ? { _id: { $ne: String(existingOffer._id) } } : {}),
          })
            .select('_id title')
            .lean();

    if (duplicate) {
      throw new OfferServiceError(
        400,
        ownershipType === 'merchant'
          ? `Active coupon code "${couponCode}" is already used by offer "${duplicate.title}" in this store.`
          : `Active coupon code "${couponCode}" is already used by platform/campaign offer "${duplicate.title}".`
      );
    }
  }

  return {
    ownershipType,
    business: ownershipType === 'merchant' ? String(businessId) : null,
    campaign: resolvedCampaignId,
    title,
    description,
    discountType,
    discountValue: Number(discountValue.toFixed(2)),
    scope,
    couponCode,
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
    minimumOrder: Number(minimumOrder.toFixed(2)),
    maximumDiscount,
    usageLimit,
    perCustomerLimit,
    applicableBusinesses,
    applicableProducts,
    applicableCategories,
    firstOrderOnly,
    newCustomerOnly,
    newCustomerWindowDays,
    restoreOnCancel,
    restoreOnFullRefund,
    isActive,
    ...(params.actorId && !existingOffer
      ? {
          createdBy: String(params.actorId),
          createdByName: String(params.actorName || ''),
          createdByRole: String(params.actorRole || ''),
        }
      : {}),
    ...(params.actorId ? { updatedBy: String(params.actorId) } : {}),
  };
}

/**
 * Backend Single Source of Truth for Offer, Platform Coupon, & Campaign Coupon calculation.
 * Never trusts client-supplied discounts or subtotals when line items exist.
 * Enforces single coupon/promotion non-stacking, ownership/campaign checks, first-order & customer limits.
 */
export async function evaluateOfferForCart(params: {
  businessId: string;
  cartItems: EvaluatedCartLine[];
  fallbackSubtotal?: number;
  couponCode?: unknown;
  customerId?: string | null;
  session?: ClientSession;
}): Promise<AppliedOfferSummary | null> {
  const { businessId, cartItems, fallbackSubtotal = 0, customerId, session } = params;
  const totalSubtotalPaise =
    cartItems.length > 0
      ? cartItems.reduce((sum, i) => sum + toPaise(i.lineSubtotal), 0)
      : Math.max(0, toPaise(fallbackSubtotal));
  const totalSubtotal = fromPaise(totalSubtotalPaise);

  const now = new Date();
  if (
    params.couponCode !== undefined &&
    params.couponCode !== null &&
    typeof params.couponCode !== 'string'
  ) {
    if (Array.isArray(params.couponCode)) {
      throw new OfferServiceError(
        400,
        'Only one coupon code may be applied per order. Coupon stacking is not permitted.',
        'COUPON_STACKING_NOT_ALLOWED'
      );
    }
    throw new OfferServiceError(400, 'Coupon code must be text.');
  }
  const hasCouponInput =
    typeof params.couponCode === 'string' && params.couponCode.trim().length > 0;

  if (hasCouponInput) {
    let normalizedCode: string;
    try {
      normalizedCode = normalizeCouponCode(params.couponCode);
    } catch (err: any) {
      throw new OfferServiceError(
        400,
        err instanceof OfferValidationError ? err.message : 'Invalid coupon code.',
        err instanceof OfferValidationError ? err.code : 'OFFER_ERROR'
      );
    }

    // 1. Check store-owned coupon first
    const merchQuery = Offer.findOne({
      business: businessId,
      couponCode: normalizedCode,
    }).sort({ isActive: -1, updatedAt: -1 });
    let offer = session ? await merchQuery.session(session) : await merchQuery;

    // 2. If not a merchant coupon for this business, check platform or campaign coupons
    if (!offer) {
      const globalQuery = Offer.findOne({
        ownershipType: { $in: ['platform', 'campaign'] },
        couponCode: normalizedCode,
      }).sort({ isActive: -1, updatedAt: -1 });
      offer = session ? await globalQuery.session(session) : await globalQuery;
    }

    if (!offer) {
      throw new OfferServiceError(
        404,
        `Coupon code "${normalizedCode}" is not valid for this store.`
      );
    }

    const ownershipType: CouponOwnershipType = offer.ownershipType || 'merchant';
    if (offer.isSuspendedByAdmin) {
      throw new OfferServiceError(
        400,
        `Coupon "${normalizedCode}" has been suspended by platform administration.`,
        'COUPON_SUSPENDED'
      );
    }

    if (!offer.isActive) {
      throw new OfferServiceError(400, `Coupon "${normalizedCode}" is currently paused or inactive.`);
    }

    if (offer.startDate && new Date(offer.startDate) > now) {
      throw new OfferServiceError(
        400,
        `Coupon "${normalizedCode}" is scheduled to begin on ${new Date(offer.startDate).toLocaleDateString()}.`
      );
    }

    if (offer.endDate && new Date(offer.endDate) < now) {
      throw new OfferServiceError(400, `Coupon "${normalizedCode}" has expired.`);
    }

    if (offer.restrictedToCustomerId) {
      if (!customerId || String(customerId) !== String(offer.restrictedToCustomerId)) {
        throw new OfferServiceError(
          403,
          `Coupon "${normalizedCode}" is a personal reward voucher assigned to another customer account.`,
          'COUPON_RESTRICTED_TO_OWNER'
        );
      }
    }

    // Check campaign status & campaign-level targeting if campaign coupon
    let campaignDoc: any = null;
    if (ownershipType === 'campaign' || offer.campaign) {
      const cmpQ = Campaign.findById(String(offer.campaign || ''));
      campaignDoc = session ? await cmpQ.session(session).lean() : await cmpQ.lean();
      if (!campaignDoc) {
        throw new OfferServiceError(400, `Campaign for coupon "${normalizedCode}" is no longer available.`);
      }
      if (campaignDoc.status !== 'active') {
        throw new OfferServiceError(
          400,
          `Campaign "${campaignDoc.title}" is currently ${campaignDoc.status}.`
        );
      }
      if (campaignDoc.startDate && new Date(campaignDoc.startDate) > now) {
        throw new OfferServiceError(
          400,
          `Campaign "${campaignDoc.title}" has not started yet.`
        );
      }
      if (campaignDoc.endDate && new Date(campaignDoc.endDate) < now) {
        throw new OfferServiceError(400, `Campaign "${campaignDoc.title}" has ended.`);
      }
      if (
        Array.isArray(campaignDoc.applicableBusinesses) &&
        campaignDoc.applicableBusinesses.length > 0 &&
        !campaignDoc.applicableBusinesses.map(String).includes(String(businessId))
      ) {
        throw new OfferServiceError(
          400,
          `Coupon "${normalizedCode}" (${campaignDoc.title}) is not eligible for this store.`
        );
      }
    }

    // Enforce business targeting for platform / campaign coupons
    if (
      ownershipType !== 'merchant' &&
      Array.isArray(offer.applicableBusinesses) &&
      offer.applicableBusinesses.length > 0 &&
      !offer.applicableBusinesses.map(String).includes(String(businessId))
    ) {
      throw new OfferServiceError(
        400,
        `Coupon "${normalizedCode}" does not apply to this business.`
      );
    }

    if (isOfferExhausted(offer)) {
      throw new OfferServiceError(
        400,
        `Coupon "${normalizedCode}" has reached its maximum redemption limit.`
      );
    }

    const effectiveFirstOrderOnly = Boolean(
      offer.firstOrderOnly || campaignDoc?.firstOrderOnly
    );
    const effectiveNewCustomerOnly = Boolean(
      offer.newCustomerOnly || campaignDoc?.newCustomerOnly
    );

    if ((effectiveFirstOrderOnly || effectiveNewCustomerOnly) && !customerId) {
      throw new OfferServiceError(
        401,
        `Please sign in to apply "${normalizedCode}" (${effectiveFirstOrderOnly ? 'first-order' : 'new-customer'} offer).`,
        'AUTH_REQUIRED_FOR_COUPON'
      );
    }

    if (customerId && (effectiveFirstOrderOnly || effectiveNewCustomerOnly)) {
      const priorOrdersQuery = Order.countDocuments({
        customer: customerId,
        orderStatus: { $nin: ['Cancelled', 'Rejected'] },
      });
      const priorOrderCount = session
        ? await priorOrdersQuery.session(session)
        : await priorOrdersQuery;

      if (effectiveFirstOrderOnly && priorOrderCount > 0) {
        throw new OfferServiceError(
          400,
          `Coupon "${normalizedCode}" is strictly valid only on a customer's first order.`,
          'FIRST_ORDER_ONLY'
        );
      }
      if (effectiveNewCustomerOnly) {
        if (priorOrderCount > 0) {
          throw new OfferServiceError(
            400,
            `Coupon "${normalizedCode}" is reserved for new customers with no previous orders.`,
            'NEW_CUSTOMER_ONLY'
          );
        }
        const userQ = User.findById(customerId).select('createdAt');
        const userDoc: any = session ? await userQ.session(session).lean() : await userQ.lean();
        const maxDays = Number(
          offer.newCustomerWindowDays || campaignDoc?.newCustomerWindowDays || 30
        );
        if (
          userDoc?.createdAt &&
          Date.now() - new Date(userDoc.createdAt).getTime() > maxDays * 86_400_000
        ) {
          throw new OfferServiceError(
            400,
            `Coupon "${normalizedCode}" applies only to new customer accounts registered within the last ${maxDays} days.`,
            'NEW_CUSTOMER_WINDOW_EXPIRED'
          );
        }
      }
    }

    if (offer.perCustomerLimit && offer.perCustomerLimit > 0 && customerId) {
      const custCountQuery = OfferRedemption.countDocuments({
        offer: String(offer._id),
        customer: customerId,
        status: { $ne: 'restored' },
      });
      const usedByCust = session ? await custCountQuery.session(session) : await custCountQuery;
      if (usedByCust >= offer.perCustomerLimit) {
        throw new OfferServiceError(
          400,
          `You have already reached the per-customer limit (${offer.perCustomerLimit}) for coupon "${normalizedCode}".`
        );
      }
    }

    const { eligibleSubtotal, hasEligibleItem, scope } = computeEligibleSubtotalForOffer(
      offer,
      cartItems,
      totalSubtotal
    );

    if (!hasEligibleItem || eligibleSubtotal <= 0) {
      throw new OfferServiceError(
        400,
        scope === 'products'
          ? `Coupon "${normalizedCode}" does not apply to the items currently in your cart.`
          : `Coupon "${normalizedCode}" does not apply to any product category in your cart.`
      );
    }

    if (offer.minimumOrder && totalSubtotal < offer.minimumOrder) {
      throw new OfferServiceError(
        400,
        `Order subtotal of ${formatCurrency(totalSubtotal)} does not meet the minimum requirement of ${formatCurrency(offer.minimumOrder)} for "${normalizedCode}".`
      );
    }

    const discount = computeOfferDiscountAmount({
      offer,
      eligibleSubtotal,
      cartSubtotal: totalSubtotal,
    });

    if (discount <= 0) {
      throw new OfferServiceError(
        400,
        `Coupon "${normalizedCode}" yields no discount on your current cart.`
      );
    }

    const finalTotal = fromPaise(Math.max(0, totalSubtotalPaise - toPaise(discount)));
    const campaignId = campaignDoc ? String(campaignDoc._id) : offer.campaign ? String(offer.campaign) : null;
    const campaignTitle = campaignDoc ? String(campaignDoc.title) : '';

    return {
      offer,
      offerId: String(offer._id),
      ownershipType,
      campaignId,
      campaignTitle,
      title: offer.title,
      couponCode: offer.couponCode || normalizedCode,
      discountType: offer.discountType,
      discountValue: Number(offer.discountValue),
      scope,
      eligibleSubtotal,
      subtotalBeforeDiscount: totalSubtotal,
      discount,
      finalTotal,
      snapshot: {
        offerId: String(offer._id),
        title: offer.title,
        couponCode: offer.couponCode || normalizedCode,
        ownershipType,
        campaignId,
        campaignTitle,
        discountType: offer.discountType,
        discountValue: Number(offer.discountValue),
        scope,
        minimumOrder: Number(offer.minimumOrder || 0),
        maximumDiscount: offer.maximumDiscount ? Number(offer.maximumDiscount) : null,
        description: computeOfferRuleDescription(offer),
      },
    };
  }

  // Automatic promotions (empty couponCode) strictly scoped to active store offers (non-stacking best offer)
  const autoQuery = Offer.find({
    business: businessId,
    ownershipType: 'merchant',
    isActive: true,
    isSuspendedByAdmin: { $ne: true },
    $or: [{ couponCode: '' }, { couponCode: null }, { couponCode: { $exists: false } }],
  });
  const candidates = session ? await autoQuery.session(session) : await autoQuery;

  let best: AppliedOfferSummary | null = null;
  for (const offer of candidates) {
    if (!isOfferCurrentlyValid(offer, now)) continue;
    if (offer.minimumOrder && totalSubtotal < offer.minimumOrder) continue;

    if (offer.firstOrderOnly && customerId) {
      const priorQ = Order.countDocuments({
        customer: customerId,
        orderStatus: { $nin: ['Cancelled', 'Rejected'] },
      });
      const priorCnt = session ? await priorQ.session(session) : await priorQ;
      if (priorCnt > 0) continue;
    }

    const { eligibleSubtotal, hasEligibleItem, scope } = computeEligibleSubtotalForOffer(
      offer,
      cartItems,
      totalSubtotal
    );
    if (!hasEligibleItem || eligibleSubtotal <= 0) continue;

    if (offer.perCustomerLimit && offer.perCustomerLimit > 0 && customerId) {
      const custCountQ = OfferRedemption.countDocuments({
        offer: String(offer._id),
        customer: customerId,
        status: { $ne: 'restored' },
      });
      const usedByCust = session ? await custCountQ.session(session) : await custCountQ;
      if (usedByCust >= offer.perCustomerLimit) continue;
    }

    const discount = computeOfferDiscountAmount({
      offer,
      eligibleSubtotal,
      cartSubtotal: totalSubtotal,
    });
    if (discount <= 0) continue;

    if (!best || discount > best.discount) {
      const finalTotal = fromPaise(Math.max(0, totalSubtotalPaise - toPaise(discount)));
      best = {
        offer,
        offerId: String(offer._id),
        ownershipType: 'merchant',
        campaignId: null,
        campaignTitle: '',
        title: offer.title,
        couponCode: '',
        discountType: offer.discountType,
        discountValue: Number(offer.discountValue),
        scope,
        eligibleSubtotal,
        subtotalBeforeDiscount: totalSubtotal,
        discount,
        finalTotal,
        snapshot: {
          offerId: String(offer._id),
          title: offer.title,
          couponCode: '',
          ownershipType: 'merchant',
          campaignId: null,
          campaignTitle: '',
          discountType: offer.discountType,
          discountValue: Number(offer.discountValue),
          scope,
          minimumOrder: Number(offer.minimumOrder || 0),
          maximumDiscount: offer.maximumDiscount ? Number(offer.maximumDiscount) : null,
          description: computeOfferRuleDescription(offer),
        },
      };
    }
  }

  return best;
}

export interface ReservedOfferRedemption {
  offerId: string;
  redemptionId: string;
  discountAmount: number;
}

export async function reserveOfferRedemption(params: {
  evaluation: AppliedOfferSummary;
  businessId: string;
  customerId: string;
  customerName: string;
  orderId: string;
  orderNumber: string;
  session?: ClientSession;
}): Promise<ReservedOfferRedemption> {
  const { evaluation, businessId, customerId, customerName, orderId, orderNumber, session } = params;

  const ownershipFilter =
    evaluation.ownershipType === 'merchant'
      ? { business: businessId }
      : { ownershipType: { $in: ['platform', 'campaign'] } };

  // Atomically increment offer usage count strictly under global usageLimit
  const updatedOffer = await Offer.findOneAndUpdate(
    {
      _id: evaluation.offerId,
      ...ownershipFilter,
      isActive: true,
      isSuspendedByAdmin: { $ne: true },
      $or: [
        { usageLimit: null },
        { usageLimit: { $exists: false } },
        { $expr: { $lt: ['$usedCount', '$usageLimit'] } },
      ],
    },
    {
      $inc: {
        usedCount: 1,
        totalDiscountGiven: evaluation.discount,
      },
    },
    { returnDocument: 'after', ...(session ? { session } : {}) }
  );

  if (!updatedOffer) {
    throw new OfferServiceError(
      400,
      `Offer "${evaluation.title}" is no longer available or has reached its maximum usage limit.`
    );
  }

  let slotIndex: number | null = null;
  if (updatedOffer.perCustomerLimit && updatedOffer.perCustomerLimit > 0) {
    const countQuery = OfferRedemption.countDocuments({
      offer: evaluation.offerId,
      customer: customerId,
      status: { $ne: 'restored' },
    });
    const usedByCust = session ? await countQuery.session(session) : await countQuery;
    if (usedByCust >= updatedOffer.perCustomerLimit) {
      await Offer.findByIdAndUpdate(
        evaluation.offerId,
        { $inc: { usedCount: -1, totalDiscountGiven: -evaluation.discount } },
        session ? { session } : {}
      );
      throw new OfferServiceError(
        400,
        `You have already reached the per-customer usage limit (${updatedOffer.perCustomerLimit}) for "${evaluation.title}".`
      );
    }
    slotIndex = usedByCust + 1;
  }

  const redemptionId = new mongoose.Types.ObjectId().toString();
  try {
    await OfferRedemption.create(
      [
        {
          _id: redemptionId,
          offer: evaluation.offerId,
          ownershipType: evaluation.ownershipType || 'merchant',
          campaign: evaluation.campaignId || null,
          business: businessId,
          customer: customerId,
          customerName,
          order: orderId,
          orderNumber,
          couponCode: evaluation.couponCode,
          offerTitle: evaluation.title,
          discountType: evaluation.discountType,
          discountValue: evaluation.discountValue,
          discountAmount: evaluation.discount,
          subtotalBeforeDiscount: evaluation.subtotalBeforeDiscount,
          finalTotal: evaluation.finalTotal,
          slotIndex,
          status: 'active',
        },
      ],
      session ? { session } : {}
    );
  } catch (err: any) {
    // Compensate usedCount decrement if per-customer slot or order uniqueness collided concurrently
    await Offer.findByIdAndUpdate(
      evaluation.offerId,
      { $inc: { usedCount: -1, totalDiscountGiven: -evaluation.discount } },
      session ? { session } : {}
    );
    if (err?.code === 11000) {
      throw new OfferServiceError(
        400,
        `You have already reached the per-customer limit or redeemed "${evaluation.title}" for this order.`
      );
    }
    throw err;
  }

  try {
    const { markLoyaltyVoucherUsedOrRestored } = await import('./loyalty.service.js');
    await markLoyaltyVoucherUsedOrRestored({
      offerId: evaluation.offerId,
      orderId,
      used: true,
    });
  } catch {
    // Non-blocking sync
  }

  return {
    offerId: evaluation.offerId,
    redemptionId,
    discountAmount: evaluation.discount,
  };
}

export async function rollbackReservedOfferRedemption(reservation: ReservedOfferRedemption | null) {
  if (!reservation) return;
  try {
    const deleted = await OfferRedemption.findByIdAndDelete(reservation.redemptionId);
    if (deleted) {
      await Offer.findByIdAndUpdate(reservation.offerId, {
        $inc: {
          usedCount: -1,
          totalDiscountGiven: -reservation.discountAmount,
        },
      });
      const { markLoyaltyVoucherUsedOrRestored } = await import('./loyalty.service.js');
      await markLoyaltyVoucherUsedOrRestored({
        offerId: reservation.offerId,
        orderId: String(deleted.order || ''),
        used: false,
      }).catch(() => {});
    }
  } catch (err) {
    console.error('[Offer Rollback Error]:', err);
  }
}

/**
 * Controlled Coupon Restoration Policy:
 * Never restores coupons automatically unless explicitly permitted by the Offer rule
 * (`restoreOnCancel` for cancelled/rejected orders, or `restoreOnFullRefund` for full verified refunds).
 * Guarantees idempotent once-only restoration even under concurrent cancellation/refund triggers.
 */
export async function restoreCouponForOrderIfPermitted(params: {
  order: any;
  trigger: 'cancelled' | 'rejected' | 'full_refund';
  actorId?: string;
  actorRole?: string;
  reason?: string;
}): Promise<{ restored: boolean; skippedReason?: string }> {
  const { order, trigger } = params;
  if (!order || !order._id) {
    return { restored: false, skippedReason: 'NO_ORDER' };
  }

  const redemption = await OfferRedemption.findOne({
    order: String(order._id),
    status: { $ne: 'restored' },
  });
  if (!redemption) {
    return { restored: false, skippedReason: 'NO_ACTIVE_REDEMPTION' };
  }

  const offer = await Offer.findById(redemption.offer);
  if (!offer) {
    return { restored: false, skippedReason: 'OFFER_NOT_FOUND' };
  }

  const isPermitted =
    trigger === 'full_refund'
      ? Boolean(offer.restoreOnFullRefund)
      : Boolean(offer.restoreOnCancel);

  if (!isPermitted) {
    return { restored: false, skippedReason: 'POLICY_DOES_NOT_RESTORE' };
  }

  const now = new Date();
  const reasonText =
    (params.reason && String(params.reason).trim()) ||
    `Coupon restored on ${trigger.replace('_', ' ')} per offer policy`;

  // Atomic CAS claim on OfferRedemption status so duplicate calls never double-decrement usedCount
  const claimed = await OfferRedemption.findOneAndUpdate(
    { _id: redemption._id, status: { $ne: 'restored' } },
    {
      $set: {
        status: 'restored',
        slotIndex: null,
        restoredAt: now,
        restoredReason: reasonText.slice(0, 300),
        restoredBy: String(params.actorId || 'system'),
      },
    },
    { returnDocument: 'after' }
  );

  if (!claimed) {
    return { restored: false, skippedReason: 'ALREADY_RESTORED' };
  }

  await Offer.findOneAndUpdate(
    { _id: offer._id, usedCount: { $gte: 1 } },
    {
      $inc: {
        usedCount: -1,
        totalDiscountGiven: -Number(claimed.discountAmount || 0),
      },
    }
  );

  await Order.findByIdAndUpdate(String(order._id), {
    $set: {
      couponRestored: true,
      couponRestoredAt: now,
      couponRestoredReason: reasonText.slice(0, 300),
    },
  });

  try {
    const { markLoyaltyVoucherUsedOrRestored } = await import('./loyalty.service.js');
    await markLoyaltyVoucherUsedOrRestored({
      offerId: String(offer._id),
      orderId: String(order._id),
      used: false,
    });
  } catch {
    // Non-blocking sync
  }

  await createSafeAuditLog({
    actor: String(params.actorId || 'system'),
    actorRole: String(params.actorRole || 'system'),
    action: 'offer.coupon_restored',
    targetType: 'offer',
    targetId: String(offer._id),
    details: {
      couponCode: claimed.couponCode,
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      trigger,
      reason: reasonText,
    },
  });

  if (order.customer && claimed.couponCode) {
    await createSafeOrderNotification({
      userId: String(order.customer),
      recipientRole: 'customer',
      title: `Coupon Restored: ${claimed.couponCode}`,
      message: `Your coupon ${claimed.couponCode} from Order #${order.orderNumber} was restored (${trigger.replace('_', ' ')}).`,
      type: 'order',
      eventType: 'coupon_restored',
      orderId: String(order._id),
      businessId: String(order.business || ''),
      eventKey: `coupon_restored:${order._id}:${claimed._id}`,
      metadata: {
        couponCode: claimed.couponCode,
        orderNumber: order.orderNumber,
      },
    });
  }

  return { restored: true };
}

export function serializeOfferWithStatus(offer: any, now = new Date()) {
  const doc = typeof offer?.toObject === 'function' ? offer.toObject() : { ...offer };
  const lifecycleStatus = computeOfferLifecycleStatus(doc, now);
  const exhausted = isOfferExhausted(doc);
  return {
    ...doc,
    ownershipType: doc.ownershipType || 'merchant',
    scope: resolveEffectiveOfferScope(doc),
    lifecycleStatus,
    isExhausted: exhausted,
    isCurrentlyValid: lifecycleStatus === 'active' && !exhausted && !doc.isSuspendedByAdmin,
    ruleDescription: computeOfferRuleDescription(doc),
  };
}
