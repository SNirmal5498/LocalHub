import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, FileCheck2, AlertCircle, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { api } from '../../services/api.js';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from '../../config/legalPolicies.js';

interface PolicyConsentBannerProps {
  compact?: boolean;
}

/**
 * Displays current policy acceptance status for logged-in users without ever
 * auto-marking prior accounts as having consented.
 */
export const PolicyConsentBanner: React.FC<PolicyConsentBannerProps> = ({ compact = false }) => {
  const { user, updateUser } = useAuth();
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justAccepted, setJustAccepted] = useState(false);

  if (!user) return null;

  const hasCurrentConsent = Boolean(
    user.legalConsent?.termsAccepted &&
      user.legalConsent?.privacyAccepted &&
      user.legalConsent?.termsVersion === CURRENT_TERMS_VERSION &&
      user.legalConsent?.privacyVersion === CURRENT_PRIVACY_VERSION
  );

  const handleConfirm = async () => {
    if (!checked || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.acceptPolicies({
        acceptedTerms: true,
        acceptedPrivacy: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });
      setSubmitting(false);
      if (res.success && res.data) {
        updateUser(res.data);
        setJustAccepted(true);
      } else {
        setError(res.message || 'Unable to save consent confirmation.');
      }
    } catch (err: any) {
      setSubmitting(false);
      setError(err?.message || 'Network error saving policy consent.');
    }
  };

  if (hasCurrentConsent) {
    const acceptedDate = user.legalConsent?.acceptedAt
      ? new Date(user.legalConsent.acceptedAt).toLocaleDateString()
      : 'Recorded';
    return (
      <div
        className={`rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/20 ${
          compact ? 'p-4' : 'p-5'
        } flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs`}
      >
        <div className="flex items-start gap-2.5 text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
          <div>
            <p className="font-bold">
              {justAccepted
                ? 'Policy acceptance recorded'
                : 'Current Privacy Policy & Terms accepted'}
            </p>
            <p className="text-[11px] text-emerald-700/90 dark:text-emerald-400/90">
              Version {CURRENT_TERMS_VERSION} · Accepted on {acceptedDate}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <Link to="/privacy" className="text-amber-700 dark:text-amber-400 hover:underline">
            Privacy Policy
          </Link>
          <Link to="/terms" className="text-amber-700 dark:text-amber-400 hover:underline">
            Terms & Conditions
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 ${
        compact ? 'p-4' : 'p-5'
      } space-y-3 text-xs`}
    >
      <div className="flex items-start gap-2.5">
        <FileCheck2 className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div className="space-y-1">
          <p className="font-bold text-neutral-900 dark:text-white">
            Review Required: Privacy Policy & Terms & Conditions ({CURRENT_TERMS_VERSION})
          </p>
          <p className="text-[11px] text-neutral-600 dark:text-neutral-300 leading-relaxed">
            Your account does not yet have a recorded acceptance for the current policy version.
            Please review the{' '}
            <Link to="/privacy" className="font-bold text-amber-700 dark:text-amber-400 underline">
              Privacy Policy
            </Link>{' '}
            and{' '}
            <Link to="/terms" className="font-bold text-amber-700 dark:text-amber-400 underline">
              Terms & Conditions
            </Link>{' '}
            below before confirming.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-[11px] flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <label className="flex items-start gap-2 cursor-pointer text-[11px] text-neutral-700 dark:text-neutral-300">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-amber-500 focus:ring-amber-500"
          />
          <span>
            I have read and accept the current Privacy Policy and Terms & Conditions.
          </span>
        </label>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={!checked || submitting}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs disabled:opacity-50 shrink-0 cursor-pointer"
        >
          {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>Confirm Acceptance</span>
        </button>
      </div>
    </div>
  );
};
