import mongoose, { Schema } from 'mongoose';

export type SettlementStatus =
  | 'pending'
  | 'under_review'
  | 'eligible'
  | 'approved'
  | 'on_hold'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'rejected'
  | 'reversed';

export type SettlementReconciliationStatus =
  | 'not_applicable'
  | 'unreconciled'
  | 'matched'
  | 'amount_mismatch'
  | 'missing_provider_ref'
  | 'duplicate_provider_ref'
  | 'failed_at_provider'
  | 'reversed_at_provider';

export interface ISettlementReconciliationHistoryEntry {
  action: string;
  outcome: SettlementReconciliationStatus;
  providerReference?: string;
  expectedAmount?: number;
  providerAmount?: number | null;
  actor: string;
  note: string;
  timestamp: Date;
}

export interface ISettlementOrderRef {
  orderId: string;
  orderNumber: string;
  orderDate: Date;
  grossEligibleAmount: number;
  refundAmount: number;
  commissionAmount: number;
  deductionAmount: number;
  netMerchantEarnings: number;
}

export interface ISettlementDeductionItem {
  label: string;
  amount: number;
  reason?: string;
}

export interface ISettlementHistoryEntry {
  previousStatus: SettlementStatus | null;
  newStatus: SettlementStatus;
  actor: string;
  actorRole: string;
  reference?: string;
  reason?: string;
  timestamp: Date;
}

export interface ISettlement {
  _id: string;
  settlementNumber: string;
  business: string;
  businessName: string;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  currency: 'INR';
  orderIds: string[];
  commissionRecordIds: string[];
  orderReferences: ISettlementOrderRef[];
  grossEligibleSales: number;
  refundsAndReversals: number;
  platformCommission: number;
  commissionAdjustmentAmount: number;
  otherDeductions: number;
  deductionDetails: ISettlementDeductionItem[];
  netSettlementAmount: number;
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  status: SettlementStatus;
  providerMode: 'internal_ledger' | 'mock_payout' | 'razorpay_route';
  payoutProviderStatus: 'not_configured' | 'manual_reference_only' | 'gateway_verified';
  payoutReference: string;
  providerPayoutId: string;
  providerTransferStatus: string;
  idempotencyKey?: string;
  payoutIdempotencyKey?: string;
  initiatedBy: string;
  initiatedAt: Date;
  processedAt?: Date | null;
  approvedBy?: string | null;
  approvedAt?: Date | null;
  rejectedBy?: string | null;
  rejectedAt?: Date | null;
  completedBy?: string | null;
  completedAt?: Date | null;
  failureReason?: string;
  rejectionReason?: string;
  holdReason?: string;
  reversalReason?: string;
  notes?: string;
  retryOfSettlementId?: string | null;
  retryCount: number;
  processedWebhookEventIds: string[];
  reconciliation: {
    status: SettlementReconciliationStatus;
    expectedAmount: number;
    providerReportedAmount?: number | null;
    discrepancyAmount?: number;
    lastCheckedAt?: Date | null;
    notes?: string;
    history: ISettlementReconciliationHistoryEntry[];
  };
  version: number;
  statusHistory: ISettlementHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const SettlementSchema = new Schema<ISettlement>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    settlementNumber: { type: String, required: true, unique: true, index: true },
    business: { type: String, required: true, index: true },
    businessName: { type: String, required: true, trim: true },
    periodStart: { type: Date, default: null },
    periodEnd: { type: Date, default: null },
    currency: { type: String, enum: ['INR'], default: 'INR' },
    orderIds: { type: [String], default: [] },
    commissionRecordIds: { type: [String], default: [] },
    orderReferences: {
      type: [
        new Schema<ISettlementOrderRef>(
          {
            orderId: { type: String, required: true },
            orderNumber: { type: String, required: true },
            orderDate: { type: Date, required: true },
            grossEligibleAmount: { type: Number, required: true },
            refundAmount: { type: Number, default: 0 },
            commissionAmount: { type: Number, default: 0 },
            deductionAmount: { type: Number, default: 0 },
            netMerchantEarnings: { type: Number, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    grossEligibleSales: { type: Number, required: true, min: 0 },
    refundsAndReversals: { type: Number, default: 0, min: 0 },
    platformCommission: { type: Number, default: 0, min: 0 },
    commissionAdjustmentAmount: { type: Number, default: 0, min: 0 },
    otherDeductions: { type: Number, default: 0, min: 0 },
    deductionDetails: {
      type: [
        new Schema<ISettlementDeductionItem>(
          {
            label: { type: String, required: true },
            amount: { type: Number, required: true },
            reason: { type: String, default: '' },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    netSettlementAmount: { type: Number, required: true },
    commissionConfigured: { type: Boolean, default: false },
    commissionRatePercent: { type: Number, default: null },
    status: {
      type: String,
      enum: [
        'pending',
        'under_review',
        'eligible',
        'approved',
        'on_hold',
        'processing',
        'completed',
        'failed',
        'rejected',
        'reversed',
      ],
      default: 'pending',
    },
    providerMode: {
      type: String,
      enum: ['internal_ledger', 'mock_payout', 'razorpay_route'],
      default: 'internal_ledger',
    },
    payoutProviderStatus: {
      type: String,
      enum: ['not_configured', 'manual_reference_only', 'gateway_verified'],
      default: 'not_configured',
    },
    payoutReference: { type: String, default: '', trim: true },
    providerPayoutId: { type: String, default: '', trim: true, index: true },
    providerTransferStatus: { type: String, default: '', trim: true },
    idempotencyKey: { type: String, default: undefined },
    payoutIdempotencyKey: { type: String, default: undefined },
    initiatedBy: { type: String, required: true },
    initiatedAt: { type: Date, default: Date.now },
    processedAt: { type: Date, default: null },
    approvedBy: { type: String, default: null },
    approvedAt: { type: Date, default: null },
    rejectedBy: { type: String, default: null },
    rejectedAt: { type: Date, default: null },
    completedBy: { type: String, default: null },
    completedAt: { type: Date, default: null },
    failureReason: { type: String, default: '', trim: true },
    rejectionReason: { type: String, default: '', trim: true },
    holdReason: { type: String, default: '', trim: true },
    reversalReason: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
    retryOfSettlementId: { type: String, default: null },
    retryCount: { type: Number, default: 0, min: 0 },
    processedWebhookEventIds: { type: [String], default: [] },
    reconciliation: {
      type: new Schema(
        {
          status: {
            type: String,
            enum: [
              'not_applicable',
              'unreconciled',
              'matched',
              'amount_mismatch',
              'missing_provider_ref',
              'duplicate_provider_ref',
              'failed_at_provider',
              'reversed_at_provider',
            ],
            default: 'not_applicable',
          },
          expectedAmount: { type: Number, default: 0 },
          providerReportedAmount: { type: Number, default: null },
          discrepancyAmount: { type: Number, default: 0 },
          lastCheckedAt: { type: Date, default: null },
          notes: { type: String, default: '' },
          history: {
            type: [
              new Schema<ISettlementReconciliationHistoryEntry>(
                {
                  action: { type: String, required: true },
                  outcome: { type: String, required: true },
                  providerReference: { type: String, default: '' },
                  expectedAmount: { type: Number, default: 0 },
                  providerAmount: { type: Number, default: null },
                  actor: { type: String, required: true },
                  note: { type: String, default: '' },
                  timestamp: { type: Date, default: Date.now },
                },
                { _id: false }
              ),
            ],
            default: [],
          },
        },
        { _id: false }
      ),
      default: () => ({ status: 'not_applicable', expectedAmount: 0, history: [] }),
    },
    version: { type: Number, default: 0 },
    statusHistory: {
      type: [
        {
          previousStatus: { type: String, default: null },
          newStatus: { type: String, required: true },
          actor: { type: String, required: true },
          actorRole: { type: String, required: true },
          reference: { type: String, default: '' },
          reason: { type: String, default: '' },
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

SettlementSchema.index({ business: 1, status: 1, createdAt: -1 });
SettlementSchema.index({ status: 1, createdAt: -1 });
SettlementSchema.index({ business: 1, orderIds: 1 });
SettlementSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
SettlementSchema.index({ business: 1, payoutIdempotencyKey: 1 }, { sparse: true });

export const Settlement =
  mongoose.models.Settlement || mongoose.model<ISettlement>('Settlement', SettlementSchema);
