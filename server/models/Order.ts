import mongoose, { Schema, Document } from 'mongoose';

export interface IOrderItem {
  product: string;
  variantId?: string | null;
  variantName?: string;
  variantOptions?: Record<string, string> | null;
  variantSku?: string;
  sku?: string;
  name: string;
  price: number;
  originalPrice?: number;
  lineSubtotal?: number;
  quantity: number;
  image?: string;
}

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export type OfflineCollectionStatus =
  | 'pending_collection'
  | 'collection_confirmed'
  | 'failed'
  | 'cancelled'
  | 'refunded';

export interface IOfflineCollectionHistoryEntry {
  eventType:
    | 'created'
    | 'collection_confirmed'
    | 'issue_reported'
    | 'failed'
    | 'cancelled'
    | 'refunded';
  previousStatus: OfflineCollectionStatus | null;
  newStatus: OfflineCollectionStatus;
  paymentMethod: 'cod' | 'pay_at_store';
  amount: number;
  currency: 'INR';
  actor: string;
  actorName?: string;
  actorRole: string;
  reference?: string;
  issueCode?: string;
  note?: string;
  timestamp: Date;
}

export interface IOfflinePayment {
  paymentMethod: 'cod' | 'pay_at_store';
  collectionStatus: OfflineCollectionStatus;
  outstandingAmount: number;
  collectedAmount: number;
  collectorId?: string | null;
  collectorName?: string;
  collectorRole?: string;
  collectionReference?: string;
  collectionNotes?: string;
  collectedAt?: Date | null;
  idempotencyKey?: string | null;
  issueReported?: boolean;
  issueCode?: string;
  issueReason?: string;
  issueReportedBy?: string | null;
  issueReportedByName?: string;
  issueReportedByRole?: string | null;
  issueReportedAt?: Date | null;
  history?: IOfflineCollectionHistoryEntry[];
}

export type OrderStatus =
  | 'Pending'
  | 'Accepted'
  | 'Preparing'
  | 'Ready'
  | 'Out for Delivery'
  | 'Completed'
  | 'Cancelled'
  | 'Rejected';

export type DeliveryFulfillmentMode = 'merchant' | 'third_party';

export interface IOrderPaymentHistoryEntry {
  previousStatus: string | null;
  newStatus: PaymentStatus;
  actor: string;
  actorRole: string;
  method: string;
  amount: number;
  currency: string;
  reference?: string;
  reason?: string;
  timestamp: Date;
}

export type CancellationRequestStatus = 'Requested' | 'Approved' | 'Rejected';

export interface ICancellationRequestHistoryEntry {
  previousStatus: CancellationRequestStatus | null;
  newStatus: CancellationRequestStatus;
  actor: string;
  actorRole: string;
  reason?: string;
  timestamp: Date;
}

export interface ICancellationRequest {
  status: CancellationRequestStatus;
  reason: string;
  explanation?: string;
  requestedBy: string;
  requestedAt: Date;
  reviewedBy?: string | null;
  reviewedByRole?: string | null;
  reviewedAt?: Date | null;
  rejectionReason?: string;
  history?: ICancellationRequestHistoryEntry[];
}

export type RefundRequestStatus =
  | 'Requested'
  | 'Under Review'
  | 'Approved'
  | 'Rejected'
  | 'Processing'
  | 'Pending'
  | 'Processed'
  | 'Successful'
  | 'Failed'
  | 'Cancelled';

export interface IRefundRequestHistoryEntry {
  previousStatus: RefundRequestStatus | null;
  newStatus: RefundRequestStatus;
  actor: string;
  actorRole: string;
  amount?: number;
  reason?: string;
  reference?: string;
  timestamp: Date;
}

export interface IRefundRequest {
  refundId?: string;
  refundReference?: string;
  orderReference?: string;
  paymentReference?: string | null;
  idempotencyKey?: string | null;
  initiateIdempotencyKey?: string | null;
  status: RefundRequestStatus;
  reason: string;
  explanation?: string;
  merchantNote?: string;
  merchantNoteBy?: string | null;
  merchantNoteAt?: Date | null;
  requestedAmount: number;
  approvedAmount?: number | null;
  refundedAmount?: number | null;
  currency?: 'INR';
  refundType?: 'full' | 'partial';
  isMockAdapter?: boolean;
  providerKey?: string | null;
  requestedBy: string;
  requestedAt: Date;
  underReviewBy?: string | null;
  underReviewAt?: Date | null;
  reviewedBy?: string | null;
  reviewedByRole?: string | null;
  reviewedAt?: Date | null;
  reviewNotes?: string;
  rejectionReason?: string;
  initiatedBy?: string | null;
  initiatedAt?: Date | null;
  processedBy?: string | null;
  processedAt?: Date | null;
  failedAt?: Date | null;
  failureReason?: string;
  cancelledBy?: string | null;
  cancelledAt?: Date | null;
  cancellationReason?: string;
  providerRefundReference?: string | null;
  providerRefundStatus?: string | null;
  providerTransactionDetails?: Record<string, any> | null;
  processedWebhookEventIds?: string[];
  history?: IRefundRequestHistoryEntry[];
}

export interface IOrderStatusHistoryEntry {
  previousStatus: string | null;
  newStatus: string;
  actor: string;
  actorRole: string;
  source?: string;
  reason?: string;
  timestamp: Date;
}

export interface IOrderThirdPartyEvent {
  eventId?: string;
  source: 'merchant' | 'provider_poll' | 'provider_webhook' | 'system';
  providerStatus: string;
  normalizedStatus: string;
  mappedOrderStatus?: string | null;
  sequenceNumber?: number | null;
  note?: string;
  timestamp: Date;
}

export interface IOrderThirdPartyDelivery {
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  status:
    | 'not_requested'
    | 'quote_fetched'
    | 'booking_pending'
    | 'booked'
    | 'pickup_assigned'
    | 'picked_up'
    | 'in_transit'
    | 'delayed'
    | 'delivered'
    | 'cancelled'
    | 'failed';
  quoteId?: string | null;
  quotedCharge?: number | null;
  deliveryCharge?: number | null;
  currency: 'INR';
  bookingId?: string | null;
  trackingReference?: string | null;
  trackingUrl?: string | null;
  bookingIdempotencyKey?: string | null;
  bookingAttemptCount?: number;
  quotedAt?: Date | null;
  quoteExpiresAt?: Date | null;
  bookedAt?: Date | null;
  cancelledAt?: Date | null;
  failedAt?: Date | null;
  deliveredAt?: Date | null;
  lastProviderStatus?: string;
  lastError?: string;
  lastSequenceNumber?: number | null;
  lastProviderEventAt?: Date | null;
  processedEventIds?: string[];
  events?: IOrderThirdPartyEvent[];
}

export interface IPickupSnapshot {
  businessName: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  latitude?: number | null;
  longitude?: number | null;
  openingHours?: Record<string, any> | null;
  pickupInstructions: string;
  capturedAt: Date;
}

export interface IPickupHandover {
  completedAt: Date;
  completedBy: string;
  completedByName?: string;
  completedByRole: string;
  verificationMethod: 'merchant_confirmation' | 'otp';
  otpVerified: boolean;
  verifiedAt?: Date | null;
  note?: string;
}

export interface IDeliveryDispatchSnapshot {
  businessName: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  latitude?: number | null;
  longitude?: number | null;
  deliveryInstructions: string;
  capturedAt: Date;
}

export interface IDeliveryAssignmentHistoryEntry {
  previousDeliveryPersonId?: string | null;
  previousDeliveryPersonName?: string;
  deliveryPersonId: string;
  deliveryPersonName: string;
  deliveryPersonPhone?: string;
  assignedBy: string;
  assignedByName?: string;
  assignedByRole: string;
  action: 'assigned' | 'reassigned';
  note?: string;
  assignedAt: Date;
}

export interface IDeliveryAssignment {
  deliveryPersonId: string;
  deliveryPersonName: string;
  deliveryPersonPhone?: string;
  assignedBy: string;
  assignedByName?: string;
  assignedByRole: string;
  assignedAt: Date;
  reassignmentCount?: number;
  history?: IDeliveryAssignmentHistoryEntry[];
}

export interface IDeliveryHandover {
  completedAt: Date;
  completedBy: string;
  completedByName?: string;
  completedByRole: string;
  note?: string;
}

export type PickupOtpDeliveryStatus = 'not_configured' | 'sent' | 'failed';

export interface IPickupOtpResendEntry {
  requestedAt: Date;
  actor: string;
  previousExpiresAt?: Date | null;
  newExpiresAt: Date;
  deliveryStatus: PickupOtpDeliveryStatus;
  deliveryProvider?: string | null;
}

export interface IPickupOtp {
  otpHash: string;
  salt: string;
  generatedAt: Date;
  expiresAt: Date;
  attemptCount: number;
  maxAttempts: number;
  lastAttemptAt?: Date | null;
  lockedUntil?: Date | null;
  resendCount: number;
  maxResends: number;
  lastResendAt?: Date | null;
  resendHistory?: IPickupOtpResendEntry[];
  usedAt?: Date | null;
  verifiedAt?: Date | null;
  verifiedBy?: string | null;
  verifiedByName?: string | null;
  verifiedByRole?: string | null;
  delivery?: {
    channel: 'email' | 'sms' | 'in_app';
    status: PickupOtpDeliveryStatus;
    provider?: string | null;
    destinationHint?: string;
    attemptedAt?: Date | null;
    deliveredAt?: Date | null;
    error?: string;
  } | null;
}

export interface IOrderDeliverySnapshot {
  fulfillmentMethod: 'delivery' | 'pickup';
  pricingMode: 'zone_fixed' | 'zone_distance' | 'store_default_free' | 'store_default_fixed' | 'pickup_free' | 'third_party_quote';
  zoneId?: string | null;
  zoneName?: string;
  zoneType?: 'pincode' | 'locality' | 'radius' | null;
  matchedBy?: string;
  baseDeliveryFee: number;
  additionalFee: number;
  finalDeliveryFee: number;
  freeDeliveryApplied: boolean;
  freeDeliveryThreshold?: number | null;
  minOrderAmount: number;
  distanceKm?: number | null;
  estimatedTimeMin?: number | null;
  estimatedTimeMax?: number | null;
  estimatedDeliveryTime: string;
  estimateAvailable?: boolean;
  estimateStatus?: 'configured' | 'outside_operating_hours' | 'unconfigured';
  estimateDisplay?: string;
  estimateDisclaimer?: string;
  isStoreOpenNow?: boolean;
  nextOperatingWindow?: string | null;
  ruleDescription: string;
  capturedAt: Date;
}

export interface IOrderFinancialSnapshot {
  commissionConfigured: boolean;
  commissionEnabled?: boolean;
  commissionRatePercent: number | null;
  commissionSource: 'business_override' | 'category_rate' | 'platform_default' | 'unconfigured' | 'disabled';
  commissionBasis: 'order_total' | 'product_subtotal_after_discount' | 'subtotal_minus_discount_plus_tax';
  commissionBaseAmount: number;
  platformCommissionAmount: number;
  grossOrderAmount?: number;
  merchantGrossAmount?: number;
  merchantNetEarningsAmount?: number;
  taxAmount: number;
  otherDeductionsAmount: number;
  currency?: string;
  roundingMode?: 'half_up' | 'floor' | 'ceil';
  commissionRefundPolicy?: 'proportional_reversal' | 'full_refund_only' | 'no_reversal' | 'pending_decision';
  categoryName?: string;
  effectiveRuleAppliedAt?: Date | null;
  commissionStatus?:
    | 'pending_payment'
    | 'recorded'
    | 'adjusted'
    | 'reversed'
    | 'pending_config'
    | 'pending_decision'
    | 'disabled'
    | 'external_route';
  ledgerRecordId?: string | null;
  providerSettlementMode?: 'internal_ledger' | 'razorpay_route';
  capturedAt: Date;
}

export interface IOrderPricingSnapshot {
  currency: 'INR';
  itemSubtotal: number;
  discountAmount: number;
  deliveryCharge: number;
  taxAmount: number;
  taxConfigured: boolean;
  taxRatePercent: number | null;
  totalAmount: number;
  capturedAt: Date;
}

export type PaymentAttemptStatus =
  | 'pending'
  | 'processing'
  | 'authorized'
  | 'successful'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'verification_required';

export type PaymentReconciliationState =
  | 'none'
  | 'verification_required'
  | 'paid_after_cancellation'
  | 'amount_mismatch'
  | 'provider_discrepancy';

export interface IPaymentAttemptRecord {
  attemptNumber: number;
  receiptReference: string;
  idempotencyKey?: string | null;
  providerKey: string;
  providerLabel: string;
  providerOrderId: string;
  providerPaymentId?: string | null;
  providerMethod?: string;
  amount: number;
  amountPaise: number;
  currency: 'INR';
  status: PaymentAttemptStatus;
  failureReason?: string;
  initiatedAt: Date;
  expiresAt?: Date | null;
  updatedAt: Date;
  completedAt?: Date | null;
}

export interface IOrderPaymentGateway {
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  status: PaymentAttemptStatus;
  activeProviderOrderId?: string | null;
  activeReceiptReference?: string | null;
  activeSessionExpiresAt?: Date | null;
  providerOrderId?: string | null;
  providerPaymentId?: string | null;
  providerMethod?: string;
  amount: number;
  amountPaise: number;
  currency: 'INR';
  attemptCount: number;
  maxAttempts: number;
  verifiedAt?: Date | null;
  verifiedSource?: 'checkout_verify' | 'provider_webhook' | 'provider_poll' | null;
  reconciliationState?: PaymentReconciliationState;
  reconciliationNote?: string;
  reconciliationUpdatedAt?: Date | null;
  lastError?: string;
  processedEventIds?: string[];
  attempts?: IPaymentAttemptRecord[];
}

export type DeliveryFailureCategory = 'temporary' | 'final' | 'delayed';

export type DeliveryFailureCode =
  | 'merchant_cannot_fulfil'
  | 'no_delivery_partner'
  | 'third_party_booking_failed'
  | 'provider_cancelled_booking'
  | 'customer_unavailable'
  | 'delivery_attempt_failed'
  | 'delivery_delayed'
  | 'provider_cannot_complete'
  | 'cancelled_before_dispatch';

export type DeliveryFailureStatus =
  | 'none'
  | 'delayed'
  | 'temporary_failure'
  | 'retry_scheduled'
  | 'final_failure'
  | 'cancelled'
  | 'resolved';

export type ProviderCancellationStatus =
  | 'not_applicable'
  | 'accepted'
  | 'pending'
  | 'rejected'
  | 'unavailable';

export interface IDeliveryFailureHistoryEntry {
  eventType:
    | 'reported'
    | 'delayed'
    | 'retry_requested'
    | 'retry_succeeded'
    | 'retry_failed'
    | 'escalated_final'
    | 'delivery_cancelled'
    | 'provider_cancel_synced'
    | 'resolved';
  code: DeliveryFailureCode;
  category: DeliveryFailureCategory;
  statusAfter: DeliveryFailureStatus;
  attemptNumber: number;
  retryNumber: number;
  actor: string;
  actorName?: string;
  actorRole: string;
  source: 'merchant' | 'driver' | 'admin' | 'customer' | 'provider_webhook' | 'provider_poll' | 'system';
  reason: string;
  note?: string;
  providerCancelStatus?: ProviderCancellationStatus;
  timestamp: Date;
}

export interface IOrderDeliveryFailure {
  status: DeliveryFailureStatus;
  code: DeliveryFailureCode | null;
  category: DeliveryFailureCategory | null;
  reason: string;
  note?: string;
  nextAction: string;
  source: 'merchant' | 'driver' | 'admin' | 'customer' | 'provider_webhook' | 'provider_poll' | 'system';
  attemptCount: number;
  maxAttempts: number;
  retryCount: number;
  maxRetries: number;
  canRetry: boolean;
  requiresManualAction: boolean;
  providerCancellationStatus: ProviderCancellationStatus;
  providerCancellationMessage?: string;
  reportedBy?: string | null;
  reportedByName?: string;
  reportedByRole?: string | null;
  reportedAt?: Date | null;
  lastAttemptAt?: Date | null;
  lastRetryAt?: Date | null;
  scheduledRetryFor?: Date | null;
  resolvedAt?: Date | null;
  cancelledAt?: Date | null;
  history?: IDeliveryFailureHistoryEntry[];
}

export interface IOrderAdminNote {
  _id: string;
  note: string;
  actor: string;
  actorName?: string;
  actorEmail?: string;
  actorRole: string;
  createdAt: Date;
}

export interface IOrderInvestigationHistoryEntry {
  action: 'escalated' | 'resolved' | 'reopened';
  priority: 'normal' | 'high' | 'critical';
  reason: string;
  actor: string;
  actorEmail?: string;
  actorRole: string;
  timestamp: Date;
}

export interface IOrderInvestigation {
  isEscalated: boolean;
  priority: 'normal' | 'high' | 'critical';
  reason?: string;
  flaggedBy?: string | null;
  flaggedByEmail?: string;
  flaggedAt?: Date | null;
  resolvedBy?: string | null;
  resolvedAt?: Date | null;
  resolutionNote?: string;
  history?: IOrderInvestigationHistoryEntry[];
}

export interface IOrder {
  _id: string;
  orderNumber: string;
  customer: string;
  customerName: string;
  business: string;
  businessName: string;
  items: IOrderItem[];
  subtotal: number;
  discount: number;
  taxAmount?: number;
  deliveryFee: number;
  capturedAmount?: number;
  refundedAmount?: number;
  refundVersion?: number;
  deliveryZoneId?: string | null;
  deliveryZoneName?: string;
  deliverySnapshot?: IOrderDeliverySnapshot | null;
  deliveryFulfillmentMode?: DeliveryFulfillmentMode | null;
  thirdPartyDelivery?: IOrderThirdPartyDelivery | null;
  deliveryDispatchSnapshot?: IDeliveryDispatchSnapshot | null;
  deliveryAssignment?: IDeliveryAssignment | null;
  dispatchedAt?: Date | null;
  outForDeliveryAt?: Date | null;
  deliveredAt?: Date | null;
  deliveryHandover?: IDeliveryHandover | null;
  pickupSnapshot?: IPickupSnapshot | null;
  readyForPickupAt?: Date | null;
  pickedUpAt?: Date | null;
  pickupHandover?: IPickupHandover | null;
  pickupOtp?: IPickupOtp | null;
  pricingSnapshot?: IOrderPricingSnapshot | null;
  financialSnapshot?: IOrderFinancialSnapshot | null;
  settlementId?: string | null;
  settlementStatus?: 'unsettled' | 'pending' | 'eligible' | 'processing' | 'completed' | 'failed' | 'reversed' | null;
  couponCode?: string | null;
  appliedOfferId?: string | null;
  appliedOfferTitle?: string;
  appliedOfferSnapshot?: {
    offerId: string;
    title: string;
    couponCode: string;
    ownershipType?: string;
    campaignId?: string | null;
    campaignTitle?: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    scope: string;
    minimumOrder: number;
    maximumDiscount: number | null;
    description: string;
  } | null;
  couponRestored?: boolean;
  couponRestoredAt?: Date | null;
  couponRestoredReason?: string;
  loyaltyPointsAwarded?: number;
  loyaltyPointsReversed?: number;
  loyaltyTransactionId?: string | null;
  totalAmount: number;
  deliveryType: 'delivery' | 'pickup';
  deliveryAddress?: {
    addressId?: string | null;
    fullName?: string;
    phone?: string;
    addressType?: string;
    label?: string;
    houseNumber?: string;
    street?: string;
    area?: string;
    landmark?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  phone: string;
  notes?: string;
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  paymentReference?: string | null;
  paymentConfirmedBy?: string | null;
  paymentConfirmedAt?: Date | null;
  paymentGateway?: IOrderPaymentGateway | null;
  offlinePayment?: IOfflinePayment | null;
  paymentHistory?: IOrderPaymentHistoryEntry[];
  orderStatus: 'Pending' | 'Accepted' | 'Preparing' | 'Ready' | 'Out for Delivery' | 'Completed' | 'Cancelled' | 'Rejected';
  lastStatusUpdateAt?: Date | null;
  statusHistory?: IOrderStatusHistoryEntry[];
  inventoryRestored?: boolean;
  inventoryRestoredAt?: Date | null;
  inventoryRestoredReason?: string;
  deliveryFailure?: IOrderDeliveryFailure | null;
  cancellationRequest?: ICancellationRequest | null;
  refundRequest?: IRefundRequest | null;
  refunds?: IRefundRequest[];
  adminNotes?: IOrderAdminNote[];
  investigation?: IOrderInvestigation | null;
  idempotencyKey?: string | null;
  idempotencyRequestHash?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const ALL_REFUND_STATUSES: RefundRequestStatus[] = [
  'Requested',
  'Under Review',
  'Approved',
  'Rejected',
  'Processing',
  'Pending',
  'Processed',
  'Successful',
  'Failed',
  'Cancelled',
];

const RefundRecordSchema = new Schema<IRefundRequest>(
  {
    refundId: { type: String, default: undefined },
    refundReference: { type: String, default: '' },
    orderReference: { type: String, default: '' },
    paymentReference: { type: String, default: null },
    idempotencyKey: { type: String, default: null },
    initiateIdempotencyKey: { type: String, default: null },
    status: {
      type: String,
      enum: ALL_REFUND_STATUSES,
      required: true,
    },
    reason: { type: String, required: true },
    explanation: { type: String, default: '' },
    merchantNote: { type: String, default: '' },
    merchantNoteBy: { type: String, default: null },
    merchantNoteAt: { type: Date, default: null },
    requestedAmount: { type: Number, required: true, min: 0 },
    approvedAmount: { type: Number, default: null, min: 0 },
    refundedAmount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'INR' },
    refundType: { type: String, enum: ['full', 'partial'], default: 'full' },
    isMockAdapter: { type: Boolean, default: false },
    providerKey: { type: String, default: null },
    requestedBy: { type: String, required: true },
    requestedAt: { type: Date, required: true, default: Date.now },
    underReviewBy: { type: String, default: null },
    underReviewAt: { type: Date, default: null },
    reviewedBy: { type: String, default: null },
    reviewedByRole: { type: String, default: null },
    reviewedAt: { type: Date, default: null },
    reviewNotes: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
    initiatedBy: { type: String, default: null },
    initiatedAt: { type: Date, default: null },
    processedBy: { type: String, default: null },
    processedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    failureReason: { type: String, default: '' },
    cancelledBy: { type: String, default: null },
    cancelledAt: { type: Date, default: null },
    cancellationReason: { type: String, default: '' },
    providerRefundReference: { type: String, default: null },
    providerRefundStatus: { type: String, default: null },
    providerTransactionDetails: { type: Schema.Types.Mixed, default: null },
    processedWebhookEventIds: { type: [String], default: [] },
    history: [
      {
        previousStatus: { type: String, default: null },
        newStatus: {
          type: String,
          enum: ALL_REFUND_STATUSES,
          required: true,
        },
        actor: { type: String, required: true },
        actorRole: { type: String, required: true },
        amount: { type: Number, default: null },
        reason: { type: String, default: '' },
        reference: { type: String, default: '' },
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { _id: false }
);

const OrderSchema = new Schema<IOrder>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  orderNumber: { type: String, required: true, unique: true, index: true },
  customer: { type: String, required: true },
  customerName: { type: String, required: true },
  business: { type: String, required: true },
  businessName: { type: String, required: true },
  items: [{
    product: { type: String, required: true },
    variantId: { type: String, default: null },
    variantName: { type: String, default: '' },
    variantOptions: { type: Schema.Types.Mixed, default: null },
    variantSku: { type: String, default: '' },
    sku: { type: String, default: '' },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: [0, 'Item price cannot be negative'] },
    originalPrice: { type: Number, default: null, min: [0, 'Original price cannot be negative'] },
    lineSubtotal: { type: Number, default: null, min: [0, 'Line subtotal cannot be negative'] },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Quantity must be at least 1'],
      validate: {
        validator: Number.isInteger,
        message: 'Quantity must be a whole integer',
      },
    },
    image: { type: String, default: '' },
  }],
  subtotal: { type: Number, required: true, min: [0, 'Subtotal cannot be negative'] },
  discount: { type: Number, default: 0, min: [0, 'Discount cannot be negative'] },
  taxAmount: { type: Number, default: 0, min: [0, 'Tax amount cannot be negative'] },
  deliveryFee: { type: Number, default: 0, min: [0, 'Delivery fee cannot be negative'] },
  capturedAmount: { type: Number, default: 0, min: [0, 'Captured amount cannot be negative'] },
  refundedAmount: { type: Number, default: 0, min: [0, 'Refunded amount cannot be negative'] },
  refundVersion: { type: Number, default: 0, min: 0 },
  deliveryZoneId: { type: String, default: null, index: true },
  deliveryZoneName: { type: String, default: '' },
  deliverySnapshot: { type: Schema.Types.Mixed, default: null },
  deliveryFulfillmentMode: {
    type: String,
    enum: ['merchant', 'third_party', null],
    default: null,
  },
  thirdPartyDelivery: {
    type: new Schema<IOrderThirdPartyDelivery>(
      {
        providerKey: { type: String, default: '' },
        providerLabel: { type: String, default: '' },
        isMockAdapter: { type: Boolean, default: false },
        status: {
          type: String,
          enum: [
            'not_requested',
            'quote_fetched',
            'booking_pending',
            'booked',
            'pickup_assigned',
            'picked_up',
            'in_transit',
            'delayed',
            'delivered',
            'cancelled',
            'failed',
          ],
          default: 'not_requested',
        },
        quoteId: { type: String, default: null },
        quotedCharge: { type: Number, default: null },
        deliveryCharge: { type: Number, default: null },
        currency: { type: String, default: 'INR' },
        bookingId: { type: String, default: null },
        trackingReference: { type: String, default: null },
        trackingUrl: { type: String, default: null },
        bookingIdempotencyKey: { type: String, default: null },
        bookingAttemptCount: { type: Number, default: 0, min: 0 },
        quotedAt: { type: Date, default: null },
        quoteExpiresAt: { type: Date, default: null },
        bookedAt: { type: Date, default: null },
        cancelledAt: { type: Date, default: null },
        failedAt: { type: Date, default: null },
        deliveredAt: { type: Date, default: null },
        lastProviderStatus: { type: String, default: '' },
        lastError: { type: String, default: '' },
        lastSequenceNumber: { type: Number, default: null },
        lastProviderEventAt: { type: Date, default: null },
        processedEventIds: { type: [String], default: [] },
        events: [
          {
            eventId: { type: String, default: undefined },
            source: {
              type: String,
              enum: ['merchant', 'provider_poll', 'provider_webhook', 'system'],
              default: 'system',
            },
            providerStatus: { type: String, default: '' },
            normalizedStatus: { type: String, required: true },
            mappedOrderStatus: { type: String, default: null },
            sequenceNumber: { type: Number, default: null },
            note: { type: String, default: '' },
            timestamp: { type: Date, default: Date.now },
          },
        ],
      },
      { _id: false }
    ),
    default: null,
  },
  deliveryDispatchSnapshot: { type: Schema.Types.Mixed, default: null },
  deliveryAssignment: {
    type: new Schema<IDeliveryAssignment>(
      {
        deliveryPersonId: { type: String, required: true },
        deliveryPersonName: { type: String, required: true },
        deliveryPersonPhone: { type: String, default: '' },
        assignedBy: { type: String, required: true },
        assignedByName: { type: String, default: '' },
        assignedByRole: { type: String, required: true },
        assignedAt: { type: Date, required: true },
        reassignmentCount: { type: Number, default: 0, min: 0 },
        history: [
          {
            previousDeliveryPersonId: { type: String, default: null },
            previousDeliveryPersonName: { type: String, default: '' },
            deliveryPersonId: { type: String, required: true },
            deliveryPersonName: { type: String, required: true },
            deliveryPersonPhone: { type: String, default: '' },
            assignedBy: { type: String, required: true },
            assignedByName: { type: String, default: '' },
            assignedByRole: { type: String, required: true },
            action: { type: String, enum: ['assigned', 'reassigned'], required: true },
            note: { type: String, default: '' },
            assignedAt: { type: Date, default: Date.now },
          },
        ],
      },
      { _id: false }
    ),
    default: null,
  },
  dispatchedAt: { type: Date, default: null },
  outForDeliveryAt: { type: Date, default: null },
  deliveredAt: { type: Date, default: null },
  deliveryHandover: {
    type: new Schema<IDeliveryHandover>(
      {
        completedAt: { type: Date, required: true },
        completedBy: { type: String, required: true },
        completedByName: { type: String, default: '' },
        completedByRole: { type: String, required: true },
        note: { type: String, default: '' },
      },
      { _id: false }
    ),
    default: null,
  },
  pickupSnapshot: { type: Schema.Types.Mixed, default: null },
  readyForPickupAt: { type: Date, default: null },
  pickedUpAt: { type: Date, default: null },
  pickupHandover: {
    type: new Schema<IPickupHandover>(
      {
        completedAt: { type: Date, required: true },
        completedBy: { type: String, required: true },
        completedByName: { type: String, default: '' },
        completedByRole: { type: String, required: true },
        verificationMethod: {
          type: String,
          enum: ['merchant_confirmation', 'otp'],
          default: 'merchant_confirmation',
        },
        otpVerified: { type: Boolean, default: false },
        verifiedAt: { type: Date, default: null },
        note: { type: String, default: '' },
      },
      { _id: false }
    ),
    default: null,
  },
  pickupOtp: {
    type: new Schema<IPickupOtp>(
      {
        otpHash: { type: String, required: true },
        salt: { type: String, required: true },
        generatedAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
        attemptCount: { type: Number, default: 0, min: 0 },
        maxAttempts: { type: Number, default: 5, min: 1 },
        lastAttemptAt: { type: Date, default: null },
        lockedUntil: { type: Date, default: null },
        resendCount: { type: Number, default: 0, min: 0 },
        maxResends: { type: Number, default: 3, min: 0 },
        lastResendAt: { type: Date, default: null },
        resendHistory: [
          {
            requestedAt: { type: Date, default: Date.now },
            actor: { type: String, required: true },
            previousExpiresAt: { type: Date, default: null },
            newExpiresAt: { type: Date, required: true },
            deliveryStatus: {
              type: String,
              enum: ['not_configured', 'sent', 'failed'],
              default: 'not_configured',
            },
            deliveryProvider: { type: String, default: null },
          },
        ],
        usedAt: { type: Date, default: null },
        verifiedAt: { type: Date, default: null },
        verifiedBy: { type: String, default: null },
        verifiedByName: { type: String, default: null },
        verifiedByRole: { type: String, default: null },
        delivery: {
          channel: { type: String, enum: ['email', 'sms', 'in_app'], default: 'email' },
          status: {
            type: String,
            enum: ['not_configured', 'sent', 'failed'],
            default: 'not_configured',
          },
          provider: { type: String, default: null },
          destinationHint: { type: String, default: '' },
          attemptedAt: { type: Date, default: null },
          deliveredAt: { type: Date, default: null },
          error: { type: String, default: '' },
        },
      },
      { _id: false }
    ),
    default: null,
  },
  pricingSnapshot: { type: Schema.Types.Mixed, default: null },
  financialSnapshot: { type: Schema.Types.Mixed, default: null },
  settlementId: { type: String, default: null, index: true },
  settlementStatus: {
    type: String,
    enum: ['unsettled', 'pending', 'eligible', 'processing', 'completed', 'failed', 'reversed', null],
    default: 'unsettled',
  },
  couponCode: { type: String, default: null },
  appliedOfferId: { type: String, default: null },
  appliedOfferTitle: { type: String, default: '' },
  appliedOfferSnapshot: { type: Schema.Types.Mixed, default: null },
  couponRestored: { type: Boolean, default: false },
  couponRestoredAt: { type: Date, default: null },
  couponRestoredReason: { type: String, default: '' },
  loyaltyPointsAwarded: { type: Number, default: 0, min: 0 },
  loyaltyPointsReversed: { type: Number, default: 0, min: 0 },
  loyaltyTransactionId: { type: String, default: null },
  totalAmount: { type: Number, required: true, min: [0, 'Total amount cannot be negative'] },
  deliveryType: { type: String, enum: ['delivery', 'pickup'], default: 'pickup' },
  deliveryAddress: {
    addressId: { type: String, default: null },
    fullName: String,
    phone: String,
    addressType: String,
    label: String,
    houseNumber: String,
    street: String,
    area: String,
    landmark: String,
    city: String,
    state: String,
    postalCode: String,
    country: String,
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
  },
  phone: { type: String, default: '' },
  notes: { type: String, default: '' },
  paymentMethod: { type: String, default: 'cod' },
  paymentStatus: { type: String, enum: ['pending', 'paid', 'failed', 'refunded'], default: 'pending' },
  paymentReference: { type: String, default: null },
  paymentConfirmedBy: { type: String, default: null },
  paymentConfirmedAt: { type: Date, default: null },
  paymentGateway: {
    type: new Schema<IOrderPaymentGateway>(
      {
        providerKey: { type: String, default: '' },
        providerLabel: { type: String, default: '' },
        isMockAdapter: { type: Boolean, default: false },
        status: {
          type: String,
          enum: [
            'pending',
            'processing',
            'authorized',
            'successful',
            'failed',
            'cancelled',
            'expired',
            'verification_required',
          ],
          default: 'pending',
        },
        activeProviderOrderId: { type: String, default: null },
        activeReceiptReference: { type: String, default: null },
        activeSessionExpiresAt: { type: Date, default: null },
        providerOrderId: { type: String, default: null },
        providerPaymentId: { type: String, default: null },
        providerMethod: { type: String, default: '' },
        amount: { type: Number, default: 0, min: 0 },
        amountPaise: { type: Number, default: 0, min: 0 },
        currency: { type: String, default: 'INR' },
        attemptCount: { type: Number, default: 0, min: 0 },
        maxAttempts: { type: Number, default: 5, min: 1 },
        verifiedAt: { type: Date, default: null },
        verifiedSource: {
          type: String,
          enum: ['checkout_verify', 'provider_webhook', 'provider_poll', null],
          default: null,
        },
        reconciliationState: {
          type: String,
          enum: [
            'none',
            'verification_required',
            'paid_after_cancellation',
            'amount_mismatch',
            'provider_discrepancy',
          ],
          default: 'none',
        },
        reconciliationNote: { type: String, default: '' },
        reconciliationUpdatedAt: { type: Date, default: null },
        lastError: { type: String, default: '' },
        processedEventIds: { type: [String], default: [] },
        attempts: [
          {
            attemptNumber: { type: Number, required: true, min: 1 },
            receiptReference: { type: String, required: true },
            idempotencyKey: { type: String, default: null },
            providerKey: { type: String, default: '' },
            providerLabel: { type: String, default: '' },
            providerOrderId: { type: String, required: true },
            providerPaymentId: { type: String, default: null },
            providerMethod: { type: String, default: '' },
            amount: { type: Number, required: true, min: 0 },
            amountPaise: { type: Number, required: true, min: 0 },
            currency: { type: String, default: 'INR' },
            status: {
              type: String,
              enum: [
                'pending',
                'processing',
                'authorized',
                'successful',
                'failed',
                'cancelled',
                'expired',
                'verification_required',
              ],
              required: true,
            },
            failureReason: { type: String, default: '' },
            initiatedAt: { type: Date, default: Date.now },
            expiresAt: { type: Date, default: null },
            updatedAt: { type: Date, default: Date.now },
            completedAt: { type: Date, default: null },
          },
        ],
      },
      { _id: false }
    ),
    default: null,
  },
  offlinePayment: {
    type: new Schema<IOfflinePayment>(
      {
        paymentMethod: { type: String, enum: ['cod', 'pay_at_store'], required: true },
        collectionStatus: {
          type: String,
          enum: ['pending_collection', 'collection_confirmed', 'failed', 'cancelled', 'refunded'],
          default: 'pending_collection',
        },
        outstandingAmount: { type: Number, default: 0, min: 0 },
        collectedAmount: { type: Number, default: 0, min: 0 },
        collectorId: { type: String, default: null },
        collectorName: { type: String, default: '' },
        collectorRole: { type: String, default: '' },
        collectionReference: { type: String, default: '' },
        collectionNotes: { type: String, default: '' },
        collectedAt: { type: Date, default: null },
        idempotencyKey: { type: String, default: null },
        issueReported: { type: Boolean, default: false },
        issueCode: { type: String, default: '' },
        issueReason: { type: String, default: '' },
        issueReportedBy: { type: String, default: null },
        issueReportedByName: { type: String, default: '' },
        issueReportedByRole: { type: String, default: null },
        issueReportedAt: { type: Date, default: null },
        history: [
          {
            eventType: {
              type: String,
              enum: ['created', 'collection_confirmed', 'issue_reported', 'failed', 'cancelled', 'refunded'],
              required: true,
            },
            previousStatus: { type: String, default: null },
            newStatus: {
              type: String,
              enum: ['pending_collection', 'collection_confirmed', 'failed', 'cancelled', 'refunded'],
              required: true,
            },
            paymentMethod: { type: String, enum: ['cod', 'pay_at_store'], required: true },
            amount: { type: Number, required: true, min: 0 },
            currency: { type: String, default: 'INR' },
            actor: { type: String, required: true },
            actorName: { type: String, default: '' },
            actorRole: { type: String, required: true },
            reference: { type: String, default: '' },
            issueCode: { type: String, default: '' },
            note: { type: String, default: '' },
            timestamp: { type: Date, default: Date.now },
          },
        ],
      },
      { _id: false }
    ),
    default: null,
  },
  paymentHistory: [{
    previousStatus: { type: String, default: null },
    newStatus: { type: String, enum: ['pending', 'paid', 'failed', 'refunded'], required: true },
    actor: { type: String, required: true },
    actorRole: { type: String, required: true },
    method: { type: String, required: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'INR' },
    reference: { type: String, default: '' },
    reason: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
  }],
  orderStatus: {
    type: String,
    enum: ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed', 'Cancelled', 'Rejected'],
    default: 'Pending',
    index: true,
  },
  lastStatusUpdateAt: { type: Date, default: Date.now },
  statusHistory: [{
    previousStatus: { type: String, default: null },
    newStatus: { type: String, required: true },
    actor: { type: String, required: true },
    actorRole: { type: String, required: true },
    source: { type: String, default: undefined },
    reason: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
  }],
  inventoryRestored: { type: Boolean, default: false },
  inventoryRestoredAt: { type: Date, default: null },
  inventoryRestoredReason: { type: String, default: '' },
  deliveryFailure: {
    type: new Schema<IOrderDeliveryFailure>(
      {
        status: {
          type: String,
          enum: [
            'none',
            'delayed',
            'temporary_failure',
            'retry_scheduled',
            'final_failure',
            'cancelled',
            'resolved',
          ],
          required: true,
          default: 'none',
        },
        code: {
          type: String,
          enum: [
            'merchant_cannot_fulfil',
            'no_delivery_partner',
            'third_party_booking_failed',
            'provider_cancelled_booking',
            'customer_unavailable',
            'delivery_attempt_failed',
            'delivery_delayed',
            'provider_cannot_complete',
            'cancelled_before_dispatch',
            null,
          ],
          default: null,
        },
        category: {
          type: String,
          enum: ['temporary', 'final', 'delayed', null],
          default: null,
        },
        reason: { type: String, default: '' },
        note: { type: String, default: '' },
        nextAction: { type: String, default: '' },
        source: {
          type: String,
          enum: ['merchant', 'driver', 'admin', 'customer', 'provider_webhook', 'provider_poll', 'system'],
          default: 'system',
        },
        attemptCount: { type: Number, default: 0, min: 0 },
        maxAttempts: { type: Number, default: 3, min: 1 },
        retryCount: { type: Number, default: 0, min: 0 },
        maxRetries: { type: Number, default: 3, min: 0 },
        canRetry: { type: Boolean, default: false },
        requiresManualAction: { type: Boolean, default: false },
        providerCancellationStatus: {
          type: String,
          enum: ['not_applicable', 'accepted', 'pending', 'rejected', 'unavailable'],
          default: 'not_applicable',
        },
        providerCancellationMessage: { type: String, default: '' },
        reportedBy: { type: String, default: null },
        reportedByName: { type: String, default: '' },
        reportedByRole: { type: String, default: null },
        reportedAt: { type: Date, default: null },
        lastAttemptAt: { type: Date, default: null },
        lastRetryAt: { type: Date, default: null },
        scheduledRetryFor: { type: Date, default: null },
        resolvedAt: { type: Date, default: null },
        cancelledAt: { type: Date, default: null },
        history: [
          {
            eventType: {
              type: String,
              enum: [
                'reported',
                'delayed',
                'retry_requested',
                'retry_succeeded',
                'retry_failed',
                'escalated_final',
                'delivery_cancelled',
                'provider_cancel_synced',
                'resolved',
              ],
              required: true,
            },
            code: { type: String, required: true },
            category: { type: String, enum: ['temporary', 'final', 'delayed'], required: true },
            statusAfter: { type: String, required: true },
            attemptNumber: { type: Number, default: 0 },
            retryNumber: { type: Number, default: 0 },
            actor: { type: String, required: true },
            actorName: { type: String, default: '' },
            actorRole: { type: String, required: true },
            source: {
              type: String,
              enum: ['merchant', 'driver', 'admin', 'customer', 'provider_webhook', 'provider_poll', 'system'],
              default: 'system',
            },
            reason: { type: String, default: '' },
            note: { type: String, default: '' },
            providerCancelStatus: { type: String, default: undefined },
            timestamp: { type: Date, default: Date.now },
          },
        ],
      },
      { _id: false }
    ),
    default: null,
  },
  cancellationRequest: {
    type: new Schema<ICancellationRequest>(
      {
        status: {
          type: String,
          enum: ['Requested', 'Approved', 'Rejected'],
          required: true,
        },
        reason: { type: String, required: true },
        explanation: { type: String, default: '' },
        requestedBy: { type: String, required: true },
        requestedAt: { type: Date, required: true, default: Date.now },
        reviewedBy: { type: String, default: null },
        reviewedByRole: { type: String, default: null },
        reviewedAt: { type: Date, default: null },
        rejectionReason: { type: String, default: '' },
        history: [
          {
            previousStatus: { type: String, default: null },
            newStatus: { type: String, enum: ['Requested', 'Approved', 'Rejected'], required: true },
            actor: { type: String, required: true },
            actorRole: { type: String, required: true },
            reason: { type: String, default: '' },
            timestamp: { type: Date, default: Date.now },
          },
        ],
      },
      { _id: false }
    ),
    default: null,
  },
  refundRequest: {
    type: RefundRecordSchema,
    default: null,
  },
  refunds: {
    type: [RefundRecordSchema],
    default: [],
  },
  adminNotes: [
    {
      _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
      note: { type: String, required: true, trim: true },
      actor: { type: String, required: true },
      actorName: { type: String, default: '' },
      actorEmail: { type: String, default: '' },
      actorRole: { type: String, required: true },
      createdAt: { type: Date, default: Date.now },
    },
  ],
  investigation: {
    type: new Schema<IOrderInvestigation>(
      {
        isEscalated: { type: Boolean, default: false, index: true },
        priority: {
          type: String,
          enum: ['normal', 'high', 'critical'],
          default: 'normal',
        },
        reason: { type: String, default: '' },
        flaggedBy: { type: String, default: null },
        flaggedByEmail: { type: String, default: '' },
        flaggedAt: { type: Date, default: null },
        resolvedBy: { type: String, default: null },
        resolvedAt: { type: Date, default: null },
        resolutionNote: { type: String, default: '' },
        history: [
          {
            action: {
              type: String,
              enum: ['escalated', 'resolved', 'reopened'],
              required: true,
            },
            priority: {
              type: String,
              enum: ['normal', 'high', 'critical'],
              default: 'normal',
            },
            reason: { type: String, required: true },
            actor: { type: String, required: true },
            actorEmail: { type: String, default: '' },
            actorRole: { type: String, required: true },
            timestamp: { type: Date, default: Date.now },
          },
        ],
      },
      { _id: false }
    ),
    default: null,
  },
  idempotencyKey: { type: String, default: undefined },
  idempotencyRequestHash: { type: String, default: undefined },
}, {
  timestamps: true,
  toJSON: {
    virtuals: true,
    transform: (_doc: any, ret: any) => {
      if (ret?.pickupOtp && typeof ret.pickupOtp === 'object') {
        delete ret.pickupOtp.otpHash;
        delete ret.pickupOtp.salt;
      }
      return ret;
    },
  },
  toObject: { virtuals: true },
});

OrderSchema.index({ createdAt: -1 });
OrderSchema.index({ customer: 1, createdAt: -1, _id: -1 });
OrderSchema.index({ customer: 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ paymentStatus: 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ paymentMethod: 1, paymentStatus: 1, createdAt: -1 });
OrderSchema.index({ business: 1, createdAt: -1 });
OrderSchema.index({ business: 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ business: 1, lastStatusUpdateAt: -1 });
OrderSchema.index({ business: 1, deliveryType: 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ business: 1, 'deliveryAssignment.deliveryPersonId': 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ 'deliveryAssignment.deliveryPersonId': 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ business: 1, 'thirdPartyDelivery.bookingId': 1 });
OrderSchema.index({ 'thirdPartyDelivery.trackingReference': 1 });
OrderSchema.index({ business: 1, paymentStatus: 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ business: 1, customer: 1, createdAt: -1 });
OrderSchema.index({ business: 1, 'deliveryFailure.status': 1, createdAt: -1 });
OrderSchema.index({ 'deliveryFailure.status': 1, createdAt: -1 });
OrderSchema.index({ 'paymentGateway.providerOrderId': 1 });
OrderSchema.index({ 'paymentGateway.providerPaymentId': 1 });
OrderSchema.index({ 'paymentGateway.activeReceiptReference': 1 });
OrderSchema.index({ business: 1, 'cancellationRequest.status': 1, createdAt: -1 });
OrderSchema.index({ business: 1, 'refundRequest.status': 1, createdAt: -1 });
OrderSchema.index({ 'refunds.refundId': 1 });
OrderSchema.index({ 'refunds.providerRefundReference': 1 });
OrderSchema.index({ 'refunds.status': 1, createdAt: -1 });
OrderSchema.index(
  { customer: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);

export const Order = mongoose.models.Order || mongoose.model<IOrder>('Order', OrderSchema);
