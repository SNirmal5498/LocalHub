import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Product } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { ImageWithFallback } from '../common/ImageWithFallback.js';
import { X, Edit2, ExternalLink, Layers, Tag, Package } from 'lucide-react';

interface ProductPreviewModalProps {
  product: Product;
  onClose: () => void;
  onEdit: (product: Product) => void;
}

export const ProductPreviewModal: React.FC<ProductPreviewModalProps> = ({
  product,
  onClose,
  onEdit,
}) => {
  const images = Array.isArray(product.images) && product.images.length > 0 ? product.images : [''];
  const [activeIndex, setActiveIndex] = useState(0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10 space-y-5">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-black text-lg text-neutral-900 dark:text-white">
                {product.name}
              </h3>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  product.isDeleted
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                    : product.isAvailable
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                }`}
              >
                {product.isDeleted ? 'Archived' : product.isAvailable ? 'Active' : 'Inactive'}
              </span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Category: {product.category}
              {product.brand ? ` · Brand: ${product.brand}` : ''}
              {product.sku ? ` · SKU: ${product.sku}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-5">
          <div className="sm:col-span-5 space-y-2">
            <div className="aspect-square rounded-2xl overflow-hidden bg-neutral-100 dark:bg-neutral-800 border border-neutral-200/80 dark:border-neutral-700">
              <ImageWithFallback
                src={images[Math.min(activeIndex, images.length - 1)]}
                alt={product.name}
                category={product.category}
                className="w-full h-full object-cover"
              />
            </div>
            {images.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {images.map((src, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setActiveIndex(i)}
                    className={`w-12 h-12 rounded-lg overflow-hidden border-2 shrink-0 ${
                      activeIndex === i ? 'border-amber-500' : 'border-transparent opacity-70'
                    }`}
                  >
                    <ImageWithFallback src={src} alt="" category={product.category} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="sm:col-span-7 space-y-3 text-xs">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-xl font-black text-neutral-900 dark:text-white">
                {formatCurrency(product.discountPrice ?? product.price)}
              </span>
              {product.discountPrice !== null &&
                product.discountPrice !== undefined &&
                product.discountPrice < product.price && (
                  <span className="text-xs text-neutral-400 line-through">
                    {formatCurrency(product.price)}
                  </span>
                )}
            </div>

            {product.shortDescription && (
              <p className="font-semibold text-neutral-800 dark:text-neutral-200">
                {product.shortDescription}
              </p>
            )}
            <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed whitespace-pre-line">
              {product.description || 'No description provided.'}
            </p>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/70">
                <span className="text-[10px] text-neutral-400 block">Stock</span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {product.trackInventory === false
                    ? 'Unlimited (Untracked)'
                    : `${product.stock} units`}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/70">
                <span className="text-[10px] text-neutral-400 block">Low-Stock Threshold</span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  ≤ {product.lowStockThreshold ?? 5}
                </span>
              </div>
              {product.weight && (
                <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/70">
                  <span className="text-[10px] text-neutral-400 block">Weight</span>
                  <span className="font-bold text-neutral-900 dark:text-white">{product.weight}</span>
                </div>
              )}
              {product.dimensions && (
                <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/70">
                  <span className="text-[10px] text-neutral-400 block">Dimensions</span>
                  <span className="font-bold text-neutral-900 dark:text-white">{product.dimensions}</span>
                </div>
              )}
            </div>

            {product.attributes && Object.keys(product.attributes).length > 0 && (
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-neutral-500">Attributes</span>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(product.attributes).map(([k, v]) => (
                    <span
                      key={k}
                      className="px-2 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] text-neutral-700 dark:text-neutral-300"
                    >
                      <strong>{k}:</strong> {v}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {product.tags && product.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag className="w-3 h-3 text-amber-500" />
                {product.tags.map(tag => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[10px] font-semibold"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {product.hasVariants && product.variants && product.variants.length > 0 && (
          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2">
            <h4 className="text-xs font-bold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-amber-500" />
              Variants ({product.variants.length})
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {product.variants.map(v => (
                <div
                  key={v._id}
                  className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-[11px]"
                >
                  <div>
                    <span className="font-bold text-neutral-900 dark:text-white block">{v.name}</span>
                    {v.sku && <span className="font-mono text-neutral-400">SKU: {v.sku}</span>}
                  </div>
                  <div className="text-right">
                    <span className="font-bold block">{formatCurrency(v.discountPrice ?? v.price)}</span>
                    <span className="text-neutral-500">
                      {v.isActive === false ? 'Inactive' : `${v.stock} in stock`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400">
          <span className="inline-flex items-center gap-1">
            <Package className="w-3.5 h-3.5" />
            Updated {new Date(product.updatedAt).toLocaleString()}
          </span>
          <div className="flex items-center gap-2">
            {!product.isDeleted && product.isAvailable && (
              <Link
                to={`/products/${product._id}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                View Live Page
              </Link>
            )}
            {!product.isDeleted && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(product);
                }}
                className="inline-flex items-center gap-1 px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Edit Product
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
