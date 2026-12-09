import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import { Business, Offer } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { OfferFormModal } from '../../components/business/OfferFormModal.js';
import { OfferDetailModal } from '../../components/business/OfferDetailModal.js';
import {
  Tag,
  Plus,
  Edit2,
  Trash2,
  AlertCircle,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  BarChart3,
  Search,
  Calendar,
} from 'lucide-react';

interface OfferSummaryStats {
  total: number;
  active: number;
  scheduled: number;
  paused: number;
  expired: number;
  exhausted: number;
  totalRedemptions: number;
  totalDiscountGiven: number;
}

const EMPTY_STATS: OfferSummaryStats = {
  total: 0,
  active: 0,
  scheduled: 0,
  paused: 0,
  expired: 0,
  exhausted: 0,
  totalRedemptions: 0,
  totalDiscountGiven: 0,
};

function getOfferStatusBadge(offer: Offer): { label: string; className: string } {
  const status = offer.lifecycleStatus || (offer.isActive ? 'active' : 'paused');
  if (offer.isSuspendedByAdmin || status === 'suspended') {
    return {
      label: 'Suspended',
      className: 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
    };
  }
  if (offer.isExhausted && status === 'active') {
    return {
      label: 'Limit Reached',
      className: 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300',
    };
  }
  switch (status) {
    case 'active':
      return {
        label: 'Active',
        className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
      };
    case 'scheduled':
      return {
        label: 'Scheduled',
        className: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300',
      };
    case 'expired':
      return {
        label: 'Expired',
        className: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
      };
    default:
      return {
        label: 'Paused',
        className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
      };
  }
}

export const BusinessOffersPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business }>();

  const [offers, setOffers] = useState<Offer[]>([]);
  const [summary, setSummary] = useState<OfferSummaryStats>(EMPTY_STATS);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<Offer | null>(null);
  const [detailOffer, setDetailOffer] = useState<Offer | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Offer | null>(null);
  const [platformCampaigns, setPlatformCampaigns] = useState<any[]>([]);

  const loadOffers = useCallback(async () => {
    if (!business?._id) return;
    setLoading(true);
    setError(null);
    const [res, cmpRes] = await Promise.all([
      api.getOffersByBusiness(business._id, {
        status: statusFilter,
        q: searchInput.trim() || undefined,
      }),
      api.getMerchantApplicableCampaigns(business._id),
    ]);
    if (res.success && Array.isArray(res.data)) {
      setOffers(res.data);
      if (res.summary) setSummary(res.summary);
    } else {
      setOffers([]);
      setError(res.message || 'Unable to load store offers.');
    }
    if (cmpRes.success && Array.isArray(cmpRes.data)) {
      setPlatformCampaigns(cmpRes.data);
    }
    setLoading(false);
  }, [business?._id, statusFilter, searchInput]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadOffers();
    }, 200);
    return () => clearTimeout(t);
  }, [loadOffers]);

  const handleTogglePauseResume = async (offer: Offer) => {
    setBusyId(offer._id);
    setError(null);
    setSuccessMsg(null);
    const res = await api.updateOfferStatus(offer._id, !offer.isActive);
    setBusyId(null);
    if (res.success && res.data) {
      setSuccessMsg(res.message || `Offer ${offer.isActive ? 'paused' : 'resumed'}.`);
      loadOffers();
    } else {
      setError(res.message || 'Failed to update offer status.');
    }
  };

  const handleConfirmDeleteOrDeactivate = async () => {
    if (!deactivateTarget) return;
    const target = deactivateTarget;
    setDeactivateTarget(null);
    setBusyId(target._id);
    setError(null);
    setSuccessMsg(null);
    const res = await api.deleteOffer(target._id);
    setBusyId(null);
    if (res.success) {
      setSuccessMsg(res.message || 'Offer removed/deactivated cleanly.');
      loadOffers();
    } else {
      setError(res.message || 'Could not delete offer.');
    }
  };

  const statusTabs = [
    { id: 'all', label: `All (${summary.total})` },
    { id: 'active', label: `Active (${summary.active})` },
    { id: 'scheduled', label: `Scheduled (${summary.scheduled})` },
    { id: 'paused', label: `Paused (${summary.paused})` },
    { id: 'expired', label: `Expired (${summary.expired})` },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Coupons & Promotions
          </h1>
          <p className="text-xs text-neutral-500">
            Create coupon codes, product/category offers, scheduled sales, and monitor redemption limits for {business.name}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingOffer(null);
            setModalOpen(true);
          }}
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-xs transition-colors flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> Create Offer / Coupon
        </button>
      </div>

      {/* Overview Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <span className="text-[11px] font-semibold text-neutral-500 block">Live Active Offers</span>
          <strong className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
            {summary.active}
          </strong>
          <span className="text-[10px] text-neutral-400 block">{summary.scheduled} scheduled upcoming</span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <span className="text-[11px] font-semibold text-neutral-500 block">Total Redemptions</span>
          <strong className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
            {summary.totalRedemptions}
          </strong>
          <span className="text-[10px] text-neutral-400 block">Verified successful orders</span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <span className="text-[11px] font-semibold text-neutral-500 block">Total Savings Given</span>
          <strong className="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
            {formatCurrency(summary.totalDiscountGiven)}
          </strong>
          <span className="text-[10px] text-neutral-400 block">Across {summary.total} campaigns</span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <span className="text-[11px] font-semibold text-neutral-500 block">Paused / Expired</span>
          <strong className="text-2xl font-black text-neutral-700 dark:text-neutral-300 tabular-nums">
            {summary.paused + summary.expired}
          </strong>
          <span className="text-[10px] text-neutral-400 block">{summary.exhausted} at limit</span>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {successMsg}
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="text-[11px] underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Platform Campaigns Applying to This Store */}
      {platformCampaigns.length > 0 && (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-violet-500/10 via-amber-500/5 to-transparent border border-violet-500/25 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wide text-violet-800 dark:text-violet-300">
              Platform Campaigns Applicable to {business.name} ({platformCampaigns.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {platformCampaigns.map((cmp: any) => (
              <div
                key={cmp._id}
                className="p-3 rounded-xl bg-white/80 dark:bg-neutral-900/80 border border-neutral-200/80 dark:border-neutral-800 space-y-1 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-neutral-900 dark:text-white">{cmp.title}</strong>
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300">
                    {cmp.effectiveStatus}
                  </span>
                </div>
                {cmp.description && <p className="text-neutral-500">{cmp.description}</p>}
                {Array.isArray(cmp.coupons) && cmp.coupons.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {cmp.coupons.map((c: any) => (
                      <span
                        key={c._id}
                        className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300"
                      >
                        {c.couponCode}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Status Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          {statusTabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === tab.id
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder="Search title or coupon code..."
            className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>
      </div>

      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading promotional offers...</p>
        </div>
      ) : offers.length === 0 ? (
        <div className="py-16 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-4">
          <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
            <Tag className="w-8 h-8" />
          </div>
          <div>
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              {statusFilter !== 'all' || searchInput ? 'No matching offers found' : 'No offers created yet'}
            </h3>
            <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
              Create targeted coupon codes (e.g. &quot;SAVE10&quot;) or automatic storewide promotions to showcase on your storefront.
            </p>
          </div>
          {statusFilter === 'all' && !searchInput && (
            <button
              type="button"
              onClick={() => {
                setEditingOffer(null);
                setModalOpen(true);
              }}
              className="px-4 py-2 rounded-xl bg-amber-500 text-black font-bold text-xs"
            >
              + Create First Offer
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {offers.map(off => {
            const statusBadge = getOfferStatusBadge(off);
            const scopeLabel =
              off.scope === 'products'
                ? `${off.applicableProducts?.length || 0} Product(s)`
                : off.scope === 'categories'
                  ? `Categories: ${(off.applicableCategories || []).join(', ')}`
                  : 'Storewide';

            return (
              <div
                key={off._id}
                className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex flex-col justify-between space-y-4 shadow-xs"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                      {off.couponCode || 'AUTO PROMO'}
                    </span>

                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${statusBadge.className}`}>
                      {statusBadge.label}
                    </span>
                  </div>

                  <div>
                    <h3 className="font-bold text-base text-neutral-900 dark:text-white leading-snug">
                      {off.title}
                    </h3>
                    {off.description && (
                      <p className="text-xs text-neutral-500 line-clamp-2 mt-1">{off.description}</p>
                    )}
                    {off.isSuspendedByAdmin && off.suspendedReason && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold mt-1">
                        Suspended by Admin: {off.suspendedReason}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1 text-[11px] text-neutral-600 dark:text-neutral-400">
                    <div className="flex justify-between">
                      <span>Discount</span>
                      <strong className="text-neutral-900 dark:text-white">
                        {off.discountType === 'percentage'
                          ? `${off.discountValue}% Off${off.maximumDiscount ? ` (up to ${formatCurrency(off.maximumDiscount)})` : ''}`
                          : `${formatCurrency(off.discountValue)} Flat Off`}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Scope</span>
                      <span className="font-medium text-neutral-800 dark:text-neutral-200 truncate max-w-[170px]">
                        {scopeLabel}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Min Order</span>
                      <span className="tabular-nums">{formatCurrency(off.minimumOrder || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Usage</span>
                      <span className="tabular-nums font-semibold">
                        {off.usedCount || 0} / {off.usageLimit ?? 'Unlimited'}
                        {off.perCustomerLimit ? ` (${off.perCustomerLimit}/user)` : ''}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-neutral-400 pt-1">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {off.startDate ? new Date(off.startDate).toLocaleDateString() : 'Now'}
                      </span>
                      <span>
                        Ends {off.endDate ? new Date(off.endDate).toLocaleDateString() : '—'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Controls */}
                <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailOffer(off)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    <BarChart3 className="w-3.5 h-3.5" /> Usage History
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busyId === off._id}
                      onClick={() => {
                        setEditingOffer(off);
                        setModalOpen(true);
                      }}
                      className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      title="Edit offer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={busyId === off._id}
                      onClick={() => handleTogglePauseResume(off)}
                      className={`p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
                        off.isActive ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                      title={off.isActive ? 'Pause offer' : 'Resume offer'}
                    >
                      {off.isActive ? <PauseCircle className="w-4 h-4" /> : <PlayCircle className="w-4 h-4" />}
                    </button>

                    <button
                      type="button"
                      disabled={busyId === off._id}
                      onClick={() => setDeactivateTarget(off)}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      title={(off.usedCount || 0) > 0 ? 'Deactivate offer' : 'Delete offer'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <OfferFormModal
          businessId={business._id}
          editingOffer={editingOffer}
          onClose={() => {
            setModalOpen(false);
            setEditingOffer(null);
          }}
          onSaved={(_saved, isEdit) => {
            setModalOpen(false);
            setEditingOffer(null);
            setSuccessMsg(isEdit ? 'Offer updated successfully.' : 'Offer created successfully.');
            loadOffers();
          }}
        />
      )}

      {detailOffer && (
        <OfferDetailModal offer={detailOffer} onClose={() => setDetailOffer(null)} />
      )}

      {deactivateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              {(deactivateTarget.usedCount || 0) > 0 ? 'Deactivate Offer?' : 'Delete Offer?'}
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {(deactivateTarget.usedCount || 0) > 0
                ? `"${deactivateTarget.title}" has already been redeemed ${deactivateTarget.usedCount} time(s). Deactivating stops future use while preserving historical order records.`
                : `Permanently delete "${deactivateTarget.title}"? This cannot be undone.`}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeactivateTarget(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-500"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteOrDeactivate}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs"
              >
                {(deactivateTarget.usedCount || 0) > 0 ? 'Deactivate Offer' : 'Delete Offer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
