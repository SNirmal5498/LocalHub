import React from 'react';
import { Product } from '../../types/index.js';
import { AlertTriangle, Archive, PowerOff, Trash2, X } from 'lucide-react';

interface ProductDeleteDialogProps {
  product: Product;
  busy: boolean;
  onCancel: () => void;
  onDeactivate: (product: Product) => void;
  onConfirmDelete: (product: Product) => void;
}

export const ProductDeleteDialog: React.FC<ProductDeleteDialogProps> = ({
  product,
  busy,
  onCancel,
  onDeactivate,
  onConfirmDelete,
}) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onCancel} />

      <div className="relative w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Remove &quot;{product.name}&quot;?
              </h3>
              <p className="text-[11px] text-neutral-500">
                Choose whether to temporarily deactivate or delete/archive
              </p>
            </div>
          </div>
          <button type="button" onClick={onCancel} className="text-neutral-400 hover:text-neutral-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/70 text-xs text-neutral-600 dark:text-neutral-300 space-y-1.5">
          <p>
            <strong>Deactivate:</strong> Hides this item from public search, storefront listings, and checkout while keeping all details ready to republish later.
          </p>
          <p>
            <strong>Delete / Archive:</strong> Permanently removes unused products, or safely archives items referenced in past orders so customer order history stays intact.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            Cancel
          </button>

          {product.isAvailable && !product.isDeleted && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onDeactivate(product)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/40 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold text-xs disabled:opacity-50"
            >
              <PowerOff className="w-3.5 h-3.5" />
              Deactivate Only
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirmDelete(product)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs disabled:opacity-50"
          >
            {product.isDeleted ? <Archive className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
            {busy ? 'Processing...' : 'Confirm Delete'}
          </button>
        </div>
      </div>
    </div>
  );
};
