import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { validatePaymentVerification } from 'razorpay/dist/utils/razorpay-utils.js';
import {
  parseRazorpayWebhookPayload,
  verifyRazorpayWebhookSignatureStrict,
} from '../razorpayWebhookParser.js';
import { PaymentAttemptStatus } from '../../../models/Order.js';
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
 * Razorpay Checkout & Orders/Payments/Refunds official Node SDK Adapter.
 * Activated ONLY when PAYMENT_GATEWAY_MODE="razorpay" and valid server credentials
 * are supplied via environment variables (never hardcoded or sent to the client).
 */
export class RazorpayPaymentProviderAdapter implements PaymentProviderAdapter {
  readonly providerKey = 'razorpay';
  readonly providerLabel = 'Razorpay';
  readonly isMockAdapter = false;

  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly webhookSecret: string;
  private readonly client: Razorpay;

  constructor(params: { keyId: string; keySecret: string; webhookSecret: string }) {
    this.keyId = params.keyId;
    this.keySecret = params.keySecret;
    this.webhookSecret = params.webhookSecret;
    this.client = new Razorpay({
      key_id: this.keyId || 'unconfigured',
      key_secret: this.keySecret || 'unconfigured',
    });
  }

  getConfigStatus(): PaymentProviderConfigStatus {
    const missing: string[] = [];
    if (!this.keyId) missing.push('PAYMENT_GATEWAY_KEY');
    if (!this.keySecret) missing.push('PAYMENT_GATEWAY_SECRET');
    if (!this.webhookSecret) missing.push('PAYMENT_WEBHOOK_SECRET');

    const env =
      this.keyId.startsWith('rzp_live_') || process.env.PAYMENT_GATEWAY_ENV === 'production'
        ? 'production'
        : 'sandbox';

    return {
      configured: missing.length === 0,
      mode: 'razorpay',
      environment: missing.length === 0 ? env : 'unconfigured',
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: false,
      missingEnvVars: missing,
      message:
        missing.length === 0
          ? `Razorpay (${env}) payment gateway configured via official SDK.`
          : 'Razorpay credentials incomplete in server environment.',
    };
  }

  async createPaymentOrder(input: CreatePaymentOrderInput): Promise<ProviderPaymentOrderResult> {
    const data: any = await this.client.orders.create({
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receiptReference.slice(0, 40),
      notes: {
        internalOrderId: input.internalOrderId,
        orderNumber: input.orderNumber,
        ...(input.notes || {}),
      },
    });

    if (!data?.id) {
      throw new Error('Failed to create Razorpay payment order.');
    }

    const ttlMinutes = Math.max(5, Math.min(60, Number(process.env.PAYMENT_SESSION_TTL_MINUTES || 15)));
    return {
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: false,
      providerOrderId: String(data.id),
      receiptReference: input.receiptReference,
      amountPaise: Number(data.amount ?? input.amountPaise),
      currency: 'INR',
      status: 'pending',
      checkoutMode: 'razorpay_checkout',
      publicKeyId: this.keyId,
      expiresAt: new Date(Date.now() + ttlMinutes * 60 * 1000),
    };
  }

  verifyPaymentSignature(input: VerifyPaymentSignatureInput): boolean {
    if (!this.keySecret || !input.providerOrderId || !input.providerPaymentId || !input.signature) {
      return false;
    }
    try {
      return Boolean(
        validatePaymentVerification(
          {
            order_id: input.providerOrderId.trim(),
            payment_id: input.providerPaymentId.trim(),
          },
          input.signature.trim().toLowerCase(),
          this.keySecret
        )
      );
    } catch {
      const cleanSig = input.signature.trim().toLowerCase();
      const expected = crypto
        .createHmac('sha256', this.keySecret)
        .update(`${input.providerOrderId.trim()}|${input.providerPaymentId.trim()}`)
        .digest('hex');
      const sigBuf = Buffer.from(cleanSig);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length) return false;
      return crypto.timingSafeEqual(sigBuf, expBuf);
    }
  }

  private mapRazorpayPaymentEntity(data: any): ProviderPaymentDetails {
    const rawStatus = String(data.status || '').toLowerCase();
    let status: PaymentAttemptStatus = 'pending';
    if (rawStatus === 'captured' || rawStatus === 'refunded') status = 'successful';
    else if (rawStatus === 'authorized') status = 'authorized';
    else if (rawStatus === 'created') status = 'processing';
    else if (rawStatus === 'failed') status = 'failed';

    return {
      providerKey: this.providerKey,
      providerOrderId: data.order_id ? String(data.order_id) : null,
      providerPaymentId: String(data.id),
      status,
      amountPaise: Number(data.amount || 0),
      currency: String(data.currency || '').toUpperCase(),
      method: typeof data.method === 'string' ? data.method : undefined,
      capturedAt: data.created_at ? new Date(Number(data.created_at) * 1000) : null,
      failureReason: data.error_description ? String(data.error_description).slice(0, 300) : undefined,
    };
  }

  async retrievePaymentDetails(params: {
    providerPaymentId: string;
  }): Promise<ProviderPaymentDetails> {
    const data: any = await this.client.payments.fetch(params.providerPaymentId);
    if (!data?.id) {
      throw new Error('Failed to verify payment details with Razorpay.');
    }
    return this.mapRazorpayPaymentEntity(data);
  }

  async retrieveOrderPayments(providerOrderId: string): Promise<ProviderPaymentDetails[]> {
    const data: any = await this.client.orders.fetchPayments(providerOrderId);
    const items = Array.isArray(data?.items) ? data.items : [];
    return items.filter((p: any) => Boolean(p?.id)).map((p: any) => this.mapRazorpayPaymentEntity(p));
  }

  async initiateRefund(input: InitiateProviderRefundInput): Promise<ProviderRefundResult> {
    try {
      const data: any = await this.client.payments.refund(input.providerPaymentId, {
        amount: input.amountPaise,
        receipt: input.receiptReference.slice(0, 40),
        notes: {
          refundReference: input.receiptReference.slice(0, 40),
          ...(input.reason ? { reason: input.reason.slice(0, 200) } : {}),
        },
      });
      if (!data?.id) {
        throw new Error('Failed to initiate Razorpay refund.');
      }

      const rawStatus = String(data.status || 'pending').toLowerCase();
      return {
        refundId: String(data.id),
        providerPaymentId: input.providerPaymentId,
        status: rawStatus === 'processed' ? 'processed' : rawStatus === 'failed' ? 'failed' : 'pending',
        amountPaise: Number(data.amount ?? input.amountPaise),
        currency: String(data.currency || 'INR').toUpperCase(),
        createdAt: data.created_at ? new Date(Number(data.created_at) * 1000) : new Date(),
      };
    } catch (err: any) {
      const desc =
        err?.error?.description ||
        err?.error?.reason ||
        err?.message ||
        'Razorpay refund initiation failed.';
      const clean = String(desc)
        .replace(/rzp_(?:test|live)_[a-zA-Z0-9]+/gi, '[REDACTED_KEY]')
        .slice(0, 300);
      throw new Error(clean);
    }
  }

  async getRefundStatus(refundId: string): Promise<ProviderRefundResult> {
    try {
      const data: any = await this.client.refunds.fetch(refundId);
      if (!data?.id) {
        throw new Error('Failed to fetch Razorpay refund status.');
      }

      const rawStatus = String(data.status || 'pending').toLowerCase();
      return {
        refundId: String(data.id),
        providerPaymentId: String(data.payment_id || ''),
        status: rawStatus === 'processed' ? 'processed' : rawStatus === 'failed' ? 'failed' : 'pending',
        amountPaise: Number(data.amount || 0),
        currency: String(data.currency || 'INR').toUpperCase(),
        createdAt: data.created_at ? new Date(Number(data.created_at) * 1000) : new Date(),
        ...(rawStatus === 'failed'
          ? {
              failureReason: String(
                data?.error_description || data?.error_reason || 'Refund failed at payment provider.'
              ).slice(0, 300),
            }
          : {}),
      };
    } catch (err: any) {
      const desc = err?.error?.description || err?.message || 'Failed to fetch Razorpay refund status.';
      throw new Error(String(desc).replace(/rzp_(?:test|live)_[a-zA-Z0-9]+/gi, '[REDACTED_KEY]').slice(0, 300));
    }
  }

  verifyWebhookSignature(params: { rawBody: string; signatureHeader: string }): boolean {
    return verifyRazorpayWebhookSignatureStrict({
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      webhookSecret: this.webhookSecret,
    });
  }

  parseAndNormalizeWebhook(
    payload: Record<string, any>,
    meta?: { headerEventId?: string; rawBodyFingerprint?: string }
  ): PaymentWebhookNormalizedEvent {
    return parseRazorpayWebhookPayload(payload, {
      providerKey: this.providerKey,
      headerEventId: meta?.headerEventId,
      rawBodyFingerprint: meta?.rawBodyFingerprint,
    });
  }
}

/**
 * Razorpay Route Transfer Payout Adapter.
 * Uses official Razorpay Transfers API strictly when Razorpay Route approval and linked account
 * configuration have been verified on server settings and merchant business records.
 */
export class RazorpayRoutePayoutAdapter implements PayoutProviderAdapter {
  readonly providerKey = 'razorpay_route' as const;
  readonly providerLabel = 'Razorpay Route (Linked Account Transfers)';
  readonly isMockAdapter = false;

  private readonly client: Razorpay;

  constructor(params: { keyId: string; keySecret: string }) {
    this.client = new Razorpay({
      key_id: params.keyId,
      key_secret: params.keySecret,
    });
  }

  async initiateSettlementTransfer(
    input: InitiateSettlementTransferInput
  ): Promise<SettlementTransferResult> {
    if (!input.linkedAccountId || !input.linkedAccountId.trim()) {
      throw new Error('Merchant Razorpay Route linked account ID is required.');
    }
    try {
      const payload: any = {
        account: input.linkedAccountId.trim(),
        amount: input.amountPaise,
        currency: input.currency,
        notes: {
          settlementId: input.settlementId,
          settlementNumber: input.settlementNumber,
          businessId: input.businessId,
          idempotencyKey: input.idempotencyKey,
          ...(input.notes || {}),
        },
      };
      const transfer: any = input.sourcePaymentId
        ? await (this.client.payments as any).transfer(input.sourcePaymentId, {
            transfers: [payload],
          })
        : await (this.client.transfers as any).create(payload);

      const entity = Array.isArray(transfer?.items) ? transfer.items[0] : transfer;
      if (!entity?.id) {
        throw new Error('Razorpay Route did not return a transfer identifier.');
      }
      const rawStatus = String(entity.status || 'pending').toLowerCase();
      return {
        providerKey: this.providerKey,
        providerTransferId: String(entity.id),
        status:
          rawStatus === 'processed' || rawStatus === 'settled'
            ? 'processed'
            : rawStatus === 'failed'
              ? 'failed'
              : rawStatus === 'reversed'
                ? 'reversed'
                : 'processing',
        amountPaise: Number(entity.amount ?? input.amountPaise),
        currency: 'INR',
        linkedAccountId: input.linkedAccountId,
        processedAt:
          rawStatus === 'processed' || rawStatus === 'settled' ? new Date() : null,
      };
    } catch (err: any) {
      const msg =
        err?.error?.description ||
        err?.error?.reason ||
        err?.message ||
        'Razorpay Route transfer initiation failed.';
      throw new Error(
        String(msg).replace(/rzp_(?:test|live)_[a-zA-Z0-9]+/gi, '[REDACTED_KEY]').slice(0, 300)
      );
    }
  }

  async retrieveSettlementTransfer(providerTransferId: string): Promise<SettlementTransferResult> {
    try {
      const entity: any = await (this.client.transfers as any).fetch(providerTransferId);
      if (!entity?.id) {
        throw new Error('Unable to retrieve Razorpay Route transfer status.');
      }
      const rawStatus = String(entity.status || 'pending').toLowerCase();
      return {
        providerKey: this.providerKey,
        providerTransferId: String(entity.id),
        status:
          rawStatus === 'processed' || rawStatus === 'settled'
            ? 'processed'
            : rawStatus === 'failed'
              ? 'failed'
              : rawStatus === 'reversed'
                ? 'reversed'
                : 'processing',
        amountPaise: Number(entity.amount || 0),
        currency: 'INR',
        linkedAccountId: entity.recipient ? String(entity.recipient) : undefined,
        failureReason: entity?.error?.description || entity?.failure_reason || undefined,
        processedAt:
          rawStatus === 'processed' || rawStatus === 'settled' ? new Date() : null,
      };
    } catch (err: any) {
      const msg =
        err?.error?.description ||
        err?.message ||
        'Failed to fetch Razorpay Route transfer status.';
      throw new Error(
        String(msg).replace(/rzp_(?:test|live)_[a-zA-Z0-9]+/gi, '[REDACTED_KEY]').slice(0, 300)
      );
    }
  }
}
