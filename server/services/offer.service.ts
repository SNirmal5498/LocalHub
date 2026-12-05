import mongoose, { ClientSession } from 'mongoose';
import { Category, Offer, OfferRedemption, Product } from '../db/db.js';
import { formatCurrency, fromPaise, percentOfPaise, toPaise } from '../utils/currency.js';
import {
  computeOfferLifecycleStatus,
  isOfferCurrentlyValid,
  isOfferExhausted,
  normalizeCouponCode,
  OfferValidationError,
} from '../utils/offerHelpers.js';

export class OfferServiceError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'OfferServiceError';
    this.statusCode = statusCode;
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
  title: string;
  couponCode: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  scope: 'storewide' | 'products' | 'categories';
  eligibleSubtotal: number;
  subtotalBeforeDiscount: number;
  discount: number;
  finalTotal: number;
  snapshot: {
    offerId: string;
    title: string;
    couponCode: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    scope: string;
    minimumOrder: number;
    maximumDiscount: number | null;
    description: string;
  };
}

function slugifyCat(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function resolveEffectiveOfferScope(offer: any): 'storewide' | 'products' | 'categories' {
  if (offer?.scope === 'products') return 'products';
  if (offer?.scope === 'categories') return 'categories';
  if (Array.isArray(offer?.applicableProducts) && offer.applicableProducts.length > 0) {
    return 'products';
  }
  if (Array.isArray(offer?.applicableCategories) && offer.applicableCategories.length > 0) {
    return 'categories';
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
        : 'storewide order';
  const minStr = Number(offer.minimumOrder || 0) > 0 ? ` above ${formatCurrency(Number(offer.minimumOrder))}` : '';
  const capStr =
    offer.maximumDiscount && Number(offer.maximumDiscount) > 0
      ? ` (max discount ${formatCurrency(Number(offer.maximumDiscount))})`
      : '';
  return `${valueStr} on ${scopeStr}${minStr}${capStr}`;
}

export function computeEligibleSubtotalForOffer(
  offer: any,
  lines: EvaluatedCartLine[],
  fallbackSubtotal: number
): { eligibleSubtotal: number; hasEligibleItem: boolean; scope: 'storewide' | 'products' | 'categories' } {
  const scope = resolveEffectiveOfferScope(offer);
  if (!lines || lines.length === 0) {
    // Fallback mode when only aggregate subtotal is passed without line-item details
    if (scope !== 'storewide') {
      return { eligibleSubtotal: 0, hasEligibleItem: false, scope };
    }
    const cleanFallback = fromPaise(Math.max(0, toPaise(fallbackSubtotal)));
    return { eligibleSubtotal: cleanFallback, hasEligibleItem: cleanFallback > 0, scope };
  }

  if (scope === 'storewide') {
    const sumPaise = lines.reduce((acc, l) => acc + toPaise(l.lineSubtotal), 0);
    return { eligibleSubtotal: fromPaise(sumPaise), hasEligibleItem: lines.length > 0, scope };
  }

  if (scope === 'products') {
    const targetIds = new Set(
      (Array.isArray(offer.applicableProducts) ? offer.applicableProducts : []).map((id: any) =>
        String(id).trim()
      )
    );
    const matching = lines.filter(l => targetIds.has(String(l.productId)));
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

  const matching = lines.filter(l => {
    const cId = l.categoryId ? String(l.categoryId).trim().toLowerCase() : '';
    const cName = l.category ? String(l.category).trim().toLowerCase() : '';
    const cSlug = l.category ? slugifyCat(l.category) : '';
    return (cId && targetCatTokens.has(cId)) || (cName && targetCatTokens.has(cName)) || (cSlug && targetCatTokens.has(cSlug));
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
  businessId: string;
  payload: Record<string, any>;
  existingOffer?: any | null;
}) {
  const { businessId, payload, existingOffer } = params;

  const titleRaw = payload.title !== undefined ? payload.title : existingOffer?.title;
  if (typeof titleRaw !== 'string' || !titleRaw.trim()) {
    throw new OfferServiceError(400, 'Offer title is required.');
  }
  const title = titleRaw.trim();
  if (title.length > 120) {
    throw new OfferServiceError(400, 'Offer title cannot exceed 120 characters.');
  }

  const descriptionRaw = payload.description !== undefined ? payload.description : existingOffer?.description || '';
  if (descriptionRaw !== null && typeof descriptionRaw !== 'string') {
    throw new OfferServiceError(400, 'Offer description must be text.');
  }
  const description = String(descriptionRaw || '').trim().slice(0, 500);

  const discountType = payload.discountType !== undefined ? payload.discountType : existingOffer?.discountType;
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
      throw new OfferServiceError(400, err instanceof OfferValidationError ? err.message : 'Invalid coupon code.');
    }
  }

  const rawMin = payload.minimumOrder !== undefined ? payload.minimumOrder : existingOffer?.minimumOrder ?? 0;
  const minimumOrder = rawMin === '' || rawMin === null ? 0 : Number(rawMin);
  if (!Number.isFinite(minimumOrder) || minimumOrder < 0) {
    throw new OfferServiceError(400, 'Minimum order value must be a non-negative number.');
  }

  const rawMaxCap =
    payload.maximumDiscount !== undefined ? payload.maximumDiscount : existingOffer?.maximumDiscount ?? null;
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
    payload.perCustomerLimit !== undefined ? payload.perCustomerLimit : existingOffer?.perCustomerLimit ?? null;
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

  const startRaw = payload.startDate !== undefined ? payload.startDate : existingOffer?.startDate;
  const endRaw = payload.endDate !== undefined ? payload.endDate : existingOffer?.endDate;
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

  let scope: 'storewide' | 'products' | 'categories' =
    payload.scope !== undefined ? payload.scope : resolveEffectiveOfferScope(existingOffer || {});
  if (scope !== 'storewide' && scope !== 'products' && scope !== 'categories') {
    throw new OfferServiceError(400, 'Offer scope must be "storewide", "products", or "categories".');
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
      business: businessId,
      isDeleted: { $ne: true },
    });
    if (ownedCount !== cleanIds.length) {
      throw new OfferServiceError(
        400,
        'All selected applicable products must belong to your active catalog for this business.'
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
    // Validate category IDs/names against existing categories or products in this business
    const allCats = await Category.find().select('_id name slug').lean();
    const validCatTokens = new Set<string>();
    for (const c of allCats) {
      validCatTokens.add(String(c._id).toLowerCase());
      validCatTokens.add(String(c.name).trim().toLowerCase());
      validCatTokens.add(slugifyCat(c.name));
    }
    const bizProdCats = await Product.distinct('category', { business: businessId, isDeleted: { $ne: true } });
    for (const bc of bizProdCats) {
      if (bc) {
        validCatTokens.add(String(bc).trim().toLowerCase());
        validCatTokens.add(slugifyCat(String(bc)));
      }
    }
    for (const catTarget of cleanCats) {
      if (!validCatTokens.has(catTarget.toLowerCase()) && !validCatTokens.has(slugifyCat(catTarget))) {
        throw new OfferServiceError(400, `Category "${catTarget}" is invalid or not found.`);
      }
    }
    applicableCategories = cleanCats;
  }

  const isActive =
    typeof payload.isActive === 'boolean'
      ? payload.isActive
      : existingOffer
        ? Boolean(existingOffer.isActive)
        : true;

  if (isActive && couponCode) {
    const duplicate = await Offer.findOne({
      business: businessId,
      couponCode,
      isActive: true,
      ...(existingOffer ? { _id: { $ne: String(existingOffer._id) } } : {}),
    })
      .select('_id title')
      .lean();
    if (duplicate) {
      throw new OfferServiceError(
        400,
        `Active coupon code "${couponCode}" is already used by offer "${duplicate.title}" in this store.`
      );
    }
  }

  return {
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
    applicableProducts,
    applicableCategories,
    isActive,
  };
}

/**
 * Backend Single Source of Truth for Offer & Coupon calculation.
 * Never trusts client-supplied discounts or subtotals when line items exist.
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
    throw new OfferServiceError(400, 'Coupon code must be text.');
  }
  const hasCouponInput =
    typeof params.couponCode === 'string' && params.couponCode.trim().length > 0;

  if (hasCouponInput) {
    let normalizedCode: string;
    try {
      normalizedCode = normalizeCouponCode(params.couponCode);
    } catch (err: any) {
      throw new OfferServiceError(400, err instanceof OfferValidationError ? err.message : 'Invalid coupon code.');
    }

    const offerQuery = Offer.findOne({
      business: businessId,
      couponCode: normalizedCode,
    }).sort({ isActive: -1, updatedAt: -1 });
    const offer = session ? await offerQuery.session(session) : await offerQuery;

    if (!offer) {
      throw new OfferServiceError(404, `Coupon code "${normalizedCode}" is not valid for this store.`);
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

    if (isOfferExhausted(offer)) {
      throw new OfferServiceError(400, `Coupon "${normalizedCode}" has reached its maximum redemption limit.`);
    }

    if (offer.perCustomerLimit && offer.perCustomerLimit > 0 && customerId) {
      const custCountQuery = OfferRedemption.countDocuments({
        offer: String(offer._id),
        customer: customerId,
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
      throw new OfferServiceError(400, `Coupon "${normalizedCode}" yields no discount on your current cart.`);
    }

    const finalTotal = fromPaise(Math.max(0, totalSubtotalPaise - toPaise(discount)));
    return {
      offer,
      offerId: String(offer._id),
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
        discountType: offer.discountType,
        discountValue: Number(offer.discountValue),
        scope,
        minimumOrder: Number(offer.minimumOrder || 0),
        maximumDiscount: offer.maximumDiscount ? Number(offer.maximumDiscount) : null,
        description: computeOfferRuleDescription(offer),
      },
    };
  }

  // No coupon code supplied: check active automatic promotions (empty couponCode) and apply single best non-stacking offer
  const autoQuery = Offer.find({
    business: businessId,
    isActive: true,
    $or: [{ couponCode: '' }, { couponCode: null }, { couponCode: { $exists: false } }],
  });
  const candidates = session ? await autoQuery.session(session) : await autoQuery;

  let best: AppliedOfferSummary | null = null;
  for (const offer of candidates) {
    if (!isOfferCurrentlyValid(offer, now)) continue;
    if (offer.minimumOrder && totalSubtotal < offer.minimumOrder) continue;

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

  // Atomically increment offer usage count strictly under global usageLimit
  const updatedOffer = await Offer.findOneAndUpdate(
    {
      _id: evaluation.offerId,
      business: businessId,
      isActive: true,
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
        },
      ],
      session ? { session } : {}
    );
  } catch (err: any) {
    // Compensate usedCount decrement if per-customer unique slot collided concurrently
    await Offer.findByIdAndUpdate(
      evaluation.offerId,
      { $inc: { usedCount: -1, totalDiscountGiven: -evaluation.discount } },
      session ? { session } : {}
    );
    if (err?.code === 11000) {
      throw new OfferServiceError(
        400,
        `You have already reached the per-customer limit for "${evaluation.title}".`
      );
    }
    throw err;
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
    }
  } catch (err) {
    console.error('[Offer Rollback Error]:', err);
  }
}

export function serializeOfferWithStatus(offer: any, now = new Date()) {
  const doc = typeof offer?.toObject === 'function' ? offer.toObject() : { ...offer };
  const lifecycleStatus = computeOfferLifecycleStatus(doc, now);
  const exhausted = isOfferExhausted(doc);
  return {
    ...doc,
    scope: resolveEffectiveOfferScope(doc),
    lifecycleStatus,
    isExhausted: exhausted,
    isCurrentlyValid: lifecycleStatus === 'active' && !exhausted,
    ruleDescription: computeOfferRuleDescription(doc),
  };
}
