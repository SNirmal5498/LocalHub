import mongoose, { Schema } from 'mongoose';

export type SettlementStatus =
  | 'pending'
  | 'eligible'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'reversed';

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
  orderIds: string[];
  orderReferences: ISettlementOrderRef[];
  grossEligibleSales: number;
  refundsAndReversals: number;
  platformCommission: number;
  otherDeductions: number;
  deductionDetails: ISettlementDeductionItem[];
  netSettlementAmount: number;
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  status: SettlementStatus;
  payoutProviderStatus: 'not_configured' | 'manual_reference_only' | 'gateway_verified';
  payoutReference: string;
  initiatedBy: string;
  initiatedAt: Date;
  completedBy?: string | null;
  completedAt?: Date | null;
  failureReason?: string;
  reversalReason?: string;
  notes?: string;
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
    orderIds: { type: [String], default: [] },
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
      enum: ['pending', 'eligible', 'processing', 'completed', 'failed', 'reversed'],
      default: 'pending',
      index: true,
    },
    payoutProviderStatus: {
      type: String,
      enum: ['not_configured', 'manual_reference_only', 'gateway_verified'],
      default: 'not_configured',
    },
    payoutReference: { type: String, default: '', trim: true },
    initiatedBy: { type: String, required: true },
    initiatedAt: { type: Date, default: Date.now },
    completedBy: { type: String, default: null },
    completedAt: { type: Date, default: null },
    failureReason: { type: String, default: '', trim: true },
    reversalReason: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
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
SettlementSchema.index({ business: 1, orderIds: 1 });

export const Settlement =
  mongoose.models.Settlement || mongoose.model<ISettlement>('Settlement', SettlementSchema);
