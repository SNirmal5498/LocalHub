import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Store, X } from 'lucide-react';
import { api } from '../../services/api.js';
import { useCart } from '../../context/CartContext.js';
import {
  ReorderAdjustedItem,
  ReorderResponseData,
  ReorderUnavailableItem,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

export interface ReorderConflictPrompt {
  orderId: string;
  orderNumber: string;
  currentBusinessName: string;
  currentItemCount: number;
  requestedBusinessName: string;
  unavailableCount: number;
}

export interface ReorderFeedbackState {
  tone: 'error' | 'warning' | 'success';
  title: string;
  message: string;
  addedCount?: number;
  adjustedItems?: ReorderAdjustedItem[];
  unavailableItems?: ReorderUnavailableItem[];
  priceChanges?: Array<{
    name: string;
    variantName?: string;
    previousOrderPrice: number;
    unitPrice: number;
  }>;
}

function mintReorderIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function useOrderReorder() {
  const { applyServerCartFromReorder } = useCart();
  const navigate = useNavigate();

  const [reorderingOrderId, setReorderingOrderId] = useState<string | null>(null);
  const [reorderConflict, setReorderConflict] = useState<ReorderConflictPrompt | null>(null);
  const [reorderFeedback, setReorderFeedback] = useState<ReorderFeedbackState | null>(null);
  const inFlightRef = useRef(false);
  const attemptKeyRef = useRef<{ signature: string; key: string } | null>(null);

  const dismissConflict = () => setReorderConflict(null);
  const clearReorderFeedback = () => setReorderFeedback(null);

  const executeReorder = async (
    order: { _id: string; orderNumber: string; businessName?: string },
    replaceCart = false
  ) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setReorderingOrderId(order._id);
    setReorderFeedback(null);

    const signature = `${order._id}:${replaceCart ? 'replace' : 'merge'}`;
    if (!attemptKeyRef.current || attemptKeyRef.current.signature !== signature) {
      attemptKeyRef.current = { signature, key: mintReorderIdempotencyKey() };
    }

    try {
      const res = await api.reorderOrder(order._id, {
        replaceCart,
        idempotencyKey: attemptKeyRef.current.key,
      });

      if (res.success && res.data) {
        const data = res.data as ReorderResponseData;
        attemptKeyRef.current = null;
        setReorderConflict(null);
        if (data.cart) {
          applyServerCartFromReorder(data.cart);
        }
        navigate('/cart', { state: { reorderSummary: data } });
        return;
      }

      if (res.status === 409 && res.code === 'CROSS_MERCHANT_CART_CONFLICT' && res.data) {
        setReorderConflict({
          orderId: order._id,
          orderNumber: order.orderNumber,
          currentBusinessName: res.data.currentBusiness?.businessName || 'another store',
          currentItemCount: Number(res.data.currentBusiness?.itemCount || 1),
          requestedBusinessName:
            res.data.requestedBusiness?.businessName || order.businessName || 'this store',
          unavailableCount: Array.isArray(res.data.unavailableItems)
            ? res.data.unavailableItems.length
            : 0,
        });
        return;
      }

      setReorderConflict(null);
      const unavailableList = Array.isArray(res.data?.unavailableItems)
        ? (res.data.unavailableItems as ReorderUnavailableItem[])
        : [];
      const adjustedList = Array.isArray(res.data?.adjustedItems)
        ? (res.data.adjustedItems as ReorderAdjustedItem[])
        : [];

      setReorderFeedback({
        tone: 'error',
        title: `Unable to Reorder #${order.orderNumber}`,
        message:
          res.message ||
          'Items from this order could not be added cleanly to your cart.',
        unavailableItems: unavailableList,
        adjustedItems: adjustedList,
      });
    } finally {
      inFlightRef.current = false;
      setReorderingOrderId(null);
    }
  };

  return {
    reorderingOrderId,
    reorderConflict,
    reorderFeedback,
    executeReorder,
    dismissConflict,
    clearReorderFeedback,
  };
}

export const ReorderStoreConflictModal: React.FC<{
  conflict: ReorderConflictPrompt | null;
  busy: boolean;
  onKeepCurrent: () => void;
  onConfirmReplace: () => void;
}> = ({ conflict, busy, onKeepCurrent, onConfirmReplace }) => {
  if (!conflict) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                Switch Store Cart for Order #{conflict.orderNumber}?
              </h3>
              <p className="text-[11px] text-neutral-500">
                Single-merchant checkout limit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onKeepCurrent}
            disabled={busy}
            className="text-neutral-400 hover:text-neutral-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
          Your cart currently has{' '}
          <strong>
            {conflict.currentItemCount} item{conflict.currentItemCount === 1 ? '' : 's'}
          </strong>{' '}
          from <strong>{conflict.currentBusinessName}</strong>. Clear your existing cart and add
          available items from <strong>{conflict.requestedBusinessName}</strong> using current store
          prices?
        </p>

        {conflict.unavailableCount > 0 && (
          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-xl px-3 py-2">
            Note: {conflict.unavailableCount} item(s) from the original order are currently
            unavailable and will be skipped.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          <button
            type="button"
            onClick={onKeepCurrent}
            disabled={busy}
            className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800"
          >
            Keep Current Cart
          </button>
          <button
            type="button"
            onClick={onConfirmReplace}
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black text-xs font-bold disabled:opacity-50"
          >
            {busy ? 'Updating Cart...' : `Replace Cart & Add Items`}
          </button>
        </div>
      </div>
    </div>
  );
};

export const ReorderSummaryBanner: React.FC<{
  summary: ReorderResponseData | null;
  feedback?: ReorderFeedbackState | null;
  onDismiss: () => void;
}> = ({ summary, feedback, onDismiss }) => {
  if (!summary && !feedback) return null;

  if (feedback) {
    return (
      <div className="rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50/80 dark:bg-red-950/30 p-4 text-xs space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">{feedback.title}</p>
              <p className="text-[11px] opacity-95 mt-0.5">{feedback.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="text-red-500 hover:text-red-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {feedback.unavailableItems && feedback.unavailableItems.length > 0 && (
          <ul className="space-y-1 pl-6 list-disc text-[11px] text-red-700 dark:text-red-300">
            {feedback.unavailableItems.map((u, idx) => (
              <li key={`${u.productId}-${u.variantId || 'base'}-${idx}`}>{u.message}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (!summary) return null;

  const priceUpdates = summary.addedItems.filter(a => a.priceChanged);
  const hasPartialNotes =
    summary.partialSuccess ||
    summary.unavailableItems.length > 0 ||
    summary.adjustedItems.length > 0 ||
    priceUpdates.length > 0;

  return (
    <div
      className={`rounded-2xl border p-4 text-xs space-y-2.5 ${
        summary.unavailableItems.length > 0 || summary.adjustedItems.length > 0
          ? 'bg-amber-50/90 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
          : 'bg-emerald-50/90 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          {summary.unavailableItems.length > 0 || summary.adjustedItems.length > 0 ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
          )}
          <div>
            <p className="font-bold">
              Added {summary.addedItems.length} product
              {summary.addedItems.length === 1 ? '' : 's'} from Order #{summary.orderNumber} to your
              cart
            </p>
            <p className="text-[11px] opacity-90 mt-0.5">
              Current store prices are shown below. Discounts, coupons, and delivery fees are
              recalculated fresh at checkout.
            </p>
          </div>
        </div>
        <button type="button" onClick={onDismiss} className="underline text-[11px] shrink-0">
          Dismiss
        </button>
      </div>

      {hasPartialNotes && (
        <div className="space-y-1.5 pl-6 text-[11px]">
          {priceUpdates.map((item, idx) => (
            <p key={`p-${idx}`}>
              • <strong>{item.name}</strong>
              {item.variantName ? ` (${item.variantName})` : ''}: current price{' '}
              <strong>{formatCurrency(item.unitPrice)}</strong> (was{' '}
              {formatCurrency(item.previousOrderPrice)} in Order #{summary.orderNumber}).
            </p>
          ))}
          {summary.adjustedItems.map((adj, idx) => (
            <p key={`adj-${idx}`}>• {adj.message}</p>
          ))}
          {summary.unavailableItems.map((unavail, idx) => (
            <p key={`un-${idx}`} className="font-semibold text-red-700 dark:text-red-300">
              • Not added: {unavail.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
};
