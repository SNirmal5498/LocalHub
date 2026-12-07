import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Gift,
  History,
  Loader2,
  Search,
  Sparkles,
  Tag,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.js';
import { api } from '../services/api.js';
import {
  CampaignType,
  CustomerAvailableCouponsResponse,
  CustomerRedemptionHistoryItem,
  Offer,
} from '../types/index.js';
import { formatCurrency } from '../utils/currency.js';

const CAMPAIGN_TYPE_LABELS: Record<CampaignType, string> = {
  festival_promotion: 'Festival Special',
  seasonal_sale: 'Seasonal Sale',
  new_customer_offer: 'New Customer Offer',
  first_order_discount: 'First Order Offer',
  category_campaign: 'Category Campaign',
  business_campaign: 'Store Spotlight',
  limited_time_offer: 'Limited Time',
};

export const CustomerCouponsPage: React.FC = () => {
  const { user } = useAuth();
  const isAuthenticated = Boolean(user);

  const [tab, setTab] = useState<'available' | 'history'>('available');
  const [data, setData] = useState<CustomerAvailableCouponsResponse>({
    campaigns: [],
    coupons: [],
  });
  const [loading, setLoading] = useState(true);
  const [ownershipFilter, setOwnershipFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Redemption History
  const [history, setHistory] = useState<CustomerRedemptionHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Marketing opt-in preference
  const [promoOptIn, setPromoOptIn] = useState<boolean>(false);
  const [prefBusy, setPrefBusy] = useState(false);

  const loadAvailable = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAvailableCouponsAndCampaigns({
        ownership: ownershipFilter !== 'all' ? ownershipFilter : undefined,
        q: q || undefined,
      });
      if (res.success && res.data) {
        setData({
          campaigns: res.data.campaigns || [],
          coupons: res.data.coupons || [],
        });
      }
    } finally {
      setLoading(false);
    }
  }, [ownershipFilter, q]);

  const loadHistory = useCallback(async () => {
    if (!isAuthenticated) return;
    setHistoryLoading(true);
    try {
      const res = await api.getMyCouponRedemptions({ page, limit: 15 });
      if (res.success && res.data) {
        setHistory(res.data.redemptions || []);
        setTotalPages(res.data.totalPages || 1);
      }
    } finally {
      setHistoryLoading(false);
    }
  }, [isAuthenticated, page]);

  useEffect(() => {
    loadAvailable();
  }, [loadAvailable]);

  useEffect(() => {
    if (tab === 'history' && isAuthenticated) {
      loadHistory();
    }
  }, [tab, isAuthenticated, loadHistory]);

  useEffect(() => {
    if (!isAuthenticated) return;
    api.getNotificationPreferences().then((res) => {
      if (res.success && res.data?.userPreferences) {
        setPromoOptIn(Boolean(res.data.userPreferences.promotionalCampaignOptIn));
      }
    });
  }, [isAuthenticated]);

  const handleTogglePromoOptIn = async () => {
    setPrefBusy(true);
    try {
      const next = !promoOptIn;
      const res = await api.updateNotificationPreferences({
        promotionalCampaignOptIn: next,
      });
      if (res.success) {
        setPromoOptIn(next);
      }
    } finally {
      setPrefBusy(false);
    }
  };

  const handleCopy = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 2000);
  };

  const renderOwnershipBadge = (c: Offer) => {
    if (c.ownershipType === 'campaign') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-violet-500/15 text-violet-700 dark:text-violet-300">
          {c.campaignTitle ? `Campaign: ${c.campaignTitle}` : 'Campaign Offer'}
        </span>
      );
    }
    if (c.ownershipType === 'platform') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-sky-500/15 text-sky-700 dark:text-sky-300">
          LocalHub Platform
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/15 text-amber-800 dark:text-amber-300">
        {c.businessName || 'Store Coupon'}
      </span>
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-neutral-900 dark:text-white flex items-center gap-2.5">
            <Gift className="w-6 h-6 text-amber-500" /> Coupons & Offers
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            Discover verified store discounts, platform-wide promos, and seasonal campaigns ready to apply at checkout.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('available')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border ${
              tab === 'available'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 border-transparent'
                : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800'
            }`}
          >
            Available Coupons ({data.coupons.length})
          </button>
          {isAuthenticated && user?.role === 'customer' && (
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border ${
                tab === 'history'
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 border-transparent'
                  : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800'
              }`}
            >
              <History className="w-3.5 h-3.5" /> Redeemed History
            </button>
          )}
        </div>
      </div>

      {/* Explicit Marketing Alert Consent Toggle */}
      {isAuthenticated && user?.role === 'customer' && (
        <div className="p-4 rounded-2xl bg-amber-500/5 border border-amber-500/25 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Bell className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-neutral-900 dark:text-white">
                Campaign & Coupon Alerts (Opt-In Marketing Preference)
              </p>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Choose whether to receive in-app notifications when new campaigns launch or limited-time offers end soon. Order updates remain active separately.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={prefBusy}
            onClick={handleTogglePromoOptIn}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
              promoOptIn
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
            }`}
          >
            {prefBusy
              ? 'Saving...'
              : promoOptIn
                ? 'Subscribed to Promo Alerts'
                : 'Enable Promo Alerts'}
          </button>
        </div>
      )}

      {tab === 'available' ? (
        <>
          {/* Active Platform Campaigns */}
          {data.campaigns.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-500" /> Live Promotional Campaigns
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {data.campaigns.map((cmp) => (
                  <div
                    key={cmp._id}
                    className="rounded-2xl bg-gradient-to-br from-amber-500/10 via-white to-orange-500/10 dark:from-amber-500/15 dark:via-neutral-900 dark:to-orange-500/10 border border-amber-500/30 p-5 space-y-3"
                  >
                    {cmp.bannerImage && (
                      <img
                        src={cmp.bannerImage}
                        alt={cmp.title}
                        className="w-full h-32 object-cover rounded-xl border border-neutral-200 dark:border-neutral-800"
                      />
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-amber-500 text-black">
                        {CAMPAIGN_TYPE_LABELS[cmp.campaignType] || cmp.campaignType}
                      </span>
                      <span className="text-[11px] text-neutral-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" /> Ends {new Date(cmp.endDate).toLocaleDateString()}
                      </span>
                    </div>
                    <div>
                      <h3 className="font-extrabold text-base text-neutral-900 dark:text-white">
                        {cmp.title}
                      </h3>
                      {cmp.description && (
                        <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1">
                          {cmp.description}
                        </p>
                      )}
                    </div>
                    {cmp.couponCodes.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {cmp.couponCodes.map((cc) => (
                          <button
                            key={cc.couponCode}
                            type="button"
                            onClick={() => handleCopy(cc.couponCode)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-800 border border-amber-500/40 font-mono text-xs font-bold text-amber-800 dark:text-amber-300"
                          >
                            {copiedCode === cc.couponCode ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {cc.couponCode}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Filter Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setQ(searchInput.trim());
            }}
            className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <div className="relative md:col-span-2">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search coupon code or offer title..."
                className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
              />
            </div>
            <select
              value={ownershipFilter}
              onChange={(e) => setOwnershipFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
            >
              <option value="all">All Coupon Types</option>
              <option value="platform">Platform Coupons</option>
              <option value="campaign">Campaign Coupons</option>
              <option value="merchant">Store Coupons</option>
            </select>
          </form>

          {loading ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
            </div>
          ) : data.coupons.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-10 text-center space-y-2">
              <Tag className="w-9 h-9 text-neutral-400 mx-auto" />
              <h3 className="font-bold text-neutral-900 dark:text-white">No active coupons match</h3>
              <p className="text-xs text-neutral-500">
                Expired, paused, and exhausted coupons are hidden automatically. Check back soon or explore local stores!
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {data.coupons.map((coupon) => (
                <div
                  key={coupon._id}
                  className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between space-y-4 shadow-xs"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {renderOwnershipBadge(coupon)}
                      {coupon.endDate && (
                        <span className="text-[11px] text-neutral-500">
                          Exp: {new Date(coupon.endDate).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                        {coupon.title}
                      </h3>
                      <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {coupon.ruleDescription}
                      </p>
                      {coupon.description && (
                        <p className="text-xs text-neutral-500 mt-1 line-clamp-2">
                          {coupon.description}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      {coupon.minimumOrder ? (
                        <span className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                          Min order {formatCurrency(coupon.minimumOrder)}
                        </span>
                      ) : null}
                      {coupon.firstOrderOnly && (
                        <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold">
                          First Order Only
                        </span>
                      )}
                      {coupon.newCustomerOnly && (
                        <span className="px-2 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 font-semibold">
                          New Customers
                        </span>
                      )}
                      {coupon.remainingUsesForMe !== null && coupon.remainingUsesForMe !== undefined && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          {coupon.remainingUsesForMe} use(s) left for you
                        </span>
                      )}
                      {coupon.eligibleForCustomer === false && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300">
                          Requires first-order / new account
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => coupon.couponCode && handleCopy(coupon.couponCode)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 font-mono text-xs font-bold text-amber-800 dark:text-amber-300"
                    >
                      {copiedCode === coupon.couponCode ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> {coupon.couponCode}
                        </>
                      )}
                    </button>
                    {coupon.businessSlug ? (
                      <Link
                        to={`/store/${coupon.businessSlug}`}
                        className="px-3 py-2 rounded-xl text-xs font-semibold bg-neutral-900 dark:bg-white text-white dark:text-neutral-900"
                      >
                        Visit Store
                      </Link>
                    ) : (
                      <Link
                        to="/checkout"
                        className="px-3 py-2 rounded-xl text-xs font-semibold bg-neutral-900 dark:bg-white text-white dark:text-neutral-900"
                      >
                        Checkout
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : historyLoading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
        </div>
      ) : history.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-10 text-center space-y-2">
          <History className="w-9 h-9 text-neutral-400 mx-auto" />
          <h3 className="font-bold text-neutral-900 dark:text-white">No redeemed coupons yet</h3>
          <p className="text-xs text-neutral-500">
            Coupons applied to your placed orders appear here with savings and restoration status.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {history.map((item) => (
            <div
              key={item._id}
              className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300">
                    {item.couponCode || 'AUTO PROMO'}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                      item.status === 'restored'
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {item.status === 'restored' ? 'Restored' : 'Redeemed'}
                  </span>
                </div>
                <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                  {item.offerTitle} • {item.businessName}
                </p>
                <p className="text-xs text-neutral-500">
                  Order{' '}
                  <Link
                    to={`/customer/orders/${item.orderId}`}
                    className="text-amber-600 font-semibold hover:underline"
                  >
                    #{item.orderNumber}
                  </Link>{' '}
                  • {new Date(item.createdAt).toLocaleString()}
                  {item.status === 'restored' && item.restoredReason
                    ? ` • ${item.restoredReason}`
                    : ''}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  Saved {formatCurrency(item.discountAmount)}
                </p>
                <p className="text-xs text-neutral-500">
                  Order Total: {formatCurrency(item.finalTotal)}
                </p>
              </div>
            </div>
          ))}
          {totalPages > 1 && (
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
