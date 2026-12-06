import { PaymentAttemptStatus } from '../../models/Order.js';

export type PaymentProviderMode = 'disabled' | 'mock' | 'razorpay';

export interface PaymentProviderConfigStatus {
  configured: boolean;
  mode: PaymentProviderMode;
  environment: 'sandbox' | 'production' | 'unconfigured';
  providerKey: string | null;
  providerLabel: string;
  isMockAdapter: boolean;
  missingEnvVars: string[];
  message: string;
}

export interface CreatePaymentOrderInput {
  internalOrderId: string;
  orderNumber: string;
  receiptReference: string;
  amountPaise: number;
  currency: 'INR';
  customerId: string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  notes?: Record<string, string>;
  idempotencyKey?: string;
}

export interface ProviderPaymentOrderResult {
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  providerOrderId: string;
  receiptReference: string;
  amountPaise: number;
  currency: 'INR';
  status: PaymentAttemptStatus;
  checkoutMode: 'mock_modal' | 'razorpay_checkout';
  publicKeyId?: string;
  expiresAt: Date;
}

export interface VerifyPaymentSignatureInput {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
}

export interface ProviderPaymentDetails {
  providerKey: string;
  providerOrderId: string | null;
  providerPaymentId: string;
  status: PaymentAttemptStatus;
  amountPaise: number;
  currency: string;
  method?: string;
  capturedAt?: Date | null;
  failureReason?: string;
}

export interface InitiateProviderRefundInput {
  providerPaymentId: string;
  amountPaise: number;
  currency: 'INR';
  receiptReference: string;
  reason?: string;
  idempotencyKey?: string;
}

export interface ProviderRefundResult {
  refundId: string;
  providerPaymentId: string;
  status: 'pending' | 'processed' | 'failed';
  amountPaise: number;
  currency: string;
  createdAt: Date;
  failureReason?: string;
}

export interface PaymentWebhookNormalizedEvent {
  eventId: string;
  headerEventId?: string;
  providerKey: string;
  rawEventName?: string;
  unsupportedEvent?: boolean;
  isStructuredRazorpayEvent?: boolean;
  providerOrderId?: string;
  providerPaymentId?: string;
  providerRefundId?: string;
  providerTransferId?: string;
  linkedAccountId?: string;
  internalOrderId?: string;
  settlementId?: string;
  receiptReference?: string;
  normalizedStatus:
    | 'pending'
    | 'processing'
    | 'authorized'
    | 'paid'
    | 'failed'
    | 'cancelled'
    | 'expired'
    | 'verification_required'
    | 'refund_pending'
    | 'refund_processing'
    | 'refund_failed'
    | 'refunded'
    | 'transfer_processing'
    | 'transfer_processed'
    | 'transfer_failed'
    | 'transfer_reversed'
    | 'unsupported';
  amountPaise?: number | null;
  currency?: string;
  method?: string;
  eventTimestamp: Date;
  failureReason?: string;
  entityStatus?: string;
  refundEntityStatus?: string;
  orderEntityStatus?: string;
  orderEntityId?: string;
  paymentEntityOrderId?: string;
  orderEntityAmountPaise?: number | null;
  orderEntityAmountPaidPaise?: number | null;
  orderEntityAmountDuePaise?: number | null;
  orderEntityCurrency?: string;
}

export interface InitiateSettlementTransferInput {
  settlementId: string;
  settlementNumber: string;
  businessId: string;
  linkedAccountId?: string;
  amountPaise: number;
  currency: 'INR';
  idempotencyKey: string;
  sourcePaymentId?: string;
  notes?: Record<string, string>;
}

export interface SettlementTransferResult {
  providerKey: 'mock_payout' | 'razorpay_route';
  providerTransferId: string;
  status: 'processing' | 'processed' | 'failed' | 'reversed';
  amountPaise: number;
  currency: 'INR';
  linkedAccountId?: string;
  failureReason?: string;
  processedAt?: Date | null;
}

export interface PayoutProviderAdapter {
  readonly providerKey: 'mock_payout' | 'razorpay_route';
  readonly providerLabel: string;
  readonly isMockAdapter: boolean;
  initiateSettlementTransfer(input: InitiateSettlementTransferInput): Promise<SettlementTransferResult>;
  retrieveSettlementTransfer(providerTransferId: string): Promise<SettlementTransferResult>;
}

export interface PaymentProviderAdapter {
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly isMockAdapter: boolean;
  getConfigStatus(): PaymentProviderConfigStatus;
  createPaymentOrder(input: CreatePaymentOrderInput): Promise<ProviderPaymentOrderResult>;
  retrievePaymentDetails(params: {
    providerPaymentId: string;
    expectedProviderOrderId?: string;
    expectedAmountPaise?: number;
    expectedCurrency?: string;
  }): Promise<ProviderPaymentDetails>;
  retrieveOrderPayments?(providerOrderId: string): Promise<ProviderPaymentDetails[]>;
  verifyPaymentSignature(input: VerifyPaymentSignatureInput): boolean;
  initiateRefund(input: InitiateProviderRefundInput): Promise<ProviderRefundResult>;
  getRefundStatus(refundId: string): Promise<ProviderRefundResult>;
  verifyWebhookSignature(params: {
    rawBody: string;
    signatureHeader: string;
  }): boolean;
  parseAndNormalizeWebhook(
    payload: Record<string, any>,
    meta?: { headerEventId?: string; rawBodyFingerprint?: string }
  ): PaymentWebhookNormalizedEvent;
}
