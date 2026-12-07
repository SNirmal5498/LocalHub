import crypto from 'node:crypto';
import {
  Business,
  MessagingDeliveryLog,
  Order,
  PlatformSetting,
  User,
} from '../db/db.js';
import { formatCurrency } from '../utils/currency.js';
import {
  hashPhoneForLog,
  maskPhoneForLog,
  normalizeAndValidateE164Phone,
} from './messaging/phoneUtils.js';
import {
  isSmsProviderConfigured,
  sendSmsViaAdapter,
} from './messaging/sms.adapter.js';
import {
  ApprovedWhatsappTemplateKey,
  isWhatsappProviderConfigured,
  resolveApprovedWhatsappTemplateName,
  sendWhatsappTemplateViaAdapter,
} from './messaging/whatsapp.adapter.js';
import { MessagingDeliveryStatus } from '../models/MessagingDeliveryLog.js';

export type MessagingRecipientRole = 'customer' | 'merchant' | 'superadmin' | 'admin';

const RATE_WINDOW_MS = 60 * 1000;
const MAX_MESSAGES_PER_RECIPIENT_PER_MIN = 12;
const recipientRateBuckets = new Map<string, number[]>();

export function clearMessagingRateLimitsForTesting() {
  recipientRateBuckets.clear();
}

function checkRecipientRateLimit(channel: 'sms' | 'whatsapp', recipientId: string): boolean {
  const key = `${channel}:${recipientId}`;
  const now = Date.now();
  const recent = (recipientRateBuckets.get(key) || []).filter(ts => now - ts < RATE_WINDOW_MS);
  if (recent.length >= MAX_MESSAGES_PER_RECIPIENT_PER_MIN) {
    recipientRateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  recipientRateBuckets.set(key, recent);
  return true;
}

function getSafeFirstName(fullName?: string): string {
  const clean = typeof fullName === 'string' ? fullName.trim() : '';
  if (!clean) return 'Customer';
  return clean.split(/\s+/)[0].slice(0, 35) || 'Customer';
}

async function resolveBrandAndChannelSetting(channel: 'sms' | 'whatsapp'): Promise<{
  platformName: string;
  platformChannelEnabled: boolean;
}> {
  try {
    const setting: any = await PlatformSetting.findOne({ key: 'global' })
      .select('generalConfig.platformName notificationConfig')
      .lean();
    const platformName =
      (typeof setting?.generalConfig?.platformName === 'string' &&
        setting.generalConfig.platformName.trim()) ||
      'LocalHub';

    const flag =
      channel === 'sms'
        ? setting?.notificationConfig?.smsEnabled
        : setting?.notificationConfig?.whatsappEnabled;

    return {
      platformName,
      platformChannelEnabled: Boolean(flag === true),
    };
  } catch {
    return {
      platformName: 'LocalHub',
      platformChannelEnabled: false,
    };
  }
}

async function verifyRecipientAuthorizationAndConsent(params: {
  channel: 'sms' | 'whatsapp';
  recipientUserId: string;
  recipientRole: MessagingRecipientRole;
  orderId?: string;
  businessId?: string;
}): Promise<{
  authorized: boolean;
  consented: boolean;
  phone: string;
  recipientName: string;
  skipReason?: string;
}> {
  const user: any = await User.findById(String(params.recipientUserId))
    .select('name phone role status notificationPreferences')
    .lean()
    .catch(() => null);

  if (!user || (user.status && user.status !== 'active')) {
    return {
      authorized: false,
      consented: false,
      phone: '',
      recipientName: '',
      skipReason: 'Recipient account missing or inactive.',
    };
  }

  let businessDoc: any = null;
  if (params.businessId) {
    businessDoc = await Business.findById(String(params.businessId))
      .select('owner name phone messagingPreferences isDeleted')
      .lean()
      .catch(() => null);
  }

  if (params.orderId) {
    const orderDoc: any = await Order.findById(String(params.orderId))
      .select('customer business')
      .lean()
      .catch(() => null);
    if (!orderDoc) {
      return {
        authorized: false,
        consented: false,
        phone: '',
        recipientName: user.name || '',
        skipReason: 'Order not found for authorization check.',
      };
    }
    if (params.recipientRole === 'customer' && String(orderDoc.customer) !== String(user._id)) {
      return {
        authorized: false,
        consented: false,
        phone: '',
        recipientName: user.name || '',
        skipReason: 'Customer ownership mismatch.',
      };
    }
    if (params.recipientRole === 'merchant') {
      const biz =
        businessDoc ||
        (await Business.findById(String(orderDoc.business))
          .select('owner name phone messagingPreferences')
          .lean()
          .catch(() => null));
      if (!biz || String(biz.owner) !== String(user._id)) {
        return {
          authorized: false,
          consented: false,
          phone: '',
          recipientName: user.name || '',
          skipReason: 'Merchant business ownership mismatch.',
        };
      }
      businessDoc = biz;
    }
  } else if (params.recipientRole === 'merchant' && businessDoc && String(businessDoc.owner) !== String(user._id)) {
    return {
      authorized: false,
      consented: false,
      phone: '',
      recipientName: user.name || '',
      skipReason: 'Merchant ownership mismatch.',
    };
  }

  if (params.recipientRole === 'superadmin' && user.role !== 'superadmin') {
    return {
      authorized: false,
      consented: false,
      phone: '',
      recipientName: user.name || '',
      skipReason: 'SuperAdmin role required.',
    };
  }

  const userPrefs = user.notificationPreferences || {};
  const bizPrefs = businessDoc?.messagingPreferences || {};

  let consented = false;
  if (params.recipientRole === 'merchant' && businessDoc) {
    if (params.channel === 'sms') {
      consented =
        (bizPrefs.smsOrderAlertsEnabled === true && Boolean(bizPrefs.consentRecordedAt)) ||
        (userPrefs.smsTransactionalEnabled === true && Boolean(userPrefs.consentRecordedAt));
    } else {
      consented =
        (bizPrefs.whatsappOrderAlertsEnabled === true && Boolean(bizPrefs.consentRecordedAt)) ||
        (userPrefs.whatsappTransactionalEnabled === true && Boolean(userPrefs.consentRecordedAt));
    }
  } else {
    consented =
      params.channel === 'sms'
        ? userPrefs.smsTransactionalEnabled === true && Boolean(userPrefs.consentRecordedAt)
        : userPrefs.whatsappTransactionalEnabled === true && Boolean(userPrefs.consentRecordedAt);
  }

  const rawPhone =
    params.recipientRole === 'merchant' && businessDoc
      ? String(bizPrefs.preferredPhone || user.phone || businessDoc.phone || '').trim()
      : String(user.phone || '').trim();

  return {
    authorized: true,
    consented,
    phone: rawPhone,
    recipientName: String(user.name || '').trim(),
  };
}

export interface ChannelDispatchOutcome {
  sent: boolean;
  queued?: boolean;
  configured: boolean;
  duplicate?: boolean;
  optedOut?: boolean;
  suppressed?: boolean;
  status: MessagingDeliveryStatus;
  attempts: number;
  provider?: string;
  providerMessageId?: string;
  error?: string;
}

async function executeChannelDispatch(params: {
  channel: 'sms' | 'whatsapp';
  eventKey?: string;
  notificationType: string;
  recipientUserId: string;
  recipientRole: MessagingRecipientRole;
  orderId?: string;
  businessId?: string;
  smsMessage?: (ctx: { platformName: string; recipientName: string }) => string;
  whatsappTemplate?: {
    templateKey: ApprovedWhatsappTemplateKey;
    buildParams: (ctx: { platformName: string; recipientName: string }) => string[];
  };
}): Promise<ChannelDispatchOutcome> {
  const cleanEventKey = params.eventKey ? String(params.eventKey).trim().slice(0, 220) : undefined;
  let claimedLogId: string | null = null;

  try {
    const { platformName, platformChannelEnabled } = await resolveBrandAndChannelSetting(
      params.channel
    );
    const providerConfigured =
      params.channel === 'sms' ? isSmsProviderConfigured() : isWhatsappProviderConfigured();

    if (!platformChannelEnabled && !providerConfigured) {
      return {
        sent: false,
        configured: false,
        suppressed: true,
        status: 'unconfigured_preview',
        attempts: 0,
        error: `${params.channel.toUpperCase()} channel disabled and provider unconfigured.`,
      };
    }
    if (!platformChannelEnabled) {
      return {
        sent: false,
        configured: providerConfigured,
        suppressed: true,
        status: 'opted_out',
        attempts: 0,
        error: `${params.channel.toUpperCase()} channel disabled by platform settings.`,
      };
    }

    const authCheck = await verifyRecipientAuthorizationAndConsent({
      channel: params.channel,
      recipientUserId: params.recipientUserId,
      recipientRole: params.recipientRole,
      orderId: params.orderId,
      businessId: params.businessId,
    });

    if (!authCheck.authorized) {
      return {
        sent: false,
        configured: providerConfigured,
        status: 'failed',
        attempts: 0,
        error: authCheck.skipReason || 'Unauthorized messaging recipient.',
      };
    }

    if (!authCheck.consented) {
      return {
        sent: false,
        configured: providerConfigured,
        optedOut: true,
        status: 'opted_out',
        attempts: 0,
        error: 'Recipient has not opted into this messaging channel.',
      };
    }

    const checkedPhone = normalizeAndValidateE164Phone(authCheck.phone);
    if (!checkedPhone.valid) {
      await MessagingDeliveryLog.create({
        channel: params.channel,
        notificationType: params.notificationType,
        recipient: String(params.recipientUserId),
        recipientRole: params.recipientRole,
        recipientPhoneMasked: maskPhoneForLog(authCheck.phone || ''),
        recipientPhoneHash: hashPhoneForLog(authCheck.phone || 'missing'),
        relatedOrder: params.orderId ? String(params.orderId) : '',
        relatedBusiness: params.businessId ? String(params.businessId) : '',
        provider: 'none',
        templateName:
          params.channel === 'whatsapp' && params.whatsappTemplate
            ? resolveApprovedWhatsappTemplateName(params.whatsappTemplate.templateKey) || ''
            : '',
        status: 'failed',
        attempts: 1,
        isPermanentFailure: true,
        errorCode: 'INVALID_PHONE_NUMBER',
        errorMessage: checkedPhone.error,
        statusHistory: [{ status: 'failed', timestamp: new Date(), source: 'validation' }],
      }).catch(() => {});

      return {
        sent: false,
        configured: providerConfigured,
        status: 'failed',
        attempts: 1,
        error: checkedPhone.error,
      };
    }

    const e164Phone = checkedPhone.e164;
    const maskedPhone = maskPhoneForLog(e164Phone);
    const hashedPhone = hashPhoneForLog(e164Phone);
    const tplName =
      params.channel === 'whatsapp' && params.whatsappTemplate
        ? resolveApprovedWhatsappTemplateName(params.whatsappTemplate.templateKey) || ''
        : '';

    if (!providerConfigured) {
      await MessagingDeliveryLog.create({
        channel: params.channel,
        notificationType: params.notificationType,
        recipient: String(params.recipientUserId),
        recipientRole: params.recipientRole,
        recipientPhoneMasked: maskedPhone,
        recipientPhoneHash: hashedPhone,
        relatedOrder: params.orderId ? String(params.orderId) : '',
        relatedBusiness: params.businessId ? String(params.businessId) : '',
        provider: 'none',
        templateName: tplName,
        status: 'unconfigured_preview',
        attempts: 1,
        isPermanentFailure: false,
        errorCode: `${params.channel.toUpperCase()}_NOT_CONFIGURED`,
        errorMessage: 'Provider credentials not configured in environment.',
        statusHistory: [
          { status: 'unconfigured_preview', timestamp: new Date(), source: 'dispatcher' },
        ],
      }).catch(() => {});

      if (process.env.NODE_ENV !== 'production') {
        console.info(
          `[${params.channel.toUpperCase()} Dev Preview] Provider unconfigured; skipped send to ${maskedPhone} (type=${params.notificationType}).`
        );
      }

      return {
        sent: false,
        configured: false,
        status: 'unconfigured_preview',
        attempts: 1,
        error: 'Provider credentials not configured.',
      };
    }

    if (!checkRecipientRateLimit(params.channel, String(params.recipientUserId))) {
      await MessagingDeliveryLog.create({
        channel: params.channel,
        notificationType: params.notificationType,
        recipient: String(params.recipientUserId),
        recipientRole: params.recipientRole,
        recipientPhoneMasked: maskedPhone,
        recipientPhoneHash: hashedPhone,
        relatedOrder: params.orderId ? String(params.orderId) : '',
        relatedBusiness: params.businessId ? String(params.businessId) : '',
        provider: 'none',
        templateName: tplName,
        status: 'failed',
        attempts: 1,
        isPermanentFailure: false,
        errorCode: 'RATE_LIMITED',
        errorMessage: 'Per-recipient rate limit exceeded cleanly.',
        statusHistory: [{ status: 'failed', timestamp: new Date(), source: 'rate_limiter' }],
      }).catch(() => {});

      return {
        sent: false,
        configured: true,
        status: 'failed',
        attempts: 1,
        error: 'Rate limit exceeded.',
      };
    }

    if (cleanEventKey) {
      const alreadyDone = await MessagingDeliveryLog.findOne({
        eventKey: cleanEventKey,
        status: { $in: ['queued', 'sent', 'delivered'] },
      })
        .select('_id status providerMessageId')
        .lean()
        .catch(() => null);

      if (alreadyDone) {
        return {
          sent: alreadyDone.status === 'sent' || alreadyDone.status === 'delivered',
          queued: alreadyDone.status === 'queued',
          configured: true,
          duplicate: true,
          status: alreadyDone.status as MessagingDeliveryStatus,
          attempts: 0,
          providerMessageId: alreadyDone.providerMessageId || undefined,
        };
      }

      try {
        const claim = await MessagingDeliveryLog.create({
          eventKey: cleanEventKey,
          channel: params.channel,
          notificationType: params.notificationType,
          recipient: String(params.recipientUserId),
          recipientRole: params.recipientRole,
          recipientPhoneMasked: maskedPhone,
          recipientPhoneHash: hashedPhone,
          relatedOrder: params.orderId ? String(params.orderId) : '',
          relatedBusiness: params.businessId ? String(params.businessId) : '',
          provider: params.channel === 'sms' ? 'twilio' : 'meta_cloud',
          templateName: tplName,
          status: 'queued',
          attempts: 1,
          isPermanentFailure: false,
          statusHistory: [{ status: 'queued', timestamp: new Date(), source: 'claim' }],
        });
        claimedLogId = String(claim._id);
      } catch (err: any) {
        if (err?.code === 11000) {
          return {
            sent: false,
            configured: true,
            duplicate: true,
            status: 'queued',
            attempts: 0,
          };
        }
      }
    }

    const sendOnce = async () => {
      if (params.channel === 'sms') {
        const text = params.smsMessage!({
          platformName,
          recipientName: authCheck.recipientName || 'Customer',
        });
        return sendSmsViaAdapter({
          to: e164Phone,
          message: text,
          notificationType: params.notificationType,
          eventKey: cleanEventKey,
        });
      }
      const waParams = params.whatsappTemplate!.buildParams({
        platformName,
        recipientName: authCheck.recipientName || 'Customer',
      });
      return sendWhatsappTemplateViaAdapter({
        to: e164Phone,
        templateKey: params.whatsappTemplate!.templateKey,
        templateParams: waParams,
        notificationType: params.notificationType,
        eventKey: cleanEventKey,
      });
    };

    let attempts = 1;
    let res = await sendOnce();
    if (!res.accepted && res.configured && !res.isPermanentFailure) {
      attempts = 2;
      const waitMs =
        process.env.NODE_ENV === 'test'
          ? 10
          : Math.min(res.retryAfterMs || 250, 1000);
      await new Promise(resolve => setTimeout(resolve, waitMs));
      res = await sendOnce();
    }

    const finalStatus: MessagingDeliveryStatus = res.accepted ? res.status : 'failed';
    const historyEntry = {
      status: finalStatus,
      timestamp: new Date(),
      source: res.provider || 'adapter',
    };

    if (claimedLogId) {
      const updateOp: Record<string, any> = {
        $set: {
          provider: res.provider || 'none',
          providerMessageId: res.providerMessageId || '',
          status: finalStatus,
          attempts,
          isPermanentFailure: Boolean(!res.accepted && res.isPermanentFailure),
          errorCode: res.accepted ? '' : String(res.errorCode || ''),
          errorMessage: res.accepted ? '' : String(res.errorMessage || '').slice(0, 300),
        },
        $push: { statusHistory: historyEntry },
      };
      if (!res.accepted) {
        updateOp.$unset = { eventKey: 1 };
      }
      await MessagingDeliveryLog.updateOne({ _id: claimedLogId }, updateOp).catch(() => {});
    } else {
      await MessagingDeliveryLog.create({
        channel: params.channel,
        notificationType: params.notificationType,
        recipient: String(params.recipientUserId),
        recipientRole: params.recipientRole,
        recipientPhoneMasked: maskedPhone,
        recipientPhoneHash: hashedPhone,
        relatedOrder: params.orderId ? String(params.orderId) : '',
        relatedBusiness: params.businessId ? String(params.businessId) : '',
        provider: res.provider || 'none',
        providerMessageId: res.providerMessageId || '',
        templateName: tplName,
        status: finalStatus,
        attempts,
        isPermanentFailure: Boolean(!res.accepted && res.isPermanentFailure),
        errorCode: res.accepted ? '' : String(res.errorCode || ''),
        errorMessage: res.accepted ? '' : String(res.errorMessage || '').slice(0, 300),
        statusHistory: [historyEntry],
      }).catch(() => {});
    }

    return {
      sent: res.accepted && finalStatus === 'sent',
      queued: res.accepted && finalStatus === 'queued',
      configured: res.configured,
      status: finalStatus,
      attempts,
      provider: res.provider,
      providerMessageId: res.providerMessageId,
      error: res.accepted ? undefined : res.errorMessage,
    };
  } catch (err: any) {
    console.warn(`[${params.channel.toUpperCase()} Messaging Warning]:`, err?.message || err);
    return {
      sent: false,
      configured:
        params.channel === 'sms' ? isSmsProviderConfigured() : isWhatsappProviderConfigured(),
      status: 'failed',
      attempts: 1,
      error: err?.message || 'Messaging dispatch failed cleanly.',
    };
  }
}

export async function dispatchDualChannelTransactionalMessages(params: {
  eventKeyBase: string;
  notificationType: string;
  recipientUserId: string;
  recipientRole: MessagingRecipientRole;
  orderId?: string;
  businessId?: string;
  smsMessage: (ctx: { platformName: string; recipientName: string }) => string;
  whatsappTemplate: {
    templateKey: ApprovedWhatsappTemplateKey;
    buildParams: (ctx: { platformName: string; recipientName: string }) => string[];
  };
}) {
  return Promise.allSettled([
    executeChannelDispatch({
      channel: 'sms',
      eventKey: `sms:${params.eventKeyBase}`,
      notificationType: params.notificationType,
      recipientUserId: params.recipientUserId,
      recipientRole: params.recipientRole,
      orderId: params.orderId,
      businessId: params.businessId,
      smsMessage: params.smsMessage,
    }),
    executeChannelDispatch({
      channel: 'whatsapp',
      eventKey: `wa:${params.eventKeyBase}`,
      notificationType: params.notificationType,
      recipientUserId: params.recipientUserId,
      recipientRole: params.recipientRole,
      orderId: params.orderId,
      businessId: params.businessId,
      whatsappTemplate: params.whatsappTemplate,
    }),
  ]);
}

export async function dispatchOrderPlacedMessaging(params: {
  order: any;
  businessOwnerId?: string;
  businessName: string;
}) {
  const { order, businessOwnerId, businessName } = params;
  if (!order) return;
  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const totalFormatted = formatCurrency(Number(order.totalAmount || 0));
  const deliveryMode = order.deliveryType === 'pickup' ? 'Pickup' : 'Delivery';
  const businessId = order.business ? String(order.business) : '';

  const jobs: Promise<any>[] = [];

  if (order.customer) {
    jobs.push(
      dispatchDualChannelTransactionalMessages({
        eventKeyBase: `order_placed:cust:${orderId}`,
        notificationType: 'order_confirmation',
        recipientUserId: String(order.customer),
        recipientRole: 'customer',
        orderId,
        businessId,
        smsMessage: ({ platformName }) =>
          `${platformName}: Order #${orderNumber} (${totalFormatted}) placed with ${businessName}. Track updates in your LocalHub orders.`,
        whatsappTemplate: {
          templateKey: 'order_confirmation',
          buildParams: ({ recipientName }) => [
            recipientName || getSafeFirstName(order.customerName),
            orderNumber,
            businessName,
            totalFormatted,
          ],
        },
      })
    );
  }

  if (businessOwnerId) {
    jobs.push(
      dispatchDualChannelTransactionalMessages({
        eventKeyBase: `order_placed:merch:${orderId}`,
        notificationType: 'merchant_new_order',
        recipientUserId: String(businessOwnerId),
        recipientRole: 'merchant',
        orderId,
        businessId,
        smsMessage: ({ platformName }) =>
          `${platformName} Alert: New ${deliveryMode} order #${orderNumber} (${totalFormatted}) received for ${businessName}.`,
        whatsappTemplate: {
          templateKey: 'merchant_new_order',
          buildParams: ({ recipientName }) => [
            recipientName || businessName,
            orderNumber,
            totalFormatted,
            deliveryMode,
          ],
        },
      })
    );
  }

  await Promise.allSettled(jobs);
}

export async function dispatchOrderStatusMessaging(params: {
  order: any;
  businessName: string;
  targetStatus: string;
  statusSequence: number | string;
}) {
  const { order, businessName, targetStatus, statusSequence } = params;
  if (!order?.customer) return;

  // Send SMS/WhatsApp only for meaningful customer fulfillment milestones (avoid Preparing noise on SMS/WA)
  const importantStatuses = new Set([
    'Accepted',
    'Rejected',
    'Ready',
    'Out for Delivery',
    'Delivered',
    'Completed',
    'Cancelled',
  ]);
  if (!importantStatuses.has(targetStatus)) return;

  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const statusLabel =
    targetStatus === 'Ready' && order.deliveryType === 'pickup'
      ? 'Ready for Pickup'
      : targetStatus === 'Ready' && order.deliveryType === 'delivery'
        ? 'Ready for Dispatch'
        : targetStatus;

  const isCancelOrReject = targetStatus === 'Cancelled' || targetStatus === 'Rejected';

  await dispatchDualChannelTransactionalMessages({
    eventKeyBase: `order_status:cust:${orderId}:${targetStatus}:seq_${statusSequence}`,
    notificationType: isCancelOrReject ? 'order_cancelled' : 'order_status',
    recipientUserId: String(order.customer),
    recipientRole: 'customer',
    orderId,
    businessId: order.business ? String(order.business) : '',
    smsMessage: ({ platformName }) =>
      `${platformName}: Your order #${orderNumber} from ${businessName} is now ${statusLabel}.`,
    whatsappTemplate: isCancelOrReject
      ? {
          templateKey: 'order_cancellation',
          buildParams: ({ recipientName }) => [
            recipientName || getSafeFirstName(order.customerName),
            orderNumber,
            `${businessName} (${statusLabel})`,
          ],
        }
      : {
          templateKey: 'order_status',
          buildParams: ({ recipientName }) => [
            recipientName || getSafeFirstName(order.customerName),
            orderNumber,
            businessName,
            statusLabel,
          ],
        },
  });
}

export async function dispatchCancellationMessaging(params: {
  order: any;
  businessOwnerId?: string;
  businessName: string;
  kind: 'cancelled' | 'cancel_request' | 'cancel_reviewed';
  approved?: boolean;
  reason?: string;
  sequence: number | string;
}) {
  const { order, businessOwnerId, businessName, kind, approved, reason, sequence } = params;
  if (!order) return;
  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const businessId = order.business ? String(order.business) : '';

  const jobs: Promise<any>[] = [];

  if (kind === 'cancelled') {
    if (order.customer) {
      jobs.push(
        dispatchDualChannelTransactionalMessages({
          eventKeyBase: `order_cancelled:cust:${orderId}:seq_${sequence}`,
          notificationType: 'order_cancelled',
          recipientUserId: String(order.customer),
          recipientRole: 'customer',
          orderId,
          businessId,
          smsMessage: ({ platformName }) =>
            `${platformName}: Cancellation confirmed for order #${orderNumber} with ${businessName}.`,
          whatsappTemplate: {
            templateKey: 'order_cancellation',
            buildParams: ({ recipientName }) => [
              recipientName || getSafeFirstName(order.customerName),
              orderNumber,
              `Cancelled (${businessName})`,
            ],
          },
        })
      );
    }
    if (businessOwnerId) {
      jobs.push(
        dispatchDualChannelTransactionalMessages({
          eventKeyBase: `order_cancelled:merch:${orderId}:seq_${sequence}`,
          notificationType: 'order_cancelled',
          recipientUserId: String(businessOwnerId),
          recipientRole: 'merchant',
          orderId,
          businessId,
          smsMessage: ({ platformName }) =>
            `${platformName}: Order #${orderNumber} for ${businessName} was cancelled by customer.`,
          whatsappTemplate: {
            templateKey: 'order_cancellation',
            buildParams: ({ recipientName }) => [
              recipientName || businessName,
              orderNumber,
              'Cancelled by customer',
            ],
          },
        })
      );
    }
  } else if (kind === 'cancel_request' && businessOwnerId) {
    jobs.push(
      dispatchDualChannelTransactionalMessages({
        eventKeyBase: `cancel_req:merch:${orderId}:seq_${sequence}`,
        notificationType: 'merchant_cancellation_request',
        recipientUserId: String(businessOwnerId),
        recipientRole: 'merchant',
        orderId,
        businessId,
        smsMessage: ({ platformName }) =>
          `${platformName}: Customer requested cancellation on order #${orderNumber} (${businessName}). Please review in Merchant Portal.`,
        whatsappTemplate: {
          templateKey: 'merchant_cancellation_request',
          buildParams: ({ recipientName }) => [
            recipientName || businessName,
            orderNumber,
            reason || 'Customer requested cancellation',
          ],
        },
      })
    );
  } else if (kind === 'cancel_reviewed' && order.customer) {
    jobs.push(
      dispatchDualChannelTransactionalMessages({
        eventKeyBase: `cancel_review:cust:${orderId}:${approved ? 'approved' : 'declined'}:seq_${sequence}`,
        notificationType: 'order_cancelled',
        recipientUserId: String(order.customer),
        recipientRole: 'customer',
        orderId,
        businessId,
        smsMessage: ({ platformName }) =>
          approved
            ? `${platformName}: Cancellation approved for order #${orderNumber} (${businessName}).`
            : `${platformName}: Cancellation request for order #${orderNumber} (${businessName}) was declined.`,
        whatsappTemplate: {
          templateKey: 'order_cancellation',
          buildParams: ({ recipientName }) => [
            recipientName || getSafeFirstName(order.customerName),
            orderNumber,
            approved ? 'Cancellation approved' : 'Cancellation declined',
          ],
        },
      })
    );
  }

  await Promise.allSettled(jobs);
}

export async function dispatchPaymentMessaging(params: {
  order: any;
  businessOwnerId?: string;
  businessName: string;
  customerLabel: string;
  merchantLabel?: string;
  isTerminalEvent: boolean;
}) {
  const { order, businessOwnerId, businessName, customerLabel, merchantLabel, isTerminalEvent } =
    params;
  if (!order) return;

  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const amountFormatted = formatCurrency(Number(order.totalAmount || 0));
  const paymentStatus = String(order.paymentStatus || 'pending');
  const businessId = order.business ? String(order.business) : '';

  const suffix = isTerminalEvent
    ? `${paymentStatus}:${customerLabel.replace(/\W+/g, '_').slice(0, 30)}`
    : `attempt_${Date.now()}`;

  const jobs: Promise<any>[] = [];
  if (order.customer) {
    jobs.push(
      dispatchDualChannelTransactionalMessages({
        eventKeyBase: `pay:cust:${orderId}:${suffix}`,
        notificationType: 'payment_updated',
        recipientUserId: String(order.customer),
        recipientRole: 'customer',
        orderId,
        businessId,
        smsMessage: ({ platformName }) =>
          `${platformName}: ${customerLabel} for order #${orderNumber} (${amountFormatted}).`,
        whatsappTemplate: {
          templateKey: 'payment_update',
          buildParams: ({ recipientName }) => [
            recipientName || getSafeFirstName(order.customerName),
            orderNumber,
            paymentStatus,
            amountFormatted,
          ],
        },
      })
    );
  }

  if (businessOwnerId && merchantLabel) {
    jobs.push(
      dispatchDualChannelTransactionalMessages({
        eventKeyBase: `pay:merch:${orderId}:${suffix}`,
        notificationType: 'payment_updated',
        recipientUserId: String(businessOwnerId),
        recipientRole: 'merchant',
        orderId,
        businessId,
        smsMessage: ({ platformName }) =>
          `${platformName}: ${merchantLabel} on order #${orderNumber} (${amountFormatted}).`,
        whatsappTemplate: {
          templateKey: 'payment_update',
          buildParams: ({ recipientName }) => [
            recipientName || businessName,
            orderNumber,
            paymentStatus,
            amountFormatted,
          ],
        },
      })
    );
  }

  await Promise.allSettled(jobs);
}

export async function dispatchSuperAdminCriticalMessagingAlert(params: {
  superAdminUserId: string;
  orderId: string;
  orderNumber: string;
  businessId?: string;
  eventSubKey: string;
  title: string;
  summary: string;
}) {
  await dispatchDualChannelTransactionalMessages({
    eventKeyBase: `sa_alert:${params.orderId}:${params.superAdminUserId}:${params.eventSubKey}`,
    notificationType: 'platform_order_alert',
    recipientUserId: String(params.superAdminUserId),
    recipientRole: 'superadmin',
    orderId: params.orderId,
    businessId: params.businessId,
    smsMessage: ({ platformName }) =>
      `${platformName} SuperAdmin Alert: ${params.title} (Order #${params.orderNumber}).`,
    whatsappTemplate: {
      templateKey: 'platform_order_alert',
      buildParams: () => [
        params.orderNumber,
        params.title.slice(0, 60),
        params.summary.slice(0, 120),
      ],
    },
  });
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  const cleanExpected = expectedHex.trim().toLowerCase();
  const cleanActual = actualHex.trim().toLowerCase();
  if (!cleanExpected || cleanExpected.length !== cleanActual.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(cleanExpected, 'hex'), Buffer.from(cleanActual, 'hex'));
  } catch {
    return false;
  }
}

export function verifyWhatsappWebhookSignature(rawBody: string, signatureHeader: string): boolean {
  const secret =
    process.env.WHATSAPP_WEBHOOK_SECRET?.trim() ||
    process.env.WHATSAPP_APP_SECRET?.trim() ||
    '';
  if (!secret || !signatureHeader) return false;
  const providedHex = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice(7)
    : signatureHeader;
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');
  return timingSafeHexEqual(expectedHex, providedHex);
}

export function verifySmsWebhookSignature(rawBody: string, signatureHeader: string): boolean {
  const secret = process.env.SMS_WEBHOOK_SECRET?.trim() || '';
  if (!secret || !signatureHeader) return false;
  const providedHex = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice(7)
    : signatureHeader;
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');
  return timingSafeHexEqual(expectedHex, providedHex);
}

const VALID_PROVIDER_STATUS_MAP: Record<string, MessagingDeliveryStatus> = {
  queued: 'queued',
  accepted: 'queued',
  sent: 'sent',
  delivered: 'delivered',
  read: 'delivered',
  failed: 'failed',
  undelivered: 'undelivered',
};

export async function processWhatsappDeliveryWebhookPayload(payload: any): Promise<{
  updatedCount: number;
}> {
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  let updatedCount = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
      for (const st of statuses) {
        const msgId = typeof st?.id === 'string' ? st.id.trim() : '';
        const rawStatus = typeof st?.status === 'string' ? st.status.trim().toLowerCase() : '';
        const mappedStatus = VALID_PROVIDER_STATUS_MAP[rawStatus];
        if (!msgId || !mappedStatus) continue;

        const errObj = Array.isArray(st?.errors) ? st.errors[0] : null;
        const result = await MessagingDeliveryLog.updateOne(
          { providerMessageId: msgId, channel: 'whatsapp' },
          {
            $set: {
              status: mappedStatus,
              ...(errObj?.code ? { errorCode: String(errObj.code) } : {}),
              ...(errObj?.title ? { errorMessage: String(errObj.title).slice(0, 300) } : {}),
            },
            $push: {
              statusHistory: {
                status: mappedStatus,
                timestamp: new Date(),
                source: 'whatsapp_webhook',
              },
            },
          }
        );
        if (result.modifiedCount > 0) updatedCount += 1;
      }
    }
  }

  return { updatedCount };
}

export async function processSmsDeliveryWebhookPayload(payload: any): Promise<{
  updatedCount: number;
}> {
  const events = Array.isArray(payload?.events) ? payload.events : [payload];
  let updatedCount = 0;

  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    const msgId = String(ev.MessageSid || ev.messageId || ev.requestId || ev.id || '').trim();
    const rawStatus = String(ev.MessageStatus || ev.SmsStatus || ev.status || '')
      .trim()
      .toLowerCase();
    const mappedStatus = VALID_PROVIDER_STATUS_MAP[rawStatus];
    if (!msgId || !mappedStatus) continue;

    const result = await MessagingDeliveryLog.updateOne(
      { providerMessageId: msgId, channel: 'sms' },
      {
        $set: {
          status: mappedStatus,
          ...(ev.ErrorCode || ev.errorCode
            ? { errorCode: String(ev.ErrorCode || ev.errorCode).slice(0, 80) }
            : {}),
          ...(ev.ErrorMessage || ev.errorMessage
            ? { errorMessage: String(ev.ErrorMessage || ev.errorMessage).slice(0, 300) }
            : {}),
        },
        $push: {
          statusHistory: {
            status: mappedStatus,
            timestamp: new Date(),
            source: 'sms_webhook',
          },
        },
      }
    );
    if (result.modifiedCount > 0) updatedCount += 1;
  }

  return { updatedCount };
}
