import { Category } from '../db/db.js';
import { validateImageAssetInput } from '../routes/upload.routes.js';
import { doesCategoryMatch, slugifyCategory } from '../services/productQuery.js';

export const MAX_PRODUCT_IMAGES = 8;
export const MAX_PRODUCT_TAGS = 15;
export const MAX_PRODUCT_ATTRIBUTES = 15;
export const DEFAULT_LOW_STOCK_THRESHOLD = 5;

const FORBIDDEN_ATTR_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export class ProductValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ProductValidationError';
    this.statusCode = statusCode;
  }
}

export function validateProductName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ProductValidationError('Product name is required.');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ProductValidationError('Product name cannot be empty.');
  }
  if (trimmed.length > 160) {
    throw new ProductValidationError('Product name must be at most 160 characters.');
  }
  return trimmed;
}

export function validateOptionalText(raw: unknown, label: string, maxLen: number): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new ProductValidationError(`${label} must be text.`);
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLen) {
    throw new ProductValidationError(`${label} must be at most ${maxLen} characters.`);
  }
  return trimmed;
}

export function parseProductPrice(raw: unknown, fieldLabel = 'Product price'): number {
  if (typeof raw === 'boolean' || raw === null || raw === undefined || String(raw).trim() === '') {
    throw new ProductValidationError(`${fieldLabel} is required.`);
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new ProductValidationError(`${fieldLabel} must be a valid non-negative number.`);
  }
  return Number(num.toFixed(2));
}

export function parseOptionalDiscountPrice(raw: unknown, regularPrice: number): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  if (typeof raw === 'boolean') {
    throw new ProductValidationError('Discount price must be a valid non-negative number.');
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > regularPrice) {
    throw new ProductValidationError('Discount price must be non-negative and cannot exceed regular price.');
  }
  return Number(parsed.toFixed(2));
}

export function parseWholeNonNegativeInt(raw: unknown, fieldLabel: string): number {
  if (typeof raw === 'boolean' || raw === null || raw === undefined || String(raw).trim() === '') {
    throw new ProductValidationError(`${fieldLabel} is required.`);
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
    throw new ProductValidationError(`${fieldLabel} must be a non-negative whole integer.`);
  }
  return parsed;
}

export function validateProductImages(rawImages: unknown): string[] {
  if (rawImages === undefined || rawImages === null) return [];
  if (!Array.isArray(rawImages)) {
    throw new ProductValidationError('Product images must be an array.');
  }
  if (rawImages.length > MAX_PRODUCT_IMAGES) {
    throw new ProductValidationError(`A product can have at most ${MAX_PRODUCT_IMAGES} images.`);
  }

  const sanitized: string[] = [];
  const seen = new Set<string>();
  for (const item of rawImages) {
    if (typeof item === 'string' && !item.trim()) continue;
    const checked = validateImageAssetInput(item);
    if (!checked.valid) {
      throw new ProductValidationError(checked.message);
    }
    if (!seen.has(checked.url)) {
      seen.add(checked.url);
      sanitized.push(checked.url);
    }
  }
  return sanitized;
}

export function validateProductTags(rawTags: unknown): string[] {
  if (rawTags === undefined || rawTags === null) return [];
  const list = Array.isArray(rawTags)
    ? rawTags
    : typeof rawTags === 'string'
      ? rawTags.split(',')
      : null;

  if (!list) {
    throw new ProductValidationError('Product tags must be an array of strings.');
  }

  const result: string[] = [];
  const seenLower = new Set<string>();
  for (const entry of list) {
    if (typeof entry !== 'string' && typeof entry !== 'number') {
      throw new ProductValidationError('Product tags must contain text values.');
    }
    const clean = String(entry).trim().slice(0, 40);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (!seenLower.has(lower)) {
      seenLower.add(lower);
      result.push(clean);
    }
    if (result.length >= MAX_PRODUCT_TAGS) break;
  }
  return result;
}

export function validateProductAttributes(rawAttributes: unknown): Record<string, string> {
  if (rawAttributes === undefined || rawAttributes === null) return {};

  let entries: Array<[unknown, unknown]> = [];
  if (Array.isArray(rawAttributes)) {
    entries = rawAttributes.map(row => {
      if (!row || typeof row !== 'object') {
        throw new ProductValidationError('Each product attribute must be a key/value entry.');
      }
      return [(row as any).key, (row as any).value];
    });
  } else if (typeof rawAttributes === 'object') {
    entries = Object.entries(rawAttributes as Record<string, unknown>);
  } else {
    throw new ProductValidationError('Product attributes must be an object or array of key/value pairs.');
  }

  if (entries.length > MAX_PRODUCT_ATTRIBUTES) {
    throw new ProductValidationError(`A product cannot have more than ${MAX_PRODUCT_ATTRIBUTES} attributes.`);
  }

  const clean: Record<string, string> = {};
  const seenKeysLower = new Set<string>();
  for (const [rawK, rawV] of entries) {
    const key = typeof rawK === 'string' || typeof rawK === 'number' ? String(rawK).trim() : '';
    const val = typeof rawV === 'string' || typeof rawV === 'number' ? String(rawV).trim() : '';
    if (!key && !val) continue;
    if (!key || !val) {
      throw new ProductValidationError('Each product attribute must include both a name and a value.');
    }
    if (key.length > 40) {
      throw new ProductValidationError(`Attribute name "${key}" exceeds 40 characters.`);
    }
    if (val.length > 120) {
      throw new ProductValidationError(`Attribute value for "${key}" exceeds 120 characters.`);
    }
    if (key.startsWith('$') || key.includes('.') || FORBIDDEN_ATTR_KEYS.has(key.toLowerCase())) {
      throw new ProductValidationError(`Attribute name "${key}" contains unsupported characters.`);
    }
    const lower = key.toLowerCase();
    if (seenKeysLower.has(lower)) {
      throw new ProductValidationError(`Duplicate product attribute "${key}".`);
    }
    seenKeysLower.add(lower);
    clean[key] = val;
  }
  return clean;
}

export async function resolveProductCategoryInput(params: {
  category?: unknown;
  categoryId?: unknown;
}): Promise<{ category: string; categoryId: string | null }> {
  const { category, categoryId } = params;

  if (categoryId !== undefined && categoryId !== null && String(categoryId).trim() !== '') {
    if (typeof categoryId !== 'string') {
      throw new ProductValidationError('Invalid categoryId format.');
    }
    const idTrimmed = categoryId.trim();
    const matched = await Category.findById(idTrimmed).lean();
    if (!matched) {
      throw new ProductValidationError('Selected category does not exist.');
    }
    if (!matched.isActive) {
      throw new ProductValidationError(`Category "${matched.name}" is currently inactive.`);
    }
    return {
      category: matched.name,
      categoryId: String(matched._id),
    };
  }

  if (category === undefined || category === null || String(category).trim() === '') {
    return { category: 'General', categoryId: null };
  }

  if (typeof category !== 'string') {
    throw new ProductValidationError('Category must be a valid string.');
  }

  const trimmedCat = category.trim();
  if (trimmedCat.length > 80) {
    throw new ProductValidationError('Category name cannot exceed 80 characters.');
  }

  const allCategories = await Category.find().select('_id name slug isActive').lean();
  const targetSlug = slugifyCategory(trimmedCat);
  const matched = allCategories.find(c =>
    doesCategoryMatch(trimmedCat, c.name, c.slug || slugifyCategory(c.name))
  );

  if (matched) {
    if (!matched.isActive) {
      throw new ProductValidationError(`Category "${matched.name}" is currently inactive.`);
    }
    return {
      category: matched.name,
      categoryId: String(matched._id),
    };
  }

  // Allow custom store-specific categories when no inactive category matches
  void targetSlug;
  return { category: trimmedCat, categoryId: null };
}
