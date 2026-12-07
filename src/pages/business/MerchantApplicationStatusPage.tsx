import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { Business } from '../../types/index.js';
import {
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileText,
  Store,
  History,
  Pencil,
  ShieldAlert,
  SearchCheck,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';

const STATUS_META: Record<
  string,
  { label: string; classes: string; description: string }
> = {
  draft: {
    label: 'Draft',
    classes: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
    description: 'Saved as a draft. Complete your business details and submit when ready for verification.',
  },
  pending: {
    label: 'Pending Verification',
    classes: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    description: 'Your application has been submitted and is queued for administrator review.',
  },
  under_review: {
    label: 'Under Review',
    classes: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
    description: 'An administrator is actively reviewing your business profile and supporting documents.',
  },
  changes_requested: {
    label: 'Requires Changes',
    classes: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
    description: 'Please review the administrator feedback below, update your details, and resubmit.',
  },
  active: {
    label: 'Approved',
    classes: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
    description: 'Your merchant application has been approved and your storefront is active on LocalHub.',
  },
  rejected: {
    label: 'Rejected',
    classes: 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300',
    description: 'Your application was declined by an administrator. Review the feedback below.',
  },
  suspended: {
    label: 'Suspended',
    classes: 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300',
    description: 'This storefront is currently suspended. Contact support for resolution.',
  },
};

export const MerchantApplicationStatusPage: React.FC = () => {
  const { updateUser } = useAuth();
  const navigate = useNavigate();

  const [applications, setApplications] = useState<Business[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadApplications = async () => {
    setLoading(true);
    setError(null);
    const [appsRes, meRes] = await Promise.all([api.getMyApplications(), api.getMe()]);
    if (meRes.success && meRes.data) {
      updateUser(meRes.data);
    }
    if (appsRes.success && Array.isArray(appsRes.data)) {
      setApplications(appsRes.data);
    } else {
      setError(appsRes.message || 'Unable to load merchant applications.');
    }
    setLoading(false);
  };

  useEffect(() => {
    loadApplications();
  }, []);

  if (loading) {
    return (
      <div className="py-20 text-center">
        <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-neutral-500">Checking merchant onboarding status...</p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
            Merchant Application Status
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500">
            Track onboarding verification progress, administrator feedback, and store activation
          </p>
        </div>

        <button
          type="button"
          onClick={loadApplications}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold text-xs hover:bg-neutral-200 dark:hover:bg-neutral-700 shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh Status
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs">
          {error}
        </div>
      )}

      {applications.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-10 text-center space-y-4 shadow-xs">
          <Store className="w-10 h-10 text-amber-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-lg font-black text-neutral-900 dark:text-white">
              Become a LocalHub Merchant
            </h2>
            <p className="text-xs text-neutral-500 max-w-md mx-auto">
              You have not submitted a merchant application yet. Apply to launch your local digital storefront and reach neighbourhood buyers.
            </p>
          </div>
          <Link
            to="/merchant/apply"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs"
          >
            Start Merchant Application <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          {applications.map(app => {
            const meta = STATUS_META[app.status] || STATUS_META.pending;
            const canEditResubmit =
              app.status === 'draft' || app.status === 'changes_requested' || app.status === 'rejected';

            return (
              <div
                key={app._id}
                className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-7 space-y-5 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 ${meta.classes}`}>
                        {app.status === 'active' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {app.status === 'pending' && <Clock className="w-3.5 h-3.5" />}
                        {app.status === 'under_review' && <SearchCheck className="w-3.5 h-3.5" />}
                        {app.status === 'changes_requested' && <AlertTriangle className="w-3.5 h-3.5" />}
                        {(app.status === 'rejected' || app.status === 'suspended') && <XCircle className="w-3.5 h-3.5" />}
                        {meta.label}
                      </span>
                      <span className="text-[11px] text-neutral-400">
                        {app.category}
                      </span>
                    </div>
                    <h2 className="text-xl font-black text-neutral-900 dark:text-white">
                      {app.name}
                    </h2>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400">
                      {meta.description}
                    </p>
                  </div>

                  {app.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => navigate('/business/dashboard')}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-xs shrink-0"
                    >
                      <Store className="w-3.5 h-3.5" /> Open Merchant Portal
                    </button>
                  )}

                  {canEditResubmit && (
                    <Link
                      to={`/merchant/apply?edit=${app._id}`}
                      className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center gap-1.5 shadow-xs shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      {app.status === 'draft'
                        ? 'Continue Draft'
                        : app.status === 'rejected'
                          ? 'Revise & Resubmit'
                          : 'Update & Resubmit'}
                    </Link>
                  )}
                </div>

                {app.statusReason && (
                  <div className="p-4 rounded-2xl bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-800 space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" /> Administrator Feedback
                    </p>
                    <p className="text-xs text-neutral-800 dark:text-neutral-200">
                      {app.statusReason}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <div>
                    <span className="text-neutral-400 block text-[11px]">Applicant</span>
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      {app.applicantDetails?.fullName || 'Account Holder'} ({app.applicantDetails?.email || app.email})
                    </span>
                  </div>
                  <div>
                    <span className="text-neutral-400 block text-[11px]">Store Address</span>
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      {app.address}, {app.city}{app.state ? `, ${app.state}` : ''} {app.postalCode}
                    </span>
                  </div>
                </div>

                {app.documents && app.documents.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                      Submitted Supporting Documents ({app.documents.length})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {app.documents.map(doc => (
                        <span
                          key={doc._id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs text-neutral-700 dark:text-neutral-300"
                        >
                          <FileText className="w-3.5 h-3.5 text-amber-500" />
                          <span>{doc.title || doc.fileName}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {app.statusAudit && app.statusAudit.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5" /> Application History
                    </p>
                    <div className="space-y-1.5">
                      {app.statusAudit.slice(-5).map((entry, idx) => (
                        <div key={idx} className="flex items-center justify-between text-[11px] text-neutral-500">
                          <span>
                            <strong className="uppercase text-neutral-800 dark:text-neutral-200">{entry.status}</strong>
                            {entry.reason ? ` — ${entry.reason}` : ''}
                          </span>
                          <span>{new Date(entry.changedAt).toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

