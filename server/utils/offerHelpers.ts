import crypto from 'node:crypto';

export class OfferValidationError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'OFFER_ERROR') {
    super(message);
    this.name = 'OfferValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const COUPON_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;

/**
 * Generates a cryptographically random, uppercase coupon code safely matching COUPON_CODE_REGEX.
 */
export function generateSafeCouponCodeCandidate(prefix = 'LH'): string {
  const cleanPrefix = String(prefix || 'LH')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 10) || 'LH';
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${cleanPrefix}-${suffix}`;
}

/**
 * Consistent normalization rule for coupon codes:
 * Trim leading/trailing spaces, strip internal spaces, and convert to uppercase.
 * Rejects comma/semicolon-separated stacking attempts cleanly.
 */
export function normalizeCouponCode(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new OfferValidationError('Coupon code must be text.');
  }
  if (/[,;+|]/.test(raw)) {
    throw new OfferValidationError(
      'Only one coupon code may be applied per order. Multiple stacked coupons are not permitted.',
      400,
      'COUPON_STACKING_NOT_ALLOWED'
    );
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

export type OfferLifecycleStatus = 'active' | 'scheduled' | 'expired' | 'paused' | 'suspended';

export function computeOfferLifecycleStatus(
  offer: {
    isActive?: boolean;
    isSuspendedByAdmin?: boolean;
    startDate?: string | Date | null;
    endDate?: string | Date | null;
  },
  now = new Date()
): OfferLifecycleStatus {
  if (offer?.isSuspendedByAdmin) return 'suspended';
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
