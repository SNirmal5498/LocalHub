import { Router, Response } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import {
  registerOrderMessageStreamClient,
} from '../services/notificationRealtime.service.js';
import {
  getConversationDetailForParticipant,
  getOrCreateOrderConversation,
  getUnreadOrderMessageCount,
  listConversationsForParticipant,
  listMessagesInConversation,
  markConversationMessagesRead,
  OrderMessagingError,
  sendOrderConversationMessage,
  verifyUserCanJoinConversationStream,
} from '../services/orderMessaging.service.js';

import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const messagingWriteLimiter = createRateLimiter(RATE_LIMIT_POLICIES.messagingWrite);
router.use(authenticateToken);
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return messagingWriteLimiter(req as AuthRequest, res, next);
});

function handleOrderMessagingError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof OrderMessagingError) {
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

// Authenticated real-time SSE stream scoped strictly to user and verified conversation membership
router.get('/stream', async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    const userRole = String(req.user!.role || '');
    if (isAdminRole(userRole) || userRole === 'delivery_person') {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_PRIVATE_CONVERSATION',
        message: 'Forbidden. Real-time order conversation stream is restricted to customers and merchants.',
      });
    }

    const conversationId =
      typeof req.query.conversationId === 'string' ? req.query.conversationId.trim() : '';
    if (conversationId) {
      await verifyUserCanJoinConversationStream({
        conversationId,
        actorId: userId,
        actorRole: userRole,
      });
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    const cleanup = registerOrderMessageStreamClient(userId, res, conversationId || undefined);
    req.on('close', cleanup);
    res.on('close', cleanup);
    return undefined;
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to establish order messaging stream.');
  }
});

// Fetch unread order message count for badge synchronization
router.get('/unread-count', async (req: AuthRequest, res: Response) => {
  try {
    const result = await getUnreadOrderMessageCount({
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      scope: req.query.scope,
      businessId: req.query.businessId,
    });
    return res.json({ success: true, ...result, data: result });
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to load unread message count.');
  }
});

// List conversations for logged-in customer or merchant
router.get('/conversations', async (req: AuthRequest, res: Response) => {
  try {
    const data = await listConversationsForParticipant({
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      scope: req.query.scope,
      businessId: req.query.businessId,
      search: req.query.search,
      unreadOnly: req.query.unreadOnly,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to load order conversations.');
  }
});

// Create or reuse authorized conversation for an order
router.post('/conversations/order/:orderId', async (req: AuthRequest, res: Response) => {
  try {
    const result = await getOrCreateOrderConversation({
      orderId: req.params.orderId,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
    });
    return res.status(result.created ? 201 : 200).json({
      success: true,
      created: result.created,
      viewerRole: result.viewerRole,
      data: result.conversation,
    });
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to open order conversation.');
  }
});

// Retrieve conversation metadata & policy details (strictly participant-authorized)
router.get('/conversations/:conversationId', async (req: AuthRequest, res: Response) => {
  try {
    const result = await getConversationDetailForParticipant({
      conversationId: req.params.conversationId,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
    });
    return res.json({
      success: true,
      viewerRole: result.viewerRole,
      data: result.conversation,
    });
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to load conversation details.');
  }
});

// Fetch paginated chronological message history
router.get('/conversations/:conversationId/messages', async (req: AuthRequest, res: Response) => {
  try {
    const result = await listMessagesInConversation({
      conversationId: req.params.conversationId,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to load conversation messages.');
  }
});

// Send a message within an authorized conversation
router.post('/conversations/:conversationId/messages', async (req: AuthRequest, res: Response) => {
  try {
    for (const forbidden of ['sender', 'senderId', 'senderRole', 'customer', 'merchant', 'conversationId']) {
      if (req.body?.[forbidden] !== undefined) {
        return res.status(403).json({
          success: false,
          code: 'FORBIDDEN_SENDER_SPOOFING',
          message: `Forbidden field "${forbidden}" cannot be supplied by client.`,
        });
      }
    }

    const result = await sendOrderConversationMessage({
      conversationId: req.params.conversationId,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
      actorName: req.user?.name,
      content: req.body?.content ?? req.body?.message,
      attachments: req.body?.attachments,
      files: req.body?.files,
      mediaUrl: req.body?.mediaUrl,
    });
    return res.status(201).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to send message.');
  }
});

// Mark unread messages from the other participant as read
router.put('/conversations/:conversationId/read', async (req: AuthRequest, res: Response) => {
  try {
    const result = await markConversationMessagesRead({
      conversationId: req.params.conversationId,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role || ''),
    });
    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    return handleOrderMessagingError(res, error, 'Failed to mark conversation messages read.');
  }
});

export default router;
