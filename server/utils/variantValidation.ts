import mongoose from 'mongoose';
import { validateImageAssetInput } from '../routes/upload.routes.js';
import { normalizeSku, SkuValidationError } from './skuValidation.js';

export const MAX_VARIANT_IMAGES = 6;
export const MAX_VARIANTS_PER_PRODUCT = 100;
export const MAX_VARIANT_COMBINATIONS_AT_ONCE = 50;

export interface VariantInput {
  _id?: unknown;
  name?: unknown;
  sku?: unknown;
  options?: unknown;
  price?: unknown;
  discountPrice?: unknown;
  stock?: unknown;
  images?: unknown;
  isActive?: unknown;
}

export interface SanitizedVariant {
  _id: string;
  name: string;
  sku: string;
  options: Record<string, string>;
  optionSignature: string;
  price: number;
  discountPrice: number | null;
  stock: number;
  images: string[];
  isActive: boolean;
}

export class VariantValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'VariantValidationError';
    this.statusCode = statusCode;
  }
}

const FORBIDDEN_OPTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function computeOptionSignature(options: Record<string, string>): string {
  return Object.entries(options)
    .map(([k, v]) => [k.trim().toLowerCase(), v.trim().toLowerCase()] as const)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}=${v}`)
    .join('|');
}

export function formatVariantLabel(options: Record<string, string>, explicitName?: string): string {
  if (explicitName && explicitName.trim()) {
    return explicitName.trim();
  }
  const values = Object.values(options)
    .map(v => String(v || '').trim())
    .filter(Boolean);
  return values.join(' / ') || 'Default';
}

export function sanitizeVariantOptions(rawOptions: unknown): {
  options: Record<string, string>;
  optionSignature: string;
  autoLabel: string;
} {
  if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
    throw new VariantValidationError('Variant options must be a non-empty key-value object.');
  }

  const entries = Object.entries(rawOptions as Record<string, unknown>);
  if (entries.length === 0) {
    throw new VariantValidationError('Each variant must include at least one attribute option (e.g., Size or Colour).');
  }
  if (entries.length > 10) {
    throw new VariantValidationError('A variant cannot define more than 10 attributes.');
  }

  const options: Record<string, string> = {};
  const seenKeysLower = new Set<string>();

  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey || '').trim();
    if (!key) {
      throw new VariantValidationError('Variant attribute names cannot be empty.');
    }
    if (key.length > 40) {
      throw new VariantValidationError(`Variant attribute name "${key}" exceeds 40 characters.`);
    }
    if (key.startsWith('$') || key.includes('.') || FORBIDDEN_OPTION_KEYS.has(key.toLowerCase())) {
      throw new VariantValidationError(`Variant attribute name "${key}" contains unsupported characters.`);
    }

    const keyLower = key.toLowerCase();
    if (seenKeysLower.has(keyLower)) {
      throw new VariantValidationError(`Duplicate variant attribute key "${key}" on the same variant.`);
    }
    seenKeysLower.add(keyLower);

    if (typeof rawVal !== 'string' && typeof rawVal !== 'number') {
      throw new VariantValidationError(`Option value for "${key}" must be text or a number.`);
    }
    const val = String(rawVal).trim();
    if (!val) {
      throw new VariantValidationError(`Option value for "${key}" cannot be empty.`);
    }
    if (val.length > 80) {
      throw new VariantValidationError(`Option value "${val}" for "${key}" exceeds 80 characters.`);
    }

    options[key] = val;
  }

  const optionSignature = computeOptionSignature(options);
  const autoLabel = Object.values(options).join(' / ');
  return { options, optionSignature, autoLabel };
}

function parseNonNegativeNumber(raw: unknown, fieldLabel: string): number {
  if (typeof raw === 'boolean' || raw === null || raw === undefined || String(raw).trim() === '') {
    throw new VariantValidationError(`${fieldLabel} is required.`);
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new VariantValidationError(`${fieldLabel} must be a valid non-negative number.`);
  }
  return Number(num.toFixed(2));
}

export function validateAndNormalizeVariant(
  input: VariantInput,
  options?: { existingId?: string }
): SanitizedVariant {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new VariantValidationError('Invalid variant object.');
  }

  const { options: sanitizedOptions, optionSignature, autoLabel } = sanitizeVariantOptions(input.options);
  const price = parseNonNegativeNumber(input.price, 'Variant price');

  let discountPrice: number | null = null;
  if (
    input.discountPrice !== undefined &&
    input.discountPrice !== null &&
    String(input.discountPrice).trim() !== ''
  ) {
    discountPrice = parseNonNegativeNumber(input.discountPrice, 'Variant discount price');
    if (discountPrice >= price && price > 0) {
      throw new VariantValidationError('Variant discount price must be strictly lower than regular variant price.');
    }
    if (price === 0 && discountPrice > 0) {
      throw new VariantValidationError('Variant discount price cannot exceed variant price.');
    }
  }

  let stock = 0;
  if (input.stock !== undefined && input.stock !== null && String(input.stock).trim() !== '') {
    if (typeof input.stock === 'boolean') {
      throw new VariantValidationError('Variant stock must be a non-negative whole integer.');
    }
    const parsedStock = Number(input.stock);
    if (!Number.isFinite(parsedStock) || !Number.isInteger(parsedStock) || parsedStock < 0) {
      throw new VariantValidationError('Variant stock must be a non-negative whole integer.');
    }
    stock = parsedStock;
  }

  let sku = '';
  if (input.sku !== undefined && input.sku !== null) {
    try {
      sku = normalizeSku(input.sku, 'Variant SKU');
    } catch (err: any) {
      throw new VariantValidationError(
        err instanceof SkuValidationError ? err.message : 'Invalid variant SKU.'
      );
    }
  }

  const images: string[] = [];
  if (input.images !== undefined && input.images !== null) {
    if (!Array.isArray(input.images)) {
      throw new VariantValidationError('Variant images must be an array of URLs.');
    }
    if (input.images.length > MAX_VARIANT_IMAGES) {
      throw new VariantValidationError(`A variant can have at most ${MAX_VARIANT_IMAGES} images.`);
    }
    const seenImgs = new Set<string>();
    for (const rawImg of input.images) {
      if (typeof rawImg === 'string' && !rawImg.trim()) continue;
      const checked = validateImageAssetInput(rawImg);
      if (!checked.valid) {
        throw new VariantValidationError(checked.message);
      }
      if (!seenImgs.has(checked.url)) {
        seenImgs.add(checked.url);
        images.push(checked.url);
      }
    }
  }

  let isActive = true;
  if (input.isActive !== undefined) {
    if (typeof input.isActive !== 'boolean') {
      throw new VariantValidationError('Variant active flag must be a boolean.');
    }
    isActive = input.isActive;
  }

  let name = autoLabel;
  if (input.name !== undefined && input.name !== null) {
    if (typeof input.name !== 'string') {
      throw new VariantValidationError('Variant name must be a string.');
    }
    const trimmed = input.name.trim();
    if (trimmed.length > 120) {
      throw new VariantValidationError('Variant name cannot exceed 120 characters.');
    }
    if (trimmed) {
      name = trimmed;
    }
  }

  const resolvedId =
    typeof input._id === 'string' && input._id.trim()
      ? input._id.trim()
      : options?.existingId || new mongoose.Types.ObjectId().toString();

  return {
    _id: resolvedId,
    name,
    sku,
    options: sanitizedOptions,
    optionSignature,
    price,
    discountPrice,
    stock,
    images,
    isActive,
  };
}

export function validateVariantCollection(rawVariants: unknown): SanitizedVariant[] {
  if (!Array.isArray(rawVariants)) {
    throw new VariantValidationError('Variants must be provided as an array.');
  }
  if (rawVariants.length > MAX_VARIANTS_PER_PRODUCT) {
    throw new VariantValidationError(`A single product cannot have more than ${MAX_VARIANTS_PER_PRODUCT} variants.`);
  }

  const normalized: SanitizedVariant[] = [];
  const seenIds = new Set<string>();
  const seenSignatures = new Map<string, string>();
  const seenSkus = new Set<string>();

  for (const raw of rawVariants) {
    const v = validateAndNormalizeVariant(raw as VariantInput);

    if (seenIds.has(v._id)) {
      throw new VariantValidationError(`Duplicate variant ID "${v._id}".`);
    }
    seenIds.add(v._id);

    const existingLabel = seenSignatures.get(v.optionSignature);
    if (existingLabel) {
      throw new VariantValidationError(
        `Duplicate variant combination: "${v.name}" conflicts with "${existingLabel}".`
      );
    }
    seenSignatures.set(v.optionSignature, v.name);

    if (v.sku) {
      const skuLower = v.sku.toLowerCase();
      if (seenSkus.has(skuLower)) {
        throw new VariantValidationError(`Duplicate variant SKU "${v.sku}" within this product.`);
      }
      seenSkus.add(skuLower);
    }

    normalized.push(v);
  }

  return normalized;
}

export function deriveVariantAttributes(variants: Array<{ options?: Record<string, string> }>): string[] {
  const seenLower = new Set<string>();
  const attributes: string[] = [];
  for (const variant of variants) {
    if (!variant.options || typeof variant.options !== 'object') continue;
    for (const rawKey of Object.keys(variant.options)) {
      const key = String(rawKey).trim();
      const lower = key.toLowerCase();
      if (key && !seenLower.has(lower)) {
        seenLower.add(lower);
        attributes.push(key);
      }
    }
  }
  return attributes;
}

export function getVariantEffectivePrice(variant: { price: number; discountPrice?: number | null }): number {
  if (
    variant.discountPrice !== null &&
    variant.discountPrice !== undefined &&
    Number.isFinite(variant.discountPrice) &&
    variant.discountPrice >= 0
  ) {
    return Number(variant.discountPrice);
  }
  return Number(variant.price);
}

export function computeProductSummaryFromVariants(variants: SanitizedVariant[]): {
  hasVariants: boolean;
  variantAttributes: string[];
  totalActiveStock: number;
  lowestEffectiveVariant: SanitizedVariant | null;
  minVariantPrice: number | null;
  maxVariantPrice: number | null;
} {
  if (!variants || variants.length === 0) {
    return {
      hasVariants: false,
      variantAttributes: [],
      totalActiveStock: 0,
      lowestEffectiveVariant: null,
      minVariantPrice: null,
      maxVariantPrice: null,
    };
  }

  const variantAttributes = deriveVariantAttributes(variants);
  const activeVariants = variants.filter(v => v.isActive);
  const totalActiveStock = activeVariants.reduce((sum, v) => sum + v.stock, 0);

  const pricingPool = activeVariants.filter(v => v.stock > 0);
  const candidates = pricingPool.length > 0 ? pricingPool : activeVariants.length > 0 ? activeVariants : variants;

  let lowestVariant: SanitizedVariant | null = null;
  let minPrice = Infinity;
  let maxPrice = -Infinity;

  for (const v of candidates) {
    const eff = getVariantEffectivePrice(v);
    if (eff < minPrice) {
      minPrice = eff;
      lowestVariant = v;
    }
    if (eff > maxPrice) {
      maxPrice = eff;
    }
  }

  return {
    hasVariants: true,
    variantAttributes,
    totalActiveStock,
    lowestEffectiveVariant: lowestVariant,
    minVariantPrice: Number.isFinite(minPrice) ? minPrice : null,
    maxVariantPrice: Number.isFinite(maxPrice) ? maxPrice : null,
  };
}

export interface AttributeGroupInput {
  name: string;
  values: string[];
}

export function buildVariantCombinations(
  groups: AttributeGroupInput[],
  maxCombinations = MAX_VARIANT_COMBINATIONS_AT_ONCE
): Array<{ options: Record<string, string>; optionSignature: string; name: string }> {
  if (!Array.isArray(groups) || groups.length === 0) {
    throw new VariantValidationError('At least one attribute group is required to generate variants.');
  }
  if (groups.length > 10) {
    throw new VariantValidationError('A variant cannot define more than 10 attributes.');
  }

  const normalizedGroups: Array<{ key: string; values: string[] }> = [];
  const seenKeysLower = new Set<string>();
  let totalProjected = 1;

  for (const grp of groups) {
    const key = typeof grp?.name === 'string' ? grp.name.trim() : '';
    if (!key) {
      throw new VariantValidationError('Attribute group names cannot be empty.');
    }
    if (key.length > 40 || key.startsWith('$') || key.includes('.') || FORBIDDEN_OPTION_KEYS.has(key.toLowerCase())) {
      throw new VariantValidationError(`Variant attribute name "${key}" is invalid.`);
    }
    const keyLower = key.toLowerCase();
    if (seenKeysLower.has(keyLower)) {
      throw new VariantValidationError(`Duplicate attribute group "${key}".`);
    }
    seenKeysLower.add(keyLower);

    const rawVals = Array.isArray(grp.values) ? grp.values : [];
    const uniqueVals: string[] = [];
    const seenValsLower = new Set<string>();
    for (const rv of rawVals) {
      const val = typeof rv === 'string' || typeof rv === 'number' ? String(rv).trim() : '';
      if (!val) continue;
      if (val.length > 80) {
        throw new VariantValidationError(`Option value "${val}" for "${key}" exceeds 80 characters.`);
      }
      const vLower = val.toLowerCase();
      if (!seenValsLower.has(vLower)) {
        seenValsLower.add(vLower);
        uniqueVals.push(val);
      }
    }
    if (uniqueVals.length === 0) {
      throw new VariantValidationError(`Attribute "${key}" must include at least one non-empty option value.`);
    }

    totalProjected *= uniqueVals.length;
    if (totalProjected > maxCombinations) {
      throw new VariantValidationError(
        `Combination count exceeds the maximum of ${maxCombinations} combinations per batch (${totalProjected} projected). Narrow your options first.`
      );
    }

    normalizedGroups.push({ key, values: uniqueVals });
  }

  let acc: Array<Record<string, string>> = [{}];
  for (const grp of normalizedGroups) {
    const next: Array<Record<string, string>> = [];
    for (const prefix of acc) {
      for (const val of grp.values) {
        next.push({ ...prefix, [grp.key]: val });
      }
    }
    acc = next;
  }

  return acc.map(options => ({
    options,
    optionSignature: computeOptionSignature(options),
    name: Object.values(options).join(' / '),
  }));
}
