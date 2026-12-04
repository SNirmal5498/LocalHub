import { Router, Response } from 'express';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import {
  EarningsError,
  exportEarningsCsvReport,
  getMerchantEarningsSummary,
  getMerchantEarningsTrends,
  getMerchantOrderEarningsBreakdown,
  getMerchantSettlementDetail,
  getMerchantSettlements,
} from '../services/earnings.service.js';

const router = Router();

function handleEarningsError(res: Response, error: any, fallback: string) {
  if (error instanceof EarningsError) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  if (typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600) {
    return res.status(error.statusCode).json({ success: false, message: error.message || fallback });
  }
  return res.status(500).json({ success: false, message: error?.message || fallback });
}

// All merchant earnings & settlement read routes strictly authenticate + authorize ownership & active status
router.get(
  '/merchant/:businessId/summary',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const data = await getMerchantEarningsSummary({
        businessId: req.params.businessId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        range: req.query.range,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return handleEarningsError(res, error, 'Failed to load merchant earnings summary.');
    }
  }
);

router.get(
  '/merchant/:businessId/trends',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const data = await getMerchantEarningsTrends({
        businessId: req.params.businessId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        range: req.query.range,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return handleEarningsError(res, error, 'Failed to load earnings trends.');
    }
  }
);

router.get(
  '/merchant/:businessId/orders',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const data = await getMerchantOrderEarningsBreakdown({
        businessId: req.params.businessId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        range: req.query.range,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        paymentStatus: req.query.paymentStatus,
        settlementStatus: req.query.settlementStatus,
        q: req.query.q,
        page: req.query.page,
        limit: req.query.limit,
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return handleEarningsError(res, error, 'Failed to load order-level earnings breakdown.');
    }
  }
);

router.get(
  '/merchant/:businessId/settlements',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const data = await getMerchantSettlements({
        businessId: req.params.businessId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        range: req.query.range,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        status: req.query.status,
        q: req.query.q,
        page: req.query.page,
        limit: req.query.limit,
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return handleEarningsError(res, error, 'Failed to load settlement history.');
    }
  }
);

router.get(
  '/merchant/:businessId/settlements/:settlementId',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const data = await getMerchantSettlementDetail({
        businessId: req.params.businessId,
        settlementId: req.params.settlementId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return handleEarningsError(res, error, 'Failed to load settlement detail.');
    }
  }
);

router.get(
  '/merchant/:businessId/export',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { filename, csv } = await exportEarningsCsvReport({
        businessId: req.params.businessId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        type: req.query.type,
        range: req.query.range,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        status: req.query.status,
        paymentStatus: req.query.paymentStatus,
        settlementStatus: req.query.settlementStatus,
        q: req.query.q,
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.status(200).send(csv);
    } catch (error: any) {
      return handleEarningsError(res, error, 'Failed to export earnings report.');
    }
  }
);

// Merchants cannot create, mutate, or mark their own settlements/payouts completed
router.all(
  '/merchant/:businessId/settlements*',
  authenticateToken,
  requireRole('owner', 'admin'),
  (_req: AuthRequest, res: Response) => {
    return res.status(403).json({
      success: false,
      message:
        'Forbidden. Merchants cannot modify settlement statuses, create payouts, or mark payouts completed.',
    });
  }
);

export default router;
