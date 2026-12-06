import { Router, Response } from 'express';
import { authenticateToken, AuthRequest, optionalAuth } from '../middleware/auth.js';
import {
  calculateAuthoritativeCheckoutPricing,
  PricingError,
  validateCartStateAgainstDb,
} from '../services/pricing.service.js';

const router = Router();

function handlePricingError(res: Response, error: any, fallback: string) {
  if (error instanceof PricingError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { data: error.details } : {}),
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || fallback,
  });
}

/**
 * Revalidate cart items against live MongoDB product/variant prices, stock, availability & offers.
 * Ignores any client-submitted totals/discounts and surfaces per-item price changes cleanly.
 */
router.post('/cart-validate', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { businessId, items, couponCode } = req.body || {};
    const result = await validateCartStateAgainstDb({
      businessId,
      items,
      couponCode,
      userId: req.user?._id ? String(req.user._id) : null,
    });
    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    return handlePricingError(res, error, 'Failed to validate cart pricing.');
  }
});

/**
 * Authoritative authenticated checkout quote endpoint.
 * Recomputes items, variant prices, discounts/coupons, delivery zones & fees, taxes, and final payable amount from MongoDB.
 */
router.post('/checkout-quote', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const {
      businessId,
      items,
      deliveryType,
      deliveryFulfillmentMode,
      deliveryAddressId,
      deliveryAddress,
      couponCode,
    } = req.body || {};

    const evaluated = await calculateAuthoritativeCheckoutPricing({
      businessId,
      items,
      deliveryType,
      deliveryFulfillmentMode,
      deliveryAddressId,
      deliveryAddress,
      couponCode,
      userId: String(req.user!._id),
      strictStock: true,
      enforceMinimumOrder: false,
    });

    return res.json({
      success: true,
      data: {
        businessId: String(evaluated.business._id),
        businessName: evaluated.business.name,
        deliveryType: evaluated.deliveryType,
        deliveryFulfillmentMode: evaluated.deliveryFulfillmentMode,
        thirdPartyQuote: evaluated.thirdPartyQuote || null,
        currency: evaluated.pricing.currency,
        items: evaluated.verifiedItems.map(v => ({
          productId: v.product,
          variantId: v.variantId,
          variantName: v.variantName,
          variantOptions: v.variantOptions,
          variantSku: v.variantSku,
          sku: v.sku,
          name: v.name,
          unitPrice: v.price,
          originalUnitPrice: v.originalPrice,
          quantity: v.quantity,
          lineSubtotal: v.lineSubtotal,
          image: v.image,
          availableStock: v.stock,
          trackInventory: v.trackInventory,
        })),
        subtotal: evaluated.pricing.subtotal,
        discount: evaluated.pricing.discount,
        appliedCoupon: evaluated.pricing.appliedCoupon,
        appliedOfferId: evaluated.pricing.appliedOfferId,
        appliedOfferTitle: evaluated.pricing.appliedOfferTitle,
        appliedOfferSnapshot: evaluated.pricing.appliedOfferSnapshot,
        deliveryFee: evaluated.pricing.deliveryFee,
        delivery: evaluated.deliveryEvaluation,
        minimumOrder: evaluated.minimumOrder,
        taxAmount: evaluated.pricing.taxAmount,
        taxConfigured: evaluated.pricing.taxConfigured,
        taxRatePercent: evaluated.pricing.taxRatePercent,
        totalAmount: evaluated.pricing.totalAmount,
        breakdown: {
          itemSubtotal: evaluated.pricing.subtotal,
          discountAmount: evaluated.pricing.discount,
          deliveryCharge: evaluated.pricing.deliveryFee,
          taxAmount: evaluated.pricing.taxAmount,
          finalPayableAmount: evaluated.pricing.totalAmount,
        },
        paymentOptions: evaluated.paymentOptions,
        priceChanges: evaluated.priceChanges,
        hasPriceChanges: evaluated.priceChanges.length > 0,
      },
    });
  } catch (error: any) {
    return handlePricingError(res, error, 'Failed to calculate checkout quote.');
  }
});

export default router;
