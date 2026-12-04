import React, { useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import { InventoryItem } from '../../types/index.js';
import {
  X,
  Plus,
  Minus,
  Equal,
  AlertCircle,
  AlertTriangle,
  Sliders,
  Layers,
} from 'lucide-react';

interface StockAdjustmentModalProps {
  item: InventoryItem;
  initialVariantId?: string | null;
  onClose: () => void;
  onUpdated: (message: string) => void;
}

const REASON_PRESETS = [
  'Supplier restock delivery',
  'Physical inventory count correction',
  'Damaged or spoiled items removed',
  'Returned item restocked',
];

export const StockAdjustmentModal: React.FC<StockAdjustmentModalProps> = ({
  item,
  initialVariantId,
  onClose,
  onUpdated,
}) => {
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(() => {
    if (!item.hasVariants || item.variants.length === 0) return null;
    if (initialVariantId && item.variants.some(v => v._id === initialVariantId)) {
      return initialVariantId;
    }
    return item.variants[0]._id;
  });

  const [action, setAction] = useState<'add' | 'reduce' | 'set'>('add');
  const [quantity, setQuantity] = useState<string>('5');
  const [reason, setReason] = useState<string>('Supplier restock delivery');
  const [thresholdInput, setThresholdInput] = useState<string>(
    String(item.lowStockThreshold ?? 5)
  );
  const [confirmSignificant, setConfirmSignificant] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeVariant =
    item.hasVariants && selectedVariantId
      ? item.variants.find(v => v._id === selectedVariantId) || null
      : null;

  const currentStock = item.hasVariants
    ? activeVariant
      ? activeVariant.stock
      : 0
    : item.currentStock;

  useEffect(() => {
    setConfirmSignificant(false);
    setError(null);
    if (action === 'set') {
      setQuantity(String(currentStock));
      setReason('Physical inventory count correction');
    } else if (action === 'reduce') {
      setQuantity('1');
      setReason('Damaged or spoiled items removed');
    } else {
      setQuantity('5');
      setReason('Supplier restock delivery');
    }
  }, [action, selectedVariantId]);

  const parsedQty = quantity.trim() === '' ? NaN : Number(quantity);
  const isValidInt = Number.isFinite(parsedQty) && Number.isInteger(parsedQty);

  const resultingStock = !isValidInt
    ? currentStock
    : action === 'add'
      ? currentStock + parsedQty
      : action === 'reduce'
        ? currentStock - parsedQty
        : parsedQty;

  const netReduction = currentStock - resultingStock;
  const isSignificantReduction =
    isValidInt &&
    netReduction > 0 &&
    (resultingStock === 0 ||
      netReduction >= 10 ||
      (currentStock > 0 && netReduction / currentStock >= 0.5));

  const thresholdChanged =
    thresholdInput.trim() !== '' &&
    Number(thresholdInput) !== Number(item.lowStockThreshold ?? 5);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (item.hasVariants && !selectedVariantId) {
      setError('Select a product variant before adjusting stock.');
      return;
    }

    if (!item.trackInventory && !item.hasVariants) {
      setError('Inventory tracking is currently disabled for this product.');
      return;
    }

    if (!isValidInt) {
      setError('Please enter a whole integer stock value.');
      return;
    }
    if ((action === 'add' || action === 'reduce') && parsedQty <= 0) {
      setError(`Quantity to ${action} must be greater than zero.`);
      return;
    }
    if (resultingStock < 0) {
      setError('Resulting inventory cannot become negative.');
      return;
    }

    if ((action === 'reduce' || action === 'set') && reason.trim().length < 3) {
      setError('Please enter an adjustment reason (at least 3 characters).');
      return;
    }

    if (isSignificantReduction && !confirmSignificant) {
      setError('Please confirm the significant stock reduction checkbox before saving.');
      return;
    }

    const parsedThreshold =
      thresholdInput.trim() === '' ? item.lowStockThreshold : Number(thresholdInput);
    if (!Number.isInteger(parsedThreshold) || parsedThreshold < 0) {
      setError('Low-stock threshold must be a non-negative whole integer.');
      return;
    }

    setSaving(true);
    try {
      if (thresholdChanged) {
        const threshRes = await api.updateInventoryThreshold(item._id, {
          lowStockThreshold: parsedThreshold,
        });
        if (!threshRes.success) {
          setError(threshRes.message || 'Failed to update low-stock threshold.');
          setSaving(false);
          return;
        }
      }

      const adjRes = await api.adjustInventoryStock(item._id, {
        action,
        quantity: parsedQty,
        variantId: item.hasVariants ? selectedVariantId : null,
        expectedStock: currentStock,
        reason: reason.trim(),
      });

      if (!adjRes.success) {
        setError(adjRes.message || 'Unable to update stock.');
        setSaving(false);
        return;
      }

      setSaving(false);
      onUpdated(adjRes.message || 'Stock updated successfully.');
    } catch (err: any) {
      setSaving(false);
      setError(err?.message || 'Unable to update stock.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-lg rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10 space-y-5">
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h3 className="font-black text-base text-neutral-900 dark:text-white">
              Update Stock · {item.name}
            </h3>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Source of Truth:{' '}
              <strong>
                {item.hasVariants ? 'Variant-Level Inventory' : 'Product-Level Stock'}
              </strong>
              {item.sku ? ` · SKU: ${item.sku}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
            aria-label="Close adjustment modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200/70 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Variant Selector when product uses variants */}
          {item.hasVariants && (
            <div className="space-y-2">
              <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-amber-500" />
                Select Variant to Adjust
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
                {item.variants.map(v => (
                  <button
                    key={v._id}
                    type="button"
                    onClick={() => setSelectedVariantId(v._id)}
                    className={`p-2.5 rounded-xl border text-left text-xs transition-colors ${
                      selectedVariantId === v._id
                        ? 'border-amber-500 bg-amber-500/10 text-neutral-900 dark:text-white'
                        : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold truncate">{v.name}</span>
                      <span className="font-mono font-bold text-[11px] shrink-0">
                        {v.stock} left
                      </span>
                    </div>
                    {v.sku && (
                      <span className="text-[10px] font-mono text-neutral-400 block mt-0.5">
                        SKU: {v.sku}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Action Switcher */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800">
            <button
              type="button"
              onClick={() => setAction('add')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                action === 'add'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-300'
              }`}
            >
              <Plus className="w-3.5 h-3.5" /> Add Stock
            </button>
            <button
              type="button"
              onClick={() => setAction('reduce')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                action === 'reduce'
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-300'
              }`}
            >
              <Minus className="w-3.5 h-3.5" /> Reduce
            </button>
            <button
              type="button"
              onClick={() => setAction('set')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors ${
                action === 'set'
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-300'
              }`}
            >
              <Equal className="w-3.5 h-3.5" /> Set Exact
            </button>
          </div>

          {/* Quantity + Threshold */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                {action === 'add'
                  ? 'Units to Add *'
                  : action === 'reduce'
                    ? 'Units to Deduct *'
                    : 'New Stock Quantity *'}
              </label>
              <input
                type="number"
                step="1"
                min={action === 'set' ? 0 : 1}
                required
                value={quantity}
                onChange={e => setQuantity(e.target.value)}
                className="w-full p-2.5 text-sm font-bold rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="flex items-center gap-1 text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                <Sliders className="w-3 h-3 text-amber-500" />
                Low-Stock Alert (≤)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={thresholdInput}
                onChange={e => setThresholdInput(e.target.value)}
                className="w-full p-2.5 text-sm font-bold rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {/* Resulting Stock Preview Box */}
          <div
            className={`p-3.5 rounded-2xl border flex items-center justify-between text-xs ${
              resultingStock < 0
                ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                : resultingStock === 0
                  ? 'bg-orange-50 dark:bg-orange-950/20 border-orange-200 dark:border-orange-900 text-orange-800 dark:text-orange-300'
                  : 'bg-neutral-50 dark:bg-neutral-800/70 border-neutral-200 dark:border-neutral-700'
            }`}
          >
            <div>
              <span className="text-[11px] text-neutral-500 block">Current Stock</span>
              <span className="text-base font-black text-neutral-900 dark:text-white">
                {currentStock}
              </span>
            </div>
            <span className="text-neutral-400 font-bold">→</span>
            <div className="text-right">
              <span className="text-[11px] text-neutral-500 block">Resulting Quantity</span>
              <span
                className={`text-base font-black ${
                  resultingStock < 0
                    ? 'text-red-600'
                    : resultingStock === 0
                      ? 'text-orange-600'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {resultingStock < 0 ? `${resultingStock} (Invalid)` : resultingStock}
              </span>
            </div>
          </div>

          {/* Reason Field */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              Adjustment Reason {(action === 'reduce' || action === 'set') && '*'}
            </label>
            <input
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="e.g. Received fresh batch / damaged stock write-off"
              className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            />
            <div className="flex flex-wrap gap-1.5">
              {REASON_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className="px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[10px] text-neutral-600 dark:text-neutral-300"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Significant Reduction Confirmation */}
          {isSignificantReduction && (
            <label className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmSignificant}
                onChange={e => setConfirmSignificant(e.target.checked)}
                className="mt-0.5 rounded text-amber-600 focus:ring-amber-500"
              />
              <div>
                <span className="font-bold flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  Confirm Significant Stock Reduction (-{netReduction} units)
                </span>
                <span className="text-[11px] opacity-85 block mt-0.5">
                  This reduces available stock from {currentStock} to {resultingStock}. Check to proceed.
                </span>
              </div>
            </label>
          )}

          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || resultingStock < 0 || (isSignificantReduction && !confirmSignificant)}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs disabled:opacity-40"
            >
              {saving ? 'Updating...' : 'Confirm Stock Update'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
