import React, { useState, useEffect } from 'react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { Order } from '../../types/index.js';
import { SuperAdminOrdersWorkspace } from '../../components/admin/SuperAdminOrdersWorkspace.js';
import {
  ShoppingBag,
  Store,
  User,
  Clock,
  CheckCircle2,
  Search,
  Filter,
  Eye,
  X,
  MapPin,
  Phone,
  Calendar,
  IndianRupee,
  Package,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { formatCurrency } from '../../utils/currency.js';
import { OrderDocumentsPanel } from '../../components/orders/OrderDocumentsPanel.js';
import {
  formatPaymentGatewayStatusLabel,
  getPaymentGatewayStatusBadgeClasses,
  getPaymentStatusBadgeClasses,
} from '../../utils/orderDisplay.js';
import {
  CancellationRefundReviewPanel,
  getCancellationStatusBadgeClasses,
  getRefundStatusBadgeClasses,
} from '../../components/orders/CancellationRefundReviewPanel.js';
import {
  DeliveryFailurePanel,
  getDeliveryFailureBadgeClasses,
  getDeliveryFailureStatusLabel,
} from '../../components/orders/DeliveryFailurePanel.js';

const LegacyAdminOrdersPage: React.FC = () => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('all');
  const [collectionStatusFilter, setCollectionStatusFilter] = useState('all');
  const [businessFilter, setBusinessFilter] = useState('all');
  const [dateRange, setDateRange] = useState('all');
  const [orderSummary, setOrderSummary] = useState<{
    codOrdersCount: number;
    payAtStoreOrdersCount: number;
    pendingCodCollectionCount: number;
    pendingCodCollectionAmount: number;
    pendingPayAtStoreCollectionCount: number;
    pendingPayAtStoreCollectionAmount: number;
    totalPendingOfflineCollectionAmount: number;
    collectedCodAmount: number;
    collectedPayAtStoreAmount: number;
    totalCollectedOfflineAmount: number;
    failedOrDisputedOfflineCount: number;
    businesses?: Array<{ _id: string; name: string }>;
  } | null>(null);

  // Selected Order for Details Modal & Admin Payment Reconciliation Controls
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [payActionBusy, setPayActionBusy] = useState(false);
  const [payResolveReason, setPayResolveReason] = useState('');
  const [payActionFeedback, setPayActionFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const loadOrders = async () => {
    setLoading(true);
    const isDeliveryIssues = statusFilter === 'Delivery Issues';
    const isPaymentIssues = statusFilter === 'Payment Issues';
    const isRefundQueue = statusFilter === 'Refund Queue';
    const res = await api.getAdminOrders({
      q: searchTerm || undefined,
      status:
        !isDeliveryIssues && !isPaymentIssues && !isRefundQueue && statusFilter !== 'all'
          ? statusFilter
          : undefined,
      paymentMethod: paymentMethodFilter !== 'all' ? paymentMethodFilter : undefined,
      collectionStatus: collectionStatusFilter !== 'all' ? collectionStatusFilter : undefined,
      businessId: businessFilter !== 'all' ? businessFilter : undefined,
      deliveryIssue: isDeliveryIssues ? 'true' : undefined,
      paymentIssue: isPaymentIssues ? 'true' : undefined,
      range: dateRange !== 'all' ? dateRange : undefined,
    });
    if (res.success && res.data) {
      if (res.summary) {
        setOrderSummary(res.summary);
      }
      const list = res.data as Order[];
      setOrders(
        isRefundQueue
          ? list.filter(
              o =>
                Boolean(o.refundRequest?.status) ||
                (Array.isArray(o.refunds) && o.refunds.length > 0)
            )
          : list
      );
    }
    setLoading(false);
  };

  const applyOrderUpdate = (updatedOrder: Order) => {
    setSelectedOrder(updatedOrder);
    setOrders(prev => prev.map(item => (item._id === updatedOrder._id ? updatedOrder : item)));
  };

  const handleAdminReconcilePayment = async () => {
    if (!selectedOrder || payActionBusy) return;
    setPayActionBusy(true);
    setPayActionFeedback(null);
    const res = await api.adminReconcileOrderPayment(selectedOrder._id);
    setPayActionBusy(false);
    if (res.success && res.data) {
      applyOrderUpdate(res.data as Order);
      setPayActionFeedback({
        text: res.message || 'Provider reconciliation completed.',
        error: false,
      });
    } else {
      setPayActionFeedback({
        text: res.message || 'Provider reconciliation failed.',
        error: true,
      });
    }
  };

  const handleAdminResolvePayment = async (
    action: 'mark_verification_required' | 'mark_failed_release_stock' | 'acknowledge_refund_reconciliation'
  ) => {
    if (!selectedOrder || payActionBusy) return;
    if (payResolveReason.trim().length < 3) {
      setPayActionFeedback({ text: 'Please enter an audit reason (at least 3 characters).', error: true });
      return;
    }
    setPayActionBusy(true);
    setPayActionFeedback(null);
    const res = await api.adminResolveOrderPayment(selectedOrder._id, {
      action,
      reason: payResolveReason.trim(),
    });
    setPayActionBusy(false);
    if (res.success && res.data) {
      applyOrderUpdate(res.data as Order);
      setPayResolveReason('');
      setPayActionFeedback({ text: res.message || 'Administrative resolution saved.', error: false });
    } else {
      setPayActionFeedback({ text: res.message || 'Could not resolve payment state.', error: true });
    }
  };

  useEffect(() => {
    loadOrders();
  }, [statusFilter, paymentMethodFilter, collectionStatusFilter, businessFilter, dateRange]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadOrders();
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'Completed':
        return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800';
      case 'Pending':
        return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-400 border border-sky-200 dark:border-sky-800';
      case 'Accepted':
      case 'Preparing':
      case 'Ready':
      case 'Out for Delivery':
        return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200 dark:border-amber-800';
      case 'Cancelled':
      case 'Rejected':
      default:
        return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-400 border border-red-200 dark:border-red-800';
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
          Platform Orders Stream
        </h1>
        <p className="text-xs text-neutral-500">
          Global overview of transaction activity and fulfillment across all verified merchant storefronts
        </p>
      </div>

      {/* Offline Collection Metrics (Strictly Distinguishing Pending Collection from Verified Collected Amounts) */}
      {orderSummary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
            <span className="text-[11px] font-semibold text-neutral-500 block">
              Pending COD Collection ({orderSummary.pendingCodCollectionCount} orders)
            </span>
            <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
              {formatCurrency(orderSummary.pendingCodCollectionAmount)}
            </p>
            <span className="text-[10px] text-neutral-400">Not counted as collected revenue</span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
            <span className="text-[11px] font-semibold text-neutral-500 block">
              Pending Pay-at-Store ({orderSummary.pendingPayAtStoreCollectionCount} orders)
            </span>
            <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
              {formatCurrency(orderSummary.pendingPayAtStoreCollectionAmount)}
            </p>
            <span className="text-[10px] text-neutral-400">Due at store counter</span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
            <span className="text-[11px] font-semibold text-neutral-500 block">
              Verified Collected (COD + Pay-at-Store)
            </span>
            <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
              {formatCurrency(orderSummary.totalCollectedOfflineAmount)}
            </p>
            <span className="text-[10px] text-neutral-400">
              COD {formatCurrency(orderSummary.collectedCodAmount)} · Store{' '}
              {formatCurrency(orderSummary.collectedPayAtStoreAmount)}
            </span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
            <span className="text-[11px] font-semibold text-neutral-500 block">
              Failed / Disputed Offline Collections
            </span>
            <p className="text-xl font-black text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
              {orderSummary.failedOrDisputedOfflineCount}
            </p>
            <span className="text-[10px] text-neutral-400">
              Total offline: {orderSummary.codOrdersCount} COD · {orderSummary.payAtStoreOrdersCount} Store
            </span>
          </div>
        </div>
      )}

      {/* Search and Filters */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          {/* Search bar */}
          <form onSubmit={handleSearchSubmit} className="flex-1 relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search by Order #, customer name, or store name..."
              className="w-full pl-9 pr-20 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors"
            >
              Filter
            </button>
          </form>

          {/* Method, Collection Status, Store & Date Range Dropdowns */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={paymentMethodFilter}
              onChange={e => setPaymentMethodFilter(e.target.value)}
              aria-label="Filter by payment method"
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Payment Methods</option>
              <option value="cod">Cash on Delivery (COD)</option>
              <option value="pay_at_store">Pay at Store</option>
              <option value="online">Online Payment</option>
            </select>

            <select
              value={collectionStatusFilter}
              onChange={e => setCollectionStatusFilter(e.target.value)}
              aria-label="Filter by collection status"
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Collection States</option>
              <option value="pending_collection">Pending Collection</option>
              <option value="collection_confirmed">Collection Confirmed / Paid</option>
              <option value="disputed">Disputed / Reported Issue</option>
              <option value="failed">Collection Failed</option>
              <option value="cancelled">Collection Cancelled</option>
            </select>

            {orderSummary?.businesses && orderSummary.businesses.length > 0 && (
              <select
                value={businessFilter}
                onChange={e => setBusinessFilter(e.target.value)}
                aria-label="Filter by merchant"
                className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white max-w-[180px]"
              >
                <option value="all">All Stores</option>
                {orderSummary.businesses.map(b => (
                  <option key={b._id} value={b._id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            <select
              value={dateRange}
              onChange={e => setDateRange(e.target.value)}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>
          </div>
        </div>

        {/* Status Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {[
            { id: 'all', label: 'All Orders' },
            { id: 'Pending', label: 'Pending' },
            { id: 'Accepted', label: 'Accepted' },
            { id: 'Preparing', label: 'Preparing' },
            { id: 'Ready', label: 'Ready' },
            { id: 'Delivery Issues', label: 'Delivery Issues' },
            { id: 'Payment Issues', label: 'Payment Issues' },
            { id: 'Refund Queue', label: 'Refunds' },
            { id: 'Completed', label: 'Completed' },
            { id: 'Cancelled', label: 'Cancelled' },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                statusFilter === tab.id
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Orders Table */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Querying platform order stream...</p>
        </div>
      ) : orders.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3 bg-white dark:bg-neutral-900">
          <ShoppingBag className="w-10 h-10 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            No orders match the criteria
          </h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Transactions placed by patrons across local storefronts will stream here in real time.
          </p>
        </div>
      ) : (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                <tr>
                  <th className="py-3 px-4">Order ID</th>
                  <th className="py-3 px-4">Merchant Store</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Fulfillment</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {orders.map(o => (
                  <tr key={o._id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                    <td className="py-3 px-4 font-mono font-bold text-neutral-900 dark:text-white">
                      #{o.orderNumber}
                    </td>

                    <td className="py-3 px-4 font-semibold text-neutral-900 dark:text-white">
                      {o.businessName}
                    </td>

                    <td className="py-3 px-4 text-neutral-700 dark:text-neutral-300">
                      {o.customerName}
                    </td>

                    <td className="py-3 px-4 capitalize text-neutral-500">
                      <span className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-medium">
                        {o.deliveryType}
                      </span>
                    </td>

                    <td className="py-3 px-4 font-bold text-neutral-900 dark:text-white tabular-nums">
                      {formatCurrency(o.totalAmount)}
                    </td>

                    <td className="py-3 px-4 uppercase text-[10px] font-semibold">
                      <div className="flex flex-col gap-1 items-start">
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold ${getPaymentStatusBadgeClasses(
                            o.paymentStatus
                          )}`}
                        >
                          {o.paymentMethod} · {o.paymentStatus}
                        </span>
                        {o.paymentMethod === 'online' &&
                          o.paymentGateway?.status &&
                          o.paymentGateway.status !== 'successful' && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${getPaymentGatewayStatusBadgeClasses(
                                o.paymentGateway.status
                              )}`}
                            >
                              GW: {formatPaymentGatewayStatusLabel(o.paymentGateway.status)}
                            </span>
                          )}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-md text-[10px] font-bold ${getStatusBadge(
                            o.orderStatus
                          )}`}
                        >
                          {o.orderStatus}
                        </span>
                        {o.cancellationRequest?.status && (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${getCancellationStatusBadgeClasses(
                              o.cancellationRequest.status
                            )}`}
                          >
                            Cancel: {o.cancellationRequest.status}
                          </span>
                        )}
                        {o.refundRequest?.status && (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${getRefundStatusBadgeClasses(
                              o.refundRequest.status
                            )}`}
                          >
                            Refund: {o.refundRequest.status}
                          </span>
                        )}
                        {o.deliveryFailure?.status && o.deliveryFailure.status !== 'none' && (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${getDeliveryFailureBadgeClasses(
                              o.deliveryFailure.status
                            )}`}
                          >
                            {getDeliveryFailureStatusLabel(o.deliveryFailure.status)}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-neutral-500">
                      {new Date(o.createdAt).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </td>

                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => {
                          setSelectedOrder(o);
                          setPayActionFeedback(null);
                          setPayResolveReason('');
                        }}
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-sky-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                        title="View complete order breakdown"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Order Details Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <span className="text-[10px] uppercase font-bold text-neutral-400 tracking-wider">
                  Transaction Details
                </span>
                <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
                  Order #{selectedOrder.orderNumber}
                </h3>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                className="text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Merchant and Customer Info */}
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-700/60 text-xs">
              <div>
                <span className="text-[10px] uppercase font-semibold text-neutral-400 block">
                  Merchant
                </span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {selectedOrder.businessName}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-semibold text-neutral-400 block">
                  Customer
                </span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {selectedOrder.customerName}
                </span>
                {selectedOrder.phone && (
                  <span className="text-[11px] text-neutral-500 block">
                    Phone: {selectedOrder.phone}
                  </span>
                )}
              </div>
            </div>

            {/* Delivery address if delivery */}
            {selectedOrder.deliveryType === 'delivery' && selectedOrder.deliveryAddress && (
              <div className="text-xs p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-700/60 space-y-1">
                <span className="text-[10px] uppercase font-semibold text-neutral-400 flex items-center gap-1">
                  <MapPin className="w-3 h-3" /> Delivery Destination
                </span>
                <p className="text-neutral-700 dark:text-neutral-300">
                  {selectedOrder.deliveryAddress.street}, {selectedOrder.deliveryAddress.city},{' '}
                  {selectedOrder.deliveryAddress.state} -{' '}
                  {selectedOrder.deliveryAddress.postalCode}
                </p>
              </div>
            )}

            {/* Items List */}
            <div className="space-y-2">
              <span className="text-[10px] uppercase font-bold text-neutral-400 tracking-wider">
                Line Items ({selectedOrder.items?.length || 0})
              </span>
              <div className="max-h-48 overflow-y-auto space-y-1.5 divide-y divide-neutral-100 dark:divide-neutral-800">
                {selectedOrder.items?.map((item, idx) => (
                  <div key={idx} className="flex items-center justify-between text-xs pt-1.5">
                    <div>
                      <span className="font-semibold text-neutral-900 dark:text-white">
                        {item.name}
                      </span>
                      <span className="text-[11px] text-neutral-400 block">
                        Qty: {item.quantity} × {formatCurrency(item.price)}
                      </span>
                    </div>
                    <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                      {formatCurrency(item.price * item.quantity)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Financial summary */}
            <div className="border-t border-neutral-100 dark:border-neutral-800 pt-3 space-y-1 text-xs">
              <div className="flex justify-between text-neutral-500">
                <span>Subtotal</span>
                <span>{formatCurrency(selectedOrder.subtotal || selectedOrder.totalAmount)}</span>
              </div>
              {selectedOrder.discount > 0 && (
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                  <span>Discount</span>
                  <span>- {formatCurrency(selectedOrder.discount)}</span>
                </div>
              )}
              <div className="flex justify-between font-black text-sm text-neutral-900 dark:text-white pt-1 border-t border-neutral-100 dark:border-neutral-800">
                <span>Total Amount</span>
                <span className="tabular-nums">{formatCurrency(selectedOrder.totalAmount)}</span>
              </div>
              {Number(selectedOrder.refundedAmount || 0) > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-semibold">
                  <span>Refunded Amount</span>
                  <span className="tabular-nums">
                    {formatCurrency(selectedOrder.refundedAmount || 0)}
                  </span>
                </div>
              )}
            </div>

            {/* Invoices, Receipts, Refund & Credit Notes */}
            <OrderDocumentsPanel
              orderId={selectedOrder._id}
              orderNumber={selectedOrder.orderNumber}
              paymentStatus={selectedOrder.paymentStatus}
              refundCountHint={Array.isArray(selectedOrder.refunds) ? selectedOrder.refunds.length : 0}
              viewerRole="admin"
            />

            {/* Admin Payment Reference, Attempt History & Safe Reconciliation Controls */}
            <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/60 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase font-bold text-neutral-400 tracking-wider">
                  Payment & Gateway Audit
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`font-bold uppercase text-[10px] px-2 py-0.5 rounded-full ${getPaymentStatusBadgeClasses(
                      selectedOrder.paymentStatus
                    )}`}
                  >
                    {selectedOrder.paymentMethod} · {selectedOrder.paymentStatus}
                  </span>
                  {selectedOrder.paymentGateway?.status && (
                    <span
                      className={`font-bold uppercase text-[10px] px-2 py-0.5 rounded-full ${getPaymentGatewayStatusBadgeClasses(
                        selectedOrder.paymentGateway.status
                      )}`}
                    >
                      {formatPaymentGatewayStatusLabel(selectedOrder.paymentGateway.status)}
                    </span>
                  )}
                </div>
              </div>

              {selectedOrder.paymentReference && (
                <p className="text-neutral-600 dark:text-neutral-300">
                  <strong className="text-neutral-900 dark:text-white">Payment Ref:</strong>{' '}
                  <span className="font-mono">{selectedOrder.paymentReference}</span>
                </p>
              )}

              {(selectedOrder.paymentMethod === 'cod' || selectedOrder.paymentMethod === 'pay_at_store') && (
                <div className="p-2.5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-700 text-[11px] space-y-1">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>
                      <strong>Offline Collection State:</strong>{' '}
                      {(selectedOrder.offlinePayment?.collectionStatus || selectedOrder.paymentStatus).replace(/_/g, ' ')}
                    </span>
                    <span className="font-bold">
                      {selectedOrder.paymentStatus === 'paid'
                        ? `Collected: ${formatCurrency(selectedOrder.offlinePayment?.collectedAmount ?? selectedOrder.totalAmount)}`
                        : `Outstanding: ${formatCurrency(selectedOrder.offlinePayment?.outstandingAmount ?? (['Cancelled', 'Rejected'].includes(selectedOrder.orderStatus) || selectedOrder.paymentStatus === 'failed' ? 0 : selectedOrder.totalAmount))}`}
                    </span>
                  </div>
                  {selectedOrder.offlinePayment?.collectorName && (
                    <p className="text-neutral-600 dark:text-neutral-300">
                      <strong>Collector:</strong> {selectedOrder.offlinePayment.collectorName} (
                      {selectedOrder.offlinePayment.collectorRole})
                      {selectedOrder.offlinePayment.collectedAt
                        ? ` at ${new Date(selectedOrder.offlinePayment.collectedAt).toLocaleString()}`
                        : ''}
                    </p>
                  )}
                  {selectedOrder.offlinePayment?.issueReported && (
                    <p className="text-rose-600 dark:text-rose-400 font-semibold">
                      Collection Issue ({selectedOrder.offlinePayment.issueCode || 'dispute'}):{' '}
                      {selectedOrder.offlinePayment.issueReason}
                    </p>
                  )}
                </div>
              )}

              {selectedOrder.paymentGateway && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-neutral-600 dark:text-neutral-300 pt-1">
                  <p>
                    <strong>Provider:</strong> {selectedOrder.paymentGateway.providerLabel}
                  </p>
                  <p>
                    <strong>Attempts:</strong> {selectedOrder.paymentGateway.attemptCount}/
                    {selectedOrder.paymentGateway.maxAttempts}
                  </p>
                  {selectedOrder.paymentGateway.providerOrderId && (
                    <p className="font-mono truncate">
                      <strong>GW Order:</strong> {selectedOrder.paymentGateway.providerOrderId}
                    </p>
                  )}
                  {selectedOrder.paymentGateway.activeReceiptReference && (
                    <p className="font-mono truncate">
                      <strong>Receipt Ref:</strong> {selectedOrder.paymentGateway.activeReceiptReference}
                    </p>
                  )}
                </div>
              )}

              {selectedOrder.paymentGateway?.reconciliationState &&
                selectedOrder.paymentGateway.reconciliationState !== 'none' && (
                  <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <div>
                      <strong>Reconciliation State ({selectedOrder.paymentGateway.reconciliationState}):</strong>{' '}
                      {selectedOrder.paymentGateway.reconciliationNote || selectedOrder.paymentGateway.lastError}
                    </div>
                  </div>
                )}

              {Array.isArray(selectedOrder.paymentGateway?.attempts) &&
                selectedOrder.paymentGateway.attempts.length > 0 && (
                  <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
                      Attempt Log ({selectedOrder.paymentGateway.attempts.length})
                    </span>
                    <div className="max-h-36 overflow-y-auto space-y-1">
                      {selectedOrder.paymentGateway.attempts.map(att => (
                        <div
                          key={`${att.attemptNumber}-${att.receiptReference}`}
                          className="p-2 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-700 text-[11px] space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                              #{att.attemptNumber} · {att.receiptReference}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${getPaymentGatewayStatusBadgeClasses(
                                att.status
                              )}`}
                            >
                              {formatPaymentGatewayStatusLabel(att.status)}
                            </span>
                          </div>
                          {att.failureReason && (
                            <p className="text-[10px] text-neutral-500">{att.failureReason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {Array.isArray(selectedOrder.paymentHistory) &&
                selectedOrder.paymentHistory.length > 0 && (
                  <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
                      Payment Audit History
                    </span>
                    <div className="max-h-28 overflow-y-auto space-y-1 text-[10px] text-neutral-500">
                      {selectedOrder.paymentHistory.map((ph, idx) => (
                        <div key={idx} className="flex items-start justify-between gap-2">
                          <span>
                            <strong className="uppercase text-neutral-800 dark:text-neutral-200">
                              {ph.newStatus}
                            </strong>{' '}
                            ({ph.actorRole}) {ph.reason ? `· ${ph.reason}` : ''}
                          </span>
                          <span className="shrink-0">
                            {new Date(ph.timestamp).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {selectedOrder.paymentMethod === 'online' &&
                (selectedOrder.paymentStatus === 'pending' ||
                  (selectedOrder.paymentGateway?.reconciliationState &&
                    selectedOrder.paymentGateway.reconciliationState !== 'none')) && (
                  <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-2">
                    {payActionFeedback && (
                      <p
                        className={`p-2 rounded-lg text-[11px] font-medium ${
                          payActionFeedback.error
                            ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                            : 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                        }`}
                      >
                        {payActionFeedback.text}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={payActionBusy}
                        onClick={() => void handleAdminReconcilePayment()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${payActionBusy ? 'animate-spin' : ''}`} />
                        Sync with Provider
                      </button>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={payResolveReason}
                        onChange={e => setPayResolveReason(e.target.value)}
                        placeholder="Required admin audit reason to resolve/close..."
                        className="flex-1 p-2 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                      />
                      {selectedOrder.paymentStatus === 'pending' && (
                        <button
                          type="button"
                          disabled={payActionBusy}
                          onClick={() => void handleAdminResolvePayment('mark_failed_release_stock')}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] disabled:opacity-50 shrink-0"
                        >
                          Mark Failed &amp; Release Stock
                        </button>
                      )}
                      {selectedOrder.paymentGateway?.reconciliationState &&
                        selectedOrder.paymentGateway.reconciliationState !== 'none' && (
                          <button
                            type="button"
                            disabled={payActionBusy}
                            onClick={() =>
                              void handleAdminResolvePayment('acknowledge_refund_reconciliation')
                            }
                            className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-[11px] disabled:opacity-50 shrink-0"
                          >
                            Acknowledge Discrepancy
                          </button>
                        )}
                    </div>
                  </div>
                )}
            </div>

            {/* Cancellation & Refund Review Controls */}
            <CancellationRefundReviewPanel
              order={selectedOrder}
              actorLabel="Admin"
              onOrderUpdated={updatedOrder => {
                setSelectedOrder(updatedOrder);
                setOrders(prev => prev.map(item => (item._id === updatedOrder._id ? updatedOrder : item)));
              }}
            />

            {/* Delivery Failures, Delays & Provider Cancellation Intervention */}
            <DeliveryFailurePanel
              order={selectedOrder}
              mode="admin"
              onOrderUpdated={updatedOrder => {
                setSelectedOrder(updatedOrder);
                setOrders(prev => prev.map(item => (item._id === updatedOrder._id ? updatedOrder : item)));
              }}
            />

            {/* Notes if any */}
            {selectedOrder.notes && (
              <div className="text-xs text-neutral-500 italic bg-amber-50/50 dark:bg-amber-950/20 p-2.5 rounded-xl border border-amber-100 dark:border-amber-900/40">
                <strong>Customer Notes:</strong> "{selectedOrder.notes}"
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                onClick={() => setSelectedOrder(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminOrdersPage: React.FC = () => {
  const { user } = useAuth();
  if (user?.role === 'superadmin') {
    return <SuperAdminOrdersWorkspace />;
  }
  return <LegacyAdminOrdersPage />;
};
