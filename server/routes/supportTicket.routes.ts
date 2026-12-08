import { Router, Response } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import {
  closeSupportTicketByCreator,
  createSupportTicket,
  getSupportTicketAttachmentAuthorized,
  getSupportTicketDetailAuthorized,
  listMySupportTickets,
  listSupportTicketMessagesAuthorized,
  reopenSupportTicketByAdmin,
  replyToSupportTicket,
  SupportTicketError,
  updateSupportTicketPermittedFields,
} from '../services/supportTickets.service.js';

import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const supportCreateLimiter = createRateLimiter(RATE_LIMIT_POLICIES.supportAndReturnsCreate);
const supportReplyLimiter = createRateLimiter(RATE_LIMIT_POLICIES.messagingWrite);
router.use(authenticateToken);
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.method === 'POST' && req.path === '/') {
    return supportCreateLimiter(req as AuthRequest, res, next);
  }
  return supportReplyLimiter(req as AuthRequest, res, next);
});

function handleSupportTicketError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SupportTicketError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  console.error(fallbackMessage, error?.message || error);
  return res.status(500).json({
    success: false,
    message: error?.message || fallbackMessage,
  });
}

// Create a new support ticket (Customer or Merchant)
router.post('/', async (req: AuthRequest, res: Response) => {
  try {
    for (const forbidden of [
      'createdBy',
      'createdByRole',
      'ticketRef',
      'status',
      'assignedAdmin',
      'assignedAdminName',
      'resolvedBy',
    ]) {
      if (req.body?.[forbidden] !== undefined) {
        return res.status(403).json({
          success: false,
          code: 'FORBIDDEN_TICKET_SPOOFING',
          message: `Forbidden field "${forbidden}" cannot be supplied on ticket creation.`,
        });
      }
    }

    const ticket = await createSupportTicket({
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      actorName: req.user!.name,
      actorEmail: req.user!.email,
      subject: req.body?.subject,
      description: req.body?.description,
      category: req.body?.category,
      priority: req.body?.priority,
      relatedOrderId: req.body?.relatedOrderId ?? req.body?.orderId,
      relatedBusinessId: req.body?.relatedBusinessId ?? req.body?.businessId,
      attachments: req.body?.attachments,
    });

    return res.status(201).json({
      success: true,
      message: `Support ticket ${ticket.ticketRef} created successfully.`,
      data: ticket,
    });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to submit support ticket.');
  }
});

// List logged-in user's own support tickets
router.get('/my', async (req: AuthRequest, res: Response) => {
  try {
    const data = await listMySupportTickets({
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      search: req.query.search,
      status: req.query.status,
      category: req.query.category,
      priority: req.query.priority,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to load your support tickets.');
  }
});

// View ticket detail (strictly ticket creator or SuperAdmin)
router.get('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const data = await getSupportTicketDetailAuthorized({
      ticketId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to load support ticket details.');
  }
});

// Fetch paginated ticket conversation thread (internal notes stripped for non-SuperAdmin)
router.get('/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    const data = await listSupportTicketMessagesAuthorized({
      ticketId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to load support ticket messages.');
  }
});

// Reply to a non-closed support ticket (public replies only from customer/merchant)
router.post('/:id/messages', async (req: AuthRequest, res: Response) => {
  try {
    for (const forbidden of ['sender', 'senderId', 'senderRole']) {
      if (req.body?.[forbidden] !== undefined) {
        return res.status(403).json({
          success: false,
          code: 'FORBIDDEN_SENDER_SPOOFING',
          message: `Forbidden field "${forbidden}" cannot be supplied on reply.`,
        });
      }
    }

    const result = await replyToSupportTicket({
      ticketId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      actorName: req.user!.name,
      actorEmail: req.user!.email,
      content: req.body?.content ?? req.body?.message,
      isInternal: req.body?.isInternal === true,
      attachments: req.body?.attachments,
    });
    return res.status(201).json({
      success: true,
      message: 'Support reply posted.',
      data: result,
    });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to post support ticket reply.');
  }
});

// Update permitted ticket fields while status is Open (blocks admin fields)
router.patch('/:id', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateSupportTicketPermittedFields({
      ticketId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      body: req.body || {},
    });
    return res.json({
      success: true,
      message: 'Support ticket updated cleanly.',
      data: updated,
    });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to update support ticket.');
  }
});

// Creator closes their Resolved ticket
router.post('/:id/close', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await closeSupportTicketByCreator({
      ticketId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      actorName: req.user!.name,
      reason: req.body?.reason,
    });
    return res.json({
      success: true,
      message: 'Support ticket closed.',
      data: updated,
    });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to close support ticket.');
  }
});

// Reopen a Closed/Resolved ticket (authorized SuperAdmin only)
router.post('/:id/reopen', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await reopenSupportTicketByAdmin({
      ticketId: req.params.id,
      reason: req.body?.reason,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      actorEmail: req.user!.email,
    });
    return res.json({
      success: true,
      message: 'Support ticket reopened.',
      data: updated,
    });
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to reopen support ticket.');
  }
});

// Download private support ticket attachment (strictly participant- or SuperAdmin-authorized)
router.get('/:id/attachments/:attachmentId', async (req: AuthRequest, res: Response) => {
  try {
    const file = await getSupportTicketAttachmentAuthorized({
      ticketId: req.params.id,
      attachmentId: req.params.attachmentId,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
    });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(file.buffer);
  } catch (error: any) {
    return handleSupportTicketError(res, error, 'Failed to load support attachment.');
  }
});

export default router;
