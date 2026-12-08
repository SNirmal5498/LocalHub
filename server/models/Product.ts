import mongoose, { Schema } from 'mongoose';
import { computeProductSkuKeys, normalizeSku, SkuValidationError } from '../utils/skuValidation.js';

export interface IProductVariant {
  _id: string;
  name: string;
  sku?: string;
  options: Record<string, string>;
  optionSignature: string;
  price: number;
  discountPrice?: number | null;
  stock: number;
  images: string[];
  isActive: boolean;
}

export type ProductModerationStatus = 'approved' | 'pending_review' | 'hidden';

export interface IProductModerationHistoryEntry {
  action: 'hidden' | 'restored' | 'approved_review' | 'flagged_review' | 'edited' | 'archived' | 'activated' | 'deactivated';
  reason?: string;
  actor: string;
  actorEmail?: string;
  actorRole: string;
  createdAt: Date;
}

export interface IProduct {
  _id: string;
  business: string;
  name: string;
  shortDescription?: string;
  description?: string;
  brand?: string;
  price: number;
  discountPrice?: number | null;
  category: string;
  categoryId?: string | null;
  images: string[];
  attributes?: Record<string, string>;
  weight?: string;
  dimensions?: string;
  stock: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  isAvailable: boolean;
  moderationStatus?: ProductModerationStatus;
  moderationReason?: string;
  moderatedBy?: string | null;
  moderatedAt?: Date | null;
  moderationHistory?: IProductModerationHistoryEntry[];
  isDeleted?: boolean;
  deletedAt?: Date | null;
  deletedBy?: string | null;
  sku?: string;
  skuKeys?: string[];
  tags?: string[];
  hasVariants: boolean;
  variantAttributes?: string[];
  variants?: IProductVariant[];
  isReturnable?: boolean;
  returnWindowDays?: number | null;
  rating?: number;
  reviewCount?: number;
  createdAt: Date;
  updatedAt: Date;
}

const ProductVariantSchema = new Schema<IProductVariant>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  name: { type: String, trim: true, default: '' },
  sku: { type: String, trim: true, uppercase: true, default: '' },
  options: { type: Schema.Types.Mixed, required: true, default: {} },
  optionSignature: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: [0, 'Variant price cannot be negative'] },
  discountPrice: { type: Number, default: null, min: [0, 'Variant discount price cannot be negative'] },
  stock: {
    type: Number,
    required: true,
    default: 0,
    min: [0, 'Variant stock cannot be negative'],
    validate: {
      validator: Number.isInteger,
      message: 'Variant stock must be a whole integer',
    },
  },
  images: [{ type: String }],
  isActive: { type: Boolean, default: true },
}, { _id: false });

const ProductSchema = new Schema<IProduct>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  business: { type: String, required: true },
  name: { type: String, required: true, trim: true },
  shortDescription: { type: String, trim: true, default: '' },
  description: { type: String, default: '' },
  brand: { type: String, trim: true, default: '' },
  price: { type: Number, required: true, min: [0, 'Price cannot be negative'] },
  discountPrice: { type: Number, default: null, min: [0, 'Discount price cannot be negative'] },
  category: { type: String, default: 'General' },
  categoryId: { type: String, default: null, index: true },
  images: [{ type: String }],
  attributes: { type: Schema.Types.Mixed, default: {} },
  weight: { type: String, trim: true, default: '' },
  dimensions: { type: String, trim: true, default: '' },
  stock: { type: Number, default: 0, min: [0, 'Stock cannot be negative'] },
  lowStockThreshold: {
    type: Number,
    default: 5,
    min: [0, 'Low stock threshold cannot be negative'],
    validate: {
      validator: Number.isInteger,
      message: 'Low stock threshold must be a whole integer',
    },
  },
  trackInventory: { type: Boolean, default: true },
  isAvailable: { type: Boolean, default: true },
  moderationStatus: {
    type: String,
    enum: ['approved', 'pending_review', 'hidden'],
    default: 'approved',
    index: true,
  },
  moderationReason: { type: String, default: '' },
  moderatedBy: { type: String, default: null },
  moderatedAt: { type: Date, default: null },
  moderationHistory: [
    {
      action: {
        type: String,
        enum: ['hidden', 'restored', 'approved_review', 'flagged_review', 'edited', 'archived', 'activated', 'deactivated'],
        required: true,
      },
      reason: { type: String, default: '' },
      actor: { type: String, required: true },
      actorEmail: { type: String, default: '' },
      actorRole: { type: String, required: true },
      createdAt: { type: Date, default: Date.now },
    },
  ],
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: String, default: null },
  sku: { type: String, trim: true, uppercase: true, default: '' },
  skuKeys: { type: [String], default: [], select: false },
  tags: [{ type: String }],
  hasVariants: { type: Boolean, default: false, index: true },
  variantAttributes: [{ type: String }],
  variants: { type: [ProductVariantSchema], default: [] },
  isReturnable: { type: Boolean, default: true },
  returnWindowDays: { type: Number, default: null, min: 0, max: 90 },
  rating: { type: Number, default: 0, min: [0, 'Rating cannot be negative'], max: 5 },
  reviewCount: { type: Number, default: 0, min: [0, 'Review count cannot be negative'] },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

ProductSchema.pre('validate', function () {
  this.sku = normalizeSku(this.sku, 'SKU');

  if (Array.isArray(this.variants)) {
    const seenVariantSkus = new Set<string>();
    for (const variant of this.variants) {
      const normalizedVariantSku = normalizeSku(variant?.sku, 'Variant SKU');
      if (variant) {
        variant.sku = normalizedVariantSku;
      }
      if (normalizedVariantSku) {
        if (seenVariantSkus.has(normalizedVariantSku)) {
          throw new SkuValidationError(
            `Duplicate variant SKU "${normalizedVariantSku}" within this product.`
          );
        }
        seenVariantSkus.add(normalizedVariantSku);
      }
    }
  }

  this.skuKeys = computeProductSkuKeys({
    hasVariants: this.hasVariants,
    sku: this.sku,
    variants: this.variants,
  });
});

// Query & discovery indexes aligned with ESR (Equality -> Sort -> Range) rules
ProductSchema.index({ isAvailable: 1, createdAt: -1, _id: -1, isDeleted: 1, moderationStatus: 1 });
ProductSchema.index({ business: 1, isAvailable: 1, createdAt: -1, _id: -1, isDeleted: 1, moderationStatus: 1 });
ProductSchema.index({ category: 1, isAvailable: 1, createdAt: -1, isDeleted: 1 });
ProductSchema.index({ isDeleted: 1, moderationStatus: 1, createdAt: -1 });
ProductSchema.index({ price: 1, isAvailable: 1, isDeleted: 1 });
ProductSchema.index({ 'variants.sku': 1 });
ProductSchema.index(
  { skuKeys: 1 },
  {
    name: 'unique_active_sku_keys',
    unique: true,
    partialFilterExpression: {
      isDeleted: false,
      skuKeys: { $type: 'string' },
    },
  }
);
ProductSchema.index(
  { name: 'text', description: 'text', sku: 'text', tags: 'text', category: 'text' },
  { name: 'product_search_text_idx' }
);

export const Product = mongoose.models.Product || mongoose.model<IProduct>('Product', ProductSchema);
