export class OfferValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'OfferValidationError';
    this.statusCode = statusCode;
  }
}

const COUPON_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;

/**
 * Consistent normalization rule for coupon codes:
 * Trim leading/trailing spaces, strip internal spaces, and convert to uppercase.
 */
export function normalizeCouponCode(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new OfferValidationError('Coupon code must be text.');
  }
  const normalized = raw.trim().replace(/\s+/g, '').toUpperCase();
  if (!normalized) return '';
  if (!COUPON_CODE_REGEX.test(normalized)) {
    throw new OfferValidationError(
      'Coupon code must be 2–32 characters using uppercase letters, numbers, hyphens (-), or underscores (_).'
    );
  }
  return normalized;
}

export type OfferLifecycleStatus = 'active' | 'scheduled' | 'expired' | 'paused';

export function computeOfferLifecycleStatus(
  offer: { isActive?: boolean; startDate?: string | Date | null; endDate?: string | Date | null },
  now = new Date()
): OfferLifecycleStatus {
  if (!offer?.isActive) return 'paused';
  if (offer.endDate && new Date(offer.endDate) < now) return 'expired';
  if (offer.startDate && new Date(offer.startDate) > now) return 'scheduled';
  return 'active';
}

export function isOfferExhausted(offer: {
  usageLimit?: number | null;
  usedCount?: number | null;
}): boolean {
  if (
    offer?.usageLimit !== null &&
    offer?.usageLimit !== undefined &&
    Number.isFinite(Number(offer.usageLimit)) &&
    Number(offer.usageLimit) > 0
  ) {
    return Number(offer.usedCount || 0) >= Number(offer.usageLimit);
  }
  return false;
}

/**
 * Determines whether a merchant offer is currently active, within its validity window,
 * and not yet exhausted by its total usage cap.
 */
export function isOfferCurrentlyValid(offer: any, now = new Date()): boolean {
  if (computeOfferLifecycleStatus(offer, now) !== 'active') return false;
  if (isOfferExhausted(offer)) return false;
  return true;
}

/**
 * Escapes user-supplied regex metacharacters so partial search patterns are safe in MongoDB queries.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
