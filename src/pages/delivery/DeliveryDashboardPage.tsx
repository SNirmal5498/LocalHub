import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { Order } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  formatPaymentMethodLabel,
  getContextualOrderStatusLabel,
  getOrderStatusBadgeClasses,
  getPaymentStatusBadgeClasses,
} from '../../utils/orderDisplay.js';
import {
  formatPickupLocationAddress,
  getVerifiedDeliveryInstructions,
} from '../../utils/pickupDisplay.js';
import { ImageWithFallback } from '../../components/common/ImageWithFallback.js';
import {
  Truck,
  MapPin,
  Phone,
  Package,
  Clock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Store,
} from 'lucide-react';
import { DeliveryFailurePanel } from '../../components/orders/DeliveryFailurePanel.js';

type DeliveryFilter = 'active' | 'Ready' | 'Out for Delivery' | 'Completed' | 'all';

export const DeliveryDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [counts, setCounts] = useState({
    readyForDelivery: 0,
    outForDelivery: 0,
    completed: 0,
    total: 0,
  });
  const [filter, setFilter] = useState<DeliveryFilter>('active');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [codRefByOrder, setCodRefByOrder] = useState<Record<string, string>>({});
  const [issueOrderId, setIssueOrderId] = useState<string | null>(null);
  const [issueCode, setIssueCode] = useState('customer_refused_payment');
  const [issueReason, setIssueReason] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const loadAssigned = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const res = await api.getAssignedDeliveryOrders(filter);
      if (res.success && Array.isArray(res.data)) {
        setOrders(res.data);
        if (res.counts) {
          setCounts(res.counts);
        }
      } else {
        setOrders([]);
        setFeedback({
          text: res.message || 'Unable to load assigned deliveries.',
          error: true,
        });
      }

      setLoading(false);
      setRefreshing(false);
    },
    [filter]
  );

  useEffect(() => {
    loadAssigned(false);
  }, [loadAssigned]);

  const handleMarkOutForDelivery = async (order: Order) => {
    if (busyOrderId) return;
    setBusyOrderId(order._id);
    setFeedback(null);
    const note = (notesByOrder[order._id] || '').trim();
    const res = await api.updateOrderStatus(
      order._id,
      'Out for Delivery',
      note || 'Dispatched by assigned delivery personnel'
    );
    setBusyOrderId(null);
    if (res.success && res.data) {
      setNotesByOrder((prev) => ({ ...prev, [order._id]: '' }));
      setFeedback({
        text: `Order #${order.orderNumber} marked Out for Delivery.`,
        error: false,
      });
      await loadAssigned(true);
    } else {
      setFeedback({
        text: res.message || 'Unable to update delivery status.',
        error: true,
      });
    }
  };

  const handleConfirmDelivered = async (order: Order) => {
    if (busyOrderId) return;
    setBusyOrderId(order._id);
    setFeedback(null);
    const note = (notesByOrder[order._id] || '').trim();
    const res = await api.completeDeliveryHandover(
      order._id,
      note || 'Delivered by assigned delivery personnel'
    );
    setBusyOrderId(null);
    if (res.success && res.data) {
      setNotesByOrder((prev) => ({ ...prev, [order._id]: '' }));
      setFeedback({
        text: `Order #${order.orderNumber} marked Delivered.`,
        error: false,
      });
      await loadAssigned(true);
    } else {
      setFeedback({
        text: res.message || 'Unable to confirm delivery completion.',
        error: true,
      });
    }
  };

  const handleConfirmCodCollected = async (order: Order) => {
    if (busyOrderId) return;
    setBusyOrderId(order._id);
    setFeedback(null);
    const ref = (codRefByOrder[order._id] || '').trim();
    const note = (notesByOrder[order._id] || '').trim();
    const res = await api.confirmOrderPayment(
      order._id,
      ref || undefined,
      note || 'COD cash collected by assigned delivery personnel',
      {
        collectedAmount: Number(order.totalAmount || 0),
        idempotencyKey: `cod-col-${order._id}-${Math.round(Number(order.totalAmount || 0) * 100)}`,
      }
    );
    setBusyOrderId(null);
    if (res.success && res.data) {
      setCodRefByOrder(prev => ({ ...prev, [order._id]: '' }));
      setNotesByOrder(prev => ({ ...prev, [order._id]: '' }));
      setFeedback({
        text: `COD cash collection of ${formatCurrency(order.totalAmount)} confirmed for Order #${order.orderNumber}.`,
        error: false,
      });
      await loadAssigned(true);
    } else {
      setFeedback({
        text: res.message || 'Unable to confirm COD collection.',
        error: true,
      });
    }
  };

  const handleSubmitCodIssue = async (e: React.FormEvent, order: Order) => {
    e.preventDefault();
    if (busyOrderId) return;
    if (issueReason.trim().length < 3) {
      setFeedback({ text: 'Please enter issue details (min 3 characters).', error: true });
      return;
    }
    setBusyOrderId(order._id);
    setFeedback(null);
    const res = await api.reportOfflinePaymentIssue(order._id, {
      issueCode,
      reason: issueReason.trim(),
    });
    setBusyOrderId(null);
    if (res.success) {
      setIssueOrderId(null);
      setIssueReason('');
      setFeedback({
        text: `COD collection issue reported for Order #${order.orderNumber}. Merchant notified.`,
        error: false,
      });
      await loadAssigned(true);
    } else {
      setFeedback({
        text: res.message || 'Failed to report COD collection issue.',
        error: true,
      });
    }
  };

  const filterTabs: Array<{ key: DeliveryFilter; label: string; count?: number }> = [
    { key: 'active', label: 'Active Queue', count: counts.readyForDelivery + counts.outForDelivery },
    { key: 'Ready', label: 'Ready for Dispatch', count: counts.readyForDelivery },
    { key: 'Out for Delivery', label: 'Out for Delivery', count: counts.outForDelivery },
    { key: 'Completed', label: 'Delivered', count: counts.completed },
    { key: 'all', label: 'All Assigned', count: counts.total },
  ];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
            <Truck className="w-3.5 h-3.5" /> Merchant Delivery Portal
          </span>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white mt-0.5">
            Assigned Deliveries
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Signed in as <strong>{user?.name}</strong>. Showing only delivery orders assigned to your account.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadAssigned(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-bold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <span className="text-[11px] font-semibold text-neutral-500">Ready for Dispatch</span>
          <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1 tabular-nums">
            {counts.readyForDelivery}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <span className="text-[11px] font-semibold text-neutral-500">Out for Delivery</span>
          <p className="text-2xl font-black text-sky-600 dark:text-sky-400 mt-1 tabular-nums">
            {counts.outForDelivery}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <span className="text-[11px] font-semibold text-neutral-500">Delivered</span>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {counts.completed}
          </p>
        </div>
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <span className="text-[11px] font-semibold text-neutral-500">Total Assigned</span>
          <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1 tabular-nums">
            {counts.total}
          </p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {filterTabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              filter === tab.key
                ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
            }`}
          >
            {tab.label}
            {typeof tab.count === 'number' ? ` (${tab.count})` : ''}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2 ${
            feedback.error
              ? 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300'
              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300'
          }`}
        >
          {feedback.error ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((idx) => (
            <div
              key={idx}
              className="h-44 rounded-3xl bg-neutral-200 dark:bg-neutral-800 animate-pulse"
            />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-10 text-center space-y-2">
          <Truck className="w-8 h-8 text-neutral-400 mx-auto" />
          <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
            No deliveries in this view
          </h3>
          <p className="text-xs text-neutral-500 max-w-md mx-auto">
            Assigned delivery orders for your store will appear here as soon as the merchant assigns them to you.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const addr = order.deliveryAddress;
            const dispatchAddress = formatPickupLocationAddress(order.deliveryDispatchSnapshot);
            const dispatchInstructions = getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot);
            const isBusy = busyOrderId === order._id;

            return (
              <div
                key={order._id}
                className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 sm:p-6 space-y-4 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-100 dark:border-neutral-800 pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-neutral-500">
                        #{order.orderNumber}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getOrderStatusBadgeClasses(
                          order.orderStatus
                        )}`}
                      >
                        {getContextualOrderStatusLabel(order.orderStatus, order.deliveryType)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${getPaymentStatusBadgeClasses(
                          order.paymentStatus
                        )}`}
                      >
                        {formatPaymentMethodLabel(order.paymentMethod)} · {order.paymentStatus}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 flex items-center gap-1.5">
                      <Store className="w-3.5 h-3.5 text-amber-500" />
                      <strong className="text-neutral-900 dark:text-white">{order.businessName}</strong>
                      {dispatchAddress ? ` · Dispatch: ${dispatchAddress}` : ''}
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="text-[10px] uppercase tracking-wider text-neutral-400 block">
                      {order.paymentMethod === 'cod' && order.paymentStatus === 'pending'
                        ? 'Cash to Collect (COD)'
                        : 'Order Amount'}
                    </span>
                    <span
                      className={`text-base font-black tabular-nums ${
                        order.paymentMethod === 'cod' && order.paymentStatus === 'pending'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-neutral-900 dark:text-white'
                      }`}
                    >
                      {order.paymentMethod === 'cod' && order.paymentStatus === 'pending'
                        ? formatCurrency(order.offlinePayment?.outstandingAmount ?? order.totalAmount)
                        : formatCurrency(order.totalAmount)}
                    </span>
                    {order.paymentMethod === 'cod' && order.paymentStatus === 'pending' ? (
                      <span className="block text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                        Pending Collection
                      </span>
                    ) : order.paymentMethod === 'cod' && order.paymentStatus === 'paid' ? (
                      <span className="block text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        COD Collected{order.offlinePayment?.collectorName ? ` (${order.offlinePayment.collectorName})` : ''}
                      </span>
                    ) : (
                      <span className="block text-[10px] font-semibold text-neutral-500">
                        Prepaid Online · ₹0 Due
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {/* Customer Destination */}
                  <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-800 space-y-1.5">
                    <span className="text-[10px] uppercase font-bold text-neutral-400 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-amber-500" /> Delivery Destination
                    </span>
                    <p className="font-bold text-neutral-900 dark:text-white">
                      {addr?.fullName || order.customerName}
                    </p>
                    {addr ? (
                      <div className="text-neutral-600 dark:text-neutral-300 space-y-0.5">
                        <p>{addr.street}</p>
                        {(addr.area || addr.landmark) && (
                          <p>
                            {[addr.area, addr.landmark ? `Near ${addr.landmark}` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        <p>
                          {[addr.city, addr.state, addr.postalCode].filter(Boolean).join(', ')}
                        </p>
                      </div>
                    ) : (
                      <p className="text-neutral-500">Address attached to order</p>
                    )}
                    {(addr?.phone || order.phone) && (
                      <p className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300 pt-1">
                        <Phone className="w-3.5 h-3.5 text-amber-500" />
                        <span>{addr?.phone || order.phone}</span>
                      </p>
                    )}
                    {order.notes && (
                      <p className="pt-1 text-[11px] italic text-neutral-500 border-t border-neutral-200/70 dark:border-neutral-700/60">
                        Customer note: &ldquo;{order.notes}&rdquo;
                      </p>
                    )}
                    {dispatchInstructions && (
                      <p className="pt-1 text-[11px] text-sky-700 dark:text-sky-300">
                        Dispatch note: {dispatchInstructions}
                      </p>
                    )}
                  </div>

                  {/* Items & Timestamps */}
                  <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-800 space-y-2">
                    <span className="text-[10px] uppercase font-bold text-neutral-400 flex items-center gap-1">
                      <Package className="w-3 h-3 text-amber-500" /> Items ({order.items.length})
                    </span>
                    <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                      {order.items.map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <ImageWithFallback
                              src={item.image}
                              alt={item.name}
                              className="w-8 h-8 rounded-lg object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                            />
                            <div className="min-w-0">
                              <p className="font-semibold text-neutral-900 dark:text-white truncate">
                                {item.name}
                              </p>
                              <p className="text-[11px] text-neutral-500">
                                Qty {item.quantity}
                                {item.variantName ? ` · ${item.variantName}` : ''}
                              </p>
                            </div>
                          </div>
                          <span className="font-semibold text-neutral-700 dark:text-neutral-200 tabular-nums">
                            {formatCurrency(item.price * item.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/60 text-[11px] text-neutral-500 space-y-0.5">
                      <p className="flex items-center gap-1">
                        <Clock className="w-3 h-3" /> Assigned:{' '}
                        {order.deliveryAssignment?.assignedAt
                          ? new Date(order.deliveryAssignment.assignedAt).toLocaleString()
                          : 'Assigned'}
                      </p>
                      {order.outForDeliveryAt && (
                        <p className="text-sky-600 dark:text-sky-400">
                          Out for Delivery: {new Date(order.outForDeliveryAt).toLocaleString()}
                        </p>
                      )}
                      {order.deliveredAt && (
                        <p className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          Delivered: {new Date(order.deliveredAt).toLocaleString()}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Delivery Action Controls */}
                {(order.orderStatus === 'Ready' || order.orderStatus === 'Out for Delivery') && (
                  <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <input
                      type="text"
                      maxLength={300}
                      value={notesByOrder[order._id] || ''}
                      onChange={(e) =>
                        setNotesByOrder((prev) => ({ ...prev, [order._id]: e.target.value }))
                      }
                      disabled={isBusy}
                      placeholder={
                        order.orderStatus === 'Ready'
                          ? 'Optional dispatch note...'
                          : 'Optional handover note (e.g. Left with recipient)...'
                      }
                      className="flex-1 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                    {order.orderStatus === 'Ready' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleMarkOutForDelivery(order)}
                        className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs transition-colors disabled:opacity-50"
                      >
                        {isBusy ? 'Updating...' : 'Mark Out for Delivery'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleConfirmDelivered(order)}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-colors disabled:opacity-50"
                      >
                        {isBusy ? 'Confirming...' : 'Confirm Delivery Completed'}
                      </button>
                    )}
                  </div>
                )}

                {/* COD Cash Collection Controls for Assigned Courier (Strictly Out for Delivery or Completed) */}
                {order.paymentMethod === 'cod' &&
                  order.paymentStatus === 'pending' &&
                  ['Out for Delivery', 'Completed'].includes(order.orderStatus) && (
                    <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-amber-900 dark:text-amber-200">
                          COD Doorstep Collection: {formatCurrency(order.totalAmount)} Due
                        </span>
                        {order.offlinePayment?.issueReported && (
                          <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold">
                            Issue Flagged: {order.offlinePayment.issueReason}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={codRefByOrder[order._id] || ''}
                          onChange={e =>
                            setCodRefByOrder(prev => ({ ...prev, [order._id]: e.target.value }))
                          }
                          placeholder="Optional cash/UPI slip reference..."
                          className="flex-1 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleConfirmCodCollected(order)}
                          className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs disabled:opacity-50"
                        >
                          {isBusy ? 'Recording...' : `Confirm COD Collected (${formatCurrency(order.totalAmount)})`}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            setIssueOrderId(issueOrderId === order._id ? null : order._id)
                          }
                          className="px-3 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-semibold text-xs"
                        >
                          Report Issue
                        </button>
                      </div>

                      {issueOrderId === order._id && (
                        <form onSubmit={e => handleSubmitCodIssue(e, order)} className="pt-2 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <select
                              value={issueCode}
                              onChange={e => setIssueCode(e.target.value)}
                              className="p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                            >
                              <option value="customer_refused_payment">Customer refused COD payment</option>
                              <option value="insufficient_cash">Customer lacks cash / change</option>
                              <option value="customer_unavailable_cash">Recipient unable to pay at door</option>
                              <option value="suspected_counterfeit">Suspected invalid currency</option>
                              <option value="other">Other COD collection issue</option>
                            </select>
                            <input
                              type="text"
                              required
                              value={issueReason}
                              onChange={e => setIssueReason(e.target.value)}
                              placeholder="Describe COD issue for store owner..."
                              className="p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                            />
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={isBusy}
                              className="px-3.5 py-1.5 rounded-xl bg-red-600 text-white font-bold text-xs"
                            >
                              Submit COD Issue
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}

                <DeliveryFailurePanel
                  order={order as any}
                  mode="delivery"
                  onOrderUpdated={async () => {
                    await loadAssigned(true);
                  }}
                />

                {['Pending', 'Accepted', 'Preparing'].includes(order.orderStatus) && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 rounded-xl px-3 py-2">
                    Waiting for store to finish preparation and mark this order Ready for Dispatch before handover.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
