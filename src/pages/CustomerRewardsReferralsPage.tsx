import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  Check,
  Clock,
  Copy,
  Gift,
  History,
  Loader2,
  Share2,
  ShieldCheck,
  Sparkles,
  Tag,
  TrendingUp,
  Users,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.js';
import {
  CustomerLoyaltySummary,
  CustomerReferralSummary,
  LoyaltyRewardItem,
  LoyaltyTransactionItem,
} from '../types/index.js';
import { formatCurrency } from '../utils/currency.js';

type ActiveTab = 'overview' | 'rewards' | 'referrals' | 'history';

export const CustomerRewardsReferralsPage: React.FC = () => {
  const { user } = useAuth();
  const [tab, setTab] = useState<ActiveTab>('overview');
  const [summary, setSummary] = useState<CustomerLoyaltySummary | null>(null);
  const [rewards, setRewards] = useState<LoyaltyRewardItem[]>([]);
  const [referrals, setReferrals] = useState<CustomerReferralSummary | null>(null);
  const [transactions, setTransactions] = useState<LoyaltyTransactionItem[]>([]);
  const [txFilter, setTxFilter] = useState('all');
  const [txPage, setTxPage] = useState(1);
  const [txTotalPages, setTxTotalPages] = useState(1);

  const [loading, setLoading] = useState(true);
  const [txLoading, setTxLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [customPoints, setCustomPoints] = useState<string>('50');

  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    const [sumRes, rewRes, refRes] = await Promise.all([
      api.getLoyaltySummary(),
      api.getLoyaltyRewards(),
      api.getMyReferrals(),
    ]);
    if (sumRes.success && sumRes.data) {
      setSummary(sumRes.data);
      const minP = Number(sumRes.data.programConfig?.minRedemptionPoints || 50);
      setCustomPoints(String(minP));
    } else if (!sumRes.success && sumRes.message) {
      setBanner({ type: 'error', text: sumRes.message });
    }
    if (rewRes.success && Array.isArray(rewRes.data)) {
      setRewards(rewRes.data);
    }
    if (refRes.success && refRes.data) {
      setReferrals(refRes.data);
    }
    setLoading(false);
  };

  const loadTransactions = async (page = txPage, filter = txFilter) => {
    setTxLoading(true);
    const res = await api.getLoyaltyTransactions({ page, limit: 15, type: filter });
    if (res.success && res.data) {
      setTransactions(res.data.transactions || []);
      setTxTotalPages(Number(res.data.totalPages || 1));
    }
    setTxLoading(false);
  };

  useEffect(() => {
    if (user?.role === 'customer') {
      loadAll();
      loadTransactions(1, 'all');
    } else {
      setLoading(false);
    }
  }, [user?._id, user?.role]);

  useEffect(() => {
    if (user?.role === 'customer') {
      loadTransactions(txPage, txFilter);
    }
  }, [txPage, txFilter]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setBanner({ type: 'error', text: 'Clipboard unavailable. Please select and copy manually.' });
    }
  };

  const handleShareReferral = async () => {
    if (!referrals) return;
    const shareUrl = `${window.location.origin}${referrals.sharePath}`;
    const shareText = `Join LocalHub using my referral code ${referrals.referralCode} and unlock ${referrals.config.refereeRewardPoints} loyalty points after your first qualifying order!`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Join LocalHub Marketplace',
          text: shareText,
          url: shareUrl,
        });
        setBanner({ type: 'success', text: 'Referral link shared!' });
        return;
      } catch {
        // Fallback cleanly to clipboard if user cancels share sheet
      }
    }
    await handleCopy(shareUrl, 'share-link');
    setBanner({ type: 'success', text: 'Shareable referral link copied to clipboard.' });
  };

  const handleRedeemCatalogReward = async (reward: LoyaltyRewardItem) => {
    setBanner(null);
    setActionBusy(reward._id);
    const res = await api.redeemLoyaltyReward(reward._id);
    setActionBusy(null);
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Could not redeem reward.' });
      return;
    }
    setBanner({
      type: 'success',
      text: `Redeemed "${reward.title}"! Your checkout code is ${res.data?.couponCode}.`,
    });
    await loadAll();
    await loadTransactions(1, txFilter);
  };

  const handleConvertPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const pts = Math.floor(Number(customPoints));
    if (!Number.isFinite(pts) || pts <= 0) {
      setBanner({ type: 'error', text: 'Enter a valid whole number of loyalty points to convert.' });
      return;
    }
    setActionBusy('convert');
    const res = await api.convertLoyaltyPoints(pts);
    setActionBusy(null);
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Unable to convert loyalty points.' });
      return;
    }
    setBanner({
      type: 'success',
      text: `Voucher ${res.data?.couponCode} created cleanly! Apply it in Checkout.`,
    });
    await loadAll();
    await loadTransactions(1, txFilter);
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-16 flex flex-col items-center justify-center gap-3 text-neutral-500">
        <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
        <p className="text-sm font-medium">Loading your Rewards & Referrals hub...</p>
      </div>
    );
  }

  if (user?.role !== 'customer') {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16">
        <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 text-center space-y-3">
          <Award className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-xl font-black text-neutral-900 dark:text-white">
            Customer Loyalty & Referrals Portal
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Loyalty points and referral rewards are strictly scoped to customer shopper accounts.
          </p>
        </div>
      </div>
    );
  }

  const acc = summary?.account;
  const tier = summary?.tier;
  const cfg = summary?.programConfig;
  const nextTier = tier?.next || null;
  const currentThreshold = tier?.current?.minQualifyingPoints || 0;
  const nextThreshold = nextTier?.minQualifyingPoints || currentThreshold || 1;
  const ptsInWindow = tier?.qualifyingPointsInWindow || 0;
  const progressPct = nextTier
    ? Math.min(
        100,
        Math.max(
          0,
          Math.round(
            ((ptsInWindow - currentThreshold) / Math.max(1, nextThreshold - currentThreshold)) *
              100
          )
        )
      )
    : 100;

  const estimatedConversionInr = Number(
    (Math.max(0, Number(customPoints) || 0) * (cfg?.pointsToInrRate || 1)).toFixed(2)
  );
  const fullReferralLink = referrals
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}${referrals.sharePath}`
    : '';

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            <Sparkles className="w-3.5 h-3.5" /> LocalHub Loyalty & Referrals
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight mt-1">
            Rewards & Referrals
          </h1>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            Earn points on qualifying completed paid orders, unlock higher earning tiers, and earn bonuses by inviting friends.
          </p>
        </div>
        <Link
          to="/checkout"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs self-start sm:self-auto"
        >
          <span>Go to Checkout</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {!cfg?.loyaltyEnabled && (
        <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
          The loyalty points program is temporarily paused by platform administration. Existing earned balances remain viewable below.
        </div>
      )}

      {summary?.expiry && summary.expiry.pointsExpiringSoon > 0 && summary.expiry.nextExpiryDate && (
        <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <Clock className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            <strong>{summary.expiry.pointsExpiringSoon} point(s)</strong> will expire on{' '}
            <strong>{new Date(summary.expiry.nextExpiryDate).toLocaleDateString()}</strong>. Redeem them before expiry!
          </span>
        </div>
      )}

      {/* Top Balance + Tier Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Points Summary Card */}
        <div className="lg:col-span-2 rounded-3xl bg-gradient-to-br from-neutral-900 via-neutral-900 to-neutral-800 text-white p-6 shadow-lg border border-neutral-800 flex flex-col justify-between gap-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">
                Available Points Balance
              </p>
              <div className="flex items-baseline gap-2.5 mt-1">
                <span className="text-4xl sm:text-5xl font-black text-amber-400 tabular-nums">
                  {Number(acc?.availablePoints || 0).toLocaleString()}
                </span>
                <span className="text-sm font-bold text-neutral-300">pts</span>
                <span className="text-xs text-neutral-400">
                  (≈ {formatCurrency(Number(acc?.availablePoints || 0) * (cfg?.pointsToInrRate || 1))} voucher value)
                </span>
              </div>
            </div>
            <div
              className="px-3.5 py-2 rounded-2xl border border-white/15 bg-white/5 flex items-center gap-2.5 self-start"
              style={{ borderColor: `${tier?.current?.badgeColor || '#d97706'}55` }}
            >
              <Award className="w-5 h-5" style={{ color: tier?.current?.badgeColor || '#f59e0b' }} />
              <div>
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">Current Tier</p>
                <p className="text-sm font-black text-white">
                  {tier?.current?.name || 'Bronze'} ({tier?.current?.bonusEarnMultiplier || 1}x)
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-4 border-t border-white/10">
            <div>
              <p className="text-[11px] text-neutral-400">Total Earned</p>
              <p className="text-base font-black text-white tabular-nums">
                {Number(acc?.lifetimePointsEarned || 0).toLocaleString()} pts
              </p>
            </div>
            <div>
              <p className="text-[11px] text-neutral-400">Redeemed</p>
              <p className="text-base font-black text-emerald-400 tabular-nums">
                {Number(acc?.lifetimePointsRedeemed || 0).toLocaleString()} pts
              </p>
            </div>
            <div>
              <p className="text-[11px] text-neutral-400">Expired / Reversed</p>
              <p className="text-base font-black text-neutral-300 tabular-nums">
                {Number((acc?.lifetimePointsExpired || 0) + (acc?.lifetimePointsReversed || 0)).toLocaleString()} pts
              </p>
            </div>
          </div>
        </div>

        {/* Tier Progress Card */}
        <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-amber-500" />
                {nextTier ? `Progress to ${nextTier.name}` : 'Highest Tier Unlocked'}
              </span>
              <span className="text-xs font-black text-amber-600 dark:text-amber-400 tabular-nums">
                {progressPct}%
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-500 transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {nextTier ? (
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Earn <strong>{tier?.pointsNeededForNextTier || 0}</strong> more qualifying point(s) (or spend{' '}
                <strong>{formatCurrency(tier?.spendNeededForNextTier || 0)}</strong> more) to unlock{' '}
                <strong>{nextTier.name}</strong> ({nextTier.bonusEarnMultiplier}x points rate).
              </p>
            ) : (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                You enjoy the top {tier?.current?.name} multiplier ({tier?.current?.bonusEarnMultiplier}x points per qualifying order)!
              </p>
            )}
          </div>

          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-1 text-[11px] text-neutral-500">
            <p>
              Earn rate: <strong>{cfg?.pointsPerAmount || 1} pt</strong> per{' '}
              <strong>{formatCurrency(cfg?.amountStep || 100)}</strong> spent after discounts (Orders ≥{' '}
              {formatCurrency(cfg?.minOrderAmountForPoints || 0)}).
            </p>
            <p>
              Policy:{' '}
              {tier?.downgradePolicy === 'never_downgrade'
                ? 'Earned tiers never downgrade.'
                : `Rolling ${tier?.evaluationWindowDays || 365}-day qualifying activity window.`}
            </p>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-3">
        {[
          { id: 'overview', label: 'Overview & Vouchers', icon: Sparkles },
          { id: 'rewards', label: 'Redeem Points', icon: Gift },
          { id: 'referrals', label: 'Refer & Earn', icon: Users },
          { id: 'history', label: 'Points Ledger', icon: History },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as ActiveTab)}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
                active
                  ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                  : 'bg-neutral-100 dark:bg-neutral-800/80 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Overview & Active Vouchers */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {/* Active Redeemed Vouchers */}
          <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
                  <Tag className="w-4 h-4 text-amber-500" /> Your Active Reward Vouchers
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Personal single-use checkout codes redeemed from your points. They also appear automatically in Checkout.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('rewards')}
                className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline"
              >
                Redeem more
              </button>
            </div>

            {!summary?.activeVouchers?.length ? (
              <div className="p-6 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 text-center text-xs text-neutral-500">
                No unused reward vouchers right now. Visit the <strong>Redeem Points</strong> tab to turn points into instant checkout savings!
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {summary.activeVouchers.map((v) => (
                  <div
                    key={v._id}
                    className="p-4 rounded-2xl border border-amber-200/80 dark:border-amber-800/40 bg-amber-50/50 dark:bg-amber-950/20 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-black text-neutral-900 dark:text-white truncate">
                        {v.rewardTitle}
                      </p>
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-0.5">
                        Value:{' '}
                        <strong>
                          {v.discountType === 'percentage' ? `${v.rewardValue}% off` : formatCurrency(v.rewardValue)}
                        </strong>
                        {v.minimumOrder > 0 ? ` · Min order ${formatCurrency(v.minimumOrder)}` : ''} · Expires{' '}
                        {new Date(v.expiresAt).toLocaleDateString()}
                      </p>
                      <p className="font-mono text-xs font-black text-amber-700 dark:text-amber-300 mt-1">
                        {v.couponCode}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(v.couponCode, v._id)}
                      className="px-3 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold flex items-center gap-1.5 shrink-0"
                    >
                      {copiedKey === v._id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* All Loyalty Tiers Matrix */}
          <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4">
            <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-500" /> Loyalty Tier Levels & Benefits
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(tier?.allTiers || []).map((t) => {
                const isCurrent = t.key === tier?.current?.key;
                return (
                  <div
                    key={t.key}
                    className={`p-4 rounded-2xl border space-y-2 ${
                      isCurrent
                        ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                        : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="text-sm font-black"
                        style={{ color: t.badgeColor || '#d97706' }}
                      >
                        {t.name}
                      </span>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-neutral-950">
                          Current
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-bold text-neutral-800 dark:text-neutral-200">
                      {t.bonusEarnMultiplier}x Earn Rate
                    </p>
                    <p className="text-[11px] text-neutral-500">
                      {t.minQualifyingPoints.toLocaleString()} pts
                      {t.minQualifyingSpend > 0 ? ` or ${formatCurrency(t.minQualifyingSpend)} spend` : ''}
                    </p>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400">{t.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Redeem Points */}
      {tab === 'rewards' && (
        <div className="space-y-6">
          {/* Custom Points Conversion */}
          <form
            onSubmit={handleConvertPoints}
            className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 flex flex-col md:flex-row md:items-end justify-between gap-4"
          >
            <div className="space-y-1 flex-1">
              <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-500" /> Instant Points-to-Voucher Converter
              </h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Conversion Rate: <strong>1 pt = {formatCurrency(cfg?.pointsToInrRate || 1)}</strong> · Minimum{' '}
                <strong>{cfg?.minRedemptionPoints || 50} pts</strong> · Max{' '}
                <strong>{cfg?.maxRedemptionPointsPerReward || 5000} pts</strong>. Valid{' '}
                <strong>{cfg?.rewardValidityDays || 30} days</strong>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-neutral-500 mb-1">
                  Points to Convert
                </label>
                <input
                  type="number"
                  min={cfg?.minRedemptionPoints || 50}
                  max={cfg?.maxRedemptionPointsPerReward || 5000}
                  value={customPoints}
                  onChange={(e) => setCustomPoints(e.target.value)}
                  className="w-32 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-bold text-neutral-900 dark:text-white"
                />
              </div>
              <div className="text-xs">
                <p className="text-[10px] uppercase text-neutral-500 font-bold">Reward Value</p>
                <p className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(estimatedConversionInr)} Voucher
                </p>
              </div>
              <button
                type="submit"
                disabled={actionBusy === 'convert' || !cfg?.loyaltyEnabled}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs disabled:opacity-50"
              >
                {actionBusy === 'convert' ? 'Converting...' : 'Convert Points'}
              </button>
            </div>
          </form>

          {/* Reward Catalog */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {rewards.map((r) => {
              const enoughBalance = Number(acc?.availablePoints || 0) >= r.pointsRequired;
              const blockedReason = !r.tierEligible
                ? `Requires ${r.minTierRequired.toUpperCase()} Tier`
                : r.customerLimitReached
                  ? 'Already Redeemed (Max Reached)'
                  : r.globalExhausted
                    ? 'Reward Quota Reached'
                    : !enoughBalance
                      ? `Need ${r.pointsRequired - Number(acc?.availablePoints || 0)} more pts`
                      : null;

              return (
                <div
                  key={r._id}
                  className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300">
                        {r.rewardType.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-bold uppercase text-neutral-500">
                        {r.minTierRequired}+ Tier
                      </span>
                    </div>
                    <h3 className="text-sm font-black text-neutral-900 dark:text-white">{r.title}</h3>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400">{r.description}</p>
                    <p className="text-[11px] text-neutral-500">
                      Value:{' '}
                      <strong>
                        {r.discountType === 'percentage' ? `${r.rewardValue}% off` : formatCurrency(r.rewardValue)}
                      </strong>
                      {r.minimumOrder > 0 ? ` · Min order ${formatCurrency(r.minimumOrder)}` : ''}
                      {r.maxRedemptionsPerCustomer ? ` · Limit ${r.maxRedemptionsPerCustomer}/customer` : ''}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] text-neutral-500">Required</p>
                      <p className="text-sm font-black text-amber-600 dark:text-amber-400">
                        {r.pointsRequired.toLocaleString()} pts
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(blockedReason) || !cfg?.loyaltyEnabled || actionBusy === r._id}
                      onClick={() => handleRedeemCatalogReward(r)}
                      className="px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold disabled:opacity-40"
                    >
                      {actionBusy === r._id
                        ? 'Redeeming...'
                        : blockedReason || 'Redeem Now'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: Referral Program */}
      {tab === 'referrals' && referrals && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-amber-500" /> Invite Friends, Earn Together
                </h2>
                <p className="text-xs text-neutral-600 dark:text-neutral-400">
                  Earn <strong>{referrals.config.referrerRewardPoints} pts</strong> when a referred friend registers and completes their first paid order of{' '}
                  <strong>{formatCurrency(referrals.config.minQualifyingOrderAmount)}</strong> or more. Your friend also earns{' '}
                  <strong>{referrals.config.refereeRewardPoints} pts</strong>!
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="px-4 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 font-mono text-sm font-black text-amber-800 dark:text-amber-300">
                  {referrals.referralCode}
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(referrals.referralCode, 'ref-code')}
                  className="px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-900 dark:text-white text-xs font-bold flex items-center gap-1.5"
                >
                  {copiedKey === 'ref-code' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy Code</span>
                </button>
                <button
                  type="button"
                  onClick={handleShareReferral}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-bold flex items-center gap-1.5"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share Invite Link</span>
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-neutral-600 dark:text-neutral-300 truncate">{fullReferralLink}</span>
              <button
                type="button"
                onClick={() => handleCopy(fullReferralLink, 'ref-url')}
                className="text-amber-600 dark:text-amber-400 font-bold shrink-0"
              >
                {copiedKey === 'ref-url' ? 'Copied!' : 'Copy Link'}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Total Referred', value: referrals.stats.totalReferred },
                { label: 'Pending Order', value: referrals.stats.pendingCount },
                { label: 'Rewarded', value: referrals.stats.rewardedCount },
                { label: 'Referral Pts Earned', value: `${referrals.stats.totalPointsEarnedFromReferrals} pts` },
              ].map((st) => (
                <div
                  key={st.label}
                  className="p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-800/30"
                >
                  <p className="text-[11px] text-neutral-500">{st.label}</p>
                  <p className="text-lg font-black text-neutral-900 dark:text-white mt-0.5 tabular-nums">
                    {st.value}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-3">
            <h3 className="text-sm font-black text-neutral-900 dark:text-white">Your Referral History</h3>
            {!referrals.referrals.length ? (
              <p className="text-xs text-neutral-500 py-4">
                No referrals yet. Share your link above to start earning referral bonuses!
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                      <th className="py-2 pr-4 font-bold">Friend</th>
                      <th className="py-2 pr-4 font-bold">Status</th>
                      <th className="py-2 pr-4 font-bold">Reward</th>
                      <th className="py-2 font-bold">Invited Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {referrals.referrals.map((ref) => (
                      <tr key={ref._id}>
                        <td className="py-2.5 pr-4 font-bold text-neutral-900 dark:text-white">
                          {ref.referredDisplayName}
                        </td>
                        <td className="py-2.5 pr-4">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              ref.status === 'rewarded'
                                ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                : ref.status === 'reversed' || ref.status === 'rejected'
                                  ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {ref.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 font-bold text-neutral-700 dark:text-neutral-300">
                          {ref.referrerPointsAwarded > 0 ? `+${ref.referrerPointsAwarded} pts` : 'Pending qualification'}
                        </td>
                        <td className="py-2.5 text-neutral-500">
                          {new Date(ref.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Points Ledger */}
      {tab === 'history' && (
        <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-500" /> Auditable Points Transaction History
            </h2>
            <select
              value={txFilter}
              onChange={(e) => {
                setTxPage(1);
                setTxFilter(e.target.value);
              }}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-bold"
            >
              <option value="all">All Activity</option>
              <option value="earn_order">Earned from Orders</option>
              <option value="redeem_reward">Reward Redemptions</option>
              <option value="referral_referrer_bonus">Referrer Bonuses</option>
              <option value="referral_referee_bonus">Referral Welcome Bonuses</option>
              <option value="reverse_refund">Refund Reversals</option>
              <option value="points_expired">Expired Points</option>
            </select>
          </div>

          {txLoading ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
            </div>
          ) : transactions.length === 0 ? (
            <p className="text-xs text-neutral-500 py-6 text-center">No loyalty transactions recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {transactions.map((tx) => (
                <div
                  key={tx._id}
                  className="p-3.5 rounded-2xl border border-neutral-100 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-xs font-bold text-neutral-900 dark:text-white">{tx.reason}</p>
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      {new Date(tx.createdAt).toLocaleString()}
                      {tx.orderNumber ? ` · Order #${tx.orderNumber}` : ''}
                      {tx.couponCode ? ` · Code ${tx.couponCode}` : ''}
                      {tx.expiresAt && tx.pointsDelta > 0
                        ? ` · Expires ${new Date(tx.expiresAt).toLocaleDateString()}`
                        : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-sm font-black tabular-nums ${
                        tx.pointsDelta >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {tx.pointsDelta >= 0 ? `+${tx.pointsDelta}` : tx.pointsDelta} pts
                    </span>
                    <p className="text-[10px] text-neutral-400 tabular-nums">
                      Balance: {tx.balanceAfter} pts
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {txTotalPages > 1 && (
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={txPage <= 1}
                onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs disabled:opacity-40"
              >
                Prev
              </button>
              <span className="text-xs text-neutral-500">
                Page {txPage} / {txTotalPages}
              </span>
              <button
                type="button"
                disabled={txPage >= txTotalPages}
                onClick={() => setTxPage((p) => p + 1)}
                className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
