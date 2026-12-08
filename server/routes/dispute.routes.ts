import { Router, Response } from 'express';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import {
  addDisputeParticipantMessage,
  createCustomerDispute,
  DisputeError,
  getDisputeAttachmentAuthorized,
  getDisputeDetailAuthorized,
  listDisputesForParticipant,
} from '../services/disputes.service.js';

import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const disputeCreateLimiter = createRateLimiter(RATE_LIMIT_POLICIES.supportAndReturnsCreate);
const disputeActionLimiter = createRateLimiter(RATE_LIMIT_POLICIES.messagingWrite);
router.use(authenticateToken);
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.method === 'POST' && req.path === '/') {
    return disputeCreateLimiter(req as AuthRequest, res, next);
  }
  return disputeActionLimiter(req as AuthRequest, res, next);
});

function handleDisputeError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof DisputeError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  console.error(fallbackMessage, error);
  return res.status(500).json({
    success: false,
    message: fallbackMessage,
  });
}

// Create a new order dispute (customer who owns the order)
router.post('/', async (req: AuthRequest, res: Response) => {
  try {
    const actorId = String(req.user?._id || '');
    const actorRole = String(req.user?.role || '');
    const created = await createCustomerDispute({
      actorId,
      actorRole,
      actorEmail: req.user?.email,
      orderId: req.body?.orderId,
      category: req.body?.category,
      subject: req.body?.subject,
      description: req.body?.description,
      priority: req.body?.priority,
      attachments: req.body?.attachments,
    });
    return res.status(201).json({
      success: true,
      message: `Dispute ${created.disputeNumber} submitted successfully.`,
      data: created,
    });
  } catch (error: any) {
    return handleDisputeError(res, error, 'Failed to submit dispute.');
  }
});

// List disputes for the logged-in customer
router.get('/my', async (req: AuthRequest, res: Response) => {
  try {
    const result = await listDisputesForParticipant({
      actorId: String(req.user?._id || ''),
      role: 'customer',
      orderId: req.query.orderId,
      status: req.query.status,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return handleDisputeError(res, error, 'Failed to load your disputes.');
  }
});

// List disputes for the logged-in merchant's businesses
router.get(
  '/merchant',
  requireRole('owner', 'business_owner', 'superadmin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await listDisputesForParticipant({
        actorId: String(req.user?._id || ''),
        role: 'merchant',
        orderId: req.query.orderId,
        status: req.query.status,
        page: req.query.page,
        limit: req.query.limit,
      });
      return res.json({ success: true, data: result });
    } catch (error: any) {
      return handleDisputeError(res, error, 'Failed to load store disputes.');
    }
  }
);

// View authorized dispute detail (customer owner, merchant owner, or SuperAdmin)
router.get('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const detail = await getDisputeDetailAuthorized({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    return res.json({ success: true, data: detail });
  } catch (error: any) {
    return handleDisputeError(res, error, 'Failed to load dispute details.');
  }
});

// Post message / response on an open dispute (customer owner, merchant owner, or SuperAdmin)
router.post('/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await addDisputeParticipantMessage({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorName: req.user?.name,
      actorEmail: req.user?.email,
      body: req.body?.body ?? req.body?.message,
      attachments: req.body?.attachments,
    });
    return res.json({
      success: true,
      message: 'Message posted to dispute.',
      data: updated,
    });
  } catch (error: any) {
    return handleDisputeError(res, error, 'Failed to post dispute message.');
  }
});

// Download/view private dispute evidence attachment (strictly participant- or SuperAdmin-authorized)
router.get('/:id/attachments/:attachmentId', async (req: AuthRequest, res: Response) => {
  try {
    const file = await getDisputeAttachmentAuthorized({
      disputeId: String(req.params.id),
      attachmentId: String(req.params.attachmentId),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(file.buffer);
  } catch (error: any) {
    return handleDisputeError(res, error, 'Failed to download dispute attachment.');
  }
});

// Block direct status, resolution, or order/financial tampering from participant routes
router.patch('/:id', (_req: AuthRequest, res: Response) => {
  return res.status(403).json({
    success: false,
    code: 'FORBIDDEN_DISPUTE_TAMPERING',
    message: 'Direct modification of dispute status, resolution, or financial records is not permitted.',
  });
});

router.put('/:id', (_req: AuthRequest, res: Response) => {
  return res.status(403).json({
    success: false,
    code: 'FORBIDDEN_DISPUTE_TAMPERING',
    message: 'Direct modification of dispute status, resolution, or financial records is not permitted.',
  });
});

router.delete('/:id', (_req: AuthRequest, res: Response) => {
  return res.status(403).json({
    success: false,
    code: 'PRESERVE_DISPUTE_HISTORY',
    message: 'Disputes cannot be deleted. Use controlled status and resolution workflows.',
  });
});

export default router;
