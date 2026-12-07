import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Phone,
  Save,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { api } from '../../services/api.js';
import type {
  MessagingChannelStatus,
  MessagingDeliveryLogItem,
  NotificationPreferencesResponse,
} from '../../types/index.js';

interface MessagingPreferencesCardProps {
  mode: 'customer' | 'merchant';
  businessId?: string;
  businessName?: string;
  externalPhoneHint?: string;
}

const DELIVERY_STATUS_BADGE: Record<string, string> = {
  delivered: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  sent: 'bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300',
  queued: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  failed: 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  undelivered: 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  unconfigured_preview: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  opted_out: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
};

export default function MessagingPreferencesCard({
  mode,
  businessId,
  businessName,
  externalPhoneHint,
}: MessagingPreferencesCardProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [channelStatus, setChannelStatus] = useState<MessagingChannelStatus | null>(null);

  // Customer fields
  const [hasVerifiedPhone, setHasVerifiedPhone] = useState(false);
  const [phoneMasked, setPhoneMasked] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [smsTransactionalEnabled, setSmsTransactionalEnabled] = useState(false);
  const [whatsappTransactionalEnabled, setWhatsappTransactionalEnabled] = useState(false);
  const [smsMarketingOptIn, setSmsMarketingOptIn] = useState(false);
  const [whatsappMarketingOptIn, setWhatsappMarketingOptIn] = useState(false);
  const [inAppMessageAlertsEnabled, setInAppMessageAlertsEnabled] = useState(true);
  const [consentRecordedAt, setConsentRecordedAt] = useState<string | null>(null);
  const [optedOutAt, setOptedOutAt] = useState<string | null>(null);

  // Merchant store fields
  const [preferredPhone, setPreferredPhone] = useState('');
  const [storePhoneMasked, setStorePhoneMasked] = useState('');
  const [hasVerifiedStorePhone, setHasVerifiedStorePhone] = useState(false);
  const [smsOrderAlertsEnabled, setSmsOrderAlertsEnabled] = useState(false);
  const [whatsappOrderAlertsEnabled, setWhatsappOrderAlertsEnabled] = useState(false);

  // Delivery history preview
  const [showLogs, setShowLogs] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logs, setLogs] = useState<MessagingDeliveryLogItem[]>([]);

  const applyPreferencesPayload = useCallback(
    (data: NotificationPreferencesResponse) => {
      if (data.channelStatus) {
        setChannelStatus(data.channelStatus);
      }
      setHasVerifiedPhone(Boolean(data.hasVerifiedPhone));
      setPhoneMasked(data.phoneMasked || '');

      const up = data.userPreferences;
      if (up) {
        setSmsTransactionalEnabled(Boolean(up.smsTransactionalEnabled));
        setWhatsappTransactionalEnabled(Boolean(up.whatsappTransactionalEnabled));
        setSmsMarketingOptIn(Boolean(up.smsMarketingOptIn));
        setWhatsappMarketingOptIn(Boolean(up.whatsappMarketingOptIn));
        setInAppMessageAlertsEnabled(up.inAppMessageAlertsEnabled !== false);
        if (mode === 'customer') {
          setConsentRecordedAt(up.consentRecordedAt || null);
          setOptedOutAt(up.optedOutAt || null);
        }
      }

      if (mode === 'merchant' && data.businessPreferences) {
        const bp = data.businessPreferences;
        setSmsOrderAlertsEnabled(Boolean(bp.smsOrderAlertsEnabled));
        setWhatsappOrderAlertsEnabled(Boolean(bp.whatsappOrderAlertsEnabled));
        setPreferredPhone(bp.preferredPhone || '');
        setHasVerifiedStorePhone(Boolean(bp.hasVerifiedStorePhone));
        setStorePhoneMasked(bp.storePhoneMasked || '');
        setConsentRecordedAt(bp.consentRecordedAt || null);
        setOptedOutAt(bp.optedOutAt || null);
      }
    },
    [mode]
  );

  const loadPreferences = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getNotificationPreferences(
        mode === 'merchant' && businessId ? businessId : undefined
      );
      if (res?.success && res.data) {
        applyPreferencesPayload(res.data as NotificationPreferencesResponse);
      }
    } catch {
      // Keep non-blocking on initial profile load
    } finally {
      setLoading(false);
    }
  }, [applyPreferencesPayload, businessId, mode]);

  useEffect(() => {
    if (mode === 'merchant' && !businessId) {
      setLoading(false);
      return;
    }
    void loadPreferences();
  }, [businessId, loadPreferences, mode]);

  const handleLoadDeliveryLogs = async () => {
    if (showLogs) {
      setShowLogs(false);
      return;
    }
    setShowLogs(true);
    setLoadingLogs(true);
    try {
      const res = await api.getMessagingDeliveryLogs();
      if (res?.success && Array.isArray(res.data)) {
        setLogs(res.data.slice(0, 10));
      }
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleSave = async () => {
    setStatusMsg(null);
    const trimmedPhone = phoneInput.trim();
    const trimmedStorePhone = preferredPhone.trim();

    if (mode === 'customer') {
      const enablingAny =
        smsTransactionalEnabled ||
        whatsappTransactionalEnabled ||
        smsMarketingOptIn ||
        whatsappMarketingOptIn;
      const effectiveHint = trimmedPhone || (hasVerifiedPhone ? phoneMasked : externalPhoneHint?.trim() || '');
      if (enablingAny && !effectiveHint) {
        setStatusMsg({
          text: 'Please enter a valid mobile phone number (with country code, e.g. +919876543210) before opting in to SMS or WhatsApp alerts.',
          error: true,
        });
        return;
      }
    } else if (mode === 'merchant') {
      const enablingStoreAlerts = smsOrderAlertsEnabled || whatsappOrderAlertsEnabled;
      const effectiveStoreHint =
        trimmedStorePhone || (hasVerifiedStorePhone ? storePhoneMasked : externalPhoneHint?.trim() || '');
      if (enablingStoreAlerts && !effectiveStoreHint) {
        setStatusMsg({
          text: 'Please provide a valid store alert phone number (with country code) before enabling SMS or WhatsApp order alerts.',
          error: true,
        });
        return;
      }
    }

    setSaving(true);
    try {
      const payload =
        mode === 'merchant'
          ? {
              businessId,
              preferredPhone: trimmedStorePhone,
              smsOrderAlertsEnabled,
              whatsappOrderAlertsEnabled,
            }
          : {
              ...(trimmedPhone ? { phone: trimmedPhone } : {}),
              smsTransactionalEnabled,
              whatsappTransactionalEnabled,
              smsMarketingOptIn,
              whatsappMarketingOptIn,
              inAppMessageAlertsEnabled,
            };

      const res = await api.updateNotificationPreferences(payload);
      if (res?.success && res.data) {
        applyPreferencesPayload(res.data as NotificationPreferencesResponse);
        if (mode === 'customer') setPhoneInput('');
        setStatusMsg({
          text:
            mode === 'merchant'
              ? 'Store SMS & WhatsApp alert preferences updated cleanly.'
              : 'Notification preferences and messaging consent saved cleanly.',
        });
        if (showLogs) {
          const logRes = await api.getMessagingDeliveryLogs();
          if (logRes?.success && Array.isArray(logRes.data)) {
            setLogs(logRes.data.slice(0, 10));
          }
        }
      } else {
        setStatusMsg({
          text: res?.message || 'Failed to update notification preferences.',
          error: true,
        });
      }
    } catch (err: any) {
      setStatusMsg({
        text: err?.message || 'Failed to save messaging preferences.',
        error: true,
      });
    } finally {
      setSaving(false);
    }
  };

  const renderChannelAvailability = () => {
    if (!channelStatus) return null;
    const smsLive = channelStatus.smsConfigured && channelStatus.smsPlatformEnabled;
    const waLive = channelStatus.whatsappConfigured && channelStatus.whatsappPlatformEnabled;

    return (
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold ${
            smsLive
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
          }`}
        >
          <Smartphone className="w-3 h-3" />
          SMS: {smsLive ? 'Live Gateway Ready' : channelStatus.smsConfigured ? 'Paused by Platform' : 'Provider Not Configured (Preview Only)'}
        </span>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold ${
            waLive
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
          }`}
        >
          <MessageSquare className="w-3 h-3" />
          WhatsApp: {waLive ? 'Official Templates Ready' : channelStatus.whatsappConfigured ? 'Paused by Platform' : 'Provider Not Configured (Preview Only)'}
        </span>
      </div>
    );
  };

  if (mode === 'merchant' && !businessId) return null;

  return (
    <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-amber-500" />
            {mode === 'merchant'
              ? 'Store SMS & WhatsApp Order Alerts'
              : 'SMS & WhatsApp Notification Preferences'}
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            {mode === 'merchant'
              ? `Opt in explicitly to receive high-priority order and cancellation alerts for ${businessName || 'your store'}.`
              : 'Explicitly opt in or out of transactional order updates and optional promotional alerts via SMS and official WhatsApp templates.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleLoadDeliveryLogs()}
          className="px-3.5 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-[11px] font-bold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors shrink-0"
        >
          {showLogs ? 'Hide Delivery History' : 'Recent Delivery History'}
        </button>
      </div>

      {renderChannelAvailability()}

      {loading ? (
        <div className="py-6 flex items-center gap-2 text-xs text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
          Loading messaging preferences...
        </div>
      ) : (
        <div className="space-y-4">
          {statusMsg && (
            <div
              className={`p-3.5 rounded-2xl text-xs font-semibold flex items-start gap-2.5 ${
                statusMsg.error
                  ? 'bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300'
                  : 'bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {statusMsg.error ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {mode === 'customer' ? (
            <>
              <div className="rounded-2xl bg-neutral-50 dark:bg-neutral-950/60 border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-amber-500" />
                    Messaging Phone Number
                  </span>
                  <span
                    className={`text-[11px] font-bold ${
                      hasVerifiedPhone
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {hasVerifiedPhone ? `On file: ${phoneMasked}` : 'Valid E.164 phone needed to opt in'}
                  </span>
                </div>
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={e => setPhoneInput(e.target.value)}
                  placeholder={
                    hasVerifiedPhone
                      ? `Update phone number (currently ${phoneMasked})`
                      : 'Enter phone number with country code (e.g. +919876543210)'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-start justify-between gap-3 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer hover:border-amber-500/40 transition-colors">
                  <div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                      SMS Order & Payment Updates
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Order confirmation, Ready for Pickup, Out for Delivery, Delivered & payment receipts.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={smsTransactionalEnabled}
                    onChange={e => setSmsTransactionalEnabled(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer hover:border-amber-500/40 transition-colors">
                  <div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                      WhatsApp Order & Payment Updates
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Transactional alerts sent via pre-approved official WhatsApp Business templates only.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={whatsappTransactionalEnabled}
                    onChange={e => setWhatsappTransactionalEnabled(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 cursor-pointer hover:border-amber-500/40 transition-colors">
                  <div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                      SMS Promotional Offers (Optional)
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Separate optional opt-in for merchant offers; transactional alerts work independently.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={smsMarketingOptIn}
                    onChange={e => setSmsMarketingOptIn(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 cursor-pointer hover:border-amber-500/40 transition-colors">
                  <div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                      WhatsApp Promotional Offers (Optional)
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Opt in separately to store promotions via official WhatsApp Business API.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={whatsappMarketingOptIn}
                    onChange={e => setWhatsappMarketingOptIn(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
                  />
                </label>

                <label className="sm:col-span-2 flex items-start justify-between gap-3 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer hover:border-amber-500/40 transition-colors">
                  <div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                      Order Chat Bell Notifications (In-App)
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Show real-time bell alerts when a store sends you a message on an active order.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={inAppMessageAlertsEnabled}
                    onChange={e => setInAppMessageAlertsEnabled(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
                  />
                </label>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-neutral-50 dark:bg-neutral-950/60 border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-amber-500" />
                    Preferred Store Alert Phone
                  </span>
                  <span
                    className={`text-[11px] font-bold ${
                      hasVerifiedStorePhone
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {hasVerifiedStorePhone
                      ? `Active target: ${storePhoneMasked}`
                      : 'Add E.164 phone or set merchant account phone'}
                  </span>
                </div>
                <input
                  type="tel"
                  value={preferredPhone}
                  onChange={e => setPreferredPhone(e.target.value)}
                  placeholder="Optional dedicated alert number (e.g. +919876543210; defaults to owner/store phone)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-start justify-between gap-3 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer hover:border-amber-500/40 transition-colors">
                  <div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                      SMS New Order & Cancellation Alerts
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Instant SMS when a new order arrives, is cancelled, or has verified payment confirmation.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={smsOrderAlertsEnabled}
                    onChange={e => setSmsOrderAlertsEnabled(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-3 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer hover:border-amber-500/40 transition-colors">
                  <div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                      WhatsApp New Order & Cancellation Alerts
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Official WhatsApp Business notifications for incoming orders and cancellation requests.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={whatsappOrderAlertsEnabled}
                    onChange={e => setWhatsappOrderAlertsEnabled(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
                  />
                </label>
              </div>
            </>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="text-[11px] text-neutral-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              {optedOutAt && !(mode === 'customer' ? (smsTransactionalEnabled || whatsappTransactionalEnabled || smsMarketingOptIn || whatsappMarketingOptIn) : (smsOrderAlertsEnabled || whatsappOrderAlertsEnabled)) ? (
                <span>Opted out since {new Date(optedOutAt).toLocaleDateString()} — opt-in consent is required for outbound SMS/WhatsApp.</span>
              ) : consentRecordedAt ? (
                <span>Explicit messaging consent recorded on {new Date(consentRecordedAt).toLocaleString()}.</span>
              ) : (
                <span>Consent defaults to OFF. LocalHub never assumes messaging opt-in from your phone number.</span>
              )}
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-neutral-900 dark:bg-neutral-800 hover:bg-neutral-800 dark:hover:bg-neutral-700 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-50 shrink-0"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {saving ? 'Saving...' : 'Save Messaging Preferences'}
            </button>
          </div>
        </div>
      )}

      {showLogs && (
        <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2.5">
          <p className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
            Recent SMS & WhatsApp Delivery Attempts (Masked & Audited)
          </p>
          {loadingLogs ? (
            <p className="text-[11px] text-neutral-500">Loading delivery logs...</p>
          ) : logs.length === 0 ? (
            <p className="text-[11px] text-neutral-500">
              No outbound SMS or WhatsApp delivery attempts have been logged yet.
            </p>
          ) : (
            <div className="space-y-2">
              {logs.map(log => (
                <div
                  key={log._id}
                  className="p-3 rounded-2xl border border-neutral-100 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <div>
                    <span className="font-bold uppercase text-neutral-800 dark:text-neutral-200">
                      {log.channel}
                    </span>{' '}
                    · <span className="text-neutral-600 dark:text-neutral-400">{log.notificationType}</span>
                    {log.recipientPhoneMasked && (
                      <span className="text-neutral-500"> · {log.recipientPhoneMasked}</span>
                    )}
                    {log.errorMessage && (
                      <p className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">
                        {log.errorMessage}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold capitalize ${
                        DELIVERY_STATUS_BADGE[log.status] || DELIVERY_STATUS_BADGE.unconfigured_preview
                      }`}
                    >
                      {log.status.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[10px] text-neutral-400">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
