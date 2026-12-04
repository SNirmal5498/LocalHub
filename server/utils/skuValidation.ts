export const MAX_SKU_LENGTH = 80;

const SKU_ALLOWED_REGEX = /^[A-Z0-9][A-Z0-9._-]{0,79}$/;

export class SkuValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'SkuValidationError';
    this.statusCode = statusCode;
  }
}

/**
 * Consistent canonical SKU normalization rule across products, variants, and inventory:
 * 1. Trim leading and trailing whitespace.
 * 2. Collapse internal whitespace runs into single hyphens ("-").
 * 3. Convert letters to uppercase (e.g. "  kurta  m  olv " -> "KURTA-M-OLV").
 * 4. Validate length (<= 80) and allowed characters (A-Z, 0-9, "-", "_", "." starting with A-Z/0-9).
 */
export function normalizeSku(raw: unknown, fieldLabel = 'SKU'): string {
  if (raw === undefined || raw === null) {
    return '';
  }
  if (typeof raw !== 'string') {
    throw new SkuValidationError(`${fieldLabel} must be text.`);
  }

  const collapsed = raw.trim().replace(/\s+/g, '-').toUpperCase();
  if (!collapsed) {
    return '';
  }

  if (collapsed.length > MAX_SKU_LENGTH) {
    throw new SkuValidationError(`${fieldLabel} cannot exceed ${MAX_SKU_LENGTH} characters.`);
  }

  if (!SKU_ALLOWED_REGEX.test(collapsed)) {
    throw new SkuValidationError(
      `${fieldLabel} may contain only letters, numbers, hyphens (-), underscores (_), or dots (.), starting with a letter or number.`
    );
  }

  return collapsed;
}

/**
 * Computes deduplicated normalized SKU keys owned by a product document for DB unique indexing.
 * Excludes empty SKUs so legacy records without SKUs do not collide in partial unique indexes.
 */
export function computeProductSkuKeys(params: {
  hasVariants?: boolean;
  sku?: string | null;
  variants?: Array<{ sku?: string | null }>;
}): string[] {
  const keys = new Set<string>();

  const parentSku = params.sku ? String(params.sku).trim().replace(/\s+/g, '-').toUpperCase() : '';
  if (parentSku && SKU_ALLOWED_REGEX.test(parentSku)) {
    keys.add(parentSku);
  }

  if (Array.isArray(params.variants)) {
    for (const variant of params.variants) {
      const vSku = variant?.sku ? String(variant.sku).trim().replace(/\s+/g, '-').toUpperCase() : '';
      if (vSku && SKU_ALLOWED_REGEX.test(vSku)) {
        keys.add(vSku);
      }
    }
  }

  return Array.from(keys);
}

export function isDuplicateSkuKeyError(err: any): boolean {
  if (!err || err.code !== 11000) return false;
  const msg = String(err.message || '');
  const keyPattern = err.keyPattern && typeof err.keyPattern === 'object' ? Object.keys(err.keyPattern) : [];
  return (
    msg.includes('unique_active_sku_keys') ||
    msg.includes('skuKeys') ||
    keyPattern.includes('skuKeys') ||
    keyPattern.includes('sku') ||
    keyPattern.includes('variants.sku')
  );
}

export function formatDuplicateSkuDbMessage(err: any): string {
  const val = err?.keyValue?.skuKeys || err?.keyValue?.sku || err?.keyValue?.['variants.sku'];
  if (val) {
    return `SKU "${String(val)}" is already assigned to another product or variant. Every SKU must be unique.`;
  }
  return 'SKU is already assigned to another product or variant. Every SKU must be unique.';
}
