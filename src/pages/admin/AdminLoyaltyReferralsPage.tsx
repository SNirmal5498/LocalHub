import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Gift,
  Loader2,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Users,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { LoyaltyConfig, LoyaltyRewardItem, ReferralConfig } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

type AdminTab = 'overview' | 'loyalty_config' | 'rewards' | 'referral_config' | 'customers';

export const AdminLoyaltyReferralsPage: React.FC = () => {
  const { user } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [metrics, setMetrics] = useState<any>(null);
  const [loyaltyCfg, setLoyaltyCfg] = useState<LoyaltyConfig | null>(null);
  const [referralCfg, setReferralCfg] = useState<ReferralConfig | null>(null);
  const [rewards, setRewards] = useState<LoyaltyRewardItem[]>([]);
  const [referrals, setReferrals] = useState<any[]>([]);
  const [flaggedOnly, setFlaggedOnly] = useState(true);

  const [custQuery, setCustQuery] = useState('');
  const [customers, setCustomers] = useState<any[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);
  const [adjForm, setAdjForm] = useState({ action: 'credit' as 'credit' | 'debit', points: '50', reason: '' });

  const [newReward, setNewReward] = useState({
    title: '',
    description: '',
    rewardType: 'discount_coupon' as 'discount_coupon' | 'fixed_checkout_discount' | 'special_reward',
    pointsRequired: '100',
    rewardValue: '100',
    discountType: 'fixed' as 'fixed' | 'percentage',
    minimumOrder: '300',
    validityDays: '30',
    maxRedemptionsPerCustomer: '',
    minTierRequired: 'bronze' as 'bronze' | 'silver' | 'gold' | 'platinum',
  });

  const loadDashboard = async () => {
    setLoading(true);
    const [dashRes, rewRes, refRes, custRes] = await Promise.all([
      api.getSuperAdminLoyaltyDashboard(),
      api.getSuperAdminLoyaltyRewards(),
      api.getSuperAdminReferrals({ flaggedOnly }),
      api.getSuperAdminLoyaltyCustomers({ q: custQuery }),
    ]);
    if (dashRes.success && dashRes.data) {
      setMetrics(dashRes.data.metrics);
      setLoyaltyCfg(dashRes.data.loyaltyConfig);
      setReferralCfg(dashRes.data.referralConfig);
    } else if (!dashRes.success && dashRes.message) {
      setBanner({ type: 'error', text: dashRes.message });
    }
    if (rewRes.success && Array.isArray(rewRes.data)) setRewards(rewRes.data);
    if (refRes.success && refRes.data) setReferrals(refRes.data.referrals || []);
    if (custRes.success && custRes.data) setCustomers(custRes.data.customers || []);
    setLoading(false);
  };

  useEffect(() => {
    if (user?.role === 'superadmin') {
      loadDashboard();
    } else {
      setLoading(false);
    }
  }, [user?.role, flaggedOnly]);

  if (user?.role !== 'superadmin') {
    return (
      <div className="p-8 rounded-3xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/20 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-rose-500 mx-auto" />
        <h2 className="text-lg font-black text-neutral-900 dark:text-white">
          SuperAdmin Authorization Required
        </h2>
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Only SuperAdmins may modify marketplace loyalty rules, tiers, rewards, or referral balances.
        </p>
      </div>
    );
  }

  const handleSaveLoyaltyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loyaltyCfg) return;
    setBusy(true);
    setBanner(null);
    const res = await api.updateSuperAdminLoyaltyConfig(loyaltyCfg);
    setBusy(false);
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Failed to save loyalty settings.' });
      return;
    }
    setBanner({ type: 'success', text: 'Loyalty configuration and tiers saved.' });
    loadDashboard();
  };

  const handleSaveReferralConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!referralCfg) return;
    setBusy(true);
    setBanner(null);
    const res = await api.updateSuperAdminReferralConfig(referralCfg);
    setBusy(false);
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Failed to save referral settings.' });
      return;
    }
    setBanner({ type: 'success', text: 'Referral settings saved.' });
    loadDashboard();
  };

  const handleCreateReward = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    const res = await api.createSuperAdminLoyaltyReward({
      ...newReward,
      pointsRequired: Number(newReward.pointsRequired),
      rewardValue: Number(newReward.rewardValue),
      minimumOrder: Number(newReward.minimumOrder || 0),
      validityDays: Number(newReward.validityDays || 30),
      maxRedemptionsPerCustomer: newReward.maxRedemptionsPerCustomer
        ? Number(newReward.maxRedemptionsPerCustomer)
        : null,
    });
    setBusy(false);
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Could not create reward.' });
      return;
    }
    setBanner({ type: 'success', text: `Reward "${newReward.title}" created cleanly.` });
    setNewReward({ ...newReward, title: '', description: '' });
    loadDashboard();
  };

  const handleReviewReferral = async (
    referralId: string,
    decision: 'clear' | 'confirm_abuse' | 'reject'
  ) => {
    const reason = window.prompt('Enter mandatory moderation reason (min 5 chars):', '');
    if (!reason || reason.trim().length < 5) {
      setBanner({ type: 'error', text: 'Moderation reason (min 5 characters) is required.' });
      return;
    }
    setBusy(true);
    const res = await api.reviewSuperAdminReferral(referralId, { decision, reason });
    setBusy(false);
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Referral review failed.' });
      return;
    }
    setBanner({ type: 'success', text: 'Referral moderation decision recorded and audited.' });
    loadDashboard();
  };

  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer?.user?._id) return;
    setBusy(true);
    setBanner(null);
    const res = await api.adjustSuperAdminLoyaltyPoints(selectedCustomer.user._id, {
      action: adjForm.action,
      points: Number(adjForm.points),
      reason: adjForm.reason,
    });
    setBusy(false);
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Adjustment rejected.' });
      return;
    }
    setBanner({ type: 'success', text: res.message || 'Customer points adjusted.' });
    setAdjForm({ ...adjForm, reason: '' });
    const detail = await api.getSuperAdminLoyaltyCustomerDetail(selectedCustomer.user._id);
    if (detail.success) setSelectedCustomer(detail.data);
    loadDashboard();
  };

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Award className="w-6 h-6 text-amber-500" /> Loyalty & Referrals Program
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Configure points rules, tier thresholds, reward catalog, referral bonuses, and investigate flagged referrals.
          </p>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-medium flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-3">
        {[
          { id: 'overview', label: 'Performance & Fraud Queue', icon: AlertTriangle },
          { id: 'loyalty_config', label: 'Loyalty Rules & Tiers', icon: Settings },
          { id: 'rewards', label: 'Rewards Catalog', icon: Gift },
          { id: 'referral_config', label: 'Referral Rules', icon: Users },
          { id: 'customers', label: 'Customer Ledger & Adjustments', icon: Search },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as AdminTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
                tab === t.id
                  ? 'bg-amber-500 text-neutral-950'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Overview & Fraud Queue */}
      {tab === 'overview' && metrics && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
              <p className="text-[11px] text-neutral-500">Outstanding Points Liability</p>
              <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                {Number(metrics.loyalty?.totalAvailablePoints || 0).toLocaleString()} pts
              </p>
              <p className="text-[11px] text-neutral-500">
                ≈ {formatCurrency(metrics.loyalty?.estimatedInrLiability || 0)}
              </p>
            </div>
            <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
              <p className="text-[11px] text-neutral-500">Lifetime Earned / Redeemed</p>
              <p className="text-xl font-black text-neutral-900 dark:text-white mt-0.5 tabular-nums">
                {Number(metrics.loyalty?.totalLifetimeEarned || 0).toLocaleString()} /{' '}
                {Number(metrics.loyalty?.totalLifetimeRedeemed || 0).toLocaleString()}
              </p>
            </div>
            <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
              <p className="text-[11px] text-neutral-500">Referrals Rewarded / Pending</p>
              <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                {metrics.referrals?.rewarded || 0} / {metrics.referrals?.pending || 0}
              </p>
            </div>
            <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
              <p className="text-[11px] text-neutral-500">Flagged Referrals Review</p>
              <p className="text-xl font-black text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                {metrics.referrals?.flaggedUnderReview || 0}
              </p>
            </div>
          </div>

          <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-500" /> Referral Monitoring & Review Queue
              </h2>
              <label className="text-xs flex items-center gap-1.5 font-medium text-neutral-600 dark:text-neutral-300">
                <input
                  type="checkbox"
                  checked={flaggedOnly}
                  onChange={(e) => setFlaggedOnly(e.target.checked)}
                />
                Flagged patterns only
              </label>
            </div>

            {referrals.length === 0 ? (
              <p className="text-xs text-neutral-500 py-4">No referrals match current filter.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                      <th className="py-2 pr-3 font-bold">Referrer → Friend</th>
                      <th className="py-2 pr-3 font-bold">Code / Status</th>
                      <th className="py-2 pr-3 font-bold">Signals</th>
                      <th className="py-2 font-bold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {referrals.map((r) => (
                      <tr key={r._id}>
                        <td className="py-2.5 pr-3 font-medium text-neutral-900 dark:text-white">
                          {r.referrerEmailMasked} → {r.referredEmailMasked}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="font-mono font-bold mr-2">{r.referralCodeUsed}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-neutral-100 dark:bg-neutral-800">
                            {r.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-[11px] text-amber-600 dark:text-amber-400">
                          {(r.suspiciousFlags || []).join(', ') || 'None'} ({r.adminReviewStatus})
                        </td>
                        <td className="py-2.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleReviewReferral(r._id, 'clear')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
                          >
                            Clear
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleReviewReferral(r._id, 'confirm_abuse')}
                            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold"
                          >
                            Confirm Abuse
                          </button>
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

      {/* Loyalty Rules & Tiers Config */}
      {tab === 'loyalty_config' && loyaltyCfg && (
        <form
          onSubmit={handleSaveLoyaltyConfig}
          className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-500" /> Earning, Redemption & Expiry Rules
            </h2>
            <label className="flex items-center gap-2 text-xs font-bold">
              <input
                type="checkbox"
                checked={loyaltyCfg.enabled}
                onChange={(e) => setLoyaltyCfg({ ...loyaltyCfg, enabled: e.target.checked })}
              />
              Loyalty Program Enabled
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-bold mb-1">Points Awarded Per Step</label>
              <input
                type="number"
                step="0.5"
                min="0.1"
                value={loyaltyCfg.pointsPerAmount}
                onChange={(e) =>
                  setLoyaltyCfg({ ...loyaltyCfg, pointsPerAmount: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Spend Step (₹ INR)</label>
              <input
                type="number"
                min="1"
                value={loyaltyCfg.amountStep}
                onChange={(e) =>
                  setLoyaltyCfg({ ...loyaltyCfg, amountStep: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Min Order Amount for Points (₹)</label>
              <input
                type="number"
                min="0"
                value={loyaltyCfg.minOrderAmountForPoints}
                onChange={(e) =>
                  setLoyaltyCfg({
                    ...loyaltyCfg,
                    minOrderAmountForPoints: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Point Conversion Rate (₹ / point)</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={loyaltyCfg.pointsToInrRate}
                onChange={(e) =>
                  setLoyaltyCfg({ ...loyaltyCfg, pointsToInrRate: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Min Redemption Points</label>
              <input
                type="number"
                min="1"
                value={loyaltyCfg.minRedemptionPoints}
                onChange={(e) =>
                  setLoyaltyCfg({ ...loyaltyCfg, minRedemptionPoints: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Points Expiry (Days, blank = never)</label>
              <input
                type="number"
                min="1"
                value={loyaltyCfg.pointsExpiryDays ?? ''}
                onChange={(e) =>
                  setLoyaltyCfg({
                    ...loyaltyCfg,
                    pointsExpiryDays: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Refund/Cancel Reversal Policy</label>
              <select
                value={loyaltyCfg.clawbackShortfallPolicy}
                onChange={(e) =>
                  setLoyaltyCfg({
                    ...loyaltyCfg,
                    clawbackShortfallPolicy: e.target.value as 'clamp_zero' | 'allow_negative',
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="clamp_zero">Clamp to 0 (No Negative Balance)</option>
                <option value="allow_negative">Allow Negative Balance Clawback</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Tier Downgrade Policy</label>
              <select
                value={loyaltyCfg.tierDowngradePolicy}
                onChange={(e) =>
                  setLoyaltyCfg({
                    ...loyaltyCfg,
                    tierDowngradePolicy: e.target.value as
                      | 'never_downgrade'
                      | 'rolling_window_step_down',
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="rolling_window_step_down">Rolling Window Recalculation</option>
                <option value="never_downgrade">Never Downgrade Earned Tier</option>
              </select>
            </div>
          </div>

          <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-neutral-500">
              Tier Thresholds & Multipliers
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {loyaltyCfg.tiers.map((t, idx) => (
                <div
                  key={t.key}
                  className="p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-2"
                >
                  <div className="font-black text-neutral-900 dark:text-white">
                    {t.name} ({t.key})
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-neutral-500">Min Pts</label>
                      <input
                        type="number"
                        min="0"
                        disabled={t.key === 'bronze'}
                        value={t.minQualifyingPoints}
                        onChange={(e) => {
                          const next = [...loyaltyCfg.tiers];
                          next[idx] = { ...t, minQualifyingPoints: Number(e.target.value) };
                          setLoyaltyCfg({ ...loyaltyCfg, tiers: next });
                        }}
                        className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-neutral-500">Min Spend ₹</label>
                      <input
                        type="number"
                        min="0"
                        disabled={t.key === 'bronze'}
                        value={t.minQualifyingSpend}
                        onChange={(e) => {
                          const next = [...loyaltyCfg.tiers];
                          next[idx] = { ...t, minQualifyingSpend: Number(e.target.value) };
                          setLoyaltyCfg({ ...loyaltyCfg, tiers: next });
                        }}
                        className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-neutral-500">Multiplier</label>
                      <input
                        type="number"
                        step="0.05"
                        min="1"
                        max="5"
                        value={t.bonusEarnMultiplier}
                        onChange={(e) => {
                          const next = [...loyaltyCfg.tiers];
                          next[idx] = { ...t, bonusEarnMultiplier: Number(e.target.value) };
                          setLoyaltyCfg({ ...loyaltyCfg, tiers: next });
                        }}
                        className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" /> Save Loyalty & Tier Rules
          </button>
        </form>
      )}

      {/* Rewards Catalog */}
      {tab === 'rewards' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateReward}
            className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4 text-xs"
          >
            <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-amber-500" /> Add Reward Option
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="Title (e.g. ₹200 Gold Voucher)"
                value={newReward.title}
                onChange={(e) => setNewReward({ ...newReward, title: e.target.value })}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
              <select
                value={newReward.rewardType}
                onChange={(e) => setNewReward({ ...newReward, rewardType: e.target.value as any })}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="discount_coupon">Discount Coupon</option>
                <option value="fixed_checkout_discount">Fixed Checkout Discount</option>
                <option value="special_reward">Special Platform Reward</option>
              </select>
              <select
                value={newReward.minTierRequired}
                onChange={(e) =>
                  setNewReward({ ...newReward, minTierRequired: e.target.value as any })
                }
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="bronze">Bronze+</option>
                <option value="silver">Silver+</option>
                <option value="gold">Gold+</option>
                <option value="platinum">Platinum+</option>
              </select>
              <input
                type="number"
                min="1"
                placeholder="Points Required"
                value={newReward.pointsRequired}
                onChange={(e) => setNewReward({ ...newReward, pointsRequired: e.target.value })}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
              <input
                type="number"
                min="1"
                placeholder="Discount Value (₹ or %)"
                value={newReward.rewardValue}
                onChange={(e) => setNewReward({ ...newReward, rewardValue: e.target.value })}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
              <input
                type="number"
                min="1"
                placeholder="Max per customer (blank = unlimited)"
                value={newReward.maxRedemptionsPerCustomer}
                onChange={(e) =>
                  setNewReward({ ...newReward, maxRedemptionsPerCustomer: e.target.value })
                }
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold"
            >
              Create Reward
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {rewards.map((r) => (
              <div
                key={r._id}
                className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-black text-neutral-900 dark:text-white">{r.title}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.updateSuperAdminLoyaltyReward(r._id, {
                        ...r,
                        isActive: !r.isActive,
                      });
                      loadDashboard();
                    }}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      r.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-neutral-200 text-neutral-600'
                    }`}
                  >
                    {r.isActive ? 'Active' : 'Paused'}
                  </button>
                </div>
                <p className="text-neutral-500">
                  {r.pointsRequired} pts →{' '}
                  {r.discountType === 'percentage' ? `${r.rewardValue}%` : formatCurrency(r.rewardValue)} · Redeemed{' '}
                  {r.redeemedCount}x
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Referral Rules Config */}
      {tab === 'referral_config' && referralCfg && (
        <form
          onSubmit={handleSaveReferralConfig}
          className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-neutral-900 dark:text-white">
              Referral Program Configuration
            </h2>
            <label className="flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={referralCfg.enabled}
                onChange={(e) => setReferralCfg({ ...referralCfg, enabled: e.target.checked })}
              />
              Referrals Enabled
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block font-bold mb-1">Referrer Reward (Points)</label>
              <input
                type="number"
                min="0"
                value={referralCfg.referrerRewardPoints}
                onChange={(e) =>
                  setReferralCfg({
                    ...referralCfg,
                    referrerRewardPoints: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Referred Customer Bonus (Points)</label>
              <input
                type="number"
                min="0"
                value={referralCfg.refereeRewardPoints}
                onChange={(e) =>
                  setReferralCfg({
                    ...referralCfg,
                    refereeRewardPoints: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Min First Qualifying Order (₹)</label>
              <input
                type="number"
                min="0"
                value={referralCfg.minQualifyingOrderAmount}
                onChange={(e) =>
                  setReferralCfg({
                    ...referralCfg,
                    minQualifyingOrderAmount: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Max Successful Referrals / User</label>
              <input
                type="number"
                min="1"
                value={referralCfg.maxSuccessfulReferralsPerUser ?? ''}
                onChange={(e) =>
                  setReferralCfg({
                    ...referralCfg,
                    maxSuccessfulReferralsPerUser:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Claim Window After Signup (Days)</label>
              <input
                type="number"
                min="1"
                value={referralCfg.rewardClaimWindowDays}
                onChange={(e) =>
                  setReferralCfg({
                    ...referralCfg,
                    rewardClaimWindowDays: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">24h Fraud Flag Velocity Threshold</label>
              <input
                type="number"
                min="1"
                value={referralCfg.suspiciousDailyReferralThreshold}
                onChange={(e) =>
                  setReferralCfg({
                    ...referralCfg,
                    suspiciousDailyReferralThreshold: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={referralCfg.reverseOnQualifyingOrderRefund}
              onChange={(e) =>
                setReferralCfg({
                  ...referralCfg,
                  reverseOnQualifyingOrderRefund: e.target.checked,
                })
              }
            />
            Reverse referral rewards automatically if qualifying first order is cancelled or fully refunded
          </label>

          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold"
          >
            Save Referral Rules
          </button>
        </form>
      )}

      {/* Customer Search & Audited Point Adjustments */}
      {tab === 'customers' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4">
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Search customer name, email, or referral code..."
                value={custQuery}
                onChange={(e) => setCustQuery(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
              />
              <button
                type="button"
                onClick={loadDashboard}
                className="px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold"
              >
                Search
              </button>
            </div>

            <div className="space-y-2 max-h-96 overflow-y-auto">
              {customers.map((c) => (
                <button
                  key={c._id}
                  type="button"
                  onClick={async () => {
                    const detail = await api.getSuperAdminLoyaltyCustomerDetail(c.customer);
                    if (detail.success) setSelectedCustomer(detail.data);
                  }}
                  className="w-full text-left p-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 hover:border-amber-400 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-bold text-neutral-900 dark:text-white">
                      {c.customerName} ({c.currentTier})
                    </p>
                    <p className="text-[11px] text-neutral-500">
                      {c.customerEmail} · {c.referralCode}
                    </p>
                  </div>
                  <span className="font-black text-amber-600 dark:text-amber-400">
                    {c.availablePoints} pts
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4 text-xs">
            {!selectedCustomer ? (
              <p className="text-neutral-500">
                Select a customer from the left list to inspect their loyalty ledger and perform audited adjustments.
              </p>
            ) : (
              <>
                <div>
                  <h3 className="text-sm font-black text-neutral-900 dark:text-white">
                    {selectedCustomer.user?.name} — {selectedCustomer.account?.availablePoints} pts
                  </h3>
                  <p className="text-neutral-500">
                    Tier: {selectedCustomer.account?.currentTier} · Lifetime Earned:{' '}
                    {selectedCustomer.account?.lifetimePointsEarned} pts
                  </p>
                </div>

                <form
                  onSubmit={handleAdjustPoints}
                  className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 space-y-3"
                >
                  <p className="font-bold">Authorized Manual Point Adjustment</p>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={adjForm.action}
                      onChange={(e) =>
                        setAdjForm({ ...adjForm, action: e.target.value as 'credit' | 'debit' })
                      }
                      className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    >
                      <option value="credit">Credit (+ Points)</option>
                      <option value="debit">Debit (- Points)</option>
                    </select>
                    <input
                      type="number"
                      min="1"
                      value={adjForm.points}
                      onChange={(e) => setAdjForm({ ...adjForm, points: e.target.value })}
                      className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    />
                  </div>
                  <input
                    type="text"
                    required
                    minLength={5}
                    placeholder="Mandatory audit reason (min 5 chars)..."
                    value={adjForm.reason}
                    onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 font-bold"
                  >
                    Apply Audited Adjustment
                  </button>
                </form>

                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {(selectedCustomer.transactions || []).slice(0, 10).map((t: any) => (
                    <div
                      key={t._id}
                      className="p-2 rounded-xl border border-neutral-100 dark:border-neutral-800 flex justify-between gap-2"
                    >
                      <span className="truncate">{t.reason}</span>
                      <span
                        className={`font-bold shrink-0 ${
                          t.pointsDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {t.pointsDelta >= 0 ? `+${t.pointsDelta}` : t.pointsDelta}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
