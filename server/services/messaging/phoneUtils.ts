import crypto from 'node:crypto';

const E164_STRICT_RE = /^\+[1-9]\d{7,14}$/;
const INDIA_10_DIGIT_MOBILE_RE = /^[6-9]\d{9}$/;

/**
 * Normalizes and validates phone numbers into strict E.164 format (+country + subscriber digits).
 * Defaults bare 10-digit Indian mobile numbers (e.g. 9876543210) to +91 while requiring
 * explicit +<countryCode> for international numbers.
 */
export function normalizeAndValidateE164Phone(
  rawPhone: unknown,
  defaultCountryCode = '+91'
): { valid: true; e164: string } | { valid: false; error: string } {
  if (typeof rawPhone !== 'string') {
    return { valid: false, error: 'Phone number must be a string.' };
  }
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return { valid: false, error: 'Phone number is missing.' };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { valid: false, error: 'Phone number contains invalid line breaks.' };
  }

  let compact = trimmed.replace(/[\s\-().]/g, '');
  if (compact.startsWith('00')) {
    compact = `+${compact.slice(2)}`;
  }

  if (!compact.startsWith('+')) {
    if (INDIA_10_DIGIT_MOBILE_RE.test(compact)) {
      compact = `${defaultCountryCode}${compact}`;
    } else if (/^91[6-9]\d{9}$/.test(compact)) {
      compact = `+${compact}`;
    } else {
      return {
        valid: false,
        error: 'Phone number must include country code in E.164 format (e.g. +919876543210).',
      };
    }
  }

  if (!E164_STRICT_RE.test(compact)) {
    return {
      valid: false,
      error: 'Phone number is not a valid E.164 number (8–15 digits with country code).',
    };
  }

  return { valid: true, e164: compact };
}

export function maskPhoneForLog(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\s+/g, '');
  if (digits.length <= 4) return '****';
  const prefix = digits.startsWith('+') ? digits.slice(0, 3) : '';
  const suffix = digits.slice(-4);
  return `${prefix}******${suffix}`;
}

export function hashPhoneForLog(rawPhone: string): string {
  return crypto
    .createHash('sha256')
    .update(String(rawPhone || '').trim())
    .digest('hex');
}
