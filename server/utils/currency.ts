/**
 * Backend Indian Rupee (INR / ₹) Currency Utility
 * Uses Intl.NumberFormat with 'en-IN' locale and INR currency.
 */

export const CURRENCY_SYMBOL = '₹';
export const CURRENCY_CODE = 'INR';
export const CURRENCY_LOCALE = 'en-IN';

export const inrFormatter = new Intl.NumberFormat(CURRENCY_LOCALE, {
  style: 'currency',
  currency: CURRENCY_CODE,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatCurrency(
  amount: number | string | null | undefined,
  options?: Intl.NumberFormatOptions
): string {
  const numeric = typeof amount === 'string' ? parseFloat(amount) : amount;
  if (numeric === null || numeric === undefined || isNaN(numeric)) {
    return inrFormatter.format(0);
  }

  if (options) {
    return new Intl.NumberFormat(CURRENCY_LOCALE, {
      style: 'currency',
      currency: CURRENCY_CODE,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      ...options,
    }).format(numeric);
  }

  return inrFormatter.format(numeric);
}

/**
 * Converts an INR amount to integer minor units (paise) to avoid IEEE-754 floating-point drift.
 */
export function toPaise(amountInInr: unknown): number {
  const num = Number(amountInInr || 0);
  if (!Number.isFinite(num)) return 0;
  const eps = num >= 0 ? Number.EPSILON : -Number.EPSILON;
  return Math.round((num + eps) * 100);
}

/**
 * Converts integer minor units (paise) back to INR rupees (exact up to 2 decimal places).
 */
export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

/**
 * Applies a percentage rate cleanly in integer paise with half-up rounding.
 */
export function percentOfPaise(basePaise: number, ratePercent: number): number {
  if (!Number.isFinite(basePaise) || !Number.isFinite(ratePercent)) return 0;
  return Math.round((basePaise * ratePercent) / 100);
}

/**
 * Rounds any numeric rupee value to 2 decimal places via integer paise conversion.
 */
export function roundInr(amountInInr: unknown): number {
  return fromPaise(toPaise(amountInInr));
}
