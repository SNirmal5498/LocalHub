import { Router, Response } from 'express';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import {
  adjustInventoryStock,
  getInventoryAlerts,
  InventoryError,
  listInventoryHistory,
  listMerchantInventory,
  updateProductThresholdSetting,
} from '../services/inventory.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  inventoryAdjustBodySchema,
  inventoryThresholdBodySchema,
  productIdParamSchema,
} from '../validation/schemas.js';

const router = Router();
const inventoryWriteLimiter = createRateLimiter(RATE_LIMIT_POLICIES.merchantCatalogWrite);

// List merchant inventory with search, stock status filters, sorting, pagination & summary KPIs
router.get('/', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await listMerchantInventory({
      businessId: String(req.query.businessId || ''),
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      q: req.query.q,
      filter: req.query.filter,
      category: req.query.category,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });

    return res.json({
      success: true,
      data: data.items,
      summary: data.summary,
      pagination: data.pagination,
    });
  } catch (error: any) {
    if (error instanceof InventoryError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to load inventory.' });
  }
});

// Fetch current low-stock and out-of-stock products requiring restock attention
router.get('/alerts', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getInventoryAlerts({
      businessId: String(req.query.businessId || ''),
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
    });

    return res.json({
      success: true,
      data,
    });
  } catch (error: any) {
    if (error instanceof InventoryError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to load stock alerts.' });
  }
});

// Read immutable stock movement audit ledger
router.get('/history', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await listInventoryHistory({
      businessId: String(req.query.businessId || ''),
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      productId: req.query.productId,
      variantId: req.query.variantId,
      movementType: req.query.movementType,
      page: req.query.page,
      limit: req.query.limit,
    });

    return res.json({
      success: true,
      data: data.items,
      pagination: data.pagination,
    });
  } catch (error: any) {
    if (error instanceof InventoryError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to load inventory history.' });
  }
});

// Explicitly block edits or deletions on immutable inventory movement history
router.all('/history*', authenticateToken, (_req: AuthRequest, res: Response) => {
  return res.status(405).json({
    success: false,
    message: 'Inventory movement history records are immutable and cannot be modified or deleted.',
  });
});

// Atomic stock adjustment (add, reduce, set) with optimistic concurrency & negative stock checks
router.patch(
  '/:productId/adjust',
  authenticateToken,
  requireRole('owner', 'admin'),
  inventoryWriteLimiter,
  validateRequest({ params: productIdParamSchema, body: inventoryAdjustBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    const result = await adjustInventoryStock({
      productId: req.params.productId,
      actorId: String(req.user!._id),
      actorName: req.user!.name || req.user!.email || 'Merchant',
      actorRole: req.user!.role,
      action: req.body?.action,
      quantity: req.body?.quantity,
      variantId: req.body?.variantId,
      expectedStock: req.body?.expectedStock,
      reason: req.body?.reason,
    });

    return res.json({
      success: true,
      message: `Inventory updated (${result.previousStock} -> ${result.newStock}).`,
      data: {
        product: result.product,
        movement: result.movement,
        previousStock: result.previousStock,
        newStock: result.newStock,
      },
    });
  } catch (error: any) {
    if (error instanceof InventoryError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to adjust inventory.' });
  }
});

// Update product low-stock alert threshold or inventory tracking mode
router.patch(
  '/:productId/threshold',
  authenticateToken,
  requireRole('owner', 'admin'),
  inventoryWriteLimiter,
  validateRequest({ params: productIdParamSchema, body: inventoryThresholdBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateProductThresholdSetting({
      productId: req.params.productId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      lowStockThreshold: req.body?.lowStockThreshold,
      trackInventory: req.body?.trackInventory,
    });

    return res.json({
      success: true,
      message: 'Inventory threshold settings updated successfully.',
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof InventoryError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to update threshold settings.' });
  }
});

export default router;
