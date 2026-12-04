import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api.js';
import {
  InventoryMovement,
  InventoryMovementType,
  PaginationMeta,
} from '../../types/index.js';
import {
  X,
  History,
  ArrowUpRight,
  ArrowDownRight,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Lock,
} from 'lucide-react';

interface InventoryHistoryModalProps {
  businessId: string;
  productId?: string;
  productName?: string;
  variantId?: string;
  onClose: () => void;
}

const MOVEMENT_LABELS: Record<InventoryMovementType, { label: string; style: string }> = {
  initial_stock: {
    label: 'Initial Stock',
    style: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300',
  },
  manual_addition: {
    label: 'Manual Addition',
    style: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  manual_reduction: {
    label: 'Manual Reduction',
    style: 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300',
  },
  inventory_correction: {
    label: 'Correction / Set',
    style: 'bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300',
  },
  order_reservation: {
    label: 'Order Reserved',
    style: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  order_cancellation: {
    label: 'Cancel / Restock',
    style: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  payment_failure_restock: {
    label: 'Payment Failed Restock',
    style: 'bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300',
  },
};

export const InventoryHistoryModal: React.FC<InventoryHistoryModalProps> = ({
  businessId,
  productId,
  productName,
  variantId,
  onClose,
}) => {
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [movementType, setMovementType] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.getInventoryHistory(businessId, {
      productId,
      variantId,
      movementType,
      page,
      limit: 12,
    });
    if (res.success && Array.isArray(res.data)) {
      setMovements(res.data);
      setPagination(res.pagination || null);
    } else {
      setError(res.message || 'Unable to load inventory history.');
    }
    setLoading(false);
  }, [businessId, productId, variantId, movementType, page]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10 space-y-4">
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h3 className="font-black text-base text-neutral-900 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-amber-500" />
              Inventory Movement Ledger {productName ? `· ${productName}` : ''}
            </h3>
            <p className="text-[11px] text-neutral-500 flex items-center gap-1 mt-0.5">
              <Lock className="w-3 h-3 text-neutral-400" />
              Immutable stock audit log (entries cannot be altered or deleted)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
            aria-label="Close history modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter by movement type */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <select
            value={movementType}
            onChange={e => {
              setMovementType(e.target.value);
              setPage(1);
            }}
            aria-label="Filter movement type"
            className="p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
          >
            <option value="all">All Movement Types</option>
            <option value="initial_stock">Initial Stock</option>
            <option value="manual_addition">Manual Additions</option>
            <option value="manual_reduction">Manual Reductions</option>
            <option value="inventory_correction">Inventory Corrections</option>
            <option value="order_reservation">Order Reservations</option>
            <option value="order_cancellation">Order Cancellation Restocks</option>
            <option value="payment_failure_restock">Payment Failure Restocks</option>
          </select>

          {pagination && (
            <span className="text-[11px] text-neutral-500">
              {pagination.total} recorded movement(s)
            </span>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </span>
            <button type="button" onClick={loadHistory} className="font-bold underline">
              Retry
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="py-12 text-center text-xs text-neutral-500">
              Loading stock movements...
            </div>
          ) : movements.length === 0 ? (
            <div className="py-12 text-center text-xs text-neutral-500 bg-neutral-50 dark:bg-neutral-800/40 rounded-2xl">
              No stock movement records found for this filter yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-neutral-100 dark:border-neutral-800 text-neutral-400 font-semibold">
                  <tr>
                    <th className="pb-2.5 pr-3">Date & Time</th>
                    {!productId && <th className="pb-2.5 pr-3">Product / Variant</th>}
                    <th className="pb-2.5 pr-3">Movement</th>
                    <th className="pb-2.5 pr-3">Change</th>
                    <th className="pb-2.5 pr-3">Stock Level</th>
                    <th className="pb-2.5 pr-3">Reason / Ref</th>
                    <th className="pb-2.5">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {movements.map(mv => {
                    const meta = MOVEMENT_LABELS[mv.movementType] || {
                      label: mv.movementType,
                      style: 'bg-neutral-100 text-neutral-700',
                    };
                    const isPositive = mv.quantityDelta >= 0;
                    return (
                      <tr key={mv._id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/40">
                        <td className="py-2.5 pr-3 text-[11px] text-neutral-500 whitespace-nowrap">
                          {new Date(mv.createdAt).toLocaleString()}
                        </td>
                        {!productId && (
                          <td className="py-2.5 pr-3">
                            <span className="font-semibold text-neutral-900 dark:text-white block">
                              {mv.productName}
                            </span>
                            {(mv.variantName || mv.sku) && (
                              <span className="text-[10px] text-neutral-400">
                                {mv.variantName ? `${mv.variantName}` : ''}
                                {mv.variantName && mv.sku ? ' · ' : ''}
                                {mv.sku ? `SKU: ${mv.sku}` : ''}
                              </span>
                            )}
                          </td>
                        )}
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${meta.style}`}>
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-black tabular-nums whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-0.5 ${
                              isPositive
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {isPositive ? (
                              <ArrowUpRight className="w-3 h-3" />
                            ) : (
                              <ArrowDownRight className="w-3 h-3" />
                            )}
                            {isPositive ? `+${mv.quantityDelta}` : mv.quantityDelta}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                          {mv.previousStock} → <strong>{mv.newStock}</strong>
                        </td>
                        <td className="py-2.5 pr-3 text-[11px] text-neutral-600 dark:text-neutral-400 max-w-[200px]">
                          <span className="block truncate">{mv.reason || '—'}</span>
                          {mv.orderNumber && (
                            <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400">
                              Order #{mv.orderNumber}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 text-[11px] text-neutral-500 whitespace-nowrap">
                          {mv.actorName || mv.actor}{' '}
                          <span className="text-[10px] uppercase text-neutral-400">
                            ({mv.actorRole})
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {pagination && pagination.totalPages > 1 && (
          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500">
            <span>
              Page <strong>{pagination.page}</strong> of{' '}
              <strong>{pagination.totalPages}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!pagination.hasPrevPage || loading}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 font-semibold disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={!pagination.hasNextPage || loading}
                onClick={() => setPage(p => p + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 font-semibold disabled:opacity-40"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
