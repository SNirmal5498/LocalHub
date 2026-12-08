import { Router, Response } from 'express';
import { Business, Offer, OfferRedemption, Product } from '../db/db.js';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import {
  getCustomerAvailableCouponsAndCampaigns,
  getCustomerRedemptionHistory,
  getMerchantApplicableCampaigns,
  CampaignError,
} from '../services/campaign.service.js';
import {
  EvaluatedCartLine,
  evaluateOfferForCart,
  generateUniqueCouponCode,
  OfferServiceError,
  serializeOfferWithStatus,
  validateAndNormalizeOfferPayload,
} from '../services/offer.service.js';
import { createSafeAuditLog } from '../services/auditLog.service.js';
import { escapeRegex, isOfferCurrentlyValid } from '../utils/offerHelpers.js';
import {
  normalizeAndAggregatePricingItems,
  PricingError,
  resolveProductOrVariantPricePaise,
} from '../services/pricing.service.js';
import { fromPaise } from '../utils/currency.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { offerValidateBodySchema } from '../validation/schemas.js';

const router = Router();
const couponValidateLimiter = createRateLimiter(RATE_LIMIT_POLICIES.couponValidate);

function handleOfferError(res: Response, error: any) {
  if (error instanceof OfferServiceError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  if (error instanceof CampaignError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  if (error instanceof PricingError) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  if (error?.code === 11000) {
    return res.status(400).json({
      success: false,
      message: 'An active offer with this coupon code already exists for this business.',
    });
  }
  if (error?.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: error.message });
  }
  return res.status(500).json({ success: false, message: error?.message || 'Unexpected offer error.' });
}

function summarizeOffersForMerchant(offers: any[], now = new Date()) {
  const counts = {
    total: 0,
    active: 0,
    scheduled: 0,
    paused: 0,
    expired: 0,
    exhausted: 0,
    totalRedemptions: 0,
    totalDiscountGiven: 0,
  };

  for (const off of offers) {
    counts.total += 1;
    counts.totalRedemptions += Number(off.usedCount || 0);
    counts.totalDiscountGiven = Number(
      (counts.totalDiscountGiven + Number(off.totalDiscountGiven || 0)).toFixed(2)
    );
    if (off.lifecycleStatus === 'active') counts.active += 1;
    else if (off.lifecycleStatus === 'scheduled') counts.scheduled += 1;
    else if (off.lifecycleStatus === 'paused') counts.paused += 1;
    else if (off.lifecycleStatus === 'expired') counts.expired += 1;
    if (off.isExhausted) counts.exhausted += 1;
  }

  return counts;
}

// Public: Get marketplace-wide currently active, non-expired, non-exhausted offers from approved active storefronts
router.get('/', async (req, res) => {
  try {
    const limit = Math.min(24, Math.max(1, parseInt(String(req.query.limit || '6'), 10) || 6));
    const businessFilter =
      typeof req.query.businessId === 'string' && req.query.businessId.trim()
        ? req.query.businessId.trim()
        : null;

    const activeBusinesses = await Business.find({
      status: 'active',
      isDeleted: { $ne: true },
      ...(businessFilter ? { _id: businessFilter } : {}),
    });

    const bizMap = new Map<string, any>(activeBusinesses.map(b => [String(b._id), b]));
    const activeBizIds = Array.from(bizMap.keys());
    if (activeBizIds.length === 0) {
      return res.json({ success: true, data: [], count: 0 });
    }

    const candidateOffers = await Offer.find({
      business: { $in: activeBizIds },
      isActive: true,
    }).sort({ createdAt: -1 });

    const now = new Date();
    const validOffers = candidateOffers
      .filter(o => isOfferCurrentlyValid(o, now))
      .slice(0, limit)
      .map(o => {
        const serialized = serializeOfferWithStatus(o, now);
        const biz = bizMap.get(String(serialized.business));
        return {
          ...serialized,
          businessName: biz?.name || 'Local Store',
          businessSlug: biz?.slug || '',
          businessCity: biz?.city || '',
          businessLogo: biz?.logo || '',
        };
      });

    return res.json({
      success: true,
      data: validOffers,
      count: validOffers.length,
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Public / Customer: Browse currently valid available coupons (platform, campaign & merchant) + active campaigns
router.get('/available', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = await getCustomerAvailableCouponsAndCampaigns({
      customerId: req.user?._id ? String(req.user._id) : null,
      businessId: req.query.businessId,
      ownership: req.query.ownership,
      q: req.query.q,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Customer: View personal coupon redemption history
router.get('/my-redemptions', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const data = await getCustomerRedemptionHistory({
      customerId: String(req.user!._id),
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant: View active/scheduled platform campaigns applicable to store
router.get('/merchant/campaigns', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const businessId = typeof req.query.businessId === 'string' ? req.query.businessId.trim() : '';
    if (!businessId) {
      return res.status(400).json({ success: false, message: 'businessId is required.' });
    }
    const campaigns = await getMerchantApplicableCampaigns({
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      businessId,
    });
    return res.json({ success: true, data: campaigns });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant / Admin: Generate a safe, unique random coupon code
router.post('/generate-code', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const ownershipType =
      isAdminRole(req.user!.role) &&
      ['platform', 'campaign', 'merchant'].includes(String(req.body?.ownershipType || ''))
        ? (req.body.ownershipType as 'platform' | 'campaign' | 'merchant')
        : 'merchant';
    const businessId =
      typeof req.body?.businessId === 'string' ? req.body.businessId.trim() : null;
    if (ownershipType === 'merchant' && businessId && !isAdminRole(req.user!.role)) {
      const biz = await Business.findById(businessId).select('owner isDeleted').lean();
      if (!biz || biz.isDeleted || String(biz.owner) !== String(req.user!._id)) {
        return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
      }
    }
    const code = await generateUniqueCouponCode({
      prefix: req.body?.prefix,
      ownershipType,
      businessId,
    });
    return res.json({ success: true, data: { couponCode: code } });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Public: Get currently valid applicable offers for a specific product (storewide, category, or product-targeted)
router.get('/product/:productId', async (req, res) => {
  try {
    const prod = await Product.findById(req.params.productId)
      .select('_id business category categoryId isDeleted isAvailable')
      .lean();
    if (!prod || prod.isDeleted) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const business = await Business.findById(prod.business).select('status isDeleted').lean();
    if (!business || business.isDeleted || business.status !== 'active') {
      return res.json({ success: true, data: [] });
    }

    const now = new Date();
    const offers = await Offer.find({
      business: String(prod.business),
      isActive: true,
    }).sort({ createdAt: -1 });

    const prodCatLower = String(prod.category || '').trim().toLowerCase();
    const prodCatIdLower = prod.categoryId ? String(prod.categoryId).trim().toLowerCase() : '';
    const matching = offers
      .filter(o => {
        if (!isOfferCurrentlyValid(o, now)) return false;
        const serialized = serializeOfferWithStatus(o, now);
        if (serialized.scope === 'storewide') return true;
        if (serialized.scope === 'products') {
          return (serialized.applicableProducts || []).map(String).includes(String(prod._id));
        }
        if (serialized.scope === 'categories') {
          return (serialized.applicableCategories || []).some((cat: string) => {
            const c = String(cat || '').trim().toLowerCase();
            return c && (c === prodCatLower || (prodCatIdLower && c === prodCatIdLower));
          });
        }
        return false;
      })
      .map(o => serializeOfferWithStatus(o, now));

    return res.json({
      success: true,
      data: matching,
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant: Get offers across owned active stores
router.get('/merchant', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const requestedBizId =
      typeof req.query.businessId === 'string' && req.query.businessId.trim()
        ? req.query.businessId.trim()
        : null;

    let scopeIds: string[] = [];
    if (isAdminRole(req.user!.role)) {
      if (requestedBizId) {
        scopeIds = [requestedBizId];
      } else {
        const allBiz = await Business.find({ isDeleted: { $ne: true } }).select('_id').lean();
        scopeIds = allBiz.map(b => String(b._id));
      }
    } else {
      const owned = await Business.find({
        owner: String(req.user!._id),
        isDeleted: { $ne: true },
      })
        .select('_id status')
        .lean();
      if (requestedBizId) {
        const match = owned.find(b => String(b._id) === requestedBizId);
        if (!match) {
          return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
        }
        if (match.status !== 'active') {
          return res.status(403).json({ success: false, message: 'Storefront must be approved and active to manage offers.' });
        }
        scopeIds = [requestedBizId];
      } else {
        scopeIds = owned.filter(b => b.status === 'active').map(b => String(b._id));
      }
    }

    if (scopeIds.length === 0) {
      return res.json({
        success: true,
        data: [],
        summary: summarizeOffersForMerchant([]),
      });
    }

    const now = new Date();
    const rawOffers = await Offer.find({ business: { $in: scopeIds }, ownershipType: { $in: ['merchant', null] } }).sort({ createdAt: -1 });
    let serialized = rawOffers.map(o => serializeOfferWithStatus(o, now));
    const summary = summarizeOffersForMerchant(serialized, now);

    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    if (statusFilter && statusFilter !== 'all') {
      serialized = serialized.filter(o => o.lifecycleStatus === statusFilter);
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    if (q) {
      serialized = serialized.filter(
        o =>
          String(o.title || '').toLowerCase().includes(q) ||
          String(o.couponCode || '').toLowerCase().includes(q) ||
          String(o.description || '').toLowerCase().includes(q)
      );
    }

    return res.json({
      success: true,
      data: serialized,
      summary,
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Public / Privileged Merchant: Get offers for a specific business
router.get('/business/:businessId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const isPrivilegedViewer = Boolean(
      req.user && (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id))
    );
    if (business.status !== 'active' && !isPrivilegedViewer) {
      return res.status(404).json({ success: false, message: 'Business offers unavailable.' });
    }

    const now = new Date();
    const offers = await Offer.find({
      business: req.params.businessId,
      ...(isPrivilegedViewer ? {} : { isActive: true }),
    }).sort({ createdAt: -1 });

    const serialized = offers.map(o => serializeOfferWithStatus(o, now));
    if (!isPrivilegedViewer) {
      const publicOnly = serialized.filter(o => o.isCurrentlyValid);
      return res.json({
        success: true,
        data: publicOnly,
      });
    }

    const summary = summarizeOffersForMerchant(serialized, now);
    let filtered = serialized;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    if (statusFilter && statusFilter !== 'all') {
      filtered = filtered.filter(o => o.lifecycleStatus === statusFilter);
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    if (q) {
      filtered = filtered.filter(
        o =>
          String(o.title || '').toLowerCase().includes(q) ||
          String(o.couponCode || '').toLowerCase().includes(q) ||
          String(o.description || '').toLowerCase().includes(q)
      );
    }

    return res.json({
      success: true,
      data: filtered,
      summary,
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Validate coupon code (and calculate backend discount against real catalog items if provided)
router.post('/validate', optionalAuth, couponValidateLimiter, validateRequest({ body: offerValidateBodySchema }), async (req: AuthRequest, res) => {
  try {

    const { businessId, couponCode, subtotal, items } = req.body || {};

    if (!businessId || typeof businessId !== 'string' || !businessId.trim()) {
      return res.status(400).json({ success: false, message: 'businessId is required.' });
    }

    const business = await Business.findById(businessId.trim()).select('_id status isDeleted').lean();
    if (!business || business.isDeleted || business.status !== 'active') {
      return res.status(404).json({ success: false, message: 'Active storefront not found for coupon validation.' });
    }

    const hasExplicitItems = items !== undefined;
    const cartLines: EvaluatedCartLine[] = [];
    if (hasExplicitItems) {
      const normalized = normalizeAndAggregatePricingItems(items);
      const productIds = Array.from(new Set(normalized.map(it => it.productId)));
      const products = await Product.find({
        _id: { $in: productIds },
        isDeleted: { $ne: true },
      }).lean();
      const prodMap = new Map(products.map(p => [String(p._id), p]));

      for (const item of normalized) {
        const prod = prodMap.get(item.productId);
        if (!prod) {
          return res.status(400).json({
            success: false,
            message: `Product "${item.productId}" is unavailable or does not exist.`,
          });
        }
        if (String(prod.business || '').trim() !== String(business._id)) {
          return res.status(400).json({
            success: false,
            message: `Product "${prod.name}" does not belong to the selected storefront.`,
          });
        }
        if (!prod.isAvailable) {
          return res.status(400).json({
            success: false,
            message: `Item "${prod.name}" is currently unavailable.`,
          });
        }

        const resolved = resolveProductOrVariantPricePaise(prod, item.variantId);
        const lineSubtotal = fromPaise(resolved.unitPricePaise * item.quantity);

        cartLines.push({
          productId: String(prod._id),
          category: String(prod.category || ''),
          categoryId: prod.categoryId ? String(prod.categoryId) : null,
          lineSubtotal,
        });
      }
    }

    if (
      !Array.isArray(couponCode) &&
      (typeof couponCode !== 'string' || !couponCode.trim()) &&
      cartLines.length === 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'couponCode (or cart items for automatic offers) is required.',
      });
    }

    // Ignore client subtotal completely whenever cart items are supplied
    const evaluation = await evaluateOfferForCart({
      businessId: String(business._id),
      cartItems: cartLines,
      fallbackSubtotal: hasExplicitItems ? 0 : Math.max(0, Number(subtotal) || 0),
      couponCode,
      customerId: req.user?._id ? String(req.user._id) : null,
    });

    if (!evaluation) {
      return res.json({
        success: true,
        message: 'No automatic promotional offer applies to this cart.',
        data: null,
      });
    }

    return res.json({
      success: true,
      message: evaluation.couponCode
        ? `Coupon applied: ${evaluation.title}`
        : `Promotional offer applied: ${evaluation.title}`,
      data: {
        couponCode: evaluation.couponCode,
        ownershipType: evaluation.ownershipType,
        campaignId: evaluation.campaignId,
        campaignTitle: evaluation.campaignTitle,
        discount: evaluation.discount,
        discountType: evaluation.discountType,
        discountValue: evaluation.discountValue,
        offerId: evaluation.offerId,
        offerTitle: evaluation.title,
        scope: evaluation.scope,
        eligibleSubtotal: evaluation.eligibleSubtotal,
        subtotalBeforeDiscount: evaluation.subtotalBeforeDiscount,
        finalTotal: evaluation.finalTotal,
        ruleDescription: evaluation.snapshot.description,
      },
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant: Get usage & redemption history for a specific offer
router.get('/:id/redemptions', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const offer = await Offer.findById(req.params.id);
    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }

    const business = await Business.findById(offer.business).select('owner isDeleted').lean();
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this offer.' });
    }

    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    const redemptions = await OfferRedemption.find({ offer: String(offer._id) })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('_id offer order orderNumber customerName couponCode discountAmount subtotalBeforeDiscount finalTotal createdAt')
      .lean();

    return res.json({
      success: true,
      data: {
        offer: serializeOfferWithStatus(offer),
        redemptions,
      },
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant: Create offer / coupon
router.post('/', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { businessId } = req.body || {};
    if (!businessId || typeof businessId !== 'string' || !businessId.trim()) {
      return res.status(400).json({ success: false, message: 'Valid businessId is required.' });
    }

    const business = await Business.findById(businessId.trim());
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to add offers for this business.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing offers.' });
    }

    if (!isAdminRole(req.user!.role)) {
      for (const forbidden of [
        'ownershipType',
        'campaign',
        'campaignId',
        'applicableBusinesses',
        'isSuspendedByAdmin',
        'suspendedReason',
      ]) {
        if (
          req.body?.[forbidden] !== undefined &&
          !(forbidden === 'ownershipType' && req.body.ownershipType === 'merchant')
        ) {
          return res.status(403).json({
            success: false,
            code: 'FORBIDDEN_MERCHANT_COUPON_SCOPE',
            message: `Merchants cannot set "${forbidden}" or create platform/campaign coupons.`,
          });
        }
      }
    }

    const sanitized = await validateAndNormalizeOfferPayload({
      businessId: String(business._id),
      ownershipType: 'merchant',
      payload: req.body || {},
      actorId: String(req.user!._id),
      actorName: req.user?.name,
      actorRole: req.user?.role,
    });

    const newOffer = await Offer.create({
      ...sanitized,
      business: String(business._id),
      usedCount: 0,
      totalDiscountGiven: 0,
    });

    await createSafeAuditLog({
      actor: String(req.user!._id),
      actorRole: String(req.user?.role || 'business_owner'),
      actorEmail: String(req.user?.email || ''),
      action: 'offer.created',
      targetType: 'offer',
      targetId: String(newOffer._id),
      details: {
        businessId: String(business._id),
        couponCode: newOffer.couponCode,
        title: newOffer.title,
      },
    });

    return res.status(201).json({
      success: true,
      message: 'Offer created successfully.',
      data: serializeOfferWithStatus(newOffer),
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant: Update offer / schedule / limits / scope
router.put('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const offer = await Offer.findById(req.params.id);
    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }
    if (!isAdminRole(req.user!.role) && offer.ownershipType && offer.ownershipType !== 'merchant') {
      return res.status(403).json({ success: false, message: 'Forbidden. Merchants cannot modify platform or campaign coupons.' });
    }
    if (!isAdminRole(req.user!.role) && offer.isSuspendedByAdmin) {
      return res.status(403).json({ success: false, message: 'This promotion was suspended by SuperAdmin and cannot be edited or reactivated.' });
    }

    const business = await Business.findById(offer.business);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to edit this offer.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing offers.' });
    }

    if (req.body?.business !== undefined && String(req.body.business) !== String(offer.business)) {
      return res.status(403).json({ success: false, message: 'Forbidden. Cannot reassign offer to another business.' });
    }
    if (req.body?.businessId !== undefined && String(req.body.businessId) !== String(offer.business)) {
      return res.status(403).json({ success: false, message: 'Forbidden. Cannot reassign offer to another business.' });
    }

    const {
      business: _b,
      businessId: _bId,
      _id: _id,
      usedCount: _uc,
      totalDiscountGiven: _td,
      createdAt: _c,
      updatedAt: _u,
      ...safeBody
    } = req.body || {};

    const sanitized = await validateAndNormalizeOfferPayload({
      businessId: String(offer.business),
      ownershipType: 'merchant',
      payload: safeBody,
      existingOffer: offer,
      actorId: String(req.user!._id),
      actorName: req.user?.name,
      actorRole: req.user?.role,
    });

    const updated = await Offer.findByIdAndUpdate(
      offer._id,
      { $set: sanitized },
      { returnDocument: 'after' }
    );

    await createSafeAuditLog({
      actor: String(req.user!._id),
      actorRole: String(req.user?.role || 'business_owner'),
      actorEmail: String(req.user?.email || ''),
      action: 'offer.updated',
      targetType: 'offer',
      targetId: String(offer._id),
      details: { businessId: String(offer.business), couponCode: updated?.couponCode },
    });

    return res.json({
      success: true,
      message: 'Offer updated successfully.',
      data: serializeOfferWithStatus(updated),
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant: Pause, resume, or deactivate an offer (validates coupon uniqueness when resuming)
router.patch('/:id/status', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const offer = await Offer.findById(req.params.id);
    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }
    if (!isAdminRole(req.user!.role) && offer.ownershipType && offer.ownershipType !== 'merchant') {
      return res.status(403).json({ success: false, message: 'Forbidden. Merchants cannot alter platform or campaign coupons.' });
    }
    if (!isAdminRole(req.user!.role) && offer.isSuspendedByAdmin) {
      return res.status(403).json({ success: false, message: 'Cannot reactivate a coupon suspended by SuperAdmin.' });
    }

    const business = await Business.findById(offer.business);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to change offer status.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing offers.' });
    }

    const nextActive =
      typeof req.body?.isActive === 'boolean' ? req.body.isActive : !offer.isActive;

    if (nextActive && offer.couponCode) {
      const conflict = await Offer.findOne({
        _id: { $ne: String(offer._id) },
        business: String(offer.business),
        couponCode: offer.couponCode,
        isActive: true,
      })
        .select('title')
        .lean();
      if (conflict) {
        return res.status(400).json({
          success: false,
          message: `Cannot resume: another active offer ("${conflict.title}") is already using coupon code "${offer.couponCode}".`,
        });
      }
    }

    offer.isActive = nextActive;
    await offer.save();

    return res.json({
      success: true,
      message: nextActive ? 'Offer resumed and active.' : 'Offer paused/deactivated.',
      data: serializeOfferWithStatus(offer),
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

// Merchant: Delete offer if unredeemed, or safely deactivate when historical redemptions exist
router.delete('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const offer = await Offer.findById(req.params.id);
    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }
    if (!isAdminRole(req.user!.role) && offer.ownershipType && offer.ownershipType !== 'merchant') {
      return res.status(403).json({ success: false, message: 'Forbidden. Merchants cannot delete platform or campaign coupons.' });
    }

    const business = await Business.findById(offer.business);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to delete this offer.' });
    }

    const hasRedemptions =
      Number(offer.usedCount || 0) > 0 ||
      Boolean(await OfferRedemption.exists({ offer: String(offer._id) }));

    if (hasRedemptions) {
      offer.isActive = false;
      await offer.save();
      return res.json({
        success: true,
        deactivated: true,
        message: 'Offer has past customer redemptions and was safely deactivated to preserve order history.',
        data: serializeOfferWithStatus(offer),
      });
    }

    await Offer.findByIdAndDelete(req.params.id);
    return res.json({
      success: true,
      deleted: true,
      message: 'Offer deleted successfully.',
    });
  } catch (error: any) {
    return handleOfferError(res, error);
  }
});

export default router;
