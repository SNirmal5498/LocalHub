import crypto from 'node:crypto';
import { PaymentAttemptStatus } from '../../../models/Order.js';
import { parseRazorpayWebhookPayload } from '../razorpayWebhookParser.js';
import {
  CreatePaymentOrderInput,
  InitiateProviderRefundInput,
  InitiateSettlementTransferInput,
  PaymentProviderAdapter,
  PaymentProviderConfigStatus,
  PaymentWebhookNormalizedEvent,
  PayoutProviderAdapter,
  ProviderPaymentDetails,
  ProviderPaymentOrderResult,
  ProviderRefundResult,
  SettlementTransferResult,
  VerifyPaymentSignatureInput,
} from '../types.js';

/**
 * Deterministic mock/test payment gateway adapter.
 * Activated ONLY when PAYMENT_GATEWAY_MODE="mock". Never pretends to charge real cards.
 * Enforces genuine HMAC-SHA256 signature verification just like live gateways.
 */
export class MockPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly providerKey = 'mock_pay';
  readonly providerLabel = 'LocalHub Test Payment Gateway (Sandbox)';
  readonly isMockAdapter = true;

  private readonly signingSecret: string;
  private readonly webhookSecret: string;
  private readonly publicKeyId: string;

  private readonly orders = new Map<
    string,
    {
      providerOrderId: string;
      receiptReference: string;
      amountPaise: number;
      currency: 'INR';
      status: PaymentAttemptStatus;
      expiresAt: Date;
    }
  >();

  private readonly payments = new Map<string, ProviderPaymentDetails>();
  private readonly refunds = new Map<string, ProviderRefundResult>();
  private readonly refundsByKey = new Map<string, string>();
  private readonly simulatedRefundPlans = new Map<
    string,
    { status: 'pending' | 'processed' | 'failed'; failureReason?: string }
  >();

  constructor(options?: {
    signingSecret?: string;
    webhookSecret?: string;
    publicKeyId?: string;
  }) {
    this.signingSecret =
      options?.signingSecret ||
      process.env.PAYMENT_GATEWAY_SECRET?.trim() ||
      process.env.PAYMENT_WEBHOOK_SECRET?.trim() ||
      'localhub-mock-gateway-secret-do-not-use-in-prod';
    this.webhookSecret =
      options?.webhookSecret ||
      process.env.PAYMENT_WEBHOOK_SECRET?.trim() ||
      this.signingSecret;
    this.publicKeyId =
      options?.publicKeyId ||
      process.env.PAYMENT_GATEWAY_KEY?.trim() ||
      'pk_test_mock_localhub';
  }

  getConfigStatus(): PaymentProviderConfigStatus {
    return {
      configured: true,
      mode: 'mock',
      environment: 'sandbox',
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: true,
      missingEnvVars: [],
      message: 'Mock test payment gateway adapter active in sandbox mode.',
    };
  }

  signCheckoutResponse(providerOrderId: string, providerPaymentId: string): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${providerOrderId}|${providerPaymentId}`)
      .digest('hex');
  }

  registerSimulatedPaymentOutcome(params: {
    providerOrderId: string;
    providerPaymentId?: string;
    amountPaise: number;
    currency?: string;
    status: PaymentAttemptStatus;
    method?: string;
    failureReason?: string;
  }): {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
    details: ProviderPaymentDetails;
  } {
    const paymentId =
      params.providerPaymentId ||
      `pay_mock_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const details: ProviderPaymentDetails = {
      providerKey: this.providerKey,
      providerOrderId: params.providerOrderId,
      providerPaymentId: paymentId,
      status: params.status,
      amountPaise: Math.max(0, Math.round(params.amountPaise)),
      currency: String(params.currency || 'INR').toUpperCase(),
      method: params.method || 'upi',
      capturedAt: params.status === 'successful' ? new Date() : null,
      failureReason: params.failureReason,
    };
    this.payments.set(paymentId, details);
    const existingOrder = this.orders.get(params.providerOrderId);
    if (existingOrder) {
      existingOrder.status = params.status;
    }
    return {
      providerOrderId: params.providerOrderId,
      providerPaymentId: paymentId,
      signature: this.signCheckoutResponse(params.providerOrderId, paymentId),
      details,
    };
  }

  async createPaymentOrder(input: CreatePaymentOrderInput): Promise<ProviderPaymentOrderResult> {
    const now = new Date();
    const ttlMinutes = Math.max(5, Math.min(60, Number(process.env.PAYMENT_SESSION_TTL_MINUTES || 15)));
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);

    const hashSuffix = crypto
      .createHash('sha1')
      .update(`${input.internalOrderId}:${input.receiptReference}:${input.idempotencyKey || now.getTime()}`)
      .digest('hex')
      .slice(0, 12)
      .toUpperCase();
    const providerOrderId = `order_mock_${hashSuffix}`;

    this.orders.set(providerOrderId, {
      providerOrderId,
      receiptReference: input.receiptReference,
      amountPaise: input.amountPaise,
      currency: input.currency,
      status: 'pending',
      expiresAt,
    });

    return {
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: true,
      providerOrderId,
      receiptReference: input.receiptReference,
      amountPaise: input.amountPaise,
      currency: input.currency,
      status: 'pending',
      checkoutMode: 'mock_modal',
      publicKeyId: this.publicKeyId,
      expiresAt,
    };
  }

  verifyPaymentSignature(input: VerifyPaymentSignatureInput): boolean {
    if (!input.providerOrderId || !input.providerPaymentId || !input.signature) {
      return false;
    }
    const cleanSig = input.signature.trim().toLowerCase().replace(/^sha256=/i, '');
    const expected = this.signCheckoutResponse(input.providerOrderId, input.providerPaymentId);
    const sigBuf = Buffer.from(cleanSig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  async retrievePaymentDetails(params: {
    providerPaymentId: string;
    expectedProviderOrderId?: string;
    expectedAmountPaise?: number;
    expectedCurrency?: string;
  }): Promise<ProviderPaymentDetails> {
    const stored = this.payments.get(params.providerPaymentId);
    if (stored) {
      return stored;
    }

    const orderRecord = params.expectedProviderOrderId
      ? this.orders.get(params.expectedProviderOrderId)
      : undefined;

    return {
      providerKey: this.providerKey,
      providerOrderId: params.expectedProviderOrderId || null,
      providerPaymentId: params.providerPaymentId,
      status: 'successful',
      amountPaise:
        orderRecord?.amountPaise ??
        (typeof params.expectedAmountPaise === 'number' ? params.expectedAmountPaise : 0),
      currency: orderRecord?.currency || params.expectedCurrency || 'INR',
      method: 'sandbox_test',
      capturedAt: new Date(),
    };
  }

  async retrieveOrderPayments(providerOrderId: string): Promise<ProviderPaymentDetails[]> {
    const matches: ProviderPaymentDetails[] = [];
    for (const payment of this.payments.values()) {
      if (payment.providerOrderId === providerOrderId) {
        matches.push(payment);
      }
    }
    return matches;
  }

  registerSimulatedRefundPlan(params: {
    key: string;
    status: 'pending' | 'processed' | 'failed';
    failureReason?: string;
  }) {
    if (params.key) {
      this.simulatedRefundPlans.set(params.key.trim(), {
        status: params.status,
        failureReason: params.failureReason,
      });
    }
  }

  setMockRefundOutcome(
    refundId: string,
    status: 'pending' | 'processed' | 'failed',
    failureReason?: string
  ): ProviderRefundResult | null {
    const existing = this.refunds.get(refundId);
    if (!existing) return null;
    const updated: ProviderRefundResult = {
      ...existing,
      status,
      ...(status === 'failed'
        ? { failureReason: failureReason || existing.failureReason || 'Simulated mock refund failure.' }
        : { failureReason: undefined }),
    };
    this.refunds.set(refundId, updated);
    return updated;
  }

  async initiateRefund(input: InitiateProviderRefundInput): Promise<ProviderRefundResult> {
    const dedupKey = (input.idempotencyKey || input.receiptReference || '').trim();
    if (dedupKey) {
      const existingId = this.refundsByKey.get(dedupKey);
      const existing = existingId ? this.refunds.get(existingId) : undefined;
      if (existing) {
        return existing;
      }
    }

    const plan =
      (input.idempotencyKey && this.simulatedRefundPlans.get(input.idempotencyKey.trim())) ||
      this.simulatedRefundPlans.get(input.receiptReference.trim()) ||
      this.simulatedRefundPlans.get(input.providerPaymentId.trim());

    const failMarker = typeof input.reason === 'string' && input.reason.includes('[MOCK_FAIL_REFUND]');
    const instantMarker = typeof input.reason === 'string' && input.reason.includes('[MOCK_INSTANT_REFUND]');
    const status: 'pending' | 'processed' | 'failed' = plan?.status
      ? plan.status
      : failMarker
        ? 'failed'
        : instantMarker
          ? 'processed'
          : 'pending';

    const refundId = `rfnd_mock_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const result: ProviderRefundResult = {
      refundId,
      providerPaymentId: input.providerPaymentId,
      status,
      amountPaise: input.amountPaise,
      currency: input.currency,
      createdAt: new Date(),
      ...(status === 'failed'
        ? {
            failureReason:
              plan?.failureReason ||
              'Sandbox mock provider rejected the refund request (bank declined reversal).',
          }
        : {}),
    };
    this.refunds.set(refundId, result);
    if (dedupKey) {
      this.refundsByKey.set(dedupKey, refundId);
    }
    return result;
  }

  async getRefundStatus(refundId: string): Promise<ProviderRefundResult> {
    const existing = this.refunds.get(refundId);
    if (existing) {
      return existing;
    }
    return {
      refundId,
      providerPaymentId: '',
      status: 'pending',
      amountPaise: 0,
      currency: 'INR',
      createdAt: new Date(),
    };
  }

  verifyWebhookSignature(params: { rawBody: string; signatureHeader: string }): boolean {
    if (!params.rawBody || !params.signatureHeader || !this.webhookSecret) return false;
    const cleanSig = params.signatureHeader.trim().replace(/^sha256=/i, '');
    const expected = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(params.rawBody, 'utf8')
      .digest('hex');
    const sigBuf = Buffer.from(cleanSig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  parseAndNormalizeWebhook(
    payload: Record<string, any>,
    meta?: { headerEventId?: string; rawBodyFingerprint?: string }
  ): PaymentWebhookNormalizedEvent {
    if (payload && typeof payload === 'object' && (payload.event || payload.payload)) {
      return parseRazorpayWebhookPayload(payload, {
        providerKey: this.providerKey,
        headerEventId: meta?.headerEventId,
        rawBodyFingerprint: meta?.rawBodyFingerprint,
      });
    }

    const explicitEventId = typeof payload?.eventId === 'string' ? payload.eventId.trim() : '';
    const eventId =
      (typeof meta?.headerEventId === 'string' && meta.headerEventId.trim()) ||
      explicitEventId;
    const rawStatus = String(payload?.status || '').trim().toLowerCase();
    let normalizedStatus: PaymentWebhookNormalizedEvent['normalizedStatus'] | null = null;
    let unsupportedEvent = false;
    if (rawStatus === 'paid' || rawStatus === 'captured' || rawStatus === 'successful') {
      normalizedStatus = 'paid';
    } else if (rawStatus === 'authorized') {
      normalizedStatus = 'authorized';
    } else if (rawStatus === 'processing') {
      normalizedStatus = 'processing';
    } else if (rawStatus === 'failed') {
      normalizedStatus = 'failed';
    } else if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
      normalizedStatus = 'cancelled';
    } else if (rawStatus === 'expired') {
      normalizedStatus = 'expired';
    } else if (rawStatus === 'refund_pending' || rawStatus === 'refund.created') {
      normalizedStatus = 'refund_pending';
    } else if (rawStatus === 'refund_processing' || rawStatus === 'refund.speed_changed') {
      normalizedStatus = 'refund_processing';
    } else if (rawStatus === 'refund_failed' || rawStatus === 'refund.failed') {
      normalizedStatus = 'refund_failed';
    } else if (rawStatus === 'refunded' || rawStatus === 'refund.processed') {
      normalizedStatus = 'refunded';
    } else if (
      ['transfer.processed', 'transfer.settled', 'payout.processed', 'transfer_processed'].includes(
        rawStatus
      )
    ) {
      normalizedStatus = 'transfer_processed';
    } else if (['transfer.failed', 'payout.failed', 'payout.rejected', 'transfer_failed'].includes(rawStatus)) {
      normalizedStatus = 'transfer_failed';
    } else if (['transfer.reversed', 'payout.reversed', 'transfer_reversed'].includes(rawStatus)) {
      normalizedStatus = 'transfer_reversed';
    } else if (['payout.queued', 'payout.initiated', 'transfer.pending', 'transfer_processing'].includes(rawStatus)) {
      normalizedStatus = 'transfer_processing';
    } else if (rawStatus) {
      normalizedStatus = 'unsupported';
      unsupportedEvent = true;
    }

    if (!eventId || !normalizedStatus) {
      throw new Error('Webhook payload must contain valid eventId and recognized status.');
    }

    const amountPaise =
      typeof payload.amountPaise === 'number'
        ? Math.round(payload.amountPaise)
        : typeof payload.amount === 'number'
          ? Math.round(payload.amount * 100)
          : null;

    const ts = payload.timestamp ? new Date(payload.timestamp) : new Date();
    return {
      eventId,
      headerEventId: meta?.headerEventId,
      providerKey: this.providerKey,
      rawEventName: rawStatus,
      unsupportedEvent,
      providerOrderId:
        typeof payload.providerOrderId === 'string' ? payload.providerOrderId.trim() : undefined,
      providerPaymentId:
        typeof payload.providerPaymentId === 'string'
          ? payload.providerPaymentId.trim()
          : typeof payload.transactionId === 'string' && !String(payload.transactionId).startsWith('rfnd_')
            ? payload.transactionId.trim()
            : undefined,
      providerRefundId:
        typeof payload.refundId === 'string'
          ? payload.refundId.trim()
          : typeof payload.providerRefundId === 'string'
            ? payload.providerRefundId.trim()
            : typeof payload.transactionId === 'string' && String(payload.transactionId).startsWith('rfnd_')
              ? payload.transactionId.trim()
              : undefined,
      internalOrderId:
        typeof payload.orderId === 'string' ? payload.orderId.trim() : undefined,
      settlementId:
        typeof payload.settlementId === 'string' ? payload.settlementId.trim() : undefined,
      providerTransferId:
        typeof payload.providerTransferId === 'string'
          ? payload.providerTransferId.trim()
          : typeof payload.providerPayoutId === 'string'
            ? payload.providerPayoutId.trim()
            : undefined,
      linkedAccountId:
        typeof payload.linkedAccountId === 'string' ? payload.linkedAccountId.trim() : undefined,
      receiptReference:
        typeof payload.receiptReference === 'string' ? payload.receiptReference.trim() : undefined,
      normalizedStatus,
      amountPaise,
      currency: typeof payload.currency === 'string' ? payload.currency.trim().toUpperCase() : undefined,
      method: typeof payload.method === 'string' ? payload.method.trim().slice(0, 40) : undefined,
      eventTimestamp: Number.isNaN(ts.getTime()) ? new Date() : ts,
      failureReason:
        typeof payload.reason === 'string'
          ? payload.reason.trim().slice(0, 300)
          : typeof payload.failureReason === 'string'
            ? payload.failureReason.trim().slice(0, 300)
            : undefined,
    };
  }
}

/**
 * Deterministic Sandbox/Test Payout Provider Adapter.
 * Simulates async settlement transfers cleanly when live Razorpay Route credentials/approval are absent.
 * Never claims live funds are moved.
 */
export class MockPayoutProviderAdapter implements PayoutProviderAdapter {
  readonly providerKey = 'mock_payout' as const;
  readonly providerLabel = 'LocalHub Sandbox Payout Adapter (Test Mode)';
  readonly isMockAdapter = true;

  private readonly transfers = new Map<string, SettlementTransferResult>();
  private readonly transfersByKey = new Map<string, string>();
  private readonly outcomePlans = new Map<
    string,
    { status: 'processing' | 'processed' | 'failed'; failureReason?: string }
  >();

  planNextTransferOutcome(
    settlementId: string,
    outcome: { status: 'processing' | 'processed' | 'failed'; failureReason?: string }
  ) {
    this.outcomePlans.set(settlementId, outcome);
  }

  registerSimulatedOutcome(params: {
    providerTransferId: string;
    status: 'processing' | 'processed' | 'failed' | 'reversed';
    amountPaise: number;
    failureReason?: string;
  }): SettlementTransferResult {
    const existing = this.transfers.get(params.providerTransferId);
    const updated: SettlementTransferResult = {
      providerKey: this.providerKey,
      providerTransferId: params.providerTransferId,
      status: params.status,
      amountPaise: Math.max(0, Math.round(params.amountPaise)),
      currency: 'INR',
      linkedAccountId: existing?.linkedAccountId,
      failureReason: params.failureReason,
      processedAt: params.status === 'processed' ? new Date() : null,
    };
    this.transfers.set(params.providerTransferId, updated);
    return updated;
  }

  async initiateSettlementTransfer(
    input: InitiateSettlementTransferInput
  ): Promise<SettlementTransferResult> {
    const existingId = this.transfersByKey.get(input.idempotencyKey);
    if (existingId && this.transfers.has(existingId)) {
      return this.transfers.get(existingId)!;
    }

    const plan = this.outcomePlans.get(input.settlementId);
    if (plan) {
      this.outcomePlans.delete(input.settlementId);
    }

    const hash = crypto
      .createHash('sha1')
      .update(`${input.settlementId}:${input.idempotencyKey}:${Date.now()}`)
      .digest('hex')
      .slice(0, 12)
      .toUpperCase();
    const providerTransferId = `trf_mock_${hash}`;
    const targetStatus = plan?.status || 'processing';

    const result: SettlementTransferResult = {
      providerKey: this.providerKey,
      providerTransferId,
      status: targetStatus,
      amountPaise: Math.max(0, Math.round(input.amountPaise)),
      currency: 'INR',
      linkedAccountId: input.linkedAccountId,
      failureReason:
        targetStatus === 'failed'
          ? plan?.failureReason || 'Simulated sandbox bank transfer failure.'
          : undefined,
      processedAt: targetStatus === 'processed' ? new Date() : null,
    };

    this.transfers.set(providerTransferId, result);
    this.transfersByKey.set(input.idempotencyKey, providerTransferId);
    return result;
  }

  async retrieveSettlementTransfer(providerTransferId: string): Promise<SettlementTransferResult> {
    const existing = this.transfers.get(providerTransferId);
    if (existing) {
      return existing;
    }
    return {
      providerKey: this.providerKey,
      providerTransferId,
      status: 'processing',
      amountPaise: 0,
      currency: 'INR',
      processedAt: null,
    };
  }
}
