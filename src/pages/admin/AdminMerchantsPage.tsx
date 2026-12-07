import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
  MapPin,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { api } from '../../services/api.js';
import {
  AccountStatus,
  MerchantVerificationStatus,
  SuperAdminManagedMerchant,
  SuperAdminMerchantDetailResponse,
  SuperAdminMerchantListResponse,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { isSuperAdminRole } from '../../utils/roleRouting.js';
import { AccountStatusConfirmModal } from '../../components/admin/AccountStatusConfirmModal.js';
import { UnauthorizedPage } from '../UnauthorizedPage.js';

function accountStatusBadge(status: AccountStatus) {
  switch (status) {
    case 'active':
      return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800';
    case 'suspended':
      return 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800';
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700';
  }
}

function verificationBadge(ver: MerchantVerificationStatus) {
  switch (ver) {
    case 'verified':
      return {
        label: 'Verified',
        cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800',
      };
    case 'action_required':
      return {
        label: 'Action Required',
        cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800',
      };
    case 'pending_verification':
      return {
        label: 'Pending Verification',
        cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800',
      };
    default:
      return {
        label: 'No Storefront',
        cls: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-700',
      };
  }
}

function businessApprovalBadge(status: string) {
  const s = String(status || '').toLowerCase();
  if (s === 'active') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
  if (['pending', 'under_review'].includes(s)) return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300';
  if (['rejected', 'suspended', 'changes_requested'].includes(s)) return 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300';
  return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300';
}

export const AdminMerchantsPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const isSuperAdmin = isSuperAdminRole(currentUser?.role);

  const [data, setData] = useState<SuperAdminMerchantListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // Filters & Pagination
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [accountStatusFilter, setAccountStatusFilter] = useState('all');
  const [approvalFilter, setApprovalFilter] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [page, setPage] = useState(1);

  // Merchant Detail Modal
  const [detailMerchantId, setDetailMerchantId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SuperAdminMerchantDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<'overview' | 'products' | 'orders'>('overview');
  const [detailProdPage, setDetailProdPage] = useState(1);
  const [detailOrdPage, setDetailOrdPage] = useState(1);

  // Status Confirmation Dialog
  const [statusDialog, setStatusDialog] = useState<{
    merchant: SuperAdminManagedMerchant;
    targetStatus: AccountStatus;
  } | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const loadMerchants = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.getSuperAdminMerchants({
        q: appliedSearch || undefined,
        accountStatus: accountStatusFilter !== 'all' ? accountStatusFilter : undefined,
        approvalStatus: approvalFilter !== 'all' ? approvalFilter : undefined,
        verificationStatus: verificationFilter !== 'all' ? verificationFilter : undefined,
        sortBy,
        sortOrder,
        page,
        limit: 12,
      });
      if (!res.success || !res.data) {
        setError(res.message || 'Unable to load merchant directory.');
      } else {
        setData(res.data);
      }
    } catch (err: any) {
      setError(err?.message || 'Unexpected error loading merchants.');
    } finally {
      setLoading(false);
    }
  }, [
    isSuperAdmin,
    appliedSearch,
    accountStatusFilter,
    approvalFilter,
    verificationFilter,
    sortBy,
    sortOrder,
    page,
  ]);

  useEffect(() => {
    loadMerchants();
  }, [loadMerchants]);

  const loadMerchantDetail = useCallback(
    async (merchantId: string, prodPage = 1, ordPage = 1) => {
      setDetailLoading(true);
      try {
        const res = await api.getSuperAdminMerchantDetail(merchantId, {
          productsPage: prodPage,
          productsLimit: 6,
          ordersPage: ordPage,
          ordersLimit: 6,
        });
        if (res.success && res.data) {
          setDetail(res.data);
        } else {
          setError(res.message || 'Failed to load merchant details.');
        }
      } finally {
        setDetailLoading(false);
      }
    },
    []
  );

  const openMerchantDetail = (merchantId: string) => {
    setDetailMerchantId(merchantId);
    setDetailTab('overview');
    setDetailProdPage(1);
    setDetailOrdPage(1);
    loadMerchantDetail(merchantId, 1, 1);
  };

  const handleConfirmStatusChange = async (reason: string) => {
    if (!statusDialog) return;
    setStatusLoading(true);
    setStatusError(null);
    const res = await api.updateSuperAdminMerchantStatus(statusDialog.merchant._id, {
      status: statusDialog.targetStatus,
      reason,
    });
    setStatusLoading(false);

    if (res.success) {
      const label =
        statusDialog.targetStatus === 'disabled' ? 'inactive (disabled)' : statusDialog.targetStatus;
      setBannerMsg(
        `Merchant account "${statusDialog.merchant.name}" marked as ${label}.${
          statusDialog.targetStatus !== 'active' ? ' Active sessions revoked.' : ''
        }`
      );
      setStatusDialog(null);
      await loadMerchants();
      if (detailMerchantId === statusDialog.merchant._id) {
        loadMerchantDetail(detailMerchantId, detailProdPage, detailOrdPage);
      }
    } else {
      setStatusError(res.message || 'Failed to update merchant status.');
    }
  };

  if (!isSuperAdmin) {
    return <UnauthorizedPage requiredLabel="SuperAdmins" />;
  }

  const summary = data?.summary || {
    totalMerchants: 0,
    activeAccounts: 0,
    suspendedOrDisabledAccounts: 0,
    verifiedMerchants: 0,
    pendingVerificationMerchants: 0,
  };
  const items = data?.items || [];
  const pagination = data?.pagination;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-6 h-6 text-sky-500" />
            SuperAdmin Merchant Management
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Oversee registered merchants, storefront associations, onboarding verification, products, orders, and account status
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Link
            to="/admin/businesses?status=pending"
            className="px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold hover:bg-amber-100 transition-colors flex items-center gap-1.5"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Business Approvals Queue
          </Link>
          <button
            type="button"
            onClick={loadMerchants}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Merchants', val: summary.totalMerchants, cls: 'text-neutral-900 dark:text-white' },
          { label: 'Active Accounts', val: summary.activeAccounts, cls: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Suspended / Inactive', val: summary.suspendedOrDisabledAccounts, cls: 'text-rose-600 dark:text-rose-400' },
          { label: 'Verified Stores', val: summary.verifiedMerchants, cls: 'text-sky-600 dark:text-sky-400' },
          { label: 'Pending Verification', val: summary.pendingVerificationMerchants, cls: 'text-amber-600 dark:text-amber-400' },
        ].map((card) => (
          <div
            key={card.label}
            className="p-3.5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-2xs"
          >
            <span className="text-[11px] font-medium text-neutral-500 block">{card.label}</span>
            <span className={`text-xl font-black tabular-nums mt-0.5 block ${card.cls}`}>
              {card.val}
            </span>
          </div>
        ))}
      </div>

      {/* Banners */}
      {bannerMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {bannerMsg}
          </span>
          <button type="button" onClick={() => setBannerMsg(null)} className="text-xs font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={loadMerchants} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold">
            Retry
          </button>
        </div>
      )}

      {/* Search & Multi-Filters */}
      <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setAppliedSearch(searchInput.trim());
          }}
          className="relative"
        >
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by merchant name, email, phone, store name, or city..."
            className="w-full pl-9 pr-24 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
          <button
            type="submit"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
          >
            Search
          </button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-400 mb-1">
              Account Status
            </label>
            <select
              value={accountStatusFilter}
              onChange={(e) => {
                setAccountStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Account Statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="disabled">Inactive (Disabled)</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-400 mb-1">
              Business Approval
            </label>
            <select
              value={approvalFilter}
              onChange={(e) => {
                setApprovalFilter(e.target.value);
                setPage(1);
              }}
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Approvals</option>
              <option value="active">Approved (Active)</option>
              <option value="pending">Pending</option>
              <option value="under_review">Under Review</option>
              <option value="changes_requested">Changes Requested</option>
              <option value="rejected">Rejected</option>
              <option value="suspended">Suspended Storefront</option>
              <option value="no_store">No Storefront Submitted</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-400 mb-1">
              Verification Status
            </label>
            <select
              value={verificationFilter}
              onChange={(e) => {
                setVerificationFilter(e.target.value);
                setPage(1);
              }}
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Verification States</option>
              <option value="verified">Verified</option>
              <option value="pending_verification">Pending Verification</option>
              <option value="action_required">Action Required</option>
              <option value="unsubmitted">No Storefront</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-neutral-400 mb-1">
              Sort Order
            </label>
            <select
              value={`${sortBy}:${sortOrder}`}
              onChange={(e) => {
                const [f, o] = e.target.value.split(':');
                setSortBy(f);
                setSortOrder(o);
                setPage(1);
              }}
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="createdAt:desc">Newest Registered</option>
              <option value="createdAt:asc">Oldest Registered</option>
              <option value="name:asc">Merchant Name (A–Z)</option>
              <option value="name:desc">Merchant Name (Z–A)</option>
              <option value="productCount:desc">Most Products</option>
              <option value="orderCount:desc">Most Orders</option>
            </select>
          </div>
        </div>
      </div>

      {/* Merchant Directory Content */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading merchant profiles and storefront telemetry...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 space-y-2">
          <Store className="w-10 h-10 text-neutral-400 mx-auto" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">No merchants found</h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            No merchant accounts match the active search or status filters.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden lg:block rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Merchant & Contact</th>
                    <th className="py-3 px-4">Associated Business</th>
                    <th className="py-3 px-4">Verification & Approval</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4 text-right">Catalog / Orders</th>
                    <th className="py-3 px-4">Registered</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {items.map((m) => {
                    const ver = verificationBadge(m.verificationStatus);
                    const primary = m.primaryBusiness;
                    return (
                      <tr key={m._id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <span className="font-bold text-neutral-900 dark:text-white block">
                            {m.name}
                          </span>
                          <span className="text-[11px] text-neutral-500 block">{m.email}</span>
                          <span className="text-[11px] text-neutral-400">{m.phone || 'No phone'}</span>
                        </td>
                        <td className="py-3 px-4">
                          {primary ? (
                            <div>
                              <Link
                                to={`/admin/businesses/${primary._id}`}
                                className="font-bold text-sky-600 dark:text-sky-400 hover:underline flex items-center gap-1"
                              >
                                {primary.name}
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                              <span className="text-[11px] text-neutral-500 flex items-center gap-1 mt-0.5">
                                <MapPin className="w-3 h-3" />
                                {primary.city}
                                {primary.state ? `, ${primary.state}` : ''}
                                {m.businessCount > 1 && ` (+${m.businessCount - 1} more)`}
                              </span>
                            </div>
                          ) : (
                            <span className="text-neutral-400 italic">No storefront yet</span>
                          )}
                        </td>
                        <td className="py-3 px-4 space-y-1">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${ver.cls}`}>
                            {ver.label}
                          </span>
                          {primary && (
                            <div>
                              <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold capitalize ${businessApprovalBadge(primary.status)}`}>
                                Store: {primary.status.replace('_', ' ')}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${accountStatusBadge(m.accountStatus)}`}>
                            {m.accountStatus === 'disabled' ? 'inactive' : m.accountStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          <div className="font-bold text-neutral-900 dark:text-white">
                            {m.productCount} products
                          </div>
                          <div className="text-[11px] text-neutral-500">{m.orderCount} orders</div>
                        </td>
                        <td className="py-3 px-4 text-neutral-500">
                          {new Date(m.createdAt).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openMerchantDetail(m._id)}
                              className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-semibold text-neutral-800 dark:text-neutral-200 inline-flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" /> Details
                            </button>
                            {m.accountStatus === 'active' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStatusError(null);
                                    setStatusDialog({ merchant: m, targetStatus: 'disabled' });
                                  }}
                                  className="px-2 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300"
                                >
                                  Deactivate
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStatusError(null);
                                    setStatusDialog({ merchant: m, targetStatus: 'suspended' });
                                  }}
                                  className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                                >
                                  Suspend
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setStatusError(null);
                                  setStatusDialog({ merchant: m, targetStatus: 'active' });
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
                              >
                                Activate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile / Tablet Cards */}
          <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 gap-4">
            {items.map((m) => {
              const ver = verificationBadge(m.verificationStatus);
              const primary = m.primaryBusiness;
              return (
                <div
                  key={m._id}
                  className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-neutral-900 dark:text-white truncate">
                        {m.name}
                      </h3>
                      <p className="text-[11px] text-neutral-500 truncate">{m.email}</p>
                      <p className="text-[11px] text-neutral-400">{m.phone || 'No phone'}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${accountStatusBadge(m.accountStatus)}`}>
                      {m.accountStatus === 'disabled' ? 'inactive' : m.accountStatus}
                    </span>
                  </div>

                  <div className="text-xs border-t border-neutral-100 dark:border-neutral-800 pt-2.5 space-y-1">
                    {primary ? (
                      <>
                        <Link to={`/admin/businesses/${primary._id}`} className="font-bold text-sky-600 dark:text-sky-400 hover:underline block truncate">
                          {primary.name}
                        </Link>
                        <p className="text-[11px] text-neutral-500">
                          {primary.city}{primary.state ? `, ${primary.state}` : ''} · Store status:{' '}
                          <strong className="capitalize">{primary.status.replace('_', ' ')}</strong>
                        </p>
                      </>
                    ) : (
                      <span className="text-[11px] text-neutral-400 italic">No storefront created</span>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${ver.cls}`}>
                        {ver.label}
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        {m.productCount} products · {m.orderCount} orders
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    <button
                      type="button"
                      onClick={() => openMerchantDetail(m._id)}
                      className="px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" /> Inspect
                    </button>
                    <div className="flex items-center gap-1.5">
                      {m.accountStatus === 'active' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setStatusError(null);
                              setStatusDialog({ merchant: m, targetStatus: 'disabled' });
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold"
                          >
                            Deactivate
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStatusError(null);
                              setStatusDialog({ merchant: m, targetStatus: 'suspended' });
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold"
                          >
                            Suspend
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusError(null);
                            setStatusDialog({ merchant: m, targetStatus: 'active' });
                          }}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-bold"
                        >
                          Activate
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs">
              <span className="text-neutral-500">
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} merchants)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!pagination.hasPrevPage}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-40 flex items-center gap-1 font-semibold"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={!pagination.hasNextPage}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-40 flex items-center gap-1 font-semibold"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Merchant Detail Modal */}
      {detailMerchantId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-sky-500" />
                  <span>{detail?.merchant?.name || 'Merchant Profile'}</span>
                </h3>
                <p className="text-xs text-neutral-500">
                  {detail?.merchant?.email} {detail?.merchant?.phone ? `· ${detail.merchant.phone}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailMerchantId(null);
                  setDetail(null);
                }}
                className="p-1.5 rounded-xl text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-5 pt-3 border-b border-neutral-100 dark:border-neutral-800 flex items-center gap-2 overflow-x-auto">
              {[
                { id: 'overview', label: 'Stores & Onboarding' },
                { id: 'products', label: `Products (${detail?.products.pagination.total || 0})` },
                { id: 'orders', label: `Orders (${detail?.orders.pagination.total || 0})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDetailTab(t.id as any)}
                  className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
                    detailTab === t.id
                      ? 'border-sky-600 text-sky-600 dark:text-sky-400'
                      : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {detailLoading || !detail ? (
                <div className="py-16 text-center text-xs text-neutral-500">
                  Loading merchant dossier...
                </div>
              ) : detailTab === 'overview' ? (
                <>
                  {/* Account Status & Moderation Controls */}
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold">Account Status:</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${accountStatusBadge(detail.merchant.accountStatus)}`}>
                          {detail.merchant.accountStatus === 'disabled' ? 'inactive' : detail.merchant.accountStatus}
                        </span>
                      </div>
                      <p className="text-neutral-500">
                        Joined {new Date(detail.merchant.createdAt).toLocaleString()}
                        {detail.merchant.lastActivityAt &&
                          ` · Last activity ${new Date(detail.merchant.lastActivityAt).toLocaleString()}`}
                      </p>
                      {detail.merchant.statusReason && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">
                          Reason: {detail.merchant.statusReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(() => {
                        const dialogTarget: SuperAdminManagedMerchant =
                          items.find((x) => x._id === detail.merchant._id) || {
                            _id: detail.merchant._id,
                            name: detail.merchant.name,
                            email: detail.merchant.email,
                            phone: detail.merchant.phone,
                            role: detail.merchant.role,
                            accountStatus: detail.merchant.accountStatus,
                            statusReason: detail.merchant.statusReason,
                            verificationStatus: detail.merchant.verificationStatus,
                            businessCount: detail.businesses.length,
                            primaryBusiness: detail.businesses[0] || null,
                            businesses: detail.businesses,
                            productCount: detail.products.pagination.total,
                            orderCount: detail.orders.pagination.total,
                            lastLoginAt: detail.merchant.lastLoginAt,
                            createdAt: detail.merchant.createdAt,
                            updatedAt: detail.merchant.updatedAt,
                          };
                        return detail.merchant.accountStatus === 'active' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setStatusError(null);
                                setStatusDialog({ merchant: dialogTarget, targetStatus: 'disabled' });
                              }}
                              className="px-3 py-1.5 rounded-xl bg-neutral-200 dark:bg-neutral-700 text-xs font-bold"
                            >
                              Deactivate Merchant
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStatusError(null);
                                setStatusDialog({ merchant: dialogTarget, targetStatus: 'suspended' });
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                            >
                              Suspend Merchant
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusError(null);
                              setStatusDialog({ merchant: dialogTarget, targetStatus: 'active' });
                            }}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                          >
                            Activate Merchant
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Associated Storefronts & Links to Existing Approval/Suspension Workflows */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                      Associated Businesses & Onboarding ({detail.businesses.length})
                    </h4>
                    {detail.businesses.length === 0 ? (
                      <p className="text-xs text-neutral-400 p-4 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 text-center">
                        This merchant has not created a storefront application yet.
                      </p>
                    ) : (
                      detail.businesses.map((biz) => (
                        <div
                          key={biz._id}
                          className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h5 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                                <Store className="w-4 h-4 text-sky-500" />
                                {biz.name}
                              </h5>
                              <p className="text-xs text-neutral-500 mt-0.5">
                                {biz.category} · {biz.address}, {biz.city}, {biz.state} {biz.postalCode}
                              </p>
                              <p className="text-[11px] text-neutral-400 mt-0.5">
                                {biz.productCount || 0} products · {biz.orderCount || 0} orders ·{' '}
                                {biz.documentsCount} verification document(s)
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold capitalize ${businessApprovalBadge(biz.status)}`}>
                                {biz.status.replace('_', ' ')}
                              </span>
                              <Link
                                to={`/admin/businesses/${biz._id}`}
                                className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
                              >
                                Store Moderation <ExternalLink className="w-3 h-3" />
                              </Link>
                            </div>
                          </div>

                          {(biz.applicantDetails?.fullName ||
                            biz.registrationDetails?.registrationNumber ||
                            (biz.documents && biz.documents.length > 0)) && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800 text-[11px]">
                              <div className="space-y-1">
                                <span className="font-bold text-neutral-600 dark:text-neutral-300 block">
                                  Onboarding Applicant & Registration
                                </span>
                                <p className="text-neutral-500">
                                  Applicant: {biz.applicantDetails?.fullName || detail.merchant.name}
                                </p>
                                {biz.registrationDetails?.registrationNumber && (
                                  <p className="text-neutral-500">
                                    Reg #: {biz.registrationDetails.registrationNumber}
                                    {biz.registrationDetails.licenseType
                                      ? ` (${biz.registrationDetails.licenseType})`
                                      : ''}
                                  </p>
                                )}
                              </div>
                              {biz.documents && biz.documents.length > 0 && (
                                <div className="space-y-1">
                                  <span className="font-bold text-neutral-600 dark:text-neutral-300 block">
                                    Submitted Documents
                                  </span>
                                  {biz.documents.map((doc) => (
                                    <div key={doc._id} className="flex items-center gap-1.5 text-neutral-500">
                                      <FileText className="w-3 h-3 text-sky-500 shrink-0" />
                                      <span className="truncate">
                                        {doc.title} ({doc.fileName})
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  {/* Audit Trail */}
                  {detail.auditLogs.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                        Recent Audit Trail
                      </h4>
                      <div className="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-2xl border border-neutral-200 dark:border-neutral-800 px-3">
                        {detail.auditLogs.map((log) => (
                          <div key={log._id} className="py-2 flex items-center justify-between text-[11px]">
                            <div>
                              <span className="font-bold text-neutral-800 dark:text-neutral-200">{log.action}</span>
                              <span className="text-neutral-400 ml-2">by {log.actorEmail || log.actorRole}</span>
                            </div>
                            <span className="text-neutral-400">{new Date(log.createdAt).toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : detailTab === 'products' ? (
                <div className="space-y-3">
                  {detail.products.items.length === 0 ? (
                    <p className="text-xs text-neutral-400 py-10 text-center">No products listed under this merchant.</p>
                  ) : (
                    <>
                      <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                        {detail.products.items.map((p) => (
                          <div key={p._id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                                <Package className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                                <span className="truncate">{p.name}</span>
                              </p>
                              <p className="text-[11px] text-neutral-500">
                                {p.businessName} · {p.category} · Stock: {p.stock}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-bold tabular-nums">{formatCurrency(p.discountPrice ?? p.price)}</span>
                              <span className={`block text-[10px] ${p.isAvailable ? 'text-emerald-600' : 'text-neutral-400'}`}>
                                {p.isAvailable ? 'Available' : 'Unavailable'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                      {detail.products.pagination.totalPages > 1 && (
                        <div className="flex items-center justify-between pt-2 text-xs">
                          <span className="text-neutral-500">
                            Page {detail.products.pagination.page} of {detail.products.pagination.totalPages}
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={!detail.products.pagination.hasPrevPage}
                              onClick={() => {
                                const np = Math.max(1, detailProdPage - 1);
                                setDetailProdPage(np);
                                loadMerchantDetail(detailMerchantId, np, detailOrdPage);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                            >
                              Prev
                            </button>
                            <button
                              type="button"
                              disabled={!detail.products.pagination.hasNextPage}
                              onClick={() => {
                                const np = detailProdPage + 1;
                                setDetailProdPage(np);
                                loadMerchantDetail(detailMerchantId, np, detailOrdPage);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {detail.orders.items.length === 0 ? (
                    <p className="text-xs text-neutral-400 py-10 text-center">No orders recorded under this merchant.</p>
                  ) : (
                    <>
                      <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                        {detail.orders.items.map((o) => (
                          <div key={o._id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                                <ShoppingBag className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                #{o.orderNumber} · {o.businessName}
                              </p>
                              <p className="text-[11px] text-neutral-500">
                                {o.itemCount} item(s) · {o.paymentMethod.toUpperCase()} · {new Date(o.createdAt).toLocaleDateString()}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-bold tabular-nums block">{formatCurrency(o.totalAmount)}</span>
                              <span className="text-[10px] text-neutral-500">
                                {o.orderStatus} · {o.paymentStatus}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                      {detail.orders.pagination.totalPages > 1 && (
                        <div className="flex items-center justify-between pt-2 text-xs">
                          <span className="text-neutral-500">
                            Page {detail.orders.pagination.page} of {detail.orders.pagination.totalPages}
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={!detail.orders.pagination.hasPrevPage}
                              onClick={() => {
                                const np = Math.max(1, detailOrdPage - 1);
                                setDetailOrdPage(np);
                                loadMerchantDetail(detailMerchantId, detailProdPage, np);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                            >
                              Prev
                            </button>
                            <button
                              type="button"
                              disabled={!detail.orders.pagination.hasNextPage}
                              onClick={() => {
                                const np = detailOrdPage + 1;
                                setDetailOrdPage(np);
                                loadMerchantDetail(detailMerchantId, detailProdPage, np);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {statusDialog && (
        <AccountStatusConfirmModal
          isOpen={Boolean(statusDialog)}
          targetName={statusDialog.merchant.name}
          targetEmail={statusDialog.merchant.email}
          targetRole={statusDialog.merchant.role}
          currentStatus={statusDialog.merchant.accountStatus}
          targetStatus={statusDialog.targetStatus}
          isSelf={statusDialog.merchant._id === currentUser?._id}
          loading={statusLoading}
          error={statusError}
          onClose={() => setStatusDialog(null)}
          onConfirm={handleConfirmStatusChange}
        />
      )}
    </div>
  );
};
