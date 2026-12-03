import mongoose, { Schema } from 'mongoose';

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

export interface IProduct {
  _id: string;
  business: string;
  name: string;
  description?: string;
  price: number;
  discountPrice?: number | null;
  category: string;
  images: string[];
  stock: number;
  isAvailable: boolean;
  sku?: string;
  tags?: string[];
  hasVariants: boolean;
  variantAttributes?: string[];
  variants?: IProductVariant[];
  createdAt: Date;
  updatedAt: Date;
}

const ProductVariantSchema = new Schema<IProductVariant>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  name: { type: String, trim: true, default: '' },
  sku: { type: String, trim: true, default: '' },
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
  business: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  price: { type: Number, required: true, min: [0, 'Price cannot be negative'] },
  discountPrice: { type: Number, default: null, min: [0, 'Discount price cannot be negative'] },
  category: { type: String, default: 'General' },
  images: [{ type: String }],
  stock: { type: Number, default: 0, min: [0, 'Stock cannot be negative'] },
  isAvailable: { type: Boolean, default: true },
  sku: { type: String, default: '' },
  tags: [{ type: String }],
  hasVariants: { type: Boolean, default: false, index: true },
  variantAttributes: [{ type: String }],
  variants: { type: [ProductVariantSchema], default: [] },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

// Query & discovery indexes aligned with public search, filtering, and storefront listing patterns
ProductSchema.index({ isAvailable: 1, stock: 1, createdAt: -1 });
ProductSchema.index({ category: 1, isAvailable: 1, stock: 1 });
ProductSchema.index({ business: 1, isAvailable: 1, stock: 1 });
ProductSchema.index({ price: 1, discountPrice: 1 });
ProductSchema.index({ 'variants.sku': 1 });
ProductSchema.index(
  { name: 'text', description: 'text', sku: 'text', tags: 'text', category: 'text' },
  { name: 'product_search_text_idx' }
);

export const Product = mongoose.models.Product || mongoose.model<IProduct>('Product', ProductSchema);
