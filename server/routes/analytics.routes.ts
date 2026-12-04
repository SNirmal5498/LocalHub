import { Router, Response, Request } from 'express';
import { Order, Product, Service, Review, Business, AnalyticsEvent } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';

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

function handleAnalyticsError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof MerchantAnalyticsError || error instanceof MerchantDashboardError) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  return res.status(500).json({ success: false, message: error?.message || fallbackMessage });
}

// Record an analytics event (e.g. storefront visit, product click)
router.post('/event', async (req: Request, res: Response) => {
  try {
    const { businessId, eventType, metadata } = req.body;
    if (!businessId || !eventType) {
      return res.status(400).json({ success: false, message: 'businessId and eventType are required.' });
    }

    const event = await AnalyticsEvent.create({
      business: businessId,
      eventType,
      metadata: metadata || {},
      ip: req.ip || '',
    });

    return res.status(201).json({ success: true, data: event });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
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
