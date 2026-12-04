import { Product } from '../models/Product.js';
import { normalizeSku, SkuValidationError } from '../utils/skuValidation.js';

/**
 * Verifies at application level before persistence that every non-empty SKU in `candidateSkus`
 * is globally unique across all non-deleted standalone products and purchasable variants.
 * Throws a descriptive 400 error identifying the conflicting SKU and target product.
 */
export async function assertSkusUniqueAcrossCatalog(params: {
  candidateSkus: string[];
  excludeProductId?: string | null;
}): Promise<void> {
  const normalizedSet = new Set<string>();
  for (const raw of params.candidateSkus) {
    const clean = normalizeSku(raw, 'SKU');
    if (clean) {
      normalizedSet.add(clean);
    }
  }

  const normalizedList = Array.from(normalizedSet);
  if (normalizedList.length === 0) {
    return;
  }

  const query: Record<string, any> = {
    isDeleted: false,
    $or: [
      { skuKeys: { $in: normalizedList } },
      { sku: { $in: normalizedList } },
      { 'variants.sku': { $in: normalizedList } },
    ],
  };

  if (params.excludeProductId) {
    query._id = { $ne: String(params.excludeProductId) };
  }

  const conflicts = await Product.find(query)
    .select('_id name sku variants.sku')
    .lean();

  if (!conflicts || conflicts.length === 0) {
    return;
  }

  for (const doc of conflicts) {
    const docSku = normalizeSkuOrEmpty(doc.sku);
    if (docSku && normalizedSet.has(docSku)) {
      throw new SkuValidationError(
        `SKU "${docSku}" is already assigned to product "${doc.name}". Choose a unique SKU.`
      );
    }
    if (Array.isArray(doc.variants)) {
      for (const v of doc.variants) {
        const vSku = normalizeSkuOrEmpty(v?.sku);
        if (vSku && normalizedSet.has(vSku)) {
          throw new SkuValidationError(
            `SKU "${vSku}" is already assigned to a variant of "${doc.name}". Choose a unique SKU.`
          );
        }
      }
    }
  }
}

function normalizeSkuOrEmpty(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, '-').toUpperCase();
}
