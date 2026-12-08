import { Router, Response } from 'express';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import {
  createCustomerReturnRequest,
  customerRespondOrUpdateReturn,
  getCustomerReturnEligibleOrders,
  getReturnAttachmentAuthorized,
  getReturnRequestDetailAuthorized,
  listCustomerReturnRequests,
  listMerchantReturnRequests,
  merchantReviewReturnRequest,
  ReturnDisputeError,
} from '../services/returnsDisputes.service.js';

import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const returnCreateLimiter = createRateLimiter(RATE_LIMIT_POLICIES.supportAndReturnsCreate);
const returnActionLimiter = createRateLimiter(RATE_LIMIT_POLICIES.messagingWrite);
router.use(authenticateToken);
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.method === 'POST' && req.path === '/') {
    return returnCreateLimiter(req as AuthRequest, res, next);
  }
  return returnActionLimiter(req as AuthRequest, res, next);
});

function handleReturnError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof ReturnDisputeError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  console.error(fallbackMessage, error?.message || error);
  return res.status(500).json({
    success: false,
    message: error?.message || fallbackMessage,
  });
}

// 1. Get eligible delivered/completed orders & item-level eligibility for logged-in customer
router.get('/eligible-orders', async (req: AuthRequest, res: Response) => {
  try {
    const data = await getCustomerReturnEligibleOrders({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleReturnError(res, error, 'Failed to check return-eligible orders.');
  }
});

// 2. Submit a return/refund request (customer order owner)
router.post('/', async (req: AuthRequest, res: Response) => {
  try {
    for (const forbidden of [
      'customer',
      'merchantOwner',
      'businessName',
      'requestRef',
      'status',
      'eligibleRefundAmount',
      'approvedRefundAmount',
      'refundedAmount',
      'linkedRefundId',
      'linkedRefundReference',
      'linkedDisputeId',
      'internalNotes',
      'resolvedBy',
    ]) {
      if (req.body?.[forbidden] !== undefined) {
        return res.status(403).json({
          success: false,
          code: 'FORBIDDEN_RETURN_SPOOFING',
          message: `Forbidden field "${forbidden}" cannot be supplied by client.`,
        });
      }
    }

    const created = await createCustomerReturnRequest({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      orderId: req.body?.orderId,
      items: req.body?.items,
      reason: req.body?.reason,
      description: req.body?.description,
      priority: req.body?.priority,
      attachments: req.body?.attachments,
    });

    return res.status(201).json({
      success: true,
      message: `Return request ${created.requestRef} submitted successfully.`,
      data: created,
    });
  } catch (error: any) {
    return handleReturnError(res, error, 'Failed to create return request.');
  }
});

// 3. List customer's own return requests
router.get('/my', async (req: AuthRequest, res: Response) => {
  try {
    const data = await listCustomerReturnRequests({
      actorId: String(req.user?._id || ''),
      status: req.query.status,
      reason: req.query.reason,
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleReturnError(res, error, 'Failed to load your return requests.');
  }
});

// 4. List merchant business return requests (strictly business-scoped)
router.get(
  '/merchant',
  requireRole('owner', 'business_owner', 'superadmin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const data = await listMerchantReturnRequests({
        actorId: String(req.user?._id || ''),
        actorRole: String(req.user?.role || ''),
        businessId: req.query.businessId,
        status: req.query.status,
        reason: req.query.reason,
        q: req.query.q,
        range: req.query.range,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        page: req.query.page,
        limit: req.query.limit,
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return handleReturnError(res, error, 'Failed to load store return requests.');
    }
  }
);

// 5. Get authorized return request detail
router.get('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const data = await getReturnRequestDetailAuthorized({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleReturnError(res, error, 'Failed to load return request details.');
  }
});

// 6. Securely view/download return evidence attachment (strictly participant or SuperAdmin)
router.get('/:id/attachments/:attachmentId', async (req: AuthRequest, res: Response) => {
  try {
    const file = await getReturnAttachmentAuthorized({
      returnId: req.params.id,
      attachmentId: req.params.attachmentId,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(file.buffer);
  } catch (error: any) {
    return handleReturnError(res, error, 'Failed to load return evidence attachment.');
  }
});

// 7. Customer actions (respond to info request, mark in transit, escalate to dispute, message, close)
router.post('/:id/customer-action', async (req: AuthRequest, res: Response) => {
  try {
    for (const forbidden of [
      'approvedRefundAmount',
      'refundedAmount',
      'paymentStatus',
      'status',
      'linkedRefundId',
      'resolutionOutcome',
    ]) {
      if (req.body?.[forbidden] !== undefined) {
        return res.status(403).json({
          success: false,
          code: 'FORBIDDEN_RETURN_TAMPERING',
          message: `Forbidden field "${forbidden}" cannot be supplied by customer.`,
        });
      }
    }

    const updated = await customerRespondOrUpdateReturn({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action: req.body?.action,
      message: req.body?.message,
      trackingNote: req.body?.trackingNote,
      reason: req.body?.reason,
      attachments: req.body?.attachments,
    });

    return res.json({
      success: true,
      message: 'Return request updated.',
      data: updated,
    });
  } catch (error: any) {
    return handleReturnError(res, error, 'Failed to update return request.');
  }
});

// 8. Merchant review & return inspection actions
router.post(
  '/:id/merchant-review',
  requireRole('owner', 'business_owner', 'superadmin'),
  async (req: AuthRequest, res: Response) => {
    try {
      for (const forbidden of [
        'approvedRefundAmount',
        'refundedAmount',
        'paymentStatus',
        'linkedRefundId',
        'resolutionOutcome',
      ]) {
        if (req.body?.[forbidden] !== undefined) {
          return res.status(403).json({
            success: false,
            code: 'FORBIDDEN_MERCHANT_FINANCIAL_TAMPERING',
            message: `Merchants cannot directly set "${forbidden}". Verified refunds are controlled by platform SuperAdmin.`,
          });
        }
      }

      const updated = await merchantReviewReturnRequest({
        returnId: req.params.id,
        actorId: String(req.user?._id || ''),
        actorRole: String(req.user?.role || ''),
        actorEmail: req.user?.email,
        action: req.body?.action,
        reason: req.body?.reason,
        note: req.body?.note,
        message: req.body?.message,
        trackingNote: req.body?.trackingNote,
        attachments: req.body?.attachments,
      });

      return res.json({
        success: true,
        message: 'Merchant review action recorded.',
        data: updated,
      });
    } catch (error: any) {
      return handleReturnError(res, error, 'Failed to record merchant review.');
    }
  }
);

// Block direct tampering on participant routes
router.patch('/:id', (_req: AuthRequest, res: Response) => {
  return res.status(403).json({
    success: false,
    code: 'FORBIDDEN_RETURN_TAMPERING',
    message: 'Direct modification of return status, refund amounts, or payment states is prohibited.',
  });
});

router.put('/:id', (_req: AuthRequest, res: Response) => {
  return res.status(403).json({
    success: false,
    code: 'FORBIDDEN_RETURN_TAMPERING',
    message: 'Direct modification of return status, refund amounts, or payment states is prohibited.',
  });
});

router.delete('/:id', (_req: AuthRequest, res: Response) => {
  return res.status(403).json({
    success: false,
    code: 'PRESERVE_RETURN_HISTORY',
    message: 'Return requests cannot be deleted.',
  });
});

export default router;
