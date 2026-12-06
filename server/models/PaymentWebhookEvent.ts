import mongoose, { Schema } from 'mongoose';

export type PaymentWebhookProcessingStatus =
  | 'processing'
  | 'processed'
  | 'duplicate'
  | 'ignored_out_of_order'
  | 'ignored_unsupported'
  | 'unmatched'
  | 'failed';

export interface IPaymentWebhookHistoryEntry {
  status: string;
  note?: string;
  errorCode?: string | null;
  timestamp: Date;
}

export interface IPaymentWebhookEvent {
  _id: string;
  eventId: string;
  payloadFingerprint: string;
  providerKey: string;
  sourceEndpoint: string;
  eventType: string;
  normalizedStatus?: string | null;
  providerOrderId?: string | null;
  providerPaymentId?: string | null;
  receiptReference?: string | null;
  orderId?: string | null;
  orderNumber?: string | null;
  paymentAttemptNumber?: number | null;
  amountPaise?: number | null;
  currency?: string;
  method?: string;
  signatureVerified: boolean;
  processingStatus: PaymentWebhookProcessingStatus;
  retryable: boolean;
  claimToken?: string | null;
  deliveryCount: number;
  attemptCount: number;
  errorCode?: string | null;
  errorMessage?: string;
  safeSummary?: Record<string, any> | null;
  providerCreatedAt?: Date | null;
  receivedAt: Date;
  lastReceivedAt: Date;
  processedAt?: Date | null;
  failedAt?: Date | null;
  history: IPaymentWebhookHistoryEntry[];
  createdAt?: Date;
  updatedAt?: Date;
}

const PaymentWebhookEventSchema = new Schema<IPaymentWebhookEvent>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    eventId: { type: String, required: true, trim: true },
    payloadFingerprint: { type: String, required: true, trim: true },
    providerKey: { type: String, required: true, trim: true, default: 'razorpay' },
    sourceEndpoint: { type: String, default: '' },
    eventType: { type: String, required: true, trim: true },
    normalizedStatus: { type: String, default: null },
    providerOrderId: { type: String, default: null, index: true },
    providerPaymentId: { type: String, default: null, index: true },
    receiptReference: { type: String, default: null },
    orderId: { type: String, default: null, index: true },
    orderNumber: { type: String, default: null },
    paymentAttemptNumber: { type: Number, default: null },
    amountPaise: { type: Number, default: null },
    currency: { type: String, default: '' },
    method: { type: String, default: '' },
    signatureVerified: { type: Boolean, required: true, default: false },
    processingStatus: {
      type: String,
      enum: [
        'processing',
        'processed',
        'duplicate',
        'ignored_out_of_order',
        'ignored_unsupported',
        'unmatched',
        'failed',
      ],
      required: true,
      default: 'processing',
    },
    retryable: { type: Boolean, default: false },
    claimToken: { type: String, default: null },
    deliveryCount: { type: Number, required: true, default: 1, min: 1 },
    attemptCount: { type: Number, required: true, default: 1, min: 1 },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: '' },
    safeSummary: { type: Schema.Types.Mixed, default: null },
    providerCreatedAt: { type: Date, default: null },
    receivedAt: { type: Date, required: true, default: Date.now },
    lastReceivedAt: { type: Date, required: true, default: Date.now },
    processedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    history: [
      {
        status: { type: String, required: true },
        note: { type: String, default: '' },
        errorCode: { type: String, default: null },
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

PaymentWebhookEventSchema.index({ providerKey: 1, eventId: 1 }, { unique: true });
PaymentWebhookEventSchema.index({ processingStatus: 1, lastReceivedAt: -1 });

export const PaymentWebhookEvent =
  mongoose.models.PaymentWebhookEvent ||
  mongoose.model<IPaymentWebhookEvent>('PaymentWebhookEvent', PaymentWebhookEventSchema);
