import mongoose, { Schema } from 'mongoose';

export type FinancialDocumentType =
  | 'invoice'
  | 'payment_receipt'
  | 'refund_receipt'
  | 'credit_note';

export interface IFinancialDocumentLineItem {
  name: string;
  description?: string;
  variantName?: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface IFinancialDocument {
  _id: string;
  documentNumber: string;
  documentType: FinancialDocumentType;
  documentTitle: string;
  idempotencyKey: string;
  orderId: string;
  orderNumber: string;
  businessId: string;
  customerId: string;
  parentDocumentId?: string | null;
  parentDocumentNumber?: string;
  refundId?: string;
  refundReference?: string;
  issueDate: Date;
  currency: 'INR';
  isTaxInvoice: boolean;
  complianceFlags: {
    sellerAddressPresent: boolean;
    sellerTaxIdPresent: boolean;
    taxConfigured: boolean;
    missingFields: string[];
  };
  sellerSnapshot: {
    businessName: string;
    legalAddress: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    phone: string;
    email: string;
    taxId: string;
    licenseType: string;
    registrationNumber: string;
  };
  customerSnapshot: {
    customerName: string;
    billingAddressText: string;
    phoneMasked: string;
    deliveryType: 'delivery' | 'pickup';
  };
  lineItems: IFinancialDocumentLineItem[];
  financialSummary: {
    itemSubtotal: number;
    discountAmount: number;
    couponCode: string;
    deliveryCharge: number;
    taxAmount: number;
    taxRatePercent: number | null;
    totalAmount: number;
    paidAmount: number;
    refundedAmount: number;
    adjustmentAmount: number;
    netPaidAfterRefunds: number;
  };
  paymentSummary: {
    paymentMethod: string;
    paymentStatus: string;
    paymentReference: string;
    providerOrderId: string;
    verifiedAt?: Date | null;
    isCashOrOffline: boolean;
  };
  refundSummary?: {
    refundReference: string;
    refundType: 'none' | 'partial' | 'full';
    refundReason: string;
    refundAmount: number;
    verifiedAt?: Date | null;
  } | null;
  generationStatus: 'ready' | 'failed';
  lastGenerationError: string;
  downloadCount: number;
  pdfMetadata: {
    mimeType: string;
    byteLength: number;
    sha256: string;
    generatedAt?: Date | null;
    templateVersion: string;
  };
  createdBy: string;
  createdByRole: string;
  createdAt: Date;
  updatedAt: Date;
}

const LineItemSchema = new Schema<IFinancialDocumentLineItem>(
  {
    name: { type: String, required: true },
    description: { type: String, default: '' },
    variantName: { type: String, default: '' },
    sku: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const FinancialDocumentSchema = new Schema<IFinancialDocument>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    documentNumber: { type: String, required: true, unique: true, index: true },
    documentType: {
      type: String,
      enum: ['invoice', 'payment_receipt', 'refund_receipt', 'credit_note'],
      required: true,
      index: true,
    },
    documentTitle: { type: String, required: true },
    idempotencyKey: { type: String, required: true, unique: true },
    orderId: { type: String, required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    businessId: { type: String, required: true, index: true },
    customerId: { type: String, required: true, index: true },
    parentDocumentId: { type: String, default: null },
    parentDocumentNumber: { type: String, default: '' },
    refundId: { type: String, default: '' },
    refundReference: { type: String, default: '' },
    issueDate: { type: Date, required: true, default: Date.now, index: true },
    currency: { type: String, enum: ['INR'], default: 'INR' },
    isTaxInvoice: { type: Boolean, default: false },
    complianceFlags: {
      sellerAddressPresent: { type: Boolean, default: false },
      sellerTaxIdPresent: { type: Boolean, default: false },
      taxConfigured: { type: Boolean, default: false },
      missingFields: { type: [String], default: [] },
    },
    sellerSnapshot: {
      businessName: { type: String, required: true },
      legalAddress: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: '' },
      postalCode: { type: String, default: '' },
      country: { type: String, default: 'India' },
      phone: { type: String, default: '' },
      email: { type: String, default: '' },
      taxId: { type: String, default: '' },
      licenseType: { type: String, default: '' },
      registrationNumber: { type: String, default: '' },
    },
    customerSnapshot: {
      customerName: { type: String, required: true },
      billingAddressText: { type: String, default: '' },
      phoneMasked: { type: String, default: '' },
      deliveryType: { type: String, enum: ['delivery', 'pickup'], required: true },
    },
    lineItems: { type: [LineItemSchema], default: [] },
    financialSummary: {
      itemSubtotal: { type: Number, required: true },
      discountAmount: { type: Number, default: 0 },
      couponCode: { type: String, default: '' },
      deliveryCharge: { type: Number, default: 0 },
      taxAmount: { type: Number, default: 0 },
      taxRatePercent: { type: Number, default: null },
      totalAmount: { type: Number, required: true },
      paidAmount: { type: Number, default: 0 },
      refundedAmount: { type: Number, default: 0 },
      adjustmentAmount: { type: Number, default: 0 },
      netPaidAfterRefunds: { type: Number, default: 0 },
    },
    paymentSummary: {
      paymentMethod: { type: String, required: true },
      paymentStatus: { type: String, required: true },
      paymentReference: { type: String, default: '' },
      providerOrderId: { type: String, default: '' },
      verifiedAt: { type: Date, default: null },
      isCashOrOffline: { type: Boolean, default: false },
    },
    refundSummary: {
      type: {
        refundReference: { type: String, default: '' },
        refundType: { type: String, enum: ['none', 'partial', 'full'], default: 'none' },
        refundReason: { type: String, default: '' },
        refundAmount: { type: Number, default: 0 },
        verifiedAt: { type: Date, default: null },
      },
      default: null,
    },
    generationStatus: {
      type: String,
      enum: ['ready', 'failed'],
      default: 'ready',
      index: true,
    },
    lastGenerationError: { type: String, default: '' },
    downloadCount: { type: Number, default: 0, min: 0 },
    pdfMetadata: {
      mimeType: { type: String, default: 'application/pdf' },
      byteLength: { type: Number, default: 0 },
      sha256: { type: String, default: '' },
      generatedAt: { type: Date, default: null },
      templateVersion: { type: String, default: '1.0' },
    },
    createdBy: { type: String, default: 'system' },
    createdByRole: { type: String, default: 'system' },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

FinancialDocumentSchema.index({ orderId: 1, documentType: 1, issueDate: -1 });
FinancialDocumentSchema.index({ businessId: 1, issueDate: -1 });
FinancialDocumentSchema.index({ customerId: 1, issueDate: -1 });

export const FinancialDocument =
  mongoose.models.FinancialDocument ||
  mongoose.model<IFinancialDocument>('FinancialDocument', FinancialDocumentSchema);
