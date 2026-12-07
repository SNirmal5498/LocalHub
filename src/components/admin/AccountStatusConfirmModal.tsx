import React, { useState, useEffect } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import { AccountStatus } from '../../types/index.js';

interface AccountStatusConfirmModalProps {
  isOpen: boolean;
  targetName: string;
  targetEmail: string;
  targetRole: string;
  currentStatus: AccountStatus;
  targetStatus: AccountStatus;
  isSelf?: boolean;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

const STATUS_LABELS: Record<AccountStatus, { title: string; verb: string; tone: string }> = {
  active: {
    title: 'Activate Account',
    verb: 'Activate Account',
    tone: 'bg-emerald-600 hover:bg-emerald-700 text-white',
  },
  disabled: {
    title: 'Deactivate Account',
    verb: 'Confirm Deactivation',
    tone: 'bg-neutral-800 hover:bg-neutral-900 dark:bg-neutral-200 dark:text-neutral-950 text-white',
  },
  suspended: {
    title: 'Suspend Account',
    verb: 'Confirm Suspension',
    tone: 'bg-rose-600 hover:bg-rose-700 text-white',
  },
};

export const AccountStatusConfirmModal: React.FC<AccountStatusConfirmModalProps> = ({
  isOpen,
  targetName,
  targetEmail,
  targetRole,
  currentStatus,
  targetStatus,
  isSelf = false,
  loading = false,
  error = null,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (isOpen) {
      setReason('');
    }
  }, [isOpen, targetStatus, targetEmail]);

  if (!isOpen) return null;

  const meta = STATUS_LABELS[targetStatus];
  const isPrivilegedTarget = targetRole === 'admin' || targetRole === 'superadmin';
  const requiresReason = targetStatus !== 'active' && isPrivilegedTarget;
  const reasonInvalid = requiresReason && reason.trim().length < 3;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
        <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
          <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
            {targetStatus === 'active' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-500" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-500" />
            )}
            <span>{meta.title}</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-600"
            aria-label="Close confirmation dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/70 border border-neutral-100 dark:border-neutral-800 space-y-1 text-xs">
          <p className="font-bold text-neutral-900 dark:text-white">{targetName}</p>
          <p className="text-neutral-500">{targetEmail}</p>
          <div className="flex items-center gap-2 pt-1 text-[11px]">
            <span className="px-2 py-0.5 rounded bg-neutral-200 dark:bg-neutral-700 font-semibold uppercase">
              {targetRole}
            </span>
            <span className="text-neutral-400">
              {currentStatus} → <strong>{targetStatus === 'disabled' ? 'inactive (disabled)' : targetStatus}</strong>
            </span>
          </div>
        </div>

        {isSelf && targetStatus !== 'active' && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Safeguard: You cannot suspend or deactivate your own signed-in SuperAdmin account.</span>
          </div>
        )}

        {targetStatus !== 'active' ? (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs leading-relaxed">
            Existing access tokens and active refresh sessions for this account will be revoked immediately. Preserved store ownership and order history remain intact.
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-xs leading-relaxed">
            Reactivating allows fresh sign-in. Previously revoked session tokens from before deactivation remain permanently invalidated.
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
            Audit Note / Reason {requiresReason && <span className="text-rose-500">*</span>}
          </label>
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              requiresReason
                ? 'Required for privileged accounts (minimum 3 characters)...'
                : 'Optional note recorded in SuperAdmin audit log...'
            }
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading || (isSelf && targetStatus !== 'active') || reasonInvalid}
            onClick={() => onConfirm(reason.trim())}
            className={`px-4 py-2 rounded-xl text-xs font-bold shadow-xs transition-colors disabled:opacity-50 ${meta.tone}`}
          >
            {loading ? 'Updating...' : meta.verb}
          </button>
        </div>
      </div>
    </div>
  );
};
