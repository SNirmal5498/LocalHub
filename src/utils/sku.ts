export const MAX_SKU_LENGTH = 80;
export const MAX_COMBINATION_BATCH = 50;

const SKU_ALLOWED_REGEX = /^[A-Z0-9][A-Z0-9._-]{0,79}$/;

/**
 * Mirrors server/utils/skuValidation.ts normalizeSku:
 * trim -> collapse whitespace to '-' -> uppercase.
 */
export function normalizeSkuInput(raw: string): string {
  return raw.trim().replace(/\s+/g, '-').toUpperCase();
}

export function validateSkuClient(
  raw: string,
  required = true,
  fieldLabel = 'SKU'
): string | null {
  const normalized = normalizeSkuInput(raw);
  if (!normalized) {
    return required ? `${fieldLabel} is required.` : null;
  }
  if (normalized.length > MAX_SKU_LENGTH) {
    return `${fieldLabel} cannot exceed ${MAX_SKU_LENGTH} characters.`;
  }
  if (!SKU_ALLOWED_REGEX.test(normalized)) {
    return `${fieldLabel} must use only letters, numbers, hyphens (-), underscores (_), or dots (.), starting with a letter or number.`;
  }
  return null;
}

export function suggestSkuFromOptions(
  options: Record<string, string>,
  prefix: string
): string {
  const cleanPrefix = normalizeSkuInput(prefix);
  const parts = Object.values(options)
    .map(v =>
      String(v || '')
        .trim()
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toUpperCase()
    )
    .filter(Boolean);
  const combined = cleanPrefix ? [cleanPrefix, ...parts].join('-') : parts.join('-');
  return combined.slice(0, MAX_SKU_LENGTH);
}

export interface CombinationGroupDraft {
  name: string;
  valuesText: string;
}

export function buildCombinationPreview(groups: CombinationGroupDraft[]): {
  combinations: Array<{ name: string; options: Record<string, string> }>;
  attributes: Array<{ name: string; values: string[] }>;
  error: string | null;
} {
  const cleanGroups: Array<{ name: string; values: string[] }> = [];
  const seenKeys = new Set<string>();
  let totalCount = 1;

  for (const g of groups) {
    const key = g.name.trim();
    if (!key) {
      return { combinations: [], attributes: [], error: 'Each attribute group requires a name (e.g., Size, Colour, Weight).' };
    }
    if (seenKeys.has(key.toLowerCase())) {
      return { combinations: [], attributes: [], error: `Duplicate attribute "${key}".` };
    }
    seenKeys.add(key.toLowerCase());

    const rawVals = g.valuesText
      .split(',')
      .map(v => v.trim())
      .filter(Boolean);
    const uniqueVals: string[] = [];
    const seenVals = new Set<string>();
    for (const rv of rawVals) {
      if (!seenVals.has(rv.toLowerCase())) {
        seenVals.add(rv.toLowerCase());
        uniqueVals.push(rv);
      }
    }
    if (uniqueVals.length === 0) {
      return { combinations: [], attributes: [], error: `Enter at least one option value for "${key}".` };
    }

    totalCount *= uniqueVals.length;
    if (totalCount > MAX_COMBINATION_BATCH) {
      return {
        combinations: [],
        attributes: [],
        error: `Too many combinations (${totalCount}). Maximum ${MAX_COMBINATION_BATCH} combinations can be generated at once.`,
      };
    }

    cleanGroups.push({ name: key, values: uniqueVals });
  }

  if (cleanGroups.length === 0) {
    return { combinations: [], attributes: [], error: 'Add at least one attribute group first.' };
  }

  let acc: Array<Record<string, string>> = [{}];
  for (const grp of cleanGroups) {
    const next: Array<Record<string, string>> = [];
    for (const row of acc) {
      for (const val of grp.values) {
        next.push({ ...row, [grp.name]: val });
      }
    }
    acc = next;
  }

  return {
    attributes: cleanGroups,
    combinations: acc.map(options => ({
      name: Object.values(options).join(' / '),
      options,
    })),
    error: null,
  };
}
