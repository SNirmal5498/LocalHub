import { OrderStatus } from '../../models/Order.js';

export type ThirdPartyBookingStatus =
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

export type DeliveryProviderMode = 'disabled' | 'mock' | 'external';

export interface DeliveryProviderConfigStatus {
  configured: boolean;
  mode: DeliveryProviderMode;
  environment: 'sandbox' | 'production' | 'unconfigured';
  providerKey: string | null;
  providerLabel: string;
  isMockAdapter: boolean;
  missingEnvVars: string[];
  message: string;
}

export interface DeliveryProviderAddress {
  businessName?: string;
  contactName?: string;
  contactPhone?: string;
  street: string;
  area?: string;
  landmark?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface ProviderServiceabilityResult {
  serviceable: boolean;
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  reasonCode: string;
  message: string;
}

export interface ProviderDeliveryQuote {
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  quoteId: string;
  currency: 'INR';
  deliveryCharge: number;
  deliveryChargePaise: number;
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  estimatedDeliveryTime: string;
  expiresAt: Date;
  rawSummary?: string;
}

export interface ProviderCreateBookingInput {
  orderId: string;
  orderNumber: string;
  businessId: string;
  pickup: DeliveryProviderAddress;
  dropoff: DeliveryProviderAddress;
  quoteId?: string | null;
  expectedCharge?: number | null;
  itemsCount: number;
  orderTotal: number;
  paymentMethod: string;
  idempotencyKey: string;
  notes?: string;
}

export interface ProviderBookingResult {
  success: boolean;
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  bookingId: string;
  trackingReference: string;
  trackingUrl: string | null;
  status: ThirdPartyBookingStatus;
  quoteId?: string | null;
  deliveryCharge: number;
  estimatedTimeMin?: number | null;
  estimatedTimeMax?: number | null;
  estimatedDeliveryTime?: string;
  bookedAt: Date;
  errorCode?: string;
  errorMessage?: string;
}

export type ProviderCancellationOutcomeStatus =
  | 'accepted'
  | 'pending'
  | 'rejected'
  | 'unavailable';

export interface ProviderCancelBookingResult {
  cancelled: boolean;
  cancelStatus?: ProviderCancellationOutcomeStatus;
  status: ThirdPartyBookingStatus;
  cancelledAt: Date | null;
  message: string;
}

export interface ProviderStatusResult {
  providerKey: string;
  bookingId: string;
  trackingReference: string;
  trackingUrl: string | null;
  providerStatus: string;
  normalizedStatus: ThirdPartyBookingStatus;
  mappedOrderStatus: OrderStatus | null;
  updatedAt: Date;
  message?: string;
}

export interface ProviderWebhookNormalizedEvent {
  eventId: string;
  providerKey: string;
  bookingId?: string;
  trackingReference?: string;
  trackingUrl?: string | null;
  orderId?: string;
  providerStatus: string;
  normalizedStatus: ThirdPartyBookingStatus;
  mappedOrderStatus: OrderStatus | null;
  sequenceNumber?: number | null;
  eventTimestamp: Date;
  failureReason?: string;
  note?: string;
}

export interface DeliveryProviderAdapter {
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly isMockAdapter: boolean;
  getConfigStatus(): DeliveryProviderConfigStatus;
  checkServiceability(params: {
    pickup: DeliveryProviderAddress;
    dropoff: DeliveryProviderAddress;
    orderSubtotal?: number;
  }): Promise<ProviderServiceabilityResult>;
  getQuote(params: {
    pickup: DeliveryProviderAddress;
    dropoff: DeliveryProviderAddress;
    orderSubtotal: number;
    itemsCount: number;
  }): Promise<ProviderDeliveryQuote>;
  createBooking(input: ProviderCreateBookingInput): Promise<ProviderBookingResult>;
  cancelBooking(params: {
    bookingId: string;
    trackingReference?: string;
    reason?: string;
  }): Promise<ProviderCancelBookingResult>;
  getBookingStatus(params: {
    bookingId: string;
    trackingReference?: string;
  }): Promise<ProviderStatusResult>;
  verifyWebhookSignature(params: {
    rawBody: string;
    signatureHeader: string;
    headers: Record<string, string | string[] | undefined>;
  }): boolean;
  parseAndNormalizeWebhook(payload: Record<string, any>): ProviderWebhookNormalizedEvent;
}
