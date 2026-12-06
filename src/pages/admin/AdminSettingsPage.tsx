import React, { useEffect, useState } from 'react';
import { Shield, Lock, CheckCircle2, AlertCircle, FileClock } from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { PlatformSetting, AuditLogEntry } from '../../types/index.js';

export const AdminSettingsPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [settings, setSettings] = useState<PlatformSetting | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      const settingsRes = await api.getAdminSettings();
      if (!active) return;
      if (settingsRes.success && settingsRes.data) {
        setSettings(settingsRes.data);
      }

      if (isSuperAdmin) {
        const logsRes = await api.getAdminAuditLogs();
        if (active && logsRes.success && Array.isArray(logsRes.data)) {
          setAuditLogs(logsRes.data);
        }
      }
      if (active) setLoading(false);
    }
    load();
    return () => {
      active = false;
    };
  }, [isSuperAdmin]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings || !isSuperAdmin) return;
    setSaving(true);
    setStatusMsg(null);
    const res = await api.updateAdminSettings({
      maintenanceMode: settings.maintenanceMode,
      allowNewRegistrations: settings.allowNewRegistrations,
      allowMerchantOnboarding: settings.allowMerchantOnboarding,
      requireManualBusinessApproval: settings.requireManualBusinessApproval,
      supportEmail: settings.supportEmail,
      defaultCommissionRate:
        settings.defaultCommissionRate === undefined || settings.defaultCommissionRate === null
          ? null
          : Number(settings.defaultCommissionRate),
      commissionBasis: settings.commissionBasis || 'order_total',
      payoutProviderConfigured: Boolean(settings.payoutProviderConfigured),
      payoutProviderName: settings.payoutProviderName || '',
    });
    setSaving(false);

    if (res.success && res.data) {
      setSettings(res.data);
      setStatusMsg({ text: 'Platform settings updated and audited.', error: false });
      const logsRes = await api.getAdminAuditLogs();
      if (logsRes.success && Array.isArray(logsRes.data)) {
        setAuditLogs(logsRes.data);
      }
    } else {
      setStatusMsg({ text: res.message || 'Failed to update settings.', error: true });
    }
  };

  if (loading) {
    return (
      <div className="py-20 text-center">
        <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-neutral-500">Loading platform governance settings...</p>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Shield className="w-6 h-6 text-sky-500" />
            Platform Settings & Governance
          </h1>
          <p className="text-xs text-neutral-500">
            Configure platform-wide registration policies and inspect privileged audit logs
          </p>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${
            isSuperAdmin
              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
              : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
          }`}
        >
          {isSuperAdmin ? 'SuperAdmin Write Access' : 'Admin Read-Only View'}
        </span>
      </div>

      {!isSuperAdmin && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2.5">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            Sensitive global platform controls and security audit logs can only be modified or inspected by a{' '}
            <strong>SuperAdmin</strong>.
          </span>
        </div>
      )}

      {statusMsg && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center gap-2 ${
            statusMsg.error
              ? 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'
              : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400'
          }`}
        >
          {statusMsg.error ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {settings && (
        <form
          onSubmit={handleSave}
          className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-xs"
        >
          <div className="space-y-4">
            {[
              {
                key: 'allowNewRegistrations',
                label: 'Allow Public Account Registrations',
                desc: 'Enable new customers and business owners to sign up via public registration.',
              },
              {
                key: 'allowMerchantOnboarding',
                label: 'Allow Merchant Storefront Submissions',
                desc: 'Permit authenticated users to submit new business applications for review.',
              },
              {
                key: 'requireManualBusinessApproval',
                label: 'Require Admin Verification for New Storefronts',
                desc: 'Hold newly submitted storefronts in pending status until approved by an Admin.',
              },
              {
                key: 'maintenanceMode',
                label: 'Maintenance Mode Flag',
                desc: 'Signal maintenance status for exceptional operational windows.',
              },
            ].map(item => (
              <label
                key={item.key}
                className={`flex items-center justify-between p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 ${
                  isSuperAdmin ? 'cursor-pointer' : 'opacity-75 cursor-not-allowed'
                }`}
              >
                <div>
                  <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                    {item.label}
                  </span>
                  <span className="text-[11px] text-neutral-500">{item.desc}</span>
                </div>
                <input
                  type="checkbox"
                  disabled={!isSuperAdmin}
                  checked={Boolean((settings as any)[item.key])}
                  onChange={e =>
                    setSettings(prev => (prev ? { ...prev, [item.key]: e.target.checked } : prev))
                  }
                  className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500"
                />
              </label>
            ))}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                Platform Support Email
              </label>
              <input
                type="email"
                disabled={!isSuperAdmin}
                value={settings.supportEmail}
                onChange={e =>
                  setSettings(prev => (prev ? { ...prev, supportEmail: e.target.value } : prev))
                }
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-60"
              />
            </div>

            <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-3">
              <div>
                <h3 className="text-xs font-black text-neutral-900 dark:text-white uppercase tracking-wider">
                  Commission &amp; Payout Ledger Rules
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Leave default commission rate empty if no platform commission applies yet (merchants will see &ldquo;pending configuration&rdquo;). Never marks payouts completed without gateway or manual admin settlement confirmation.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                    Default Commission Rate (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    disabled={!isSuperAdmin}
                    placeholder="Unconfigured (no assumed fee)"
                    value={
                      settings.defaultCommissionRate === null ||
                      settings.defaultCommissionRate === undefined
                        ? ''
                        : settings.defaultCommissionRate
                    }
                    onChange={e => {
                      const raw = e.target.value;
                      setSettings(prev =>
                        prev
                          ? {
                              ...prev,
                              defaultCommissionRate: raw === '' ? null : Number(raw),
                            }
                          : prev
                      );
                    }}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                    Commission Calculation Basis
                  </label>
                  <select
                    disabled={!isSuperAdmin}
                    value={settings.commissionBasis || 'order_total'}
                    onChange={e =>
                      setSettings(prev =>
                        prev
                          ? {
                              ...prev,
                              commissionBasis: e.target.value as
                                | 'order_total'
                                | 'product_subtotal_after_discount'
                                | 'subtotal_minus_discount_plus_tax',
                            }
                          : prev
                      )
                    }
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-60"
                  >
                    <option value="order_total">Full Eligible Order Total</option>
                    <option value="product_subtotal_after_discount">
                      Product Subtotal After Discounts (Excl. Delivery)
                    </option>
                    <option value="subtotal_minus_discount_plus_tax">
                      Subtotal − Discounts + Taxes (Excl. Delivery)
                    </option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <label
                  className={`flex items-center justify-between p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 ${
                    isSuperAdmin ? 'cursor-pointer' : 'opacity-75 cursor-not-allowed'
                  }`}
                >
                  <div>
                    <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                      Automated Payout Provider Configured
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Enable only after verified payout gateway credentials exist
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={Boolean(settings.payoutProviderConfigured)}
                    onChange={e =>
                      setSettings(prev =>
                        prev ? { ...prev, payoutProviderConfigured: e.target.checked } : prev
                      )
                    }
                    className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500"
                  />
                </label>
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                    Payout Provider Name
                  </label>
                  <input
                    type="text"
                    disabled={!isSuperAdmin}
                    placeholder="e.g. RazorpayX Route (optional)"
                    value={settings.payoutProviderName || ''}
                    onChange={e =>
                      setSettings(prev =>
                        prev ? { ...prev, payoutProviderName: e.target.value } : prev
                      )
                    }
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-60"
                  />
                </div>
              </div>
            </div>
          </div>

          {isSuperAdmin && (
            <div className="flex justify-end pt-3 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs shadow-xs disabled:opacity-50"
              >
                {saving ? 'Saving Settings...' : 'Save Platform Settings'}
              </button>
            </div>
          )}
        </form>
      )}

      {isSuperAdmin && (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
          <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <FileClock className="w-4 h-4 text-sky-500" />
            Privileged Audit Trail
          </h2>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-neutral-500">No privileged audit events recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-neutral-100 dark:border-neutral-800 text-neutral-500">
                  <tr>
                    <th className="py-2 pr-3">Action</th>
                    <th className="py-2 pr-3">Actor</th>
                    <th className="py-2 pr-3">Target</th>
                    <th className="py-2">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {auditLogs.slice(0, 20).map(log => (
                    <tr key={log._id}>
                      <td className="py-2 pr-3 font-semibold text-neutral-900 dark:text-white">
                        {log.action}
                      </td>
                      <td className="py-2 pr-3 text-neutral-600 dark:text-neutral-400">
                        {log.actorEmail || log.actor} ({log.actorRole})
                      </td>
                      <td className="py-2 pr-3 text-neutral-500">
                        {log.targetType} {log.targetId ? `#${log.targetId.slice(-6)}` : ''}
                      </td>
                      <td className="py-2 text-neutral-400">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
