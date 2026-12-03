import { Router, Response } from 'express';
import { Offer, Business } from '../db/db.js';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import { formatCurrency } from '../utils/currency.js';
import { isOfferCurrentlyValid } from '../utils/offerHelpers.js';

const router = Router();

// Get marketplace-wide currently active & valid offers from approved active storefronts
router.get('/', async (req, res) => {
  try {
    const limit = Math.min(24, Math.max(1, parseInt(String(req.query.limit || '6'), 10) || 6));
    const activeBusinesses = await Business.find({
      status: 'active',
      isDeleted: { $ne: true },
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
        const doc = typeof (o as any).toObject === 'function' ? (o as any).toObject() : { ...o };
        const biz = bizMap.get(String(doc.business));
        return {
          ...doc,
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
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get valid offers by business (excludes expired offers and unapproved storefronts for public callers)
router.get('/business/:businessId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const isPrivilegedViewer =
      req.user && (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));
    if (business.status !== 'active' && !isPrivilegedViewer) {
      return res.status(404).json({ success: false, message: 'Business offers unavailable.' });
    }

    const offers = await Offer.find({ business: req.params.businessId, isActive: true });
    const now = new Date();
    const filtered = isPrivilegedViewer ? offers : offers.filter(o => isOfferCurrentlyValid(o, now));

    return res.json({
      success: true,
      data: filtered,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Validate coupon code
router.post('/validate', async (req, res) => {
  try {
    const { businessId, couponCode, subtotal } = req.body;

    if (!businessId || !couponCode) {
      return res.status(400).json({ success: false, message: 'businessId and couponCode are required.' });
    }

    const offer = await Offer.findOne({
      business: businessId,
      couponCode: couponCode.trim().toUpperCase(),
      isActive: true,
    });

    if (!offer) {
      return res.status(404).json({ success: false, message: 'Invalid or inactive coupon code for this business.' });
    }

    const now = new Date();
    if (offer.endDate && new Date(offer.endDate) < now) {
      return res.status(400).json({ success: false, message: 'This coupon offer has expired.' });
    }

    if (offer.startDate && new Date(offer.startDate) > now) {
      return res.status(400).json({ success: false, message: 'This offer is not yet active.' });
    }

    const orderSubtotal = Number(subtotal) || 0;
    if (offer.minimumOrder && orderSubtotal < offer.minimumOrder) {
      return res.status(400).json({
        success: false,
        message: `Order subtotal of ${formatCurrency(orderSubtotal)} does not meet the minimum requirement of ${formatCurrency(offer.minimumOrder)} for this coupon.`,
      });
    }

    let discount = 0;
    if (offer.discountType === 'percentage') {
      discount = (orderSubtotal * Number(offer.discountValue)) / 100;
      if (offer.maximumDiscount && discount > offer.maximumDiscount) {
        discount = offer.maximumDiscount;
      }
    } else {
      discount = Math.min(Number(offer.discountValue), orderSubtotal);
    }

    return res.json({
      success: true,
      message: `Coupon applied: ${offer.title}`,
      data: {
        couponCode: offer.couponCode,
        discount: Number(discount.toFixed(2)),
        discountType: offer.discountType,
        discountValue: offer.discountValue,
        offerId: offer._id,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Create offer
router.post('/', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { businessId, title, description, discountType, discountValue, couponCode, startDate, endDate, minimumOrder, maximumDiscount } = req.body;

    if (!businessId || !title || !discountType || discountValue === undefined) {
      return res.status(400).json({ success: false, message: 'businessId, title, discountType, and discountValue are required.' });
    }

    const business = await Business.findById(businessId);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to add offers for this business.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing offers.' });
    }

    const newOffer = await Offer.create({
      business: businessId,
      title: title.trim(),
      description: description || '',
      discountType,
      discountValue: Number(discountValue),
      couponCode: couponCode ? couponCode.trim().toUpperCase() : '',
      startDate: startDate || new Date().toISOString(),
      endDate: endDate || new Date(Date.now() + 30 * 86400000).toISOString(),
      minimumOrder: Number(minimumOrder) || 0,
      maximumDiscount: maximumDiscount ? Number(maximumDiscount) : null,
      applicableProducts: [],
      isActive: true,
    });

    return res.status(201).json({
      success: true,
      message: 'Offer created successfully.',
      data: newOffer,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update offer
router.put('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const offer = await Offer.findById(req.params.id);
    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }

    const business = await Business.findById(offer.business);
    if (!business) {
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

    const { business: _b, _id: _id, createdAt: _c, updatedAt: _u, ...safeBody } = req.body || {};
    const updated = await Offer.findByIdAndUpdate(req.params.id, {
      ...safeBody,
      ...(safeBody.couponCode ? { couponCode: String(safeBody.couponCode).trim().toUpperCase() } : {}),
      ...(safeBody.discountValue !== undefined ? { discountValue: Number(safeBody.discountValue) } : {}),
    });

    return res.json({
      success: true,
      message: 'Offer updated successfully.',
      data: updated,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete offer
router.delete('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const offer = await Offer.findById(req.params.id);
    if (!offer) {
      return res.status(404).json({ success: false, message: 'Offer not found.' });
    }

    const business = await Business.findById(offer.business);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to delete this offer.' });
    }

    await Offer.findByIdAndDelete(req.params.id);
    return res.json({
      success: true,
      message: 'Offer deleted successfully.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
