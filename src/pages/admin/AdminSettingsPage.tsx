import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { usePlatformSettings } from '../../context/PlatformSettingsContext.js';
import {
  PlatformSettingsSectionKey,
  SuperAdminPlatformSettingsOverview,
} from '../../types/index.js';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Coins,
  ExternalLink,
  Globe,
  History,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Store,
  Truck,
} from 'lucide-react';

type TabKey =
  | 'general'
  | 'marketplace'
  | 'commission_financial'
  | 'delivery'
  | 'notifications'
  | 'security'
  | 'history';

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'general', label: 'General', icon: Globe },
  { key: 'marketplace', label: 'Marketplace', icon: Store },
  { key: 'commission_financial', label: 'Commission & Financial', icon: Coins },
  { key: 'delivery', label: 'Delivery Defaults', icon: Truck },
  { key: 'notifications', label: 'Notifications', icon: Bell },
  { key: 'security', label: 'Security', icon: KeyRound },
  { key: 'history', label: 'Change History', icon: History },
];

export const AdminSettingsPage: React.FC = () => {
  const { user } = useAuth();
  const { refreshPublicSettings } = usePlatformSettings();
  const isSuperAdmin = user?.role === 'superadmin';

  const [activeTab, setActiveTab] = useState<TabKey>('general');
  const [overview, setOverview] = useState<SuperAdminPlatformSettingsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [changeReason, setChangeReason] = useState('');

  // Editable form states
  const [generalForm, setGeneralForm] = useState({
    platformName: 'LocalHub',
    platformDescription: '',
    platformLogo: '',
    supportEmail: 'support@localhub.platform',
    supportPhone: '',
    publicWebsiteUrl: '',
    defaultLanguage: 'en-IN',
    defaultTimezone: 'Asia/Kolkata',
    dateFormat: 'DD/MM/YYYY' as 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY',
    timeFormat: '12h' as '12h' | '24h',
  });

  const [marketplaceForm, setMarketplaceForm] = useState({
    maintenanceMode: false,
    allowNewRegistrations: true,
    allowCustomerRegistrations: true,
    allowMerchantRegistrations: true,
    allowNewBusinessListings: true,
    requireManualBusinessApproval: true,
    allowProductReviews: true,
    allowCustomerReviews: true,
    featuredListingEnabled: true,
  });

  const [commissionForm, setCommissionForm] = useState({
    commissionEnabled: true,
    defaultCommissionRate: '' as string,
    commissionBasis: 'order_total' as
      | 'order_total'
      | 'product_subtotal_after_discount'
      | 'subtotal_minus_discount_plus_tax',
    commissionRoundingMode: 'half_up' as 'half_up' | 'floor' | 'ceil',
    commissionRefundPolicy: 'proportional_reversal' as
      | 'proportional_reversal'
      | 'full_refund_only'
      | 'no_reversal'
      | 'pending_decision',
    razorpayRouteEnabled: false,
  });

  const [notificationForm, setNotificationForm] = useState({
    inAppEnabled: true,
    emailEnabled: true,
    smsEnabled: false,
    whatsappEnabled: false,
    orderStatusEmailsEnabled: true,
    disputeAlertEmailsEnabled: true,
    businessApprovalEmailsEnabled: true,
  });

  const [securityForm, setSecurityForm] = useState({
    minPasswordLength: 8,
    requireUppercaseInPassword: false,
    requireNumberOrSymbolInPassword: true,
    passwordResetExpiryMinutes: 20,
    sessionTimeoutWarningEnabled: true,
    requireStrongAdminPasswords: true,
  });

  // Test email state
  const [testEmailAddress, setTestEmailAddress] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);

  // Sensitive confirmation dialog state
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const hydrateFormsFromOverview = useCallback((data: SuperAdminPlatformSettingsOverview) => {
    const { settings } = data;
    setGeneralForm({
      platformName: settings.generalConfig.platformName || 'LocalHub',
      platformDescription: settings.generalConfig.platformDescription || '',
      platformLogo: settings.generalConfig.platformLogo || '',
      supportEmail: settings.generalConfig.supportEmail || settings.supportEmail || 'support@localhub.platform',
      supportPhone: settings.generalConfig.supportPhone || '',
      publicWebsiteUrl: settings.generalConfig.publicWebsiteUrl || '',
      defaultLanguage: settings.generalConfig.defaultLanguage || 'en-IN',
      defaultTimezone: settings.generalConfig.defaultTimezone || 'Asia/Kolkata',
      dateFormat: settings.generalConfig.dateFormat || 'DD/MM/YYYY',
      timeFormat: settings.generalConfig.timeFormat || '12h',
    });

    setMarketplaceForm({
      maintenanceMode: Boolean(settings.maintenanceMode),
      allowNewRegistrations: Boolean(settings.allowNewRegistrations),
      allowCustomerRegistrations: Boolean(settings.marketplaceConfig.allowCustomerRegistrations),
      allowMerchantRegistrations: Boolean(settings.marketplaceConfig.allowMerchantRegistrations),
      allowNewBusinessListings: Boolean(
        settings.marketplaceConfig.allowNewBusinessListings && settings.allowMerchantOnboarding
      ),
      requireManualBusinessApproval: Boolean(settings.requireManualBusinessApproval),
      allowProductReviews: Boolean(settings.marketplaceConfig.allowProductReviews),
      allowCustomerReviews: Boolean(settings.marketplaceConfig.allowCustomerReviews),
      featuredListingEnabled: Boolean(settings.marketplaceConfig.featuredListingEnabled),
    });

    setCommissionForm({
      commissionEnabled: Boolean(settings.commissionDefaults.commissionEnabled),
      defaultCommissionRate:
        settings.commissionDefaults.defaultCommissionRate !== null &&
        settings.commissionDefaults.defaultCommissionRate !== undefined
          ? String(settings.commissionDefaults.defaultCommissionRate)
          : '',
      commissionBasis: settings.commissionDefaults.commissionBasis,
      commissionRoundingMode: settings.commissionDefaults.commissionRoundingMode,
      commissionRefundPolicy: settings.commissionDefaults.commissionRefundPolicy,
      razorpayRouteEnabled: Boolean(settings.commissionDefaults.razorpayRouteEnabled),
    });

    setNotificationForm({
      inAppEnabled: Boolean(settings.notificationConfig.inAppEnabled),
      emailEnabled: Boolean(settings.notificationConfig.emailEnabled),
      smsEnabled: Boolean(settings.notificationConfig.smsEnabled),
      whatsappEnabled: Boolean(settings.notificationConfig.whatsappEnabled),
      orderStatusEmailsEnabled: Boolean(settings.notificationConfig.orderStatusEmailsEnabled),
      disputeAlertEmailsEnabled: Boolean(settings.notificationConfig.disputeAlertEmailsEnabled),
      businessApprovalEmailsEnabled: Boolean(settings.notificationConfig.businessApprovalEmailsEnabled),
    });

    setSecurityForm({
      minPasswordLength: settings.securityConfig.minPasswordLength || 8,
      requireUppercaseInPassword: Boolean(settings.securityConfig.requireUppercaseInPassword),
      requireNumberOrSymbolInPassword: Boolean(settings.securityConfig.requireNumberOrSymbolInPassword),
      passwordResetExpiryMinutes: settings.securityConfig.passwordResetExpiryMinutes || 20,
      sessionTimeoutWarningEnabled: Boolean(settings.securityConfig.sessionTimeoutWarningEnabled),
      requireStrongAdminPasswords: Boolean(settings.securityConfig.requireStrongAdminPasswords),
    });
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (!isSuperAdmin) {
        setLoading(false);
        return;
      }

      const res = await api.getSuperAdminPlatformSettings();
      if (res.success && res.data) {
        setOverview(res.data);
        hydrateFormsFromOverview(res.data);
        if (!testEmailAddress && user?.email) {
          setTestEmailAddress(user.email);
        }
      } else {
        setErrorMsg(res.message || 'Failed to load platform settings.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Network error while loading platform settings.');
    } finally {
      setLoading(false);
    }
  }, [hydrateFormsFromOverview, isSuperAdmin, testEmailAddress, user?.email]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const executeSectionSave = async (
    section: PlatformSettingsSectionKey,
    payload: Record<string, any>
  ) => {
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.updateSuperAdminPlatformSettingsSection(section, {
        ...payload,
        ...(changeReason.trim() ? { reason: changeReason.trim() } : {}),
        ...(overview?.settings?.settingsVersion
          ? { expectedVersion: overview.settings.settingsVersion }
          : {}),
      });

      if (res.success && res.data) {
        setOverview(res.data);
        hydrateFormsFromOverview(res.data);
        setChangeReason('');
        setSuccessMsg(`Saved ${section.replace('_', ' & ')} settings cleanly.`);
        await refreshPublicSettings();
      } else {
        setErrorMsg(res.message || 'Failed to save settings.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error updating platform settings.');
    } finally {
      setSaving(false);
    }
  };

  const executeSectionReset = async (
    section: 'general' | 'marketplace' | 'notifications' | 'security'
  ) => {
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.resetSuperAdminPlatformSettingsSection(
        section,
        changeReason.trim() || `Reset ${section} settings to defaults`
      );
      if (res.success && res.data) {
        setOverview(res.data);
        hydrateFormsFromOverview(res.data);
        setChangeReason('');
        setSuccessMsg(`Reset ${section} settings to default baseline.`);
        await refreshPublicSettings();
      } else {
        setErrorMsg(res.message || 'Failed to reset settings section.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error resetting platform settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMarketplace = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      maintenanceMode: marketplaceForm.maintenanceMode,
      allowNewRegistrations: marketplaceForm.allowNewRegistrations,
      allowCustomerRegistrations: marketplaceForm.allowCustomerRegistrations,
      allowMerchantRegistrations: marketplaceForm.allowMerchantRegistrations,
      allowNewBusinessListings: marketplaceForm.allowNewBusinessListings,
      requireManualBusinessApproval: marketplaceForm.requireManualBusinessApproval,
      allowProductReviews: marketplaceForm.allowProductReviews,
      allowCustomerReviews: marketplaceForm.allowCustomerReviews,
      featuredListingEnabled: marketplaceForm.featuredListingEnabled,
    };

    const enablingMaintenance =
      marketplaceForm.maintenanceMode && !overview?.settings?.maintenanceMode;
    const pausingRegistrations =
      (!marketplaceForm.allowNewRegistrations && overview?.settings?.allowNewRegistrations) ||
      (!marketplaceForm.allowCustomerRegistrations &&
        overview?.settings?.marketplaceConfig?.allowCustomerRegistrations) ||
      (!marketplaceForm.allowMerchantRegistrations &&
        overview?.settings?.marketplaceConfig?.allowMerchantRegistrations);

    if (enablingMaintenance || pausingRegistrations) {
      setPendingConfirm({
        title: enablingMaintenance ? 'Enable Maintenance Mode?' : 'Pause Account Registrations?',
        message: enablingMaintenance
          ? 'Maintenance mode pauses customer checkout orders across the marketplace and shows a scheduled maintenance notice. Authenticated SuperAdmin recovery access remains completely accessible.'
          : 'Disabling registration toggles immediately blocks matching new account registrations on /api/auth/register.',
        confirmLabel: 'Apply Marketplace Settings',
        onConfirm: async () => {
          await executeSectionSave('marketplace', payload);
        },
      });
      return;
    }

    await executeSectionSave('marketplace', payload);
  };

  const handleSaveCommission = async (e: React.FormEvent) => {
    e.preventDefault();
    const rateVal =
      commissionForm.defaultCommissionRate.trim() === ''
        ? null
        : Number(commissionForm.defaultCommissionRate);

    const payload = {
      commissionEnabled: commissionForm.commissionEnabled,
      defaultCommissionRate: rateVal,
      commissionBasis: commissionForm.commissionBasis,
      commissionRoundingMode: commissionForm.commissionRoundingMode,
      commissionRefundPolicy: commissionForm.commissionRefundPolicy,
      razorpayRouteEnabled: commissionForm.razorpayRouteEnabled,
    };

    setPendingConfirm({
      title: 'Update Commission & Financial Defaults?',
      message:
        'Changes apply strictly to future eligible orders created after this update. Historical order commission snapshots and financial ledger entries remain completely immutable.',
      confirmLabel: 'Confirm Financial Defaults',
      onConfirm: async () => {
        await executeSectionSave('commission_financial', payload);
      },
    });
  };

  const handleSaveSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      minPasswordLength: Number(securityForm.minPasswordLength),
      requireUppercaseInPassword: securityForm.requireUppercaseInPassword,
      requireNumberOrSymbolInPassword: securityForm.requireNumberOrSymbolInPassword,
      passwordResetExpiryMinutes: Number(securityForm.passwordResetExpiryMinutes),
      sessionTimeoutWarningEnabled: securityForm.sessionTimeoutWarningEnabled,
      requireStrongAdminPasswords: securityForm.requireStrongAdminPasswords,
    };

    setPendingConfirm({
      title: 'Update Security Policy?',
      message:
        'Updated password strength and reset expiry policies apply immediately to new registrations and password resets without reducing baseline security checks.',
      confirmLabel: 'Save Security Policy',
      onConfirm: async () => {
        await executeSectionSave('security', payload);
      },
    });
  };

  const handleSendTestEmail = async () => {
    setSendingTestEmail(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await api.sendSuperAdminTestEmail(testEmailAddress.trim() || undefined);
      if (res.success) {
        setSuccessMsg(res.message || 'Test notification email sent cleanly.');
        await loadSettings();
      } else {
        setErrorMsg(res.message || 'Unable to send test email.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error sending test email.');
    } finally {
      setSendingTestEmail(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-3 text-neutral-500">
        <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
        <p className="text-sm font-medium">Loading SuperAdmin platform configuration...</p>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="max-w-3xl space-y-6">
        <div className="p-6 rounded-3xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-4">
          <ShieldAlert className="w-6 h-6 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <h1 className="text-xl font-black text-neutral-900 dark:text-white">
              SuperAdmin Privileges Required
            </h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-1">
              Global platform settings, financial defaults, notification controls, and security
              policies are isolated strictly to SuperAdmin accounts (`role: superadmin`). Standard
              Admin accounts have read-only moderation access elsewhere and cannot view or mutate
              sensitive configuration.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const settings = overview?.settings;
  const integrations = overview?.integrations;

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Settings className="w-7 h-7 text-amber-500" />
            Platform Settings
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 mt-1">
            Central governance for LocalHub branding, marketplace controls, commission defaults,
            delivery integration, notifications, and security posture.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {settings && (
            <div className="px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700">
              <span className="font-bold">v{settings.settingsVersion}</span>
              {settings.lastUpdatedAt && (
                <span className="ml-2">
                  Updated {new Date(settings.lastUpdatedAt).toLocaleString('en-IN')}
                  {settings.updatedByEmail ? ` by ${settings.updatedByEmail}` : ''}
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadSettings()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-3">
        {TABS.map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setActiveTab(tab.key);
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                isActive
                  ? 'bg-amber-500 text-neutral-950 shadow-xs'
                  : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 hover:border-amber-500/50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Shared Change Reason Input (for auditable settings tabs) */}
      {activeTab !== 'delivery' && activeTab !== 'history' && (
        <div className="p-4 rounded-2xl bg-neutral-100/80 dark:bg-neutral-900/60 border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="sm:w-56 shrink-0">
            <label
              htmlFor="settings-change-reason"
              className="text-xs font-bold text-neutral-800 dark:text-neutral-200 block"
            >
              Audit Change Reason (Optional)
            </label>
            <p className="text-[11px] text-neutral-500">
              Recorded alongside before/after diffs in Audit Logs.
            </p>
          </div>
          <input
            id="settings-change-reason"
            type="text"
            value={changeReason}
            onChange={e => setChangeReason(e.target.value)}
            maxLength={300}
            placeholder="e.g. Scheduled holiday checkout pause, Updated support hotline..."
            className="flex-1 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3 py-2 text-xs text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
          />
        </div>
      )}

      {/* TAB 1: GENERAL SETTINGS */}
      {activeTab === 'general' && (
        <form
          onSubmit={e => {
            e.preventDefault();
            void executeSectionSave('general', {
              ...generalForm,
              defaultCurrency: 'INR',
            });
          }}
          className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
            <div>
              <h2 className="text-lg font-black text-neutral-900 dark:text-white">
                General & Public Portal Identity
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Public branding and support contact details shared across Storefront, Navbar,
                Footer, Contact Page, and generated PDF documents.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setPendingConfirm({
                  title: 'Reset General Settings?',
                  message:
                    'This restores platform name, support email, timezone (Asia/Kolkata), and formatting preferences to defaults.',
                  confirmLabel: 'Reset General Settings',
                  onConfirm: () => executeSectionReset('general'),
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="text-xs font-bold block mb-1.5">Platform Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={generalForm.platformName}
                onChange={e => setGeneralForm(f => ({ ...f, platformName: e.target.value }))}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Support Email</label>
              <input
                type="email"
                required
                value={generalForm.supportEmail}
                onChange={e => setGeneralForm(f => ({ ...f, supportEmail: e.target.value }))}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Support Phone (Optional)</label>
              <input
                type="text"
                value={generalForm.supportPhone}
                onChange={e => setGeneralForm(f => ({ ...f, supportPhone: e.target.value }))}
                placeholder="+91 80 1234 5678"
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Public Website URL (Optional)</label>
              <input
                type="url"
                value={generalForm.publicWebsiteUrl}
                onChange={e => setGeneralForm(f => ({ ...f, publicWebsiteUrl: e.target.value }))}
                placeholder="https://localhub.example"
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="text-xs font-bold block mb-1.5">
                Platform Logo URL or `/uploads/...` Path (Optional)
              </label>
              <input
                type="text"
                value={generalForm.platformLogo}
                onChange={e => setGeneralForm(f => ({ ...f, platformLogo: e.target.value }))}
                placeholder="Leave blank for monogram tile or enter https://... / /uploads/logo.png"
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="text-xs font-bold block mb-1.5">Platform Description</label>
              <textarea
                rows={3}
                maxLength={500}
                value={generalForm.platformDescription}
                onChange={e =>
                  setGeneralForm(f => ({ ...f, platformDescription: e.target.value }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Default Language</label>
              <select
                value={generalForm.defaultLanguage}
                onChange={e => setGeneralForm(f => ({ ...f, defaultLanguage: e.target.value }))}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              >
                <option value="en-IN">English (India) — en-IN</option>
                <option value="en-US">English (US) — en-US</option>
                <option value="en-GB">English (UK) — en-GB</option>
                <option value="hi-IN">Hindi (India) — hi-IN</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Default Timezone</label>
              <select
                value={generalForm.defaultTimezone}
                onChange={e => setGeneralForm(f => ({ ...f, defaultTimezone: e.target.value }))}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              >
                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                <option value="UTC">UTC</option>
                <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                <option value="Europe/London">Europe/London</option>
                <option value="America/New_York">America/New_York</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Date Display Format</label>
              <select
                value={generalForm.dateFormat}
                onChange={e =>
                  setGeneralForm(f => ({
                    ...f,
                    dateFormat: e.target.value as 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY',
                  }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              >
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                <option value="MMM D, YYYY">MMM D, YYYY</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Time Display Format</label>
              <select
                value={generalForm.timeFormat}
                onChange={e =>
                  setGeneralForm(f => ({ ...f, timeFormat: e.target.value as '12h' | '24h' }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              >
                <option value="12h">12-hour (AM/PM)</option>
                <option value="24h">24-hour</option>
              </select>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
            <div>
              <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                Default Platform Currency (Locked)
              </span>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                All orders, paise ledgers, commissions, and Razorpay payouts use INR (₹) to ensure
                historical accounting integrity without exchange-rate drift.
              </p>
            </div>
            <span className="px-3 py-1 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 font-black text-xs shrink-0">
              INR (₹)
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => overview && hydrateFormsFromOverview(overview)}
              className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-bold hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Cancel Changes
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save General Settings
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: MARKETPLACE SETTINGS */}
      {activeTab === 'marketplace' && (
        <form
          onSubmit={handleSaveMarketplace}
          className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
            <div>
              <h2 className="text-lg font-black text-neutral-900 dark:text-white">
                Marketplace Feature Controls
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Enforced directly across registration, business onboarding, review submission, and
                checkout APIs without weakening authentication or RBAC guards.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setPendingConfirm({
                  title: 'Reset Marketplace Toggles?',
                  message:
                    'This restores all registration, onboarding, manual business approval, review, and maintenance toggles to defaults (Maintenance OFF, Registrations & Manual Approval ON).',
                  confirmLabel: 'Reset Marketplace',
                  onConfirm: () => executeSectionReset('marketplace'),
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
            </button>
          </div>

          <div className="space-y-3">
            {[
              {
                key: 'maintenanceMode' as const,
                title: 'Maintenance Mode',
                description:
                  'Pauses new customer checkout orders cleanly and displays a platform-wide maintenance notice. Admin login, `/api/auth/*`, and `/api/admin/*` remain completely accessible for recovery.',
                highlight: marketplaceForm.maintenanceMode,
              },
              {
                key: 'allowNewRegistrations' as const,
                title: 'Allow New Account Registrations (Master Switch)',
                description:
                  'Controls whether any new customer or merchant account can be created on `/api/auth/register`. Existing users can still log in.',
              },
              {
                key: 'allowCustomerRegistrations' as const,
                title: 'Allow Customer Registrations',
                description:
                  'Permits customer sign-ups when master registrations are active.',
              },
              {
                key: 'allowMerchantRegistrations' as const,
                title: 'Allow Merchant Account Registrations',
                description:
                  'Permits self-serve `business_owner` account sign-ups on `/api/auth/register`.',
              },
              {
                key: 'allowNewBusinessListings' as const,
                title: 'Allow New Business Listings & Storefront Onboarding',
                description:
                  'Allows users/merchants to submit new storefront applications on `POST /api/businesses`. Does not disable existing active stores.',
              },
              {
                key: 'requireManualBusinessApproval' as const,
                title: 'Require Manual Business Approval Before Going Live',
                description:
                  'When ON, all newly submitted stores stay `pending` until reviewed by SuperAdmin/Admin. When OFF, existing verified merchants auto-activate new branch listings (`pending` still applies to unpromoted customers to block role escalation).',
              },
              {
                key: 'allowProductReviews' as const,
                title: 'Enable Product Reviews & Ratings',
                description:
                  'Allows verified customers to submit new product reviews on `POST /api/reviews`.',
              },
              {
                key: 'allowCustomerReviews' as const,
                title: 'Enable Storefront Reviews & Ratings',
                description:
                  'Allows customers to submit storefront ratings & customer feedback on businesses.',
              },
              {
                key: 'featuredListingEnabled' as const,
                title: 'Enable Featured Storefront Badges & Highlights',
                description:
                  'Controls whether featured marketplace storefront highlights are advertised publicly.',
              },
            ].map(item => (
              <label
                key={item.key}
                className={`flex items-start justify-between gap-4 p-4 rounded-2xl border cursor-pointer transition-colors ${
                  item.highlight
                    ? 'border-amber-500/60 bg-amber-500/10'
                    : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-950/60'
                }`}
              >
                <div className="space-y-0.5">
                  <span className="text-sm font-bold text-neutral-900 dark:text-white block">
                    {item.title}
                  </span>
                  <span className="text-xs text-neutral-500 block leading-relaxed">
                    {item.description}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={marketplaceForm[item.key]}
                  onChange={e =>
                    setMarketplaceForm(f => ({ ...f, [item.key]: e.target.checked }))
                  }
                  className="mt-1 w-4 h-4 accent-amber-500 shrink-0"
                />
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => overview && hydrateFormsFromOverview(overview)}
              className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-bold hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Cancel Changes
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save Marketplace Controls
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: COMMISSION & FINANCIAL DEFAULTS */}
      {activeTab === 'commission_financial' && settings && (
        <form
          onSubmit={handleSaveCommission}
          className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
            <div>
              <h2 className="text-lg font-black text-neutral-900 dark:text-white">
                Commission & Financial Defaults
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Backed directly by LocalHub Earnings & Commission Ledger. Changes apply strictly to
                future orders and never mutate historical commission snapshots.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/admin/commissions"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-bold hover:text-amber-500"
              >
                Category & Store Overrides <ExternalLink className="w-3.5 h-3.5" />
              </Link>
              <Link
                to="/admin/settlements"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-bold hover:text-amber-500"
              >
                Settlement Rules <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
              <span className="text-[11px] font-bold text-neutral-500 uppercase">Category Rates</span>
              <p className="text-lg font-black text-neutral-900 dark:text-white mt-1">
                {settings.commissionDefaults.categoryOverrideCount} configured
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
              <span className="text-[11px] font-bold text-neutral-500 uppercase">Merchant Overrides</span>
              <p className="text-lg font-black text-neutral-900 dark:text-white mt-1">
                {settings.commissionDefaults.businessOverrideCount} active stores
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800">
              <span className="text-[11px] font-bold text-neutral-500 uppercase">Reporting Currency</span>
              <p className="text-lg font-black text-amber-600 dark:text-amber-400 mt-1">
                {settings.commissionDefaults.commissionCurrency} (₹)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <label className="md:col-span-2 flex items-center justify-between p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <div>
                <span className="text-sm font-bold text-neutral-900 dark:text-white block">
                  Platform Commission Engine Enabled
                </span>
                <span className="text-xs text-neutral-500">
                  Calculates and records commission snapshots on newly captured orders.
                </span>
              </div>
              <input
                type="checkbox"
                checked={commissionForm.commissionEnabled}
                onChange={e =>
                  setCommissionForm(f => ({ ...f, commissionEnabled: e.target.checked }))
                }
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <div>
              <label className="text-xs font-bold block mb-1.5">
                Default Commission Rate (% — Blank = Unset)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.01}
                value={commissionForm.defaultCommissionRate}
                onChange={e =>
                  setCommissionForm(f => ({ ...f, defaultCommissionRate: e.target.value }))
                }
                placeholder="e.g. 10"
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Commission Calculation Basis</label>
              <select
                value={commissionForm.commissionBasis}
                onChange={e =>
                  setCommissionForm(f => ({ ...f, commissionBasis: e.target.value as any }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              >
                <option value="order_total">Order Total</option>
                <option value="product_subtotal_after_discount">
                  Product Subtotal After Discount
                </option>
                <option value="subtotal_minus_discount_plus_tax">
                  Subtotal Minus Discount Plus Tax
                </option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Rounding Mode</label>
              <select
                value={commissionForm.commissionRoundingMode}
                onChange={e =>
                  setCommissionForm(f => ({ ...f, commissionRoundingMode: e.target.value as any }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              >
                <option value="half_up">Half Up (Standard)</option>
                <option value="floor">Floor</option>
                <option value="ceil">Ceil</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold block mb-1.5">Refund Commission Policy</label>
              <select
                value={commissionForm.commissionRefundPolicy}
                onChange={e =>
                  setCommissionForm(f => ({ ...f, commissionRefundPolicy: e.target.value as any }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              >
                <option value="proportional_reversal">Proportional Reversal</option>
                <option value="full_refund_only">Full Refund Only</option>
                <option value="no_reversal">No Reversal</option>
                <option value="pending_decision">Pending Decision</option>
              </select>
            </div>
          </div>

          {/* Honest Tax Configuration Status */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-neutral-900 dark:text-white">
                Platform Tax Calculation Status
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                Not Configured (`taxConfigured: false`)
              </span>
            </div>
            <p className="text-xs text-neutral-500">
              {settings.commissionDefaults.taxConfiguration.note}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => overview && hydrateFormsFromOverview(overview)}
              className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-bold hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Cancel Changes
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save Financial Defaults
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: INTEGRATED DELIVERY DEFAULTS (ZERO DUPLICATION) */}
      {activeTab === 'delivery' && settings && (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
            <div>
              <h2 className="text-lg font-black text-neutral-900 dark:text-white">
                Integrated Delivery & Fulfilment Defaults
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Live summary synced directly from `Delivery Settings` (`/admin/delivery-settings`).
                Zero duplicate configuration is stored here.
              </p>
            </div>
            <Link
              to="/admin/delivery-settings"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black"
            >
              Manage Delivery Settings & Zones <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              {
                label: 'Platform Delivery',
                value: settings.deliveryDefaultsSummary.platformDeliveryEnabled ? 'Enabled' : 'Disabled',
              },
              {
                label: 'Store Pickup',
                value: settings.deliveryDefaultsSummary.pickupEnabled ? 'Enabled' : 'Disabled',
              },
              {
                label: 'Merchant-Managed Delivery',
                value: settings.deliveryDefaultsSummary.merchantDeliveryEnabled ? 'Enabled' : 'Disabled',
              },
              {
                label: 'Default Delivery Charge',
                value:
                  settings.deliveryDefaultsSummary.defaultDeliveryCharge !== null
                    ? `₹${settings.deliveryDefaultsSummary.defaultDeliveryCharge}`
                    : 'Store-defined',
              },
              {
                label: 'Free Delivery Threshold',
                value:
                  settings.deliveryDefaultsSummary.freeDeliveryThreshold !== null
                    ? `₹${settings.deliveryDefaultsSummary.freeDeliveryThreshold}`
                    : 'Not Set',
              },
              {
                label: 'Active Platform Zones',
                value: `${settings.deliveryDefaultsSummary.activePlatformZones} / ${settings.deliveryDefaultsSummary.totalPlatformZones}`,
              },
            ].map(item => (
              <div
                key={item.label}
                className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800"
              >
                <span className="text-[11px] font-bold text-neutral-500 uppercase">{item.label}</span>
                <p className="text-base font-black text-neutral-900 dark:text-white mt-1">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: NOTIFICATION SETTINGS */}
      {activeTab === 'notifications' && integrations && (
        <div className="space-y-6">
          {/* Honest Environment Integration Status Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              { title: 'In-App Notifications', info: integrations.notifications.inApp },
              { title: 'Transactional Email (Resend / SMTP)', info: integrations.notifications.email },
              { title: 'SMS Gateway', info: integrations.notifications.sms },
              { title: 'WhatsApp Business API', info: integrations.notifications.whatsapp },
            ].map(channel => (
              <div
                key={channel.title}
                className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-neutral-900 dark:text-white">
                    {channel.title}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      channel.info.configured
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    {channel.info.configured ? `Configured (${channel.info.provider})` : 'Not Configured'}
                  </span>
                </div>
                <p className="text-xs text-neutral-500">{channel.info.note}</p>
              </div>
            ))}
          </div>

          <form
            onSubmit={e => {
              e.preventDefault();
              void executeSectionSave('notifications', notificationForm);
            }}
            className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-neutral-900 dark:text-white">
                  Notification Channels & Dispatch Rules
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Provider credentials remain safely isolated in server environment variables.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPendingConfirm({
                    title: 'Reset Notification Preferences?',
                    message: 'Restores notification channel preferences to safe defaults.',
                    confirmLabel: 'Reset Notifications',
                    onConfirm: () => executeSectionReset('notifications'),
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
              </button>
            </div>

            <div className="space-y-3">
              {[
                {
                  key: 'inAppEnabled' as const,
                  label: 'In-App Notifications Enabled',
                  disabled: false,
                },
                {
                  key: 'emailEnabled' as const,
                  label: 'Email Channel Enabled',
                  disabled: false,
                },
                {
                  key: 'orderStatusEmailsEnabled' as const,
                  label: 'Send Order Status Email Updates',
                  disabled: !notificationForm.emailEnabled,
                },
                {
                  key: 'disputeAlertEmailsEnabled' as const,
                  label: 'Send Dispute & Escalation Admin Alerts',
                  disabled: !notificationForm.emailEnabled,
                },
                {
                  key: 'businessApprovalEmailsEnabled' as const,
                  label: 'Send Business Approval / Moderation Emails',
                  disabled: !notificationForm.emailEnabled,
                },
              ].map(row => (
                <label
                  key={row.key}
                  className="flex items-center justify-between p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer"
                >
                  <span className="text-sm font-bold text-neutral-900 dark:text-white">
                    {row.label}
                  </span>
                  <input
                    type="checkbox"
                    disabled={row.disabled}
                    checked={notificationForm[row.key]}
                    onChange={e =>
                      setNotificationForm(f => ({ ...f, [row.key]: e.target.checked }))
                    }
                    className="w-4 h-4 accent-amber-500 disabled:opacity-40"
                  />
                </label>
              ))}

              <label className="flex items-center justify-between p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
                <div>
                  <span className="text-sm font-bold text-neutral-900 dark:text-white block">
                    Enable Live SMS Transactional Alerts
                    {integrations.notifications.sms.configured ? (
                      <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 uppercase">
                        {integrations.notifications.sms.provider}
                      </span>
                    ) : (
                      <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                        Not Configured
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    {integrations.notifications.sms.note}
                  </span>
                </div>
                <input
                  type="checkbox"
                  disabled={!integrations.notifications.sms.configured}
                  checked={notificationForm.smsEnabled}
                  onChange={e =>
                    setNotificationForm(f => ({ ...f, smsEnabled: e.target.checked }))
                  }
                  className="w-4 h-4 accent-amber-500 disabled:opacity-40"
                />
              </label>

              <label className="flex items-center justify-between p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
                <div>
                  <span className="text-sm font-bold text-neutral-900 dark:text-white block">
                    Enable Live WhatsApp Business Cloud API Alerts (Approved Templates Only)
                    {integrations.notifications.whatsapp.configured ? (
                      <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 uppercase">
                        {integrations.notifications.whatsapp.provider}
                      </span>
                    ) : (
                      <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                        Not Configured
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    {integrations.notifications.whatsapp.note}
                  </span>
                </div>
                <input
                  type="checkbox"
                  disabled={!integrations.notifications.whatsapp.configured}
                  checked={notificationForm.whatsappEnabled}
                  onChange={e =>
                    setNotificationForm(f => ({ ...f, whatsappEnabled: e.target.checked }))
                  }
                  className="w-4 h-4 accent-amber-500 disabled:opacity-40"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Notification Settings
              </button>
            </div>
          </form>

          {/* Test Email Verification Tool */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-amber-500" />
              <h3 className="text-sm font-black text-neutral-900 dark:text-white">
                Verify Email Transport Configuration
              </h3>
            </div>
            <p className="text-xs text-neutral-500">
              Dispatches a live verification message through server email transport without exposing
              SMTP or Resend credentials.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="email"
                value={testEmailAddress}
                onChange={e => setTestEmailAddress(e.target.value)}
                placeholder="admin@localhub.platform"
                className="flex-1 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
              />
              <button
                type="button"
                disabled={sendingTestEmail}
                onClick={() => void handleSendTestEmail()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-900 dark:bg-neutral-800 text-white text-xs font-bold hover:bg-neutral-800 disabled:opacity-50"
              >
                {sendingTestEmail ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                Send Test Email
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: SECURITY & ACCESS POSTURE */}
      {activeTab === 'security' && integrations && (
        <div className="space-y-6">
          {/* Read-only Security Posture Card */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-500" />
              <h2 className="text-lg font-black text-neutral-900 dark:text-white">
                Read-Only Server Security Posture
              </h2>
            </div>
            <p className="text-xs text-neutral-500">
              {integrations.securityPosture.secretsExposureNote}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
              {[
                { label: 'Access Token TTL', value: integrations.securityPosture.jwtAccessTokenTtl },
                { label: 'Refresh Token TTL', value: integrations.securityPosture.jwtRefreshTokenTtl },
                {
                  label: 'Payment Gateway Mode',
                  value: integrations.securityPosture.paymentGatewayMode,
                },
                {
                  label: 'Webhook Verification',
                  value: integrations.securityPosture.webhookSignatureVerificationConfigured
                    ? 'Configured'
                    : 'Not Configured',
                },
                {
                  label: 'SuperAdmin Isolation',
                  value: integrations.securityPosture.superAdminRouteIsolation ? 'Enforced' : 'Off',
                },
                {
                  label: 'Audit Logs',
                  value: integrations.securityPosture.immutableAuditLogs ? 'Immutable' : 'Mutable',
                },
              ].map(item => (
                <div
                  key={item.label}
                  className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800"
                >
                  <span className="text-[11px] font-bold text-neutral-500 uppercase">{item.label}</span>
                  <p className="text-sm font-black text-neutral-900 dark:text-white mt-1">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleSaveSecurity}
            className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
              <div>
                <h3 className="text-base font-black text-neutral-900 dark:text-white">
                  Password & Recovery Policy Controls
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Baseline 8-character + letter + number/symbol strength checks remain always
                  enforced; policy sliders only harden minimums safely.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPendingConfirm({
                    title: 'Reset Security Preferences?',
                    message: 'Restores password length (8), reset expiry (20m), and security rules to baseline defaults.',
                    confirmLabel: 'Reset Security',
                    onConfirm: () => executeSectionReset('security'),
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="text-xs font-bold block mb-1.5">
                  Minimum Password Length (8–64)
                </label>
                <input
                  type="number"
                  min={8}
                  max={64}
                  required
                  value={securityForm.minPasswordLength}
                  onChange={e =>
                    setSecurityForm(f => ({
                      ...f,
                      minPasswordLength: Math.max(8, Number(e.target.value) || 8),
                    }))
                  }
                  className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-bold block mb-1.5">
                  Password Reset Token Expiry (5–120 mins)
                </label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  required
                  value={securityForm.passwordResetExpiryMinutes}
                  onChange={e =>
                    setSecurityForm(f => ({
                      ...f,
                      passwordResetExpiryMinutes: Number(e.target.value) || 20,
                    }))
                  }
                  className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-3.5 py-2.5 text-sm"
                />
              </div>

              <label className="md:col-span-2 flex items-center justify-between p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
                <div>
                  <span className="text-sm font-bold block">Require Uppercase Letter in New Passwords</span>
                  <span className="text-xs text-neutral-500">
                    Requires at least one A-Z character on registration and password resets.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={securityForm.requireUppercaseInPassword}
                  onChange={e =>
                    setSecurityForm(f => ({
                      ...f,
                      requireUppercaseInPassword: e.target.checked,
                    }))
                  }
                  className="w-4 h-4 accent-amber-500"
                />
              </label>

              <label className="md:col-span-2 flex items-center justify-between p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
                <div>
                  <span className="text-sm font-bold block">Session Timeout Warning Indicator</span>
                  <span className="text-xs text-neutral-500">
                    Warns authenticated staff before refresh/session expiration cleanly.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={securityForm.sessionTimeoutWarningEnabled}
                  onChange={e =>
                    setSecurityForm(f => ({
                      ...f,
                      sessionTimeoutWarningEnabled: e.target.checked,
                    }))
                  }
                  className="w-4 h-4 accent-amber-500"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save Security Policy
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 7: AUDIT CHANGE HISTORY */}
      {activeTab === 'history' && (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-4">
            <div>
              <h2 className="text-lg font-black text-neutral-900 dark:text-white">
                Platform Settings Audit History
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Immutable before/after change records captured by AuditLog (`platform_setting`).
              </p>
            </div>
            <Link
              to="/admin/audit-logs?targetType=platform_setting"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-bold hover:text-amber-500"
            >
              Inspect Full Audit Logs <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>

          {!overview?.recentChangeHistory?.length ? (
            <p className="text-xs text-neutral-500 py-8 text-center">
              No platform setting changes have been audited yet.
            </p>
          ) : (
            <div className="space-y-3">
              {overview.recentChangeHistory.map(entry => (
                <div
                  key={entry._id}
                  className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold">
                        {entry.action}
                      </span>
                      {entry.details?.section && (
                        <span className="px-2 py-0.5 rounded-md bg-neutral-200 dark:bg-neutral-800 font-semibold">
                          {entry.details.section}
                        </span>
                      )}
                      <span className="text-neutral-600 dark:text-neutral-300 font-semibold">
                        {entry.actorEmail || entry.actorName}
                      </span>
                    </div>
                    <span className="text-neutral-500">
                      {new Date(entry.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  {entry.reason && (
                    <p className="text-neutral-600 dark:text-neutral-400">
                      Reason: <span className="font-medium">{entry.reason}</span>
                    </p>
                  )}
                  {(entry.previousValue || entry.newValue) && (
                    <details className="pt-1">
                      <summary className="cursor-pointer font-semibold text-neutral-700 dark:text-neutral-300">
                        View sanitized before / after snapshot
                      </summary>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
                        <pre className="p-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-x-auto text-[11px]">
                          {JSON.stringify(entry.previousValue || {}, null, 2)}
                        </pre>
                        <pre className="p-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-x-auto text-[11px]">
                          {JSON.stringify(entry.newValue || {}, null, 2)}
                        </pre>
                      </div>
                    </details>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal for Sensitive Changes */}
      {pendingConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-black text-neutral-900 dark:text-white">
                  {pendingConfirm.title}
                </h3>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1.5 leading-relaxed">
                  {pendingConfirm.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const action = pendingConfirm.onConfirm;
                  setPendingConfirm(null);
                  await action();
                }}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black disabled:opacity-50"
              >
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
