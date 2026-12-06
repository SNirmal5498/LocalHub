import crypto from 'node:crypto';
import { OrderStatus } from '../../../models/Order.js';
import { computeHaversineKm, normalizePostalCode } from '../../deliveryZone.service.js';
import { fromPaise, toPaise } from '../../../utils/currency.js';
import {
  DeliveryProviderAdapter,
  DeliveryProviderAddress,
  DeliveryProviderConfigStatus,
  ProviderBookingResult,
  ProviderCancelBookingResult,
  ProviderCreateBookingInput,
  ProviderDeliveryQuote,
  ProviderServiceabilityResult,
  ProviderStatusResult,
  ProviderWebhookNormalizedEvent,
  ThirdPartyBookingStatus,
} from '../types.js';

export function mapThirdPartyStatusToOrderStatus(
  status: ThirdPartyBookingStatus
): OrderStatus | null {
  switch (status) {
    case 'picked_up':
    case 'in_transit':
      return 'Out for Delivery';
    case 'delivered':
      return 'Completed';
    default:
      return null;
  }
}

export function normalizeProviderEventStatus(rawStatus: unknown): ThirdPartyBookingStatus | null {
  if (typeof rawStatus !== 'string') return null;
  const s = rawStatus.trim().toLowerCase().replace(/[\s-]+/g, '_');
  switch (s) {
    case 'booked':
    case 'confirmed':
    case 'created':
      return 'booked';
    case 'pickup_assigned':
    case 'driver_assigned':
    case 'courier_assigned':
    case 'assigned':
      return 'pickup_assigned';
    case 'picked_up':
    case 'collected':
      return 'picked_up';
    case 'in_transit':
    case 'out_for_delivery':
    case 'dispatched':
      return 'in_transit';
    case 'delayed':
    case 'delivery_delayed':
      return 'delayed';
    case 'delivered':
    case 'completed':
      return 'delivered';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'failed':
    case 'delivery_failed':
    case 'rejected':
      return 'failed';
    default:
      return null;
  }
}

/**
 * Deterministic mock/test third-party delivery partner adapter.
 * Used strictly in test/sandbox environments when DELIVERY_PROVIDER_MODE="mock".
 * Never pretends to invoke a live courier API.
 */
export class MockDeliveryPartnerAdapter implements DeliveryProviderAdapter {
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly isMockAdapter = true;
  private readonly webhookSecret: string;
  private readonly bookings = new Map<
    string,
    {
      status: ThirdPartyBookingStatus;
      trackingReference: string;
      trackingUrl: string | null;
      updatedAt: Date;
    }
  >();

  constructor(options?: {
    providerKey?: string;
    providerLabel?: string;
    webhookSecret?: string;
  }) {
    this.providerKey = (
      options?.providerKey ||
      process.env.DELIVERY_PROVIDER_NAME ||
      'mock_courier'
    )
      .trim()
      .toLowerCase();
    this.providerLabel = (
      options?.providerLabel ||
      process.env.DELIVERY_PROVIDER_LABEL ||
      'Mock Courier Sandbox Partner'
    ).trim();
    this.webhookSecret = (
      options?.webhookSecret ??
      process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET ??
      ''
    ).trim();
  }

  getConfigStatus(): DeliveryProviderConfigStatus {
    return {
      configured: true,
      mode: 'mock',
      environment: 'sandbox',
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: true,
      missingEnvVars: [],
      message: `${this.providerLabel} (sandbox/mock test adapter) is active.`,
    };
  }

  async checkServiceability(params: {
    pickup: DeliveryProviderAddress;
    dropoff: DeliveryProviderAddress;
  }): Promise<ProviderServiceabilityResult> {
    const pickupPin = normalizePostalCode(params.pickup.postalCode);
    const dropPin = normalizePostalCode(params.dropoff.postalCode);
    const pickupCity = String(params.pickup.city || '').trim().toLowerCase();
    const dropCity = String(params.dropoff.city || '').trim().toLowerCase();

    if (!String(params.pickup.street || '').trim() || !pickupCity) {
      return {
        serviceable: false,
        providerKey: this.providerKey,
        providerLabel: this.providerLabel,
        isMockAdapter: true,
        reasonCode: 'MISSING_PICKUP_LOCATION',
        message: 'Merchant pickup dispatch street address and city are required for third-party delivery.',
      };
    }

    if (!String(params.dropoff.street || '').trim() || (!dropCity && !dropPin)) {
      return {
        serviceable: false,
        providerKey: this.providerKey,
        providerLabel: this.providerLabel,
        isMockAdapter: true,
        reasonCode: 'MISSING_DROPOFF_ADDRESS',
        message: 'Complete customer delivery address is required to check third-party courier coverage.',
      };
    }

    if (dropPin === '000000' || dropPin.startsWith('999')) {
      return {
        serviceable: false,
        providerKey: this.providerKey,
        providerLabel: this.providerLabel,
        isMockAdapter: true,
        reasonCode: 'UNSERVICEABLE_PIN',
        message: `${this.providerLabel} does not service PIN code ${dropPin}.`,
      };
    }

    if (
      typeof params.pickup.latitude === 'number' &&
      typeof params.pickup.longitude === 'number' &&
      typeof params.dropoff.latitude === 'number' &&
      typeof params.dropoff.longitude === 'number'
    ) {
      const distKm = computeHaversineKm(
        params.pickup.latitude,
        params.pickup.longitude,
        params.dropoff.latitude,
        params.dropoff.longitude
      );
      if (distKm > 35) {
        return {
          serviceable: false,
          providerKey: this.providerKey,
          providerLabel: this.providerLabel,
          isMockAdapter: true,
          reasonCode: 'DISTANCE_EXCEEDS_LIMIT',
          message: `Delivery distance (${distKm} km) exceeds ${this.providerLabel}'s 35 km local coverage limit.`,
        };
      }
    } else if (pickupCity && dropCity && pickupCity !== dropCity && !dropPin) {
      return {
        serviceable: false,
        providerKey: this.providerKey,
        providerLabel: this.providerLabel,
        isMockAdapter: true,
        reasonCode: 'INTERCITY_UNSUPPORTED',
        message: `${this.providerLabel} supports intra-city deliveries in ${params.pickup.city}.`,
      };
    }

    return {
      serviceable: true,
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: true,
      reasonCode: 'SERVICEABLE',
      message: `Serviceable by ${this.providerLabel} (sandbox simulation).`,
    };
  }

  async getQuote(params: {
    pickup: DeliveryProviderAddress;
    dropoff: DeliveryProviderAddress;
    orderSubtotal: number;
    itemsCount: number;
  }): Promise<ProviderDeliveryQuote> {
    const svc = await this.checkServiceability({
      pickup: params.pickup,
      dropoff: params.dropoff,
    });
    if (!svc.serviceable) {
      throw new Error(svc.message);
    }

    let chargePaise = 4900; // ₹49 base mock partner rate
    if (
      typeof params.pickup.latitude === 'number' &&
      typeof params.pickup.longitude === 'number' &&
      typeof params.dropoff.latitude === 'number' &&
      typeof params.dropoff.longitude === 'number'
    ) {
      const distKm = computeHaversineKm(
        params.pickup.latitude,
        params.pickup.longitude,
        params.dropoff.latitude,
        params.dropoff.longitude
      );
      chargePaise = Math.max(3500, toPaise(35 + Math.max(0, distKm - 2) * 8));
    } else {
      const samePin =
        normalizePostalCode(params.pickup.postalCode) &&
        normalizePostalCode(params.pickup.postalCode) ===
          normalizePostalCode(params.dropoff.postalCode);
      chargePaise = samePin ? 3900 : 5900;
    }

    const deliveryCharge = fromPaise(chargePaise);
    const quoteSeed = crypto
      .createHash('sha1')
      .update(`${params.pickup.postalCode}|${params.dropoff.postalCode}|${params.orderSubtotal}|${Date.now()}`)
      .digest('hex')
      .slice(0, 10)
      .toUpperCase();

    return {
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: true,
      quoteId: `MOCKQT-${quoteSeed}`,
      currency: 'INR',
      deliveryCharge,
      deliveryChargePaise: chargePaise,
      estimatedTimeMin: 30,
      estimatedTimeMax: 50,
      estimatedDeliveryTime: '30-50 mins',
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      rawSummary: `Mock sandbox quote from ${this.providerLabel}`,
    };
  }

  async createBooking(input: ProviderCreateBookingInput): Promise<ProviderBookingResult> {
    if (typeof input.notes === 'string' && input.notes.includes('[MOCK_FAIL_BOOKING]')) {
      return {
        success: false,
        providerKey: this.providerKey,
        providerLabel: this.providerLabel,
        isMockAdapter: true,
        bookingId: '',
        trackingReference: '',
        trackingUrl: null,
        status: 'failed',
        quoteId: input.quoteId || null,
        deliveryCharge: Number(input.expectedCharge || 0),
        bookedAt: new Date(),
        errorCode: 'MOCK_PROVIDER_REJECTED',
        errorMessage: 'Simulated third-party courier booking rejection for testing failure recovery.',
      };
    }

    const svc = await this.checkServiceability({
      pickup: input.pickup,
      dropoff: input.dropoff,
    });
    if (!svc.serviceable) {
      return {
        success: false,
        providerKey: this.providerKey,
        providerLabel: this.providerLabel,
        isMockAdapter: true,
        bookingId: '',
        trackingReference: '',
        trackingUrl: null,
        status: 'failed',
        quoteId: input.quoteId || null,
        deliveryCharge: Number(input.expectedCharge || 0),
        bookedAt: new Date(),
        errorCode: svc.reasonCode,
        errorMessage: svc.message,
      };
    }

    const quote =
      typeof input.expectedCharge === 'number' && input.expectedCharge >= 0
        ? null
        : await this.getQuote({
            pickup: input.pickup,
            dropoff: input.dropoff,
            orderSubtotal: input.orderTotal,
            itemsCount: input.itemsCount,
          });

    const hashId = crypto
      .createHash('sha1')
      .update(`${input.orderId}:${input.idempotencyKey}`)
      .digest('hex')
      .slice(0, 10)
      .toUpperCase();
    const bookingId = `MOCKBK-${hashId}`;
    const trackingReference = `TRK-${hashId}`;
    const trackingUrl = null; // Mock adapter has no live external tracking web page
    const now = new Date();

    this.bookings.set(bookingId, {
      status: 'booked',
      trackingReference,
      trackingUrl,
      updatedAt: now,
    });

    return {
      success: true,
      providerKey: this.providerKey,
      providerLabel: this.providerLabel,
      isMockAdapter: true,
      bookingId,
      trackingReference,
      trackingUrl,
      status: 'booked',
      quoteId: input.quoteId || quote?.quoteId || null,
      deliveryCharge:
        typeof input.expectedCharge === 'number' && input.expectedCharge >= 0
          ? input.expectedCharge
          : quote?.deliveryCharge ?? 49,
      estimatedTimeMin: quote?.estimatedTimeMin ?? 30,
      estimatedTimeMax: quote?.estimatedTimeMax ?? 50,
      estimatedDeliveryTime: quote?.estimatedDeliveryTime ?? '30-50 mins',
      bookedAt: now,
    };
  }

  async cancelBooking(params: {
    bookingId: string;
    trackingReference?: string;
    reason?: string;
  }): Promise<ProviderCancelBookingResult> {
    const existing = this.bookings.get(params.bookingId);
    const reasonText = typeof params.reason === 'string' ? params.reason : '';
    const bookingIdText = typeof params.bookingId === 'string' ? params.bookingId : '';
    const now = new Date();

    if (reasonText.includes('[MOCK_CANCEL_UNAVAILABLE]') || bookingIdText.includes('MOCKUNAVAIL')) {
      return {
        cancelled: false,
        cancelStatus: 'unavailable',
        status: existing?.status || 'booked',
        cancelledAt: null,
        message: 'Courier cancellation endpoint is currently unavailable. Please retry or contact courier support.',
      };
    }

    if (reasonText.includes('[MOCK_CANCEL_PENDING]') || bookingIdText.includes('MOCKPENDING')) {
      return {
        cancelled: false,
        cancelStatus: 'pending',
        status: existing?.status || 'booked',
        cancelledAt: null,
        message: 'Cancellation requested with courier partner and awaiting confirmation.',
      };
    }

    if (
      reasonText.includes('[MOCK_CANCEL_REJECT]') ||
      bookingIdText.includes('MOCKREJECT') ||
      existing?.status === 'delivered'
    ) {
      return {
        cancelled: false,
        cancelStatus: 'rejected',
        status: existing?.status || 'in_transit',
        cancelledAt: null,
        message: 'Courier partner rejected cancellation because parcel is already in final transit or delivered.',
      };
    }

    if (existing) {
      existing.status = 'cancelled';
      existing.updatedAt = now;
    }
    return {
      cancelled: true,
      cancelStatus: 'accepted',
      status: 'cancelled',
      cancelledAt: now,
      message: `Mock booking ${params.bookingId} cancelled cleanly.`,
    };
  }

  async getBookingStatus(params: {
    bookingId: string;
    trackingReference?: string;
  }): Promise<ProviderStatusResult> {
    const existing = this.bookings.get(params.bookingId);
    const normalized: ThirdPartyBookingStatus = existing?.status || 'booked';
    return {
      providerKey: this.providerKey,
      bookingId: params.bookingId,
      trackingReference: existing?.trackingReference || params.trackingReference || '',
      trackingUrl: existing?.trackingUrl || null,
      providerStatus: normalized.toUpperCase(),
      normalizedStatus: normalized,
      mappedOrderStatus: mapThirdPartyStatusToOrderStatus(normalized),
      updatedAt: existing?.updatedAt || new Date(),
      message: `Current simulated status: ${normalized}`,
    };
  }

  verifyWebhookSignature(params: {
    rawBody: string;
    signatureHeader: string;
  }): boolean {
    if (!this.webhookSecret || !params.signatureHeader) {
      return false;
    }
    const cleanSig = params.signatureHeader.trim().replace(/^sha256=/i, '');
    const expected = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(params.rawBody)
      .digest('hex');
    const sigBuf = Buffer.from(cleanSig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }

  parseAndNormalizeWebhook(payload: Record<string, any>): ProviderWebhookNormalizedEvent {
    const eventId = typeof payload.eventId === 'string' ? payload.eventId.trim() : '';
    const rawStatus = payload.status ?? payload.providerStatus;
    const normalizedStatus = normalizeProviderEventStatus(rawStatus);
    if (!eventId || !normalizedStatus) {
      throw new Error('Webhook payload must contain valid eventId and recognized status.');
    }

    const seqNum =
      payload.sequenceNumber !== undefined && payload.sequenceNumber !== null
        ? Number(payload.sequenceNumber)
        : null;
    const parsedTs = payload.timestamp ? new Date(payload.timestamp) : new Date();
    const eventTimestamp = Number.isNaN(parsedTs.getTime()) ? new Date() : parsedTs;

    return {
      eventId,
      providerKey: this.providerKey,
      bookingId: typeof payload.bookingId === 'string' ? payload.bookingId.trim() : undefined,
      trackingReference:
        typeof payload.trackingReference === 'string' ? payload.trackingReference.trim() : undefined,
      trackingUrl:
        typeof payload.trackingUrl === 'string' && /^https?:\/\//i.test(payload.trackingUrl.trim())
          ? payload.trackingUrl.trim()
          : null,
      orderId: typeof payload.orderId === 'string' ? payload.orderId.trim() : undefined,
      providerStatus: String(rawStatus),
      normalizedStatus,
      mappedOrderStatus: mapThirdPartyStatusToOrderStatus(normalizedStatus),
      sequenceNumber: seqNum !== null && Number.isFinite(seqNum) ? seqNum : null,
      eventTimestamp,
      failureReason:
        typeof payload.failureReason === 'string' ? payload.failureReason.trim().slice(0, 300) : undefined,
      note: typeof payload.note === 'string' ? payload.note.trim().slice(0, 300) : undefined,
    };
  }
}
