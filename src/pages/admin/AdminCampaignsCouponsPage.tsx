import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  BarChart3,
  Bell,
  CheckCircle2,
  Edit2,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  Campaign,
  CampaignType,
  Offer,
  SuperAdminCampaignsResponse,
  SuperAdminCouponsResponse,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { SecureImageUploader } from '../../components/common/SecureImageUploader.js';

const CAMPAIGN_TYPES_META: Array<{ value: CampaignType; label: string }> = [
  { value: 'festival_promotion', label: 'Festival Promotion' },
  { value: 'seasonal_sale', label: 'Seasonal Sale' },
  { value: 'new_customer_offer', label: 'New Customer Offer' },
  { value: 'first_order_discount', label: 'First-Order Discount' },
  { value: 'category_campaign', label: 'Category-Specific Campaign' },
  { value: 'business_campaign', label: 'Business-Specific Promotion' },
  { value: 'limited_time_offer', label: 'Limited-Time Offer' },
];

export const AdminCampaignsCouponsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'campaigns' | 'coupons'>('campaigns');

  // Campaigns state
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [cmpStats, setCmpStats] = useState<SuperAdminCampaignsResponse['stats'] | null>(null);
  const [cmpLoading, setCmpLoading] = useState(true);
  const [cmpQ, setCmpQ] = useState('');
  const [cmpStatusFilter, setCmpStatusFilter] = useState('all');

  // Coupons state
  const [coupons, setCoupons] = useState<Offer[]>([]);
  const [cpnStats, setCpnStats] = useState<SuperAdminCouponsResponse['stats'] | null>(null);
  const [cpnLoading, setCpnLoading] = useState(true);
  const [cpnQ, setCpnQ] = useState('');
  const [cpnOwnership, setCpnOwnership] = useState('all');
  const [cpnStatusFilter, setCpnStatusFilter] = useState('all');

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Campaign create/edit modal
  const [showCmpModal, setShowCmpModal] = useState(false);
  const [editingCmp, setEditingCmp] = useState<Campaign | null>(null);
  const [cmpForm, setCmpForm] = useState(() => ({
    title: '',
    description: '',
    campaignType: 'festival_promotion' as CampaignType,
    bannerImage: '',
    startDate: new Date().toISOString().slice(0, 16),
    endDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 16),
    status: 'active',
    targetScope: 'all' as 'all' | 'businesses' | 'categories' | 'products',
    firstOrderOnly: false,
    newCustomerOnly: false,
    notifyCustomers: false,
  }));

  // Campaign detail analytics modal
  const [cmpDetail, setCmpDetail] = useState<Campaign | null>(null);

  // Coupon create/edit modal
  const [showCpnModal, setShowCpnModal] = useState(false);
  const [editingCpn, setEditingCpn] = useState<Offer | null>(null);
  const [cpnForm, setCpnForm] = useState(() => ({
    ownershipType: 'platform' as 'platform' | 'campaign',
    campaignId: '',
    title: '',
    description: '',
    couponCode: '',
    discountType: 'percentage' as 'percentage' | 'fixed',
    discountValue: '15',
    scope: 'platform_wide' as 'platform_wide' | 'businesses' | 'categories' | 'products',
    minimumOrder: '0',
    maximumDiscount: '',
    usageLimit: '',
    perCustomerLimit: '1',
    firstOrderOnly: false,
    newCustomerOnly: false,
    restoreOnCancel: false,
    restoreOnFullRefund: false,
    startDate: new Date().toISOString().slice(0, 16),
    endDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 16),
    isActive: true,
    notifyOptedIn: false,
  }));

  // Suspension prompt modal
  const [suspendTarget, setSuspendTarget] = useState<{
    kind: 'campaign' | 'coupon';
    id: string;
    label: string;
  } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  // Coupon anonymized redemptions modal
  const [redemptionReport, setRedemptionReport] = useState<{
    offer: Offer;
    redemptions: any[];
  } | null>(null);

  const loadCampaigns = useCallback(async () => {
    setCmpLoading(true);
    try {
      const res = await api.getSuperAdminCampaigns({
        q: cmpQ.trim() || undefined,
        status: cmpStatusFilter !== 'all' ? cmpStatusFilter : undefined,
      });
      if (res.success && res.data) {
        setCampaigns(res.data.campaigns || []);
        setCmpStats(res.data.stats || null);
      }
    } finally {
      setCmpLoading(false);
    }
  }, [cmpQ, cmpStatusFilter]);

  const loadCoupons = useCallback(async () => {
    setCpnLoading(true);
    try {
      const res = await api.getSuperAdminCoupons({
        q: cpnQ.trim() || undefined,
        ownershipType: cpnOwnership !== 'all' ? cpnOwnership : undefined,
        status: cpnStatusFilter !== 'all' ? cpnStatusFilter : undefined,
      });
      if (res.success && res.data) {
        setCoupons(res.data.coupons || []);
        setCpnStats(res.data.stats || null);
      }
    } finally {
      setCpnLoading(false);
    }
  }, [cpnQ, cpnOwnership, cpnStatusFilter]);

  useEffect(() => {
    loadCampaigns();
    loadCoupons();
  }, [loadCampaigns, loadCoupons]);

  const handleOpenNewCampaign = () => {
    setEditingCmp(null);
    setCmpForm({
      title: '',
      description: '',
      campaignType: 'festival_promotion',
      bannerImage: '',
      startDate: new Date().toISOString().slice(0, 16),
      endDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 16),
      status: 'active',
      targetScope: 'all',
      firstOrderOnly: false,
      newCustomerOnly: false,
      notifyCustomers: false,
    });
    setShowCmpModal(true);
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const payload = {
      ...cmpForm,
      startDate: new Date(cmpForm.startDate).toISOString(),
      endDate: new Date(cmpForm.endDate).toISOString(),
    };
    const res = editingCmp
      ? await api.updateSuperAdminCampaign(editingCmp._id, payload)
      : await api.createSuperAdminCampaign(payload);
    if (res.success) {
      setShowCmpModal(false);
      setSuccess(editingCmp ? 'Campaign updated.' : 'Campaign created.');
      loadCampaigns();
    } else {
      setError(res.message || 'Failed to save campaign.');
    }
  };

  const handleSaveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const payload: Record<string, any> = {
      ownershipType: cpnForm.ownershipType,
      ...(cpnForm.ownershipType === 'campaign' ? { campaignId: cpnForm.campaignId } : {}),
      title: cpnForm.title.trim(),
      description: cpnForm.description.trim(),
      couponCode: cpnForm.couponCode.trim().toUpperCase(),
      discountType: cpnForm.discountType,
      discountValue: Number(cpnForm.discountValue),
      scope: cpnForm.scope,
      minimumOrder: Number(cpnForm.minimumOrder || 0),
      maximumDiscount: cpnForm.maximumDiscount ? Number(cpnForm.maximumDiscount) : null,
      usageLimit: cpnForm.usageLimit ? Number(cpnForm.usageLimit) : null,
      perCustomerLimit: cpnForm.perCustomerLimit ? Number(cpnForm.perCustomerLimit) : null,
      firstOrderOnly: cpnForm.firstOrderOnly,
      newCustomerOnly: cpnForm.newCustomerOnly,
      restoreOnCancel: cpnForm.restoreOnCancel,
      restoreOnFullRefund: cpnForm.restoreOnFullRefund,
      startDate: new Date(cpnForm.startDate).toISOString(),
      endDate: new Date(cpnForm.endDate).toISOString(),
      isActive: cpnForm.isActive,
      notifyOptedIn: cpnForm.notifyOptedIn,
    };
    const res = editingCpn
      ? await api.updateSuperAdminCoupon(editingCpn._id, payload)
      : await api.createSuperAdminCoupon(payload);
    if (res.success) {
      setShowCpnModal(false);
      setSuccess(editingCpn ? 'Coupon updated.' : 'Coupon created.');
      loadCoupons();
      loadCampaigns();
    } else {
      setError(res.message || 'Failed to save coupon.');
    }
  };

  const handleGenerateCode = async () => {
    const res = await api.generateSuperAdminCouponCode({
      prefix: cpnForm.ownershipType === 'campaign' ? 'CMP' : 'LH',
      ownershipType: cpnForm.ownershipType,
    });
    if (res.success && res.data?.couponCode) {
      setCpnForm((f) => ({ ...f, couponCode: res.data.couponCode }));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-neutral-900 dark:text-white flex items-center gap-2.5">
            <Sparkles className="w-6 h-6 text-amber-500" /> Campaigns & Coupons
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            Launch platform-wide promotional campaigns, manage platform coupons, track real redemptions, and suspend abusive promotions.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleOpenNewCampaign}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-black"
          >
            <Plus className="w-4 h-4" /> New Campaign
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingCpn(null);
              setCpnForm((f) => ({
                ...f,
                ownershipType: 'platform',
                campaignId: campaigns[0]?._id || '',
                title: '',
                description: '',
                couponCode: '',
              }));
              setShowCpnModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-neutral-900 dark:bg-white text-white dark:text-neutral-900"
          >
            <Tag className="w-4 h-4" /> New Coupon
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <p className="text-[11px] text-neutral-500 font-semibold uppercase">Campaigns</p>
          <p className="text-2xl font-extrabold mt-1">{cmpStats?.totalCampaigns ?? 0}</p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <p className="text-[11px] text-neutral-500 font-semibold uppercase">Active Campaigns</p>
          <p className="text-2xl font-extrabold text-emerald-600 mt-1">
            {cmpStats?.activeCampaigns ?? 0}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <p className="text-[11px] text-neutral-500 font-semibold uppercase">Platform/Camp Coupons</p>
          <p className="text-2xl font-extrabold text-sky-600 mt-1">
            {cpnStats?.platformOrCampaignCoupons ?? 0}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <p className="text-[11px] text-neutral-500 font-semibold uppercase">Merchant Coupons</p>
          <p className="text-2xl font-extrabold mt-1">{cpnStats?.merchantCoupons ?? 0}</p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <p className="text-[11px] text-neutral-500 font-semibold uppercase">Redemptions</p>
          <p className="text-2xl font-extrabold text-amber-600 mt-1">
            {cpnStats?.totalRedemptions ?? 0}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <p className="text-[11px] text-neutral-500 font-semibold uppercase">Total Savings</p>
          <p className="text-xl font-extrabold text-emerald-600 mt-1">
            {formatCurrency(cpnStats?.totalSavings ?? 0)}
          </p>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('campaigns')}
          className={`px-4 py-2 rounded-xl text-xs font-bold ${
            activeTab === 'campaigns'
              ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
              : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
          }`}
        >
          Platform Campaigns ({campaigns.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('coupons')}
          className={`px-4 py-2 rounded-xl text-xs font-bold ${
            activeTab === 'coupons'
              ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
              : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
          }`}
        >
          All Coupons ({coupons.length})
        </button>
      </div>

      {activeTab === 'campaigns' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <div className="relative sm:col-span-2">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={cmpQ}
                onChange={(e) => setCmpQ(e.target.value)}
                placeholder="Search campaigns..."
                className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
              />
            </div>
            <select
              value={cmpStatusFilter}
              onChange={(e) => setCmpStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
              <option value="paused">Paused</option>
              <option value="ended">Ended</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>

          {cmpLoading ? (
            <div className="p-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
            </div>
          ) : campaigns.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-center text-sm text-neutral-500">
              No campaigns found. Create your first platform promotional campaign above.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {campaigns.map((cmp) => (
                <div
                  key={cmp._id}
                  className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300">
                      {cmp.campaignType.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800">
                      {cmp.effectiveStatus || cmp.status}
                    </span>
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-neutral-900 dark:text-white">{cmp.title}</h3>
                    {cmp.description && (
                      <p className="text-xs text-neutral-500 line-clamp-2 mt-0.5">{cmp.description}</p>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 text-xs">
                    <div>
                      <span className="text-[10px] text-neutral-500 block">Coupons</span>
                      <strong>{cmp.performance?.couponCount ?? 0}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-neutral-500 block">Redemptions</span>
                      <strong>{cmp.performance?.totalRedemptions ?? 0}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-neutral-500 block">Savings</span>
                      <strong className="text-emerald-600">
                        {formatCurrency(cmp.performance?.totalDiscountGiven ?? 0)}
                      </strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800 text-xs">
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await api.getSuperAdminCampaignDetail(cmp._id);
                        if (r.success && r.data) setCmpDetail(r.data);
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-amber-600 hover:underline"
                    >
                      <BarChart3 className="w-3.5 h-3.5" /> Performance
                    </button>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCmp(cmp);
                          setCmpForm({
                            title: cmp.title,
                            description: cmp.description,
                            campaignType: cmp.campaignType,
                            bannerImage: cmp.bannerImage || '',
                            startDate: new Date(cmp.startDate).toISOString().slice(0, 16),
                            endDate: new Date(cmp.endDate).toISOString().slice(0, 16),
                            status: cmp.status,
                            targetScope: cmp.targetScope,
                            firstOrderOnly: cmp.firstOrderOnly,
                            newCustomerOnly: cmp.newCustomerOnly,
                            notifyCustomers: false,
                          });
                          setShowCmpModal(true);
                        }}
                        className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        title="Edit"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      {cmp.status === 'active' ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateSuperAdminCampaignStatus(cmp._id, { status: 'paused' });
                            loadCampaigns();
                          }}
                          className="p-1.5 rounded-lg text-amber-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                          title="Pause"
                        >
                          <PauseCircle className="w-4 h-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateSuperAdminCampaignStatus(cmp._id, { status: 'active' });
                            loadCampaigns();
                          }}
                          className="p-1.5 rounded-lg text-emerald-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                          title="Activate"
                        >
                          <PlayCircle className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await api.sendSuperAdminCampaignAlert(cmp._id, 'campaign_ending_soon');
                          if (r.success) setSuccess(r.message || 'Alert sent to opted-in users.');
                        }}
                        className="p-1.5 rounded-lg text-sky-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        title="Notify opted-in ending soon"
                      >
                        <Bell className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSuspendTarget({ kind: 'campaign', id: cmp._id, label: cmp.title });
                          setSuspendReason('');
                        }}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        title="Suspend campaign"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <div className="relative md:col-span-2">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={cpnQ}
                onChange={(e) => setCpnQ(e.target.value)}
                placeholder="Search coupon code or title..."
                className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
              />
            </div>
            <select
              value={cpnOwnership}
              onChange={(e) => setCpnOwnership(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
            >
              <option value="all">All Ownership Types</option>
              <option value="platform">Platform Coupons</option>
              <option value="campaign">Campaign Coupons</option>
              <option value="merchant">Merchant Coupons</option>
            </select>
            <select
              value={cpnStatusFilter}
              onChange={(e) => setCpnStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="scheduled">Scheduled</option>
              <option value="paused">Paused</option>
              <option value="expired">Expired</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>

          {cpnLoading ? (
            <div className="p-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-neutral-500 uppercase border-b border-neutral-200 dark:border-neutral-800">
                  <tr>
                    <th className="px-4 py-3">Code / Title</th>
                    <th className="px-4 py-3">Owner / Campaign</th>
                    <th className="px-4 py-3">Discount & Rules</th>
                    <th className="px-4 py-3">Usage / Savings</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {coupons.map((cpn) => (
                    <tr key={cpn._id}>
                      <td className="px-4 py-3">
                        <span className="font-mono font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300">
                          {cpn.couponCode || 'AUTO'}
                        </span>
                        <div className="font-semibold text-neutral-900 dark:text-white mt-1">
                          {cpn.title}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="uppercase text-[10px] font-bold">
                          {cpn.ownershipType || 'merchant'}
                        </span>
                        <div className="text-neutral-500">
                          {cpn.businessName || cpn.campaignTitle || 'Platform-wide'}
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <div>{cpn.ruleDescription}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>
                          {cpn.usedCount || 0} / {cpn.usageLimit ?? '∞'}
                        </div>
                        <div className="text-emerald-600 font-semibold">
                          {formatCurrency(cpn.totalDiscountGiven || 0)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="uppercase text-[10px] font-bold px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800">
                          {cpn.lifecycleStatus || (cpn.isActive ? 'active' : 'paused')}
                        </span>
                        {cpn.suspendedReason && (
                          <div className="text-[10px] text-rose-500 mt-0.5">{cpn.suspendedReason}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1">
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await api.getSuperAdminCouponRedemptions(cpn._id);
                            if (r.success && r.data) setRedemptionReport(r.data);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 font-semibold"
                        >
                          Stats
                        </button>
                        {cpn.isSuspendedByAdmin ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.suspendOrToggleSuperAdminCoupon(cpn._id, {
                                action: 'unsuspend',
                              });
                              loadCoupons();
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                          >
                            Unsuspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSuspendTarget({
                                kind: 'coupon',
                                id: cpn._id,
                                label: cpn.couponCode || cpn.title,
                              });
                              setSuspendReason('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold"
                          >
                            Suspend
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Campaign Modal */}
      {showCmpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <form
            onSubmit={handleSaveCampaign}
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <h2 className="font-bold text-base">
                {editingCmp ? 'Edit Campaign' : 'Create Platform Campaign'}
              </h2>
              <button type="button" onClick={() => setShowCmpModal(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <input
              type="text"
              required
              value={cmpForm.title}
              onChange={(e) => setCmpForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Campaign Title *"
              className="w-full px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
            />
            <textarea
              rows={2}
              value={cmpForm.description}
              onChange={(e) => setCmpForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Campaign description..."
              className="w-full px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
            />
            <SecureImageUploader
              category="campaign"
              value={cmpForm.bannerImage}
              onChange={(url) => setCmpForm((f) => ({ ...f, bannerImage: url }))}
              label="Campaign Banner Image (Optional)"
              allowUrlInput
              urlPlaceholder="https://... or upload PNG/JPG/WEBP banner"
              previewVariant="banner"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={cmpForm.campaignType}
                onChange={(e) =>
                  setCmpForm((f) => ({ ...f, campaignType: e.target.value as CampaignType }))
                }
                className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              >
                {CAMPAIGN_TYPES_META.map((ct) => (
                  <option key={ct.value} value={ct.value}>
                    {ct.label}
                  </option>
                ))}
              </select>
              <select
                value={cmpForm.targetScope}
                onChange={(e) => setCmpForm((f) => ({ ...f, targetScope: e.target.value as any }))}
                className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              >
                <option value="all">All Businesses</option>
                <option value="businesses">Selected Businesses</option>
                <option value="categories">Selected Categories</option>
                <option value="products">Selected Products</option>
              </select>
              <input
                type="datetime-local"
                value={cmpForm.startDate}
                onChange={(e) => setCmpForm((f) => ({ ...f, startDate: e.target.value }))}
                className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
              <input
                type="datetime-local"
                value={cmpForm.endDate}
                onChange={(e) => setCmpForm((f) => ({ ...f, endDate: e.target.value }))}
                className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
            </div>
            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cmpForm.firstOrderOnly}
                  onChange={(e) => setCmpForm((f) => ({ ...f, firstOrderOnly: e.target.checked }))}
                />
                First-order only
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cmpForm.newCustomerOnly}
                  onChange={(e) => setCmpForm((f) => ({ ...f, newCustomerOnly: e.target.checked }))}
                />
                New customers only
              </label>
              {!editingCmp && (
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={cmpForm.notifyCustomers}
                    onChange={(e) => setCmpForm((f) => ({ ...f, notifyCustomers: e.target.checked }))}
                  />
                  Notify opted-in customers on launch
                </label>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCmpModal(false)}
                className="px-4 py-2 text-xs font-semibold text-neutral-500"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-amber-500 text-black font-bold text-xs"
              >
                Save Campaign
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Coupon Modal */}
      {showCpnModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <form
            onSubmit={handleSaveCoupon}
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <h2 className="font-bold text-base">Create Platform / Campaign Coupon</h2>
              <button type="button" onClick={() => setShowCpnModal(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={cpnForm.ownershipType}
                onChange={(e) =>
                  setCpnForm((f) => ({ ...f, ownershipType: e.target.value as 'platform' | 'campaign' }))
                }
                className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              >
                <option value="platform">Platform Coupon</option>
                <option value="campaign">Campaign Coupon</option>
              </select>
              {cpnForm.ownershipType === 'campaign' && (
                <select
                  required
                  value={cpnForm.campaignId}
                  onChange={(e) => setCpnForm((f) => ({ ...f, campaignId: e.target.value }))}
                  className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                >
                  <option value="">Select Campaign *</option>
                  {campaigns.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <input
              type="text"
              required
              value={cpnForm.title}
              onChange={(e) => setCpnForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Coupon Name / Title *"
              className="w-full px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
            />
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={cpnForm.couponCode}
                onChange={(e) => setCpnForm((f) => ({ ...f, couponCode: e.target.value.toUpperCase() }))}
                placeholder="COUPON CODE *"
                className="flex-1 px-3 py-2 rounded-xl font-mono uppercase text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
              <button
                type="button"
                onClick={handleGenerateCode}
                className="px-3 py-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs font-bold"
              >
                Generate Code
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <select
                value={cpnForm.discountType}
                onChange={(e) => setCpnForm((f) => ({ ...f, discountType: e.target.value as any }))}
                className="px-2.5 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              >
                <option value="percentage">Percent %</option>
                <option value="fixed">Fixed ₹</option>
              </select>
              <input
                type="number"
                step="0.01"
                required
                value={cpnForm.discountValue}
                onChange={(e) => setCpnForm((f) => ({ ...f, discountValue: e.target.value }))}
                placeholder="Value"
                className="px-2.5 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
              <input
                type="number"
                value={cpnForm.minimumOrder}
                onChange={(e) => setCpnForm((f) => ({ ...f, minimumOrder: e.target.value }))}
                placeholder="Min Order ₹"
                className="px-2.5 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
              <input
                type="number"
                value={cpnForm.maximumDiscount}
                onChange={(e) => setCpnForm((f) => ({ ...f, maximumDiscount: e.target.value }))}
                placeholder="Max Cap ₹"
                className="px-2.5 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                value={cpnForm.usageLimit}
                onChange={(e) => setCpnForm((f) => ({ ...f, usageLimit: e.target.value }))}
                placeholder="Max total uses (blank = unlimited)"
                className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
              <input
                type="number"
                value={cpnForm.perCustomerLimit}
                onChange={(e) => setCpnForm((f) => ({ ...f, perCustomerLimit: e.target.value }))}
                placeholder="Per customer max"
                className="px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
              />
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cpnForm.firstOrderOnly}
                  onChange={(e) => setCpnForm((f) => ({ ...f, firstOrderOnly: e.target.checked }))}
                />
                First order only
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cpnForm.restoreOnCancel}
                  onChange={(e) => setCpnForm((f) => ({ ...f, restoreOnCancel: e.target.checked }))}
                />
                Restore on cancel
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={cpnForm.restoreOnFullRefund}
                  onChange={(e) => setCpnForm((f) => ({ ...f, restoreOnFullRefund: e.target.checked }))}
                />
                Restore on full refund
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCpnModal(false)}
                className="px-4 py-2 text-xs font-semibold text-neutral-500"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-amber-500 text-black font-bold text-xs"
              >
                Save Coupon
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Suspension Modal */}
      {suspendTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
            <h3 className="font-bold text-base">Suspend {suspendTarget.label}</h3>
            <textarea
              rows={3}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Mandatory reason for suspension (min 5 characters)..."
              className="w-full px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="px-3.5 py-2 text-xs text-neutral-500"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={suspendReason.trim().length < 5}
                onClick={async () => {
                  const res =
                    suspendTarget.kind === 'campaign'
                      ? await api.updateSuperAdminCampaignStatus(suspendTarget.id, {
                          status: 'suspended',
                          reason: suspendReason,
                        })
                      : await api.suspendOrToggleSuperAdminCoupon(suspendTarget.id, {
                          action: 'suspend',
                          reason: suspendReason,
                        });
                  if (res.success) {
                    setSuspendTarget(null);
                    loadCampaigns();
                    loadCoupons();
                  } else {
                    setError(res.message || 'Suspension failed.');
                  }
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs disabled:opacity-50"
              >
                Confirm Suspend
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Campaign Performance Drawer Modal */}
      {cmpDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
            <div className="flex justify-between items-start border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <div>
                <h3 className="font-bold text-base">{cmpDetail.title} — Performance</h3>
                <p className="text-xs text-neutral-500">{cmpDetail.description}</p>
              </div>
              <button type="button" onClick={() => setCmpDetail(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800">
                <span className="text-neutral-500 block">Verified Redemptions</span>
                <strong className="text-lg">{cmpDetail.performance?.totalRedemptions ?? 0}</strong>
              </div>
              <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800">
                <span className="text-neutral-500 block">Total Savings</span>
                <strong className="text-lg text-emerald-600">
                  {formatCurrency(cmpDetail.performance?.totalDiscountGiven ?? 0)}
                </strong>
              </div>
              <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800">
                <span className="text-neutral-500 block">Order Volume</span>
                <strong className="text-lg">
                  {formatCurrency(cmpDetail.performance?.grossOrderValue ?? 0)}
                </strong>
              </div>
            </div>
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase text-neutral-500">
                Recent Anonymized Redemptions
              </h4>
              {(cmpDetail.recentRedemptions || []).length === 0 ? (
                <p className="text-xs text-neutral-500">No redemptions recorded for this campaign yet.</p>
              ) : (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl">
                  {cmpDetail.recentRedemptions!.map((r) => (
                    <div key={r._id} className="p-2.5 text-xs flex justify-between">
                      <span>
                        <strong>#{r.orderNumber}</strong> ({r.customerMasked}) ·{' '}
                        <span className="font-mono">{r.couponCode}</span>
                      </span>
                      <span className="text-emerald-600 font-semibold">
                        -{formatCurrency(r.discountAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Anonymized Coupon Redemptions Report */}
      {redemptionReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <h3 className="font-bold text-base">
                {redemptionReport.offer.couponCode} — Anonymized Redemptions
              </h3>
              <button type="button" onClick={() => setRedemptionReport(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            {redemptionReport.redemptions.length === 0 ? (
              <p className="text-xs text-neutral-500">No redemptions yet.</p>
            ) : (
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {redemptionReport.redemptions.map((r: any) => (
                  <div key={r._id} className="py-2 text-xs flex justify-between">
                    <div>
                      <strong>#{r.orderNumber}</strong> ({r.customerMasked}) ·{' '}
                      <span>{r.status}</span>
                    </div>
                    <div className="text-emerald-600 font-semibold">
                      Saved {formatCurrency(r.discountAmount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
