import { DeliveryProviderAddress } from './types.js';

export function buildProviderPickupAddress(business: any): DeliveryProviderAddress {
  return {
    businessName: String(business?.name || '').trim(),
    contactName: String(business?.name || '').trim(),
    contactPhone: String(business?.phone || '').trim(),
    street: String(business?.address || '').trim(),
    city: String(business?.city || '').trim(),
    state: String(business?.state || '').trim(),
    postalCode: String(business?.postalCode || '').trim(),
    country: String(business?.country || 'India').trim() || 'India',
    latitude: typeof business?.latitude === 'number' ? business.latitude : null,
    longitude: typeof business?.longitude === 'number' ? business.longitude : null,
  };
}

export function buildProviderDropoffAddress(
  addr: any,
  fallbackName = '',
  fallbackPhone = ''
): DeliveryProviderAddress {
  return {
    contactName: String(addr?.fullName || fallbackName || '').trim(),
    contactPhone: String(addr?.phone || fallbackPhone || '').trim(),
    street: String(addr?.street || '').trim(),
    area: String(addr?.area || '').trim(),
    landmark: String(addr?.landmark || '').trim(),
    city: String(addr?.city || '').trim(),
    state: String(addr?.state || '').trim(),
    postalCode: String(addr?.postalCode || '').trim(),
    country: String(addr?.country || 'India').trim() || 'India',
    latitude: typeof addr?.latitude === 'number' ? addr.latitude : null,
    longitude: typeof addr?.longitude === 'number' ? addr.longitude : null,
  };
}

/**
 * Sanitizes third-party delivery tracking details for different caller roles.
 * Never exposes internal event deduction lists or sensitive provider metadata to customers.
 */
export function serializeThirdPartyDeliveryForCaller(
  tp: any,
  viewer: 'customer' | 'merchant' | 'admin'
) {
  if (!tp || typeof tp !== 'object') return null;
  const base = {
    providerKey: tp.providerKey || '',
    providerLabel: tp.providerLabel || '',
    isMockAdapter: Boolean(tp.isMockAdapter),
    status: tp.status || 'not_requested',
    quoteId: tp.quoteId || null,
    quotedCharge: typeof tp.quotedCharge === 'number' ? tp.quotedCharge : null,
    deliveryCharge: typeof tp.deliveryCharge === 'number' ? tp.deliveryCharge : null,
    currency: tp.currency || 'INR',
    trackingReference: tp.trackingReference || null,
    trackingUrl:
      typeof tp.trackingUrl === 'string' && /^https?:\/\//i.test(tp.trackingUrl.trim())
        ? tp.trackingUrl.trim()
        : null,
    quotedAt: tp.quotedAt || null,
    quoteExpiresAt: tp.quoteExpiresAt || null,
    bookedAt: tp.bookedAt || null,
    cancelledAt: tp.cancelledAt || null,
    deliveredAt: tp.deliveredAt || null,
    lastProviderStatus: tp.lastProviderStatus || '',
    events: Array.isArray(tp.events)
      ? tp.events.map((ev: any) => ({
          source: ev.source || 'system',
          providerStatus: ev.providerStatus || '',
          normalizedStatus: ev.normalizedStatus || 'not_requested',
          mappedOrderStatus: ev.mappedOrderStatus || null,
          note: ev.note || '',
          timestamp: ev.timestamp,
        }))
      : [],
  };

  if (viewer === 'customer') {
    return base;
  }

  return {
    ...base,
    bookingId: tp.bookingId || null,
    bookingAttemptCount: Number(tp.bookingAttemptCount || 0),
    failedAt: tp.failedAt || null,
    lastError: tp.lastError || '',
  };
}
