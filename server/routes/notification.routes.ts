import crypto from 'node:crypto';
import { Router, Request, Response } from 'express';
import {
  Business,
  MessagingDeliveryLog,
  Notification,
  PlatformSetting,
  User,
} from '../db/db.js';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import { isAdminRole, isSuperAdminRole } from '../middleware/rbac.js';
import {
  emitNotificationRealtimeEvent,
  registerNotificationStreamClient,
} from '../services/notificationRealtime.service.js';
import { sanitizeNotificationForClient } from '../services/orderNotifications.service.js';
import {
  maskPhoneForLog,
  normalizeAndValidateE164Phone,
} from '../services/messaging/phoneUtils.js';
import { isSmsProviderConfigured } from '../services/messaging/sms.adapter.js';
import { isWhatsappProviderConfigured } from '../services/messaging/whatsapp.adapter.js';
import {
  processSmsDeliveryWebhookPayload,
  processWhatsappDeliveryWebhookPayload,
  verifySmsWebhookSignature,
  verifyWhatsappWebhookSignature,
} from '../services/messagingNotifications.service.js';

import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const notificationActionLimiter = createRateLimiter(RATE_LIMIT_POLICIES.messagingWrite);

const VALID_NOTIFICATION_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const VALID_TYPE_RE = /^[a-zA-Z0-9_-]{1,40}$/;

function parseStrictPositiveInt(
  raw: unknown,
  fallback: number,
  max: number,
  fieldLabel: string
): number | { error: string } {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    return { error: `${fieldLabel} must be a positive integer.` };
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 1) {
    return { error: `${fieldLabel} must be at least 1.` };
  }
  return Math.min(num, max);
}

// Get paginated notifications for logged-in user (strictly owner-scoped)
router.get('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    const parsedPage = parseStrictPositiveInt(req.query.page, 1, 500, 'page');
    if (typeof parsedPage !== 'number') {
      return res.status(400).json({ success: false, code: 'INVALID_PAGE', message: parsedPage.error });
    }

    const parsedLimit = parseStrictPositiveInt(req.query.limit, 20, 50, 'limit');
    if (typeof parsedLimit !== 'number') {
      return res.status(400).json({ success: false, code: 'INVALID_LIMIT', message: parsedLimit.error });
    }

    const rawFilter = typeof req.query.filter === 'string' ? req.query.filter.trim().toLowerCase() : 'all';
    if (!['all', 'unread', 'order'].includes(rawFilter)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_FILTER',
        message: 'filter must be one of: all, unread, order.',
      });
    }

    const rawType = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    if (rawType && !VALID_TYPE_RE.test(rawType)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_TYPE',
        message: 'Invalid notification type filter.',
      });
    }

    const query: Record<string, any> = { user: userId };
    if (rawFilter === 'unread') {
      query.isRead = false;
    } else if (rawFilter === 'order') {
      query.type = 'order';
    }
    if (rawType) {
      query.type = rawType;
    }

    const skip = (parsedPage - 1) * parsedLimit;

    const sameAsUnreadCountQuery = rawFilter === 'unread' && !rawType;
    const [items, total, maybeUnreadCount] = await Promise.all([
      Notification.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parsedLimit)
        .lean(),
      Notification.countDocuments(query),
      sameAsUnreadCountQuery
        ? Promise.resolve(null)
        : Notification.countDocuments({ user: userId, isRead: false }),
    ]);
    const unreadCount = maybeUnreadCount === null ? total : maybeUnreadCount;

    const totalPages = Math.max(1, Math.ceil(total / parsedLimit));

    return res.json({
      success: true,
      data: items.map(sanitizeNotificationForClient),
      unreadCount,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total,
        totalPages,
        hasNextPage: parsedPage < totalPages,
        hasPrevPage: parsedPage > 1,
      },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to load notifications.',
    });
  }
});

// Get unread count for logged-in user
router.get('/unread-count', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    const unreadCount = await Notification.countDocuments({ user: userId, isRead: false });
    return res.json({
      success: true,
      unreadCount,
      data: { unreadCount },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to count unread notifications.',
    });
  }
});

// Authenticated Server-Sent Events (SSE) real-time stream scoped strictly to logged-in user
router.get('/stream', authenticateToken, (req: AuthRequest, res: Response) => {
  const userId = String(req.user!._id);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof (res as any).flushHeaders === 'function') {
    (res as any).flushHeaders();
  }

  const cleanup = registerNotificationStreamClient(userId, res);
  req.on('close', cleanup);
  res.on('close', cleanup);
});

// Mark all notifications as read for logged-in user
router.put('/read-all', authenticateToken, notificationActionLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    await Notification.updateMany({ user: userId, isRead: false }, { $set: { isRead: true } });

    emitNotificationRealtimeEvent(userId, {
      type: 'notification:read_all',
      unreadCount: 0,
    });

    return res.json({
      success: true,
      message: 'All notifications marked as read.',
      unreadCount: 0,
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to mark notifications as read.',
    });
  }
});

function extractRawWebhookBody(req: Request): { rawBody: string; parsedBody: any } {
  const rawBody = Buffer.isBuffer(req.body)
    ? req.body.toString('utf8')
    : typeof (req as any).rawBody === 'string'
      ? (req as any).rawBody
      : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body || {});

  let parsedBody: any = {};
  if (Buffer.isBuffer(req.body) || typeof req.body === 'string') {
    const trimmed = rawBody.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsedBody = JSON.parse(trimmed);
      } catch {
        parsedBody = {};
      }
    } else if (trimmed) {
      const form = new URLSearchParams(trimmed);
      parsedBody = Object.fromEntries(form.entries());
    }
  } else if (req.body && typeof req.body === 'object') {
    parsedBody = req.body;
  }

  return { rawBody, parsedBody };
}

function extractHeaderValue(req: Request, name: string): string {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim();
  return '';
}

// Get SMS / WhatsApp notification preferences & consent state for logged-in user (and optionally owned business)
router.get('/preferences', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    const requestedTargetUser =
      req.query.userId ?? req.query.targetUserId ?? req.query.owner;
    if (
      typeof requestedTargetUser === 'string' &&
      requestedTargetUser.trim() &&
      requestedTargetUser.trim() !== userId
    ) {
      return res.status(403).json({
        success: false,
        code: 'UNAUTHORIZED_PREFERENCE_TARGET',
        message: 'Forbidden. You can only view your own notification preferences.',
      });
    }

    const [user, setting] = await Promise.all([
      User.findById(userId).select('phone notificationPreferences').lean(),
      PlatformSetting.findOne({ key: 'global' }).select('notificationConfig').lean(),
    ]);

    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    let businessPreferences: Record<string, any> | null = null;
    const rawBusinessId = typeof req.query.businessId === 'string' ? req.query.businessId.trim() : '';
    if (rawBusinessId) {
      if (!VALID_NOTIFICATION_ID_RE.test(rawBusinessId)) {
        return res.status(400).json({ success: false, code: 'INVALID_BUSINESS_ID', message: 'Invalid businessId.' });
      }
      const business: any = await Business.findById(rawBusinessId)
        .select('owner phone messagingPreferences isDeleted')
        .lean();
      if (!business || business.isDeleted) {
        return res.status(404).json({ success: false, message: 'Business not found.' });
      }
      if (String(business.owner) !== userId && !isAdminRole(req.user!.role)) {
        return res.status(403).json({
          success: false,
          code: 'UNAUTHORIZED_BUSINESS_ACCESS',
          message: 'Forbidden. You do not manage notifications for this business.',
        });
      }
      const mp = business.messagingPreferences || {};
      const storePhoneCheck = normalizeAndValidateE164Phone(
        mp.preferredPhone || user.phone || business.phone || ''
      );
      businessPreferences = {
        businessId: String(business._id),
        smsOrderAlertsEnabled: Boolean(mp.smsOrderAlertsEnabled),
        whatsappOrderAlertsEnabled: Boolean(mp.whatsappOrderAlertsEnabled),
        preferredPhone: mp.preferredPhone || '',
        hasVerifiedStorePhone: storePhoneCheck.valid,
        storePhoneMasked: storePhoneCheck.valid ? maskPhoneForLog(storePhoneCheck.e164) : '',
        consentRecordedAt: mp.consentRecordedAt || null,
        optedOutAt: mp.optedOutAt || null,
        updatedAt: mp.updatedAt || null,
      };
    }

    const userPhoneCheck = normalizeAndValidateE164Phone(user.phone || '');
    const prefs: any = user.notificationPreferences || {};

    return res.json({
      success: true,
      data: {
        userPreferences: {
          smsTransactionalEnabled: Boolean(prefs.smsTransactionalEnabled),
          whatsappTransactionalEnabled: Boolean(prefs.whatsappTransactionalEnabled),
          smsMarketingOptIn: Boolean(prefs.smsMarketingOptIn),
          whatsappMarketingOptIn: Boolean(prefs.whatsappMarketingOptIn),
          inAppMessageAlertsEnabled: prefs.inAppMessageAlertsEnabled !== false,
          promotionalCampaignOptIn: Boolean(prefs.promotionalCampaignOptIn),
          consentRecordedAt: prefs.consentRecordedAt || null,
          consentSource: prefs.consentSource || '',
          optedOutAt: prefs.optedOutAt || null,
          updatedAt: prefs.updatedAt || null,
        },
        hasVerifiedPhone: userPhoneCheck.valid,
        phoneMasked: userPhoneCheck.valid ? maskPhoneForLog(userPhoneCheck.e164) : '',
        channelStatus: {
          smsConfigured: isSmsProviderConfigured(),
          smsPlatformEnabled: Boolean(setting?.notificationConfig?.smsEnabled === true),
          whatsappConfigured: isWhatsappProviderConfigured(),
          whatsappPlatformEnabled: Boolean(setting?.notificationConfig?.whatsappEnabled === true),
        },
        ...(businessPreferences ? { businessPreferences } : {}),
      },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to load notification preferences.',
    });
  }
});

// Update SMS / WhatsApp notification preferences & explicit opt-in consent
router.put('/preferences', authenticateToken, notificationActionLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    const body = req.body || {};

    for (const forbidden of ['userId', 'targetUserId', 'owner', 'role', 'status']) {
      if (body[forbidden] !== undefined) {
        return res.status(403).json({
          success: false,
          code: 'UNAUTHORIZED_PREFERENCE_TARGET',
          message: `Forbidden field "${forbidden}" cannot be supplied in preference update.`,
        });
      }
    }

    const user: any = await User.findById(userId).select('phone role notificationPreferences');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    const boolFields = [
      'smsTransactionalEnabled',
      'whatsappTransactionalEnabled',
      'smsMarketingOptIn',
      'whatsappMarketingOptIn',
      'inAppMessageAlertsEnabled',
      'promotionalCampaignOptIn',
      'smsOrderAlertsEnabled',
      'whatsappOrderAlertsEnabled',
    ];
    for (const field of boolFields) {
      if (body[field] !== undefined && typeof body[field] !== 'boolean') {
        return res.status(400).json({
          success: false,
          code: 'INVALID_PREFERENCE_VALUE',
          message: `${field} must be a boolean.`,
        });
      }
    }

    let nextUserPhone = String(user.phone || '').trim();
    if (body.phone !== undefined) {
      if (typeof body.phone !== 'string') {
        return res.status(400).json({ success: false, code: 'INVALID_PHONE_NUMBER', message: 'Invalid phone format.' });
      }
      const trimmed = body.phone.trim();
      if (trimmed) {
        const checked = normalizeAndValidateE164Phone(trimmed);
        if (!checked.valid) {
          return res.status(400).json({ success: false, code: 'INVALID_PHONE_NUMBER', message: checked.error });
        }
        nextUserPhone = checked.e164;
      } else {
        nextUserPhone = '';
      }
    }

    const currentPrefs = user.notificationPreferences || {};
    const nextSmsTx =
      body.smsTransactionalEnabled !== undefined
        ? body.smsTransactionalEnabled
        : Boolean(currentPrefs.smsTransactionalEnabled);
    const nextWaTx =
      body.whatsappTransactionalEnabled !== undefined
        ? body.whatsappTransactionalEnabled
        : Boolean(currentPrefs.whatsappTransactionalEnabled);
    const nextSmsMkt =
      body.smsMarketingOptIn !== undefined
        ? body.smsMarketingOptIn
        : Boolean(currentPrefs.smsMarketingOptIn);
    const nextWaMkt =
      body.whatsappMarketingOptIn !== undefined
        ? body.whatsappMarketingOptIn
        : Boolean(currentPrefs.whatsappMarketingOptIn);
    const nextMsgAlerts =
      body.inAppMessageAlertsEnabled !== undefined
        ? body.inAppMessageAlertsEnabled
        : currentPrefs.inAppMessageAlertsEnabled !== false;
    const nextPromoAlerts =
      body.promotionalCampaignOptIn !== undefined
        ? body.promotionalCampaignOptIn
        : Boolean(currentPrefs.promotionalCampaignOptIn);

    const isEnablingUserMessaging =
      nextSmsTx || nextWaTx || nextSmsMkt || nextWaMkt;
    const validUserPhone = normalizeAndValidateE164Phone(nextUserPhone);

    if (isEnablingUserMessaging && !validUserPhone.valid) {
      return res.status(400).json({
        success: false,
        code: 'VALID_PHONE_REQUIRED',
        message: 'A valid phone number with country code is required before enabling SMS or WhatsApp notifications.',
      });
    }

    const now = new Date();
    const hadAnyConsentBefore = Boolean(currentPrefs.consentRecordedAt);
    const anyUserOptInNow = nextSmsTx || nextWaTx || nextSmsMkt || nextWaMkt;

    const updatedUser: any = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          ...(body.phone !== undefined ? { phone: nextUserPhone } : {}),
          notificationPreferences: {
            smsTransactionalEnabled: nextSmsTx,
            whatsappTransactionalEnabled: nextWaTx,
            smsMarketingOptIn: nextSmsMkt,
            whatsappMarketingOptIn: nextWaMkt,
            inAppMessageAlertsEnabled: nextMsgAlerts,
            promotionalCampaignOptIn: nextPromoAlerts,
            consentRecordedAt: anyUserOptInNow
              ? currentPrefs.consentRecordedAt || now
              : currentPrefs.consentRecordedAt || null,
            consentSource: anyUserOptInNow
              ? currentPrefs.consentSource || 'profile_settings'
              : currentPrefs.consentSource || '',
            optedOutAt:
              !anyUserOptInNow && hadAnyConsentBefore
                ? now
                : anyUserOptInNow
                  ? null
                  : currentPrefs.optedOutAt || null,
            updatedAt: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    let updatedBusinessPreferences: Record<string, any> | null = null;
    const rawBusinessId = typeof body.businessId === 'string' ? body.businessId.trim() : '';

    if (rawBusinessId) {
      if (!VALID_NOTIFICATION_ID_RE.test(rawBusinessId)) {
        return res.status(400).json({ success: false, code: 'INVALID_BUSINESS_ID', message: 'Invalid businessId.' });
      }
      const business: any = await Business.findById(rawBusinessId);
      if (!business || business.isDeleted) {
        return res.status(404).json({ success: false, message: 'Business not found.' });
      }
      if (String(business.owner) !== userId && !isAdminRole(req.user!.role)) {
        return res.status(403).json({
          success: false,
          code: 'UNAUTHORIZED_BUSINESS_ACCESS',
          message: 'Forbidden. Only the business owner can update store messaging preferences.',
        });
      }

      const currBizPrefs = business.messagingPreferences || {};
      let nextPreferredPhone = String(currBizPrefs.preferredPhone || '').trim();
      if (body.preferredPhone !== undefined) {
        if (typeof body.preferredPhone !== 'string') {
          return res.status(400).json({ success: false, code: 'INVALID_PHONE_NUMBER', message: 'Invalid preferredPhone format.' });
        }
        const trimmedPref = body.preferredPhone.trim();
        if (trimmedPref) {
          const checkPref = normalizeAndValidateE164Phone(trimmedPref);
          if (!checkPref.valid) {
            return res.status(400).json({ success: false, code: 'INVALID_PHONE_NUMBER', message: checkPref.error });
          }
          nextPreferredPhone = checkPref.e164;
        } else {
          nextPreferredPhone = '';
        }
      }

      const nextBizSms =
        body.smsOrderAlertsEnabled !== undefined
          ? body.smsOrderAlertsEnabled
          : Boolean(currBizPrefs.smsOrderAlertsEnabled);
      const nextBizWa =
        body.whatsappOrderAlertsEnabled !== undefined
          ? body.whatsappOrderAlertsEnabled
          : Boolean(currBizPrefs.whatsappOrderAlertsEnabled);

      const effectiveStorePhone =
        nextPreferredPhone || nextUserPhone || String(business.phone || '');
      const validStorePhone = normalizeAndValidateE164Phone(effectiveStorePhone);
      if ((nextBizSms || nextBizWa) && !validStorePhone.valid) {
        return res.status(400).json({
          success: false,
          code: 'VALID_PHONE_REQUIRED',
          message: 'A valid store or merchant phone number with country code is required before enabling store SMS/WhatsApp alerts.',
        });
      }

      const anyBizOptIn = nextBizSms || nextBizWa;
      business.messagingPreferences = {
        smsOrderAlertsEnabled: nextBizSms,
        whatsappOrderAlertsEnabled: nextBizWa,
        preferredPhone: nextPreferredPhone,
        consentRecordedAt: anyBizOptIn
          ? currBizPrefs.consentRecordedAt || now
          : currBizPrefs.consentRecordedAt || null,
        optedOutAt:
          !anyBizOptIn && currBizPrefs.consentRecordedAt
            ? now
            : anyBizOptIn
              ? null
              : currBizPrefs.optedOutAt || null,
        updatedAt: now,
      };
      await business.save();

      updatedBusinessPreferences = {
        businessId: String(business._id),
        ...business.messagingPreferences,
        hasVerifiedStorePhone: validStorePhone.valid,
        storePhoneMasked: validStorePhone.valid ? maskPhoneForLog(validStorePhone.e164) : '',
      };
    }

    const finalPhoneCheck = normalizeAndValidateE164Phone(updatedUser?.phone || '');
    return res.json({
      success: true,
      message: 'Notification preferences updated cleanly.',
      data: {
        userPreferences: updatedUser?.notificationPreferences,
        hasVerifiedPhone: finalPhoneCheck.valid,
        phoneMasked: finalPhoneCheck.valid ? maskPhoneForLog(finalPhoneCheck.e164) : '',
        ...(updatedBusinessPreferences ? { businessPreferences: updatedBusinessPreferences } : {}),
      },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to update notification preferences.',
    });
  }
});

// Inspect sanitized SMS/WhatsApp delivery records strictly scoped to recipient or SuperAdmin
router.get('/deliveries', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    const isSuperAdmin = isSuperAdminRole(req.user!.role);
    const scopeAll = req.query.scope === 'all' && isSuperAdmin;
    const channel =
      typeof req.query.channel === 'string' && ['sms', 'whatsapp'].includes(req.query.channel)
        ? req.query.channel
        : null;
    const relatedOrder =
      typeof req.query.orderId === 'string' && VALID_NOTIFICATION_ID_RE.test(req.query.orderId.trim())
        ? req.query.orderId.trim()
        : '';

    const query: Record<string, any> = {};
    if (!scopeAll) {
      query.recipient = userId;
    }
    if (channel) query.channel = channel;
    if (relatedOrder) query.relatedOrder = relatedOrder;

    const logs = await MessagingDeliveryLog.find(query)
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.json({
      success: true,
      data: logs.map((l: any) => ({
        _id: String(l._id),
        channel: l.channel,
        notificationType: l.notificationType,
        recipientRole: l.recipientRole,
        recipientPhoneMasked: l.recipientPhoneMasked,
        relatedOrder: l.relatedOrder || '',
        relatedBusiness: l.relatedBusiness || '',
        provider: l.provider || 'none',
        providerMessageId: l.providerMessageId || '',
        templateName: l.templateName || '',
        status: l.status,
        attempts: l.attempts,
        isPermanentFailure: Boolean(l.isPermanentFailure),
        errorCode: l.errorCode || '',
        errorMessage: l.errorMessage || '',
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
      })),
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to fetch messaging delivery logs.',
    });
  }
});

// Meta WhatsApp Cloud API Webhook Challenge Verification
router.get('/webhooks/whatsapp', (req: Request, res: Response) => {
  const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || '';
  const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
  const token = typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
  const challenge = typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';

  if (!expectedToken) {
    return res.status(503).json({
      success: false,
      code: 'WEBHOOK_NOT_CONFIGURED',
      message: 'WhatsApp webhook verification token is not configured.',
    });
  }

  if (mode !== 'subscribe' || !token || token.length !== expectedToken.length) {
    return res.status(403).json({ success: false, message: 'Forbidden webhook verification.' });
  }

  try {
    const match = crypto.timingSafeEqual(Buffer.from(token, 'utf8'), Buffer.from(expectedToken, 'utf8'));
    if (!match) {
      return res.status(403).json({ success: false, message: 'Forbidden webhook verification.' });
    }
    return res.status(200).send(challenge);
  } catch {
    return res.status(403).json({ success: false, message: 'Forbidden webhook verification.' });
  }
});

// Meta WhatsApp Cloud API Delivery Status Webhook (HMAC-SHA256 verified)
router.post('/webhooks/whatsapp', async (req: Request, res: Response) => {
  try {
    const secretConfigured = Boolean(
      process.env.WHATSAPP_WEBHOOK_SECRET?.trim() || process.env.WHATSAPP_APP_SECRET?.trim()
    );
    if (!secretConfigured) {
      return res.status(503).json({
        success: false,
        code: 'WEBHOOK_SECRET_NOT_CONFIGURED',
        message: 'WhatsApp webhook secret is not configured.',
      });
    }

    const { rawBody, parsedBody } = extractRawWebhookBody(req);
    const sigHeader = extractHeaderValue(req, 'x-hub-signature-256');
    if (!verifyWhatsappWebhookSignature(rawBody, sigHeader)) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Invalid WhatsApp webhook signature.',
      });
    }

    const outcome = await processWhatsappDeliveryWebhookPayload(parsedBody);
    return res.json({ success: true, ...outcome });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'WhatsApp webhook processing error.',
    });
  }
});

// SMS Provider Delivery Status Webhook (HMAC-SHA256 verified)
router.post('/webhooks/sms', async (req: Request, res: Response) => {
  try {
    if (!process.env.SMS_WEBHOOK_SECRET?.trim()) {
      return res.status(503).json({
        success: false,
        code: 'WEBHOOK_SECRET_NOT_CONFIGURED',
        message: 'SMS webhook secret is not configured.',
      });
    }

    const { rawBody, parsedBody } = extractRawWebhookBody(req);
    const sigHeader =
      extractHeaderValue(req, 'x-sms-signature') ||
      extractHeaderValue(req, 'x-webhook-signature');
    if (!verifySmsWebhookSignature(rawBody, sigHeader)) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Invalid SMS webhook signature.',
      });
    }

    const outcome = await processSmsDeliveryWebhookPayload(parsedBody);
    return res.json({ success: true, ...outcome });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'SMS webhook processing error.',
    });
  }
});

// Mark a single notification as read (ownership enforced)
router.put('/:id/read', authenticateToken, notificationActionLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!VALID_NOTIFICATION_ID_RE.test(id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_NOTIFICATION_ID',
        message: 'Invalid notification identifier.',
      });
    }

    const userId = String(req.user!._id);
    const notification = await Notification.findById(id);
    if (!notification) {
      return res.status(404).json({
        success: false,
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Notification not found.',
      });
    }

    if (String(notification.user) !== userId) {
      return res.status(403).json({
        success: false,
        code: 'UNAUTHORIZED_NOTIFICATION_ACCESS',
        message: 'Unauthorized access to notification.',
      });
    }

    const updated = await Notification.findOneAndUpdate(
      { _id: id, user: userId },
      { $set: { isRead: true } },
      { returnDocument: 'after' }
    );
    const unreadCount = await Notification.countDocuments({ user: userId, isRead: false });

    emitNotificationRealtimeEvent(userId, {
      type: 'notification:read',
      notificationId: id,
      unreadCount,
    });

    return res.json({
      success: true,
      data: sanitizeNotificationForClient(updated || notification),
      unreadCount,
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to mark notification as read.',
    });
  }
});

// Delete a single notification (ownership enforced)
router.delete('/:id', authenticateToken, notificationActionLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!VALID_NOTIFICATION_ID_RE.test(id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_NOTIFICATION_ID',
        message: 'Invalid notification identifier.',
      });
    }

    const userId = String(req.user!._id);
    const notification = await Notification.findById(id).lean();
    if (!notification) {
      return res.status(404).json({
        success: false,
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Notification not found.',
      });
    }

    if (String(notification.user) !== userId) {
      return res.status(403).json({
        success: false,
        code: 'UNAUTHORIZED_NOTIFICATION_ACCESS',
        message: 'Unauthorized access to delete notification.',
      });
    }

    await Notification.deleteOne({ _id: id, user: userId });
    const unreadCount = await Notification.countDocuments({ user: userId, isRead: false });

    emitNotificationRealtimeEvent(userId, {
      type: 'notification:deleted',
      notificationId: id,
      unreadCount,
    });

    return res.json({
      success: true,
      message: 'Notification deleted.',
      unreadCount,
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to delete notification.',
    });
  }
});

export default router;
