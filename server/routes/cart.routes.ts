import { Router, Response } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import {
  addItemToCustomerCart,
  CartError,
  clearCustomerCart,
  getCustomerCart,
  mergeGuestCartOnLogin,
  removeCustomerCartItem,
  resolveMultiMerchantCartConflict,
  setCustomerCartCoupon,
  updateCustomerCartItem,
} from '../services/cart.service.js';

import { PricingError } from '../services/pricing.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const cartWriteLimiter = createRateLimiter(RATE_LIMIT_POLICIES.merchantCatalogWrite);
router.use(authenticateToken);
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return cartWriteLimiter(req as AuthRequest, res, next);
});

function handleCartError(res: Response, error: any, fallback: string) {
  if (error instanceof CartError || error instanceof PricingError) {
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

// Fetch authenticated customer's persisted cart (revalidated against MongoDB stores, products & variants)
router.get('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const cart = await getCustomerCart(String(req.user!._id));
    return res.json({ success: true, data: cart });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to fetch cart.');
  }
});

// Add item to cart with strict one-merchant-per-cart enforcement
router.post('/items', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { productId, variantId, quantity, businessId, replaceCart } = req.body || {};
    const result = await addItemToCustomerCart({
      userId: String(req.user!._id),
      productId,
      variantId,
      quantity: quantity === undefined ? 1 : quantity,
      clientBusinessId: businessId,
      replaceCart,
    });
    return res.status(200).json({
      success: true,
      switchedStore: result.switchedStore,
      message: result.switchedStore
        ? 'Cart cleared and switched to the selected store.'
        : 'Item added to cart.',
      data: result.cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to add item to cart.');
  }
});

// Update item quantity cleanly
router.put('/items', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { productId, variantId, quantity, businessId } = req.body || {};
    const cart = await updateCustomerCartItem({
      userId: String(req.user!._id),
      productId,
      variantId,
      quantity,
      clientBusinessId: businessId,
    });
    return res.json({
      success: true,
      message: 'Cart item updated.',
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to update cart item.');
  }
});

// Param variant for REST PUT /api/cart/items/:productId
router.put('/items/:productId', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { variantId, quantity, businessId } = req.body || {};
    const cart = await updateCustomerCartItem({
      userId: String(req.user!._id),
      productId: req.params.productId,
      variantId,
      quantity,
      clientBusinessId: businessId,
    });
    return res.json({
      success: true,
      message: 'Cart item updated.',
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to update cart item.');
  }
});

// Remove cart item (resets merchant association when final item is removed)
router.delete('/items', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const productId = req.body?.productId ?? req.query.productId;
    const variantId = req.body?.variantId ?? req.query.variantId;
    const cart = await removeCustomerCartItem({
      userId: String(req.user!._id),
      productId,
      variantId,
    });
    return res.json({
      success: true,
      message: 'Item removed from cart.',
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to remove cart item.');
  }
});

router.delete('/items/:itemKey', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const cart = await removeCustomerCartItem({
      userId: String(req.user!._id),
      productId: req.params.itemKey,
      variantId: req.query.variantId ?? req.body?.variantId,
    });
    return res.json({
      success: true,
      message: 'Item removed from cart.',
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to remove cart item.');
  }
});

// Clear all items and reset merchant association
router.delete('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const cart = await clearCustomerCart(String(req.user!._id));
    return res.json({
      success: true,
      message: 'Cart cleared.',
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to clear cart.');
  }
});

// Update stored coupon code on persisted cart
router.put('/coupon', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const cart = await setCustomerCartCoupon(String(req.user!._id), req.body?.couponCode);
    return res.json({
      success: true,
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to update cart coupon.');
  }
});

// Resolve legacy or concurrent multi-merchant cart conflict without silent deletion
router.post('/resolve-conflict', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const cart = await resolveMultiMerchantCartConflict({
      userId: String(req.user!._id),
      keepBusinessId: req.body?.keepBusinessId,
      action: req.body?.action,
    });
    return res.json({
      success: true,
      message: 'Cart conflict resolved cleanly.',
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to resolve cart store conflict.');
  }
});

// Merge anonymous guest cart items on customer login
router.post('/sync-guest', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const cart = await mergeGuestCartOnLogin({
      userId: String(req.user!._id),
      items: req.body?.items,
      couponCode: req.body?.couponCode,
      replaceExisting: req.body?.replaceExisting,
    });
    return res.json({
      success: true,
      data: cart,
    });
  } catch (error: any) {
    return handleCartError(res, error, 'Failed to sync guest cart.');
  }
});

export default router;
