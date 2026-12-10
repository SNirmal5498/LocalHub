import { Router, Response, Request } from 'express';
import { AnalyticsEvent } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

import { getMerchantDashboardAnalytics, MerchantDashboardError } from '../services/merchantDashboard.service.js';
import {
  generateAnalyticsCsvReport,
  getAnalyticsCustomers,
  getAnalyticsInventory,
  getAnalyticsOffers,
  getAnalyticsOrders,
  getAnalyticsOverview,
  getAnalyticsProducts,
  getAnalyticsRevenueTrends,
  MerchantAnalyticsError,
} from '../services/merchantAnalytics.service.js';

const router = Router();
const analyticsEventLimiter = createRateLimiter(RATE_LIMIT_POLICIES.publicSearch);
const VALID_ANALYTICS_EVENT_TYPES = new Set([
  'storefront_view',
  'product_view',
  'service_view',
  'cart_add',
  'checkout_completed',
]);
const VALID_OBJECT_OR_SLUG_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

function sanitizeAnalyticsMetadata(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 8)) {
    if (!/^[a-zA-Z0-9_]{1,40}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 160);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

function handleAnalyticsError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof MerchantAnalyticsError || error instanceof MerchantDashboardError) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  return res.status(500).json({ success: false, message: error?.message || fallbackMessage });
}

// Record an analytics event (e.g. storefront visit, product click)
router.post('/event', analyticsEventLimiter, async (req: Request, res: Response) => {
  try {
    const { businessId, eventType, metadata } = req.body || {};
    const cleanBusinessId = typeof businessId === 'string' ? businessId.trim() : '';
    const cleanEventType = typeof eventType === 'string' ? eventType.trim() : '';

    if (!cleanBusinessId || !VALID_OBJECT_OR_SLUG_ID_RE.test(cleanBusinessId)) {
      return res.status(400).json({ success: false, message: 'A valid businessId is required.' });
    }
    if (!cleanEventType || !VALID_ANALYTICS_EVENT_TYPES.has(cleanEventType)) {
      return res.status(400).json({ success: false, message: 'A valid analytics eventType is required.' });
    }

    const event = await AnalyticsEvent.create({
      business: cleanBusinessId,
      eventType: cleanEventType,
      metadata: sanitizeAnalyticsMetadata(metadata),
      ip: req.ip || '',
    });

    return res.status(201).json({
      success: true,
      data: {
        _id: event._id,
        business: event.business,
        eventType: event.eventType,
        createdAt: event.createdAt,
      },
    });
  } catch {
    return res.status(500).json({ success: false, message: 'Unable to record analytics event.' });
  }
});

// Legacy/Overview Dashboard summary endpoint (preserved for Overview & backward compatibility)
router.get('/business/:businessId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getMerchantDashboardAnalytics({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
    });

    return res.json({
      success: true,
      data,
    });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load merchant analytics.');
  }
});

// Comprehensive Merchant Analytics API Suite
router.get('/merchant/:businessId/overview', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAnalyticsOverview({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load analytics overview.');
  }
});

router.get('/merchant/:businessId/revenue-trends', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAnalyticsRevenueTrends({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      granularity: req.query.granularity,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load revenue trends.');
  }
});

router.get('/merchant/:businessId/products', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAnalyticsProducts({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      category: req.query.category,
      q: req.query.q,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load product analytics.');
  }
});

router.get('/merchant/:businessId/orders', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAnalyticsOrders({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load order analytics.');
  }
});

router.get('/merchant/:businessId/customers', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAnalyticsCustomers({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load customer analytics.');
  }
});

router.get('/merchant/:businessId/inventory', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAnalyticsInventory({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load inventory analytics.');
  }
});

router.get('/merchant/:businessId/offers', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAnalyticsOffers({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to load offer analytics.');
  }
});

router.get('/merchant/:businessId/export', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { filename, csv } = await generateAnalyticsCsvReport({
      businessId: req.params.businessId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      type: req.query.type,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      category: req.query.category,
      q: req.query.q,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csv);
  } catch (error: any) {
    return handleAnalyticsError(res, error, 'Failed to export analytics CSV.');
  }
});

export default router;
