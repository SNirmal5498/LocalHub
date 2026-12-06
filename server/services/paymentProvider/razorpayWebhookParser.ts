import crypto from 'node:crypto';
import { validateWebhookSignature } from 'razorpay/dist/utils/razorpay-utils.js';
import { PaymentWebhookNormalizedEvent } from './types.js';

export class WebhookPayloadParseError extends Error {
  code: string;
  retryable: boolean;
  statusCode: number;

  constructor(message: string, code = 'INVALID_WEBHOOK_PAYLOAD', statusCode = 400, retryable = false) {
    super(message);
    this.name = 'WebhookPayloadParseError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

/**
 * Verifies a Razorpay webhook HMAC-SHA256 signature using BOTH Razorpay's official
 * SDK verification utility AND constant-time crypto.timingSafeEqual on raw wire bytes.
 */
export function verifyRazorpayWebhookSignatureStrict(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
}): boolean {
  const { rawBody, signatureHeader, webhookSecret } = params;
  const cleanSig = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  const cleanSecret = typeof webhookSecret === 'string' ? webhookSecret.trim() : '';

  if (!rawBody || !cleanSig || !cleanSecret) {
    return false;
  }

  let sdkOk = false;
  try {
    sdkOk = Boolean(validateWebhookSignature(rawBody, cleanSig, cleanSecret));
  } catch {
    sdkOk = false;
  }

  const expectedHex = crypto
    .createHmac('sha256', cleanSecret)
    .update(rawBody, 'utf8')
    .digest('hex');

  const sigBuf = Buffer.from(cleanSig, 'utf8');
  const expBuf = Buffer.from(expectedHex, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  const timingSafeOk = crypto.timingSafeEqual(sigBuf, expBuf);

  return sdkOk && timingSafeOk;
}

function sanitizeGatewayReason(raw: unknown, fallback?: string): string | undefined {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return fallback;
  return s
    .replace(/rzp_(?:test|live)_[a-zA-Z0-9]+/gi, '[REDACTED_KEY]')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[REDACTED_NUMBER]')
    .slice(0, 300);
}

/**
 * Parses and validates official Razorpay webhook JSON event payloads into a normalized LocalHub event.
 * Unknown events are returned cleanly with unsupportedEvent=true rather than throwing 500.
 */
export function parseRazorpayWebhookPayload(
  payload: Record<string, any>,
  opts: {
    providerKey: string;
    headerEventId?: string;
    rawBodyFingerprint?: string;
  }
): PaymentWebhookNormalizedEvent {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new WebhookPayloadParseError('Webhook payload must be a valid JSON object.', 'MALFORMED_WEBHOOK_PAYLOAD');
  }

  const eventName = typeof payload.event === 'string' ? payload.event.trim().toLowerCase() : '';
  if (!eventName) {
    throw new WebhookPayloadParseError('Webhook payload missing required "event" field.', 'MISSING_WEBHOOK_EVENT');
  }

  if (!payload.payload || typeof payload.payload !== 'object' || Array.isArray(payload.payload)) {
    throw new WebhookPayloadParseError('Webhook payload missing required "payload" container.', 'MISSING_WEBHOOK_ENTITY');
  }

  const paymentEntity = payload.payload?.payment?.entity;
  const orderEntity = payload.payload?.order?.entity;
  const refundEntity = payload.payload?.refund?.entity;
  const transferEntity = payload.payload?.transfer?.entity;
  const payoutEntity = payload.payload?.payout?.entity;

  const primaryEntity =
    orderEntity || paymentEntity || refundEntity || transferEntity || payoutEntity || {};
  const explicitPayloadEventId =
    typeof payload.event_id === 'string' && payload.event_id.trim()
      ? payload.event_id.trim()
      : typeof payload.eventId === 'string' && payload.eventId.trim()
        ? payload.eventId.trim()
        : '';
  const headerId = typeof opts.headerEventId === 'string' ? opts.headerEventId.trim() : '';

  const fallbackEntityRef = String(
    paymentEntity?.id || orderEntity?.id || refundEntity?.id || transferEntity?.id || payoutEntity?.id || 'entity'
  );
  const fingerprintSlice = (opts.rawBodyFingerprint || '').slice(0, 16) || 'nofp';
  const eventId =
    headerId ||
    explicitPayloadEventId ||
    `${opts.providerKey}:${eventName}:${fallbackEntityRef}:${fingerprintSlice}`;

  const eventTimestamp = payload.created_at
    ? new Date(Number(payload.created_at) * 1000)
    : new Date();

  let normalizedStatus: PaymentWebhookNormalizedEvent['normalizedStatus'] = 'unsupported';
  let unsupportedEvent = false;

  if (eventName === 'payment.authorized') {
    if (!paymentEntity || typeof paymentEntity !== 'object') {
      throw new WebhookPayloadParseError(
        'payment.authorized webhook is missing payload.payment.entity.',
        'MISSING_PAYMENT_ENTITY'
      );
    }
    const pStatus = String(paymentEntity.status || '').toLowerCase();
    if (pStatus && !['authorized', 'created'].includes(pStatus)) {
      throw new WebhookPayloadParseError(
        `payment.authorized event contains unexpected payment status "${pStatus}".`,
        'INVALID_WEBHOOK_EVENT_STATE'
      );
    }
    normalizedStatus = 'authorized';
  } else if (eventName === 'payment.captured') {
    if (!paymentEntity || typeof paymentEntity !== 'object') {
      throw new WebhookPayloadParseError(
        'payment.captured webhook is missing payload.payment.entity.',
        'MISSING_PAYMENT_ENTITY'
      );
    }
    const pStatus = String(paymentEntity.status || '').toLowerCase();
    if ((pStatus && pStatus !== 'captured') || paymentEntity.captured === false) {
      throw new WebhookPayloadParseError(
        `payment.captured event requires captured payment state (got "${pStatus || 'uncaptured'}").`,
        'INVALID_WEBHOOK_EVENT_STATE'
      );
    }
    normalizedStatus = 'paid';
  } else if (eventName === 'order.paid') {
    if ((!orderEntity || typeof orderEntity !== 'object') && (!paymentEntity || typeof paymentEntity !== 'object')) {
      throw new WebhookPayloadParseError(
        'order.paid webhook must include order or payment entity.',
        'MISSING_ORDER_ENTITY'
      );
    }
    if (orderEntity && typeof orderEntity === 'object') {
      const oStatus = String(orderEntity.status || '').toLowerCase();
      if (oStatus && oStatus !== 'paid') {
        throw new WebhookPayloadParseError(
          `order.paid event requires order status "paid" (got "${oStatus}").`,
          'INVALID_WEBHOOK_EVENT_STATE'
        );
      }
      if (typeof orderEntity.amount_due === 'number' && orderEntity.amount_due > 0) {
        throw new WebhookPayloadParseError(
          'order.paid event still has unpaid balance (amount_due > 0).',
          'ORDER_PAID_AMOUNT_DUE_NONZERO'
        );
      }
      if (
        typeof orderEntity.amount_paid === 'number' &&
        typeof orderEntity.amount === 'number' &&
        orderEntity.amount_paid < orderEntity.amount
      ) {
        throw new WebhookPayloadParseError(
          'order.paid event amount_paid is less than order amount.',
          'ORDER_PAID_UNDERPAID'
        );
      }
    }
    if (orderEntity && paymentEntity) {
      if (
        paymentEntity.order_id &&
        orderEntity.id &&
        String(paymentEntity.order_id) !== String(orderEntity.id)
      ) {
        throw new WebhookPayloadParseError(
          'order.paid payment entity order_id does not match order entity id.',
          'ORDER_PAYMENT_ENTITY_MISMATCH'
        );
      }
      if (
        typeof paymentEntity.amount === 'number' &&
        typeof orderEntity.amount === 'number' &&
        Number(paymentEntity.amount) !== Number(orderEntity.amount)
      ) {
        throw new WebhookPayloadParseError(
          'order.paid payment amount does not match order amount.',
          'ORDER_PAYMENT_AMOUNT_MISMATCH'
        );
      }
      if (
        paymentEntity.currency &&
        orderEntity.currency &&
        String(paymentEntity.currency).toUpperCase() !== String(orderEntity.currency).toUpperCase()
      ) {
        throw new WebhookPayloadParseError(
          'order.paid payment currency does not match order currency.',
          'ORDER_PAYMENT_CURRENCY_MISMATCH'
        );
      }
      const pStatus = String(paymentEntity.status || '').toLowerCase();
      if ((pStatus && pStatus !== 'captured') || paymentEntity.captured === false) {
        throw new WebhookPayloadParseError(
          'order.paid payment entity is not captured.',
          'ORDER_PAID_PAYMENT_NOT_CAPTURED'
        );
      }
    }
    normalizedStatus = 'paid';
  } else if (eventName === 'payment.failed') {
    if (!paymentEntity || typeof paymentEntity !== 'object') {
      throw new WebhookPayloadParseError(
        'payment.failed webhook is missing payload.payment.entity.',
        'MISSING_PAYMENT_ENTITY'
      );
    }
    const pStatus = String(paymentEntity.status || '').toLowerCase();
    if (pStatus && ['captured', 'refunded'].includes(pStatus)) {
      throw new WebhookPayloadParseError(
        `payment.failed event contains contradictory payment status "${pStatus}".`,
        'INVALID_WEBHOOK_EVENT_STATE'
      );
    }
    normalizedStatus = 'failed';
  } else if (eventName === 'refund.created') {
    if (!refundEntity || typeof refundEntity !== 'object') {
      throw new WebhookPayloadParseError(
        `${eventName} webhook is missing payload.refund.entity.`,
        'MISSING_REFUND_ENTITY'
      );
    }
    const rStatus = String(refundEntity.status || '').toLowerCase();
    if (rStatus === 'processed') {
      normalizedStatus = 'refunded';
    } else if (rStatus === 'failed') {
      normalizedStatus = 'refund_failed';
    } else {
      normalizedStatus = 'refund_pending';
    }
  } else if (eventName === 'refund.speed_changed') {
    if (!refundEntity || typeof refundEntity !== 'object') {
      throw new WebhookPayloadParseError(
        'refund.speed_changed webhook is missing payload.refund.entity.',
        'MISSING_REFUND_ENTITY'
      );
    }
    normalizedStatus = 'refund_processing';
  } else if (eventName === 'refund.processed') {
    if (!refundEntity || typeof refundEntity !== 'object') {
      throw new WebhookPayloadParseError(
        'refund.processed webhook is missing payload.refund.entity.',
        'MISSING_REFUND_ENTITY'
      );
    }
    const rStatus = String(refundEntity.status || '').toLowerCase();
    if (rStatus && rStatus !== 'processed') {
      throw new WebhookPayloadParseError(
        `refund.processed event contains non-processed refund status "${rStatus}".`,
        'INVALID_WEBHOOK_EVENT_STATE'
      );
    }
    normalizedStatus = 'refunded';
  } else if (eventName === 'refund.failed') {
    if (!refundEntity || typeof refundEntity !== 'object') {
      throw new WebhookPayloadParseError(
        'refund.failed webhook is missing payload.refund.entity.',
        'MISSING_REFUND_ENTITY'
      );
    }
    normalizedStatus = 'refund_failed';
  } else if (
    ['transfer.processed', 'transfer.settled', 'payout.processed'].includes(eventName)
  ) {
    const entity = transferEntity || payoutEntity;
    if (!entity || typeof entity !== 'object') {
      throw new WebhookPayloadParseError(
        `${eventName} webhook is missing transfer/payout entity.`,
        'MISSING_TRANSFER_ENTITY'
      );
    }
    normalizedStatus = 'transfer_processed';
  } else if (['transfer.failed', 'payout.failed', 'payout.rejected'].includes(eventName)) {
    const entity = transferEntity || payoutEntity;
    if (!entity || typeof entity !== 'object') {
      throw new WebhookPayloadParseError(
        `${eventName} webhook is missing transfer/payout entity.`,
        'MISSING_TRANSFER_ENTITY'
      );
    }
    normalizedStatus = 'transfer_failed';
  } else if (['transfer.reversed', 'payout.reversed'].includes(eventName)) {
    const entity = transferEntity || payoutEntity;
    if (!entity || typeof entity !== 'object') {
      throw new WebhookPayloadParseError(
        `${eventName} webhook is missing transfer/payout entity.`,
        'MISSING_TRANSFER_ENTITY'
      );
    }
    normalizedStatus = 'transfer_reversed';
  } else if (['payout.queued', 'payout.initiated', 'transfer.pending'].includes(eventName)) {
    const entity = transferEntity || payoutEntity;
    if (!entity || typeof entity !== 'object') {
      throw new WebhookPayloadParseError(
        `${eventName} webhook is missing transfer/payout entity.`,
        'MISSING_TRANSFER_ENTITY'
      );
    }
    normalizedStatus = 'transfer_processing';
  } else {
    normalizedStatus = 'unsupported';
    unsupportedEvent = true;
  }

  const rawAmount =
    orderEntity?.amount !== undefined
      ? orderEntity.amount
      : paymentEntity?.amount !== undefined
        ? paymentEntity.amount
        : refundEntity?.amount !== undefined
          ? refundEntity.amount
          : transferEntity?.amount !== undefined
            ? transferEntity.amount
            : payoutEntity?.amount;
  const amountPaise =
    typeof rawAmount === 'number' && Number.isFinite(rawAmount) ? Math.round(rawAmount) : null;

  const rawCurrency =
    orderEntity?.currency ||
    paymentEntity?.currency ||
    refundEntity?.currency ||
    transferEntity?.currency ||
    payoutEntity?.currency ||
    '';

  return {
    eventId,
    headerEventId: headerId || undefined,
    providerKey: opts.providerKey,
    rawEventName: eventName,
    unsupportedEvent,
    isStructuredRazorpayEvent: true,
    providerOrderId: orderEntity?.id
      ? String(orderEntity.id)
      : paymentEntity?.order_id
        ? String(paymentEntity.order_id)
        : undefined,
    providerPaymentId: paymentEntity?.id
      ? String(paymentEntity.id)
      : refundEntity?.payment_id
        ? String(refundEntity.payment_id)
        : undefined,
    providerRefundId: refundEntity?.id ? String(refundEntity.id) : undefined,
    providerTransferId: transferEntity?.id
      ? String(transferEntity.id)
      : payoutEntity?.id
        ? String(payoutEntity.id)
        : undefined,
    linkedAccountId: transferEntity?.recipient
      ? String(transferEntity.recipient)
      : payoutEntity?.fund_account_id
        ? String(payoutEntity.fund_account_id)
        : undefined,
    settlementId:
      transferEntity?.notes?.settlementId ||
      payoutEntity?.notes?.settlementId ||
      payoutEntity?.reference_id
        ? String(
            transferEntity?.notes?.settlementId ||
              payoutEntity?.notes?.settlementId ||
              payoutEntity?.reference_id
          )
        : undefined,
    internalOrderId:
      orderEntity?.notes?.internalOrderId ||
      paymentEntity?.notes?.internalOrderId ||
      refundEntity?.notes?.internalOrderId
        ? String(
            orderEntity?.notes?.internalOrderId ||
              paymentEntity?.notes?.internalOrderId ||
              refundEntity?.notes?.internalOrderId
          )
        : undefined,
    receiptReference:
      orderEntity?.receipt ||
      paymentEntity?.receipt ||
      refundEntity?.receipt ||
      transferEntity?.notes?.settlementNumber ||
      payoutEntity?.notes?.settlementNumber
        ? String(
            orderEntity?.receipt ||
              paymentEntity?.receipt ||
              refundEntity?.receipt ||
              transferEntity?.notes?.settlementNumber ||
              payoutEntity?.notes?.settlementNumber
          )
        : undefined,
    normalizedStatus,
    amountPaise,
    currency: rawCurrency ? String(rawCurrency).trim().toUpperCase() : undefined,
    method: paymentEntity?.method ? String(paymentEntity.method).trim().slice(0, 40) : undefined,
    eventTimestamp: Number.isNaN(eventTimestamp.getTime()) ? new Date() : eventTimestamp,
    failureReason: sanitizeGatewayReason(
      paymentEntity?.error_description ||
        paymentEntity?.error_reason ||
        paymentEntity?.error_code ||
        refundEntity?.error_description ||
        refundEntity?.error_reason ||
        refundEntity?.error_code ||
        primaryEntity?.error_description
    ),
    entityStatus: paymentEntity?.status ? String(paymentEntity.status).toLowerCase() : undefined,
    refundEntityStatus: refundEntity?.status ? String(refundEntity.status).toLowerCase() : undefined,
    orderEntityStatus: orderEntity?.status ? String(orderEntity.status).toLowerCase() : undefined,
    orderEntityId: orderEntity?.id ? String(orderEntity.id) : undefined,
    paymentEntityOrderId: paymentEntity?.order_id ? String(paymentEntity.order_id) : undefined,
    orderEntityAmountPaise:
      typeof orderEntity?.amount === 'number' ? Math.round(orderEntity.amount) : null,
    orderEntityAmountPaidPaise:
      typeof orderEntity?.amount_paid === 'number' ? Math.round(orderEntity.amount_paid) : null,
    orderEntityAmountDuePaise:
      typeof orderEntity?.amount_due === 'number' ? Math.round(orderEntity.amount_due) : null,
    orderEntityCurrency: orderEntity?.currency
      ? String(orderEntity.currency).trim().toUpperCase()
      : undefined,
  };
}
