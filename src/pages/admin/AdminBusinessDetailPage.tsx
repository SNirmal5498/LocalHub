import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  BusinessDocumentMeta,
  SuperAdminBusinessDetailResponse,
  SuperAdminBusinessModerationAction,
} from '../../types/index.js';
import {
  ArrowLeft,
  Store,
  User,
  Mail,
  Phone,
  MapPin,
  FileText,
  Eye,
  Check,
  X,
  AlertTriangle,
  History,
  SearchCheck,
  ShieldAlert,
  FileBadge,
  RotateCcw,
  CheckCircle2,
  ExternalLink,
  ShoppingBag,
  Package,
} from 'lucide-react';
import { formatCurrency } from '../../utils/currency.js';

export const AdminBusinessDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [detail, setDetail] = useState<SuperAdminBusinessDetailResponse | null>(null);
  const [legacyBusiness, setLegacyBusiness] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ text: string; error: boolean } | null>(null);

  // Moderation form state
  const [reason, setReason] = useState('');
  const [pendingConfirmAction, setPendingConfirmAction] =
    useState<SuperAdminBusinessModerationAction | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Secure document preview modal
  const [previewDoc, setPreviewDoc] = useState<BusinessDocumentMeta | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);

  const loadDetail = async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    if (isSuperAdmin) {
      const res = await api.getSuperAdminBusinessDetail(id);
      if (res.success && res.data) {
        setDetail(res.data);
      } else {
        setError(res.message || 'Unable to load business application dossier.');
      }
    } else {
      const res = await api.getAdminBusinessDetail(id);
      if (res.success && res.data) {
        setLegacyBusiness(res.data);
      } else {
        setError(res.message || 'Unable to load merchant application details.');
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    loadDetail();
  }, [id, isSuperAdmin]);

  const activeBiz: any = isSuperAdmin ? detail?.business : legacyBusiness;

  const handleOpenDocument = async (doc: BusinessDocumentMeta) => {
    if (!activeBiz) return;
    setLoadingDoc(true);
    const res = await api.getBusinessDocument(activeBiz._id, doc._id);
    setLoadingDoc(false);
    if (res.success && res.data) {
      setPreviewDoc(res.data);
    } else {
      setActionMsg({ text: res.message || 'Could not retrieve verification document.', error: true });
    }
  };

  const executeModerationAction = async (action: SuperAdminBusinessModerationAction) => {
    if (!activeBiz) return;
    setActionMsg(null);
    const trimmed = reason.trim();

    if (['reject', 'suspend', 'request_changes', 'reinstate'].includes(action) && trimmed.length < 3) {
      setActionMsg({
        text: 'Please provide a clear reason or remarks (at least 3 characters) before confirming this action.',
        error: true,
      });
      return;
    }

    setUpdatingStatus(true);
    let res: any;
    if (isSuperAdmin) {
      if (action === 'approve') {
        res = await api.approveSuperAdminBusiness(activeBiz._id, { remarks: trimmed || undefined });
      } else if (action === 'reject') {
        res = await api.rejectSuperAdminBusiness(activeBiz._id, { reason: trimmed });
      } else if (action === 'suspend') {
        res = await api.suspendSuperAdminBusiness(activeBiz._id, { reason: trimmed });
      } else if (action === 'reinstate') {
        res = await api.reinstateSuperAdminBusiness(activeBiz._id, { reason: trimmed });
      } else {
        res = await api.updateSuperAdminBusinessReviewState(activeBiz._id, {
          action,
          reason: trimmed || undefined,
        });
      }
    } else {
      const targetStatus =
        action === 'approve' || action === 'reinstate'
          ? 'active'
          : action === 'request_changes'
            ? 'changes_requested'
            : action === 'reject'
              ? 'rejected'
              : action === 'mark_under_review'
                ? 'under_review'
                : action === 'reopen'
                  ? 'pending'
                  : 'suspended';
      res = await api.updateBusinessStatus(activeBiz._id, targetStatus, trimmed || undefined);
    }
    setUpdatingStatus(false);

    if (res.success && res.data) {
      const notifInfo = res.data.notification || res.notification;
      const emailDetail = notifInfo?.emailAttempted
        ? notifInfo.emailSent
          ? ' Email & in-app notifications sent.'
          : ' In-app notification saved (email skipped: provider not configured).'
        : '';
      setReason('');
      setPendingConfirmAction(null);
      setActionMsg({
        text: `${res.message || 'Status updated successfully.'}${emailDetail}`,
        error: false,
      });
      await loadDetail();
    } else {
      setActionMsg({ text: res.message || 'Failed to update status.', error: true });
    }
  };

  if (loading) {
    return (
      <div className="py-20 text-center">
        <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-neutral-500">Loading merchant application dossier...</p>
      </div>
    );
  }

  if (error || !activeBiz) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <AlertTriangle className="w-10 h-10 text-red-500 mx-auto" />
        <p className="text-sm font-bold text-neutral-900 dark:text-white">
          {error || 'Merchant application not found.'}
        </p>
        <Link
          to="/admin/businesses"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Applications
        </Link>
      </div>
    );
  }

  const ownerInfo = isSuperAdmin ? detail?.owner : activeBiz.ownerDetails;
  const completeness = detail?.business?.completeness;
  const currentStatus = String(activeBiz.status || 'pending');
  const canReviewQueue = ['pending', 'under_review', 'changes_requested'].includes(currentStatus);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            to="/admin/businesses"
            className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Business Applications
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <Store className="w-6 h-6 text-sky-500" />
              {activeBiz.name}
            </h1>
            {activeBiz.status === 'active' && (
              <Link
                to={`/store/${activeBiz.slug}`}
                target="_blank"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:text-sky-600"
              >
                Live Store <ExternalLink className="w-3 h-3" />
              </Link>
            )}
          </div>
          <p className="text-xs text-neutral-500">
            Category: {activeBiz.category} · Submitted{' '}
            {new Date(activeBiz.submittedAt || activeBiz.createdAt).toLocaleString()}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {detail?.business?.verificationStatus && (
            <span className="px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
              {detail.business.verificationStatus.replace('_', ' ')}
            </span>
          )}
          <span className="px-3.5 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-neutral-900 text-white dark:bg-white dark:text-neutral-950">
            Status: {activeBiz.status}
          </span>
        </div>
      </div>

      {actionMsg && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center gap-2 ${
            actionMsg.error
              ? 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'
              : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400'
          }`}
        >
          <span>{actionMsg.text}</span>
        </div>
      )}

      {completeness && (
        <div
          className={`rounded-2xl border p-4 space-y-2 ${
            completeness.complete
              ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900'
              : 'bg-amber-50/80 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
              {completeness.complete ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              )}
              Application Readiness Checklist ({completeness.passedCount}/{completeness.totalChecks} checks passed)
            </span>
            {!completeness.complete && (
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Missing: {completeness.missingFields.join(', ')}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
            {completeness.checks.map(chk => (
              <div
                key={chk.key}
                className={`flex items-center gap-1.5 ${
                  chk.passed
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-amber-700 dark:text-amber-300 font-semibold'
                }`}
              >
                {chk.passed ? <Check className="w-3 h-3 shrink-0" /> : <X className="w-3 h-3 shrink-0" />}
                <span>{chk.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Applicant, Business & Documents */}
        <div className="lg:col-span-2 space-y-6">
          {/* Metrics Strip */}
          {detail?.metrics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
                <span className="text-[11px] text-neutral-500 flex items-center gap-1">
                  <Package className="w-3.5 h-3.5 text-sky-500" /> Products
                </span>
                <p className="text-lg font-black text-neutral-900 dark:text-white mt-1">
                  {detail.metrics.totalProducts}
                </p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
                <span className="text-[11px] text-neutral-500 flex items-center gap-1">
                  <ShoppingBag className="w-3.5 h-3.5 text-amber-500" /> Total Orders
                </span>
                <p className="text-lg font-black text-neutral-900 dark:text-white mt-1">
                  {detail.metrics.totalOrders}
                </p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
                <span className="text-[11px] text-neutral-500 block">Completed</span>
                <p className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-1">
                  {detail.metrics.completedOrders}
                </p>
              </div>
              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
                <span className="text-[11px] text-neutral-500 block">Paid Revenue</span>
                <p className="text-lg font-black text-neutral-900 dark:text-white mt-1">
                  {formatCurrency(detail.metrics.grossRevenue)}
                </p>
              </div>
            </div>
          )}

          {/* Applicant & Merchant Account */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
                <User className="w-4 h-4 text-sky-500" /> Merchant Owner & Applicant Account
              </h2>
              {isSuperAdmin && ownerInfo?._id && (
                <Link
                  to={`/admin/merchants?q=${encodeURIComponent(ownerInfo.email || ownerInfo.name || '')}`}
                  className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Inspect Merchant Account →
                </Link>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-neutral-400 block text-[11px]">Owner / Applicant Name</span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {activeBiz.applicantDetails?.fullName || ownerInfo?.name || '—'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Account Email</span>
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  {ownerInfo?.email || activeBiz.applicantDetails?.email || '—'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Phone & Account Status</span>
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  {ownerInfo?.phone || activeBiz.applicantDetails?.phone || '—'} ·{' '}
                  <span className="capitalize">
                    {ownerInfo?.role || 'customer'} ({ownerInfo?.status || 'active'})
                  </span>
                </span>
              </div>
            </div>

            {detail?.otherBusinessesByOwner && detail.otherBusinessesByOwner.length > 0 && (
              <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                  Other Businesses Owned by Same Merchant ({detail.otherBusinessesByOwner.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {detail.otherBusinessesByOwner.map(sb => (
                    <Link
                      key={sb._id}
                      to={`/admin/businesses/${sb._id}`}
                      className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs flex items-center gap-2 hover:border-sky-400"
                    >
                      <span className="font-semibold text-neutral-900 dark:text-white">{sb.name}</span>
                      <span className="text-[10px] uppercase font-bold text-neutral-500">
                        {sb.status}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Business & Registration Details */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <Store className="w-4 h-4 text-amber-500" /> Business & Registration Details
            </h2>
            {activeBiz.description && (
              <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                {activeBiz.description}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-neutral-400 shrink-0 mt-0.5" />
                <div>
                  <span className="text-neutral-400 block text-[11px]">Business Address</span>
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    {activeBiz.address}, {activeBiz.city}, {activeBiz.state} {activeBiz.postalCode},{' '}
                    {activeBiz.country || 'India'}
                  </span>
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
                  <Phone className="w-3.5 h-3.5 text-neutral-400" /> {activeBiz.phone || '—'}
                </div>
                <div className="flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
                  <Mail className="w-3.5 h-3.5 text-neutral-400" /> {activeBiz.email || '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-xs">
              <div>
                <span className="text-neutral-400 block text-[11px]">License / Reg. Type</span>
                <span className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1">
                  <FileBadge className="w-3.5 h-3.5 text-sky-500" />
                  {activeBiz.registrationDetails?.licenseType || 'Not provided'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Registration Number</span>
                <span className="font-mono text-neutral-800 dark:text-neutral-200">
                  {activeBiz.registrationDetails?.registrationNumber || '—'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Tax / GST ID</span>
                <span className="font-mono text-neutral-800 dark:text-neutral-200">
                  {activeBiz.registrationDetails?.taxId || '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Supporting Documents */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-500" /> Supporting Documents (Private Storage)
            </h2>
            {!activeBiz.documents || activeBiz.documents.length === 0 ? (
              <p className="text-xs text-neutral-500">
                No verification documents were attached to this application.
              </p>
            ) : (
              <div className="space-y-2.5">
                {activeBiz.documents.map((doc: BusinessDocumentMeta) => (
                  <div
                    key={doc._id}
                    className="p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-neutral-900 dark:text-white">
                        {doc.title || doc.fileName}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        {doc.documentType} · {doc.mimeType} · {(doc.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingDoc}
                      onClick={() => handleOpenDocument(doc)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-semibold hover:bg-sky-100"
                    >
                      <Eye className="w-3.5 h-3.5" /> Inspect
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Moderation Decision & Audit History */}
        <div className="space-y-6">
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-sky-500" /> SuperAdmin Moderation
            </h2>

            {activeBiz.statusReason && (
              <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-xs">
                <span className="text-[10px] font-bold uppercase text-neutral-400 block mb-0.5">
                  Current Status Note
                </span>
                <p className="text-neutral-800 dark:text-neutral-200">{activeBiz.statusReason}</p>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Moderation Reason / Remarks (Required for Reject, Suspend, Changes, Reinstate)
              </label>
              <textarea
                rows={4}
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="Enter remarks (optional for approval) or required reason (min 3 chars for reject/suspend/reinstate)..."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>

            {pendingConfirmAction ? (
              <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 space-y-2.5">
                <p className="text-xs font-semibold text-red-800 dark:text-red-300">
                  Confirm action: <span className="uppercase">{pendingConfirmAction.replace(/_/g, ' ')}</span>?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => executeModerationAction(pendingConfirmAction)}
                    className="flex-1 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {updatingStatus ? 'Applying...' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => setPendingConfirmAction(null)}
                    className="px-3 py-2 rounded-xl bg-neutral-200 dark:bg-neutral-800 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {canReviewQueue && (
                  <>
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => executeModerationAction('approve')}
                      className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" /> Approve & Activate Store
                    </button>

                    {currentStatus !== 'under_review' && (
                      <button
                        type="button"
                        disabled={updatingStatus}
                        onClick={() => executeModerationAction('mark_under_review')}
                        className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <SearchCheck className="w-3.5 h-3.5" /> Mark Under Review
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => executeModerationAction('request_changes')}
                      className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" /> Request Changes
                    </button>

                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => setPendingConfirmAction('reject')}
                      className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" /> Reject Application
                    </button>
                  </>
                )}

                {currentStatus === 'active' && (
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => setPendingConfirmAction('suspend')}
                    className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" /> Suspend Storefront
                  </button>
                )}

                {currentStatus === 'suspended' && (
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => executeModerationAction('reinstate')}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reinstate Storefront
                  </button>
                )}

                {currentStatus === 'rejected' && (
                  <div className="space-y-2">
                    <p className="text-[11px] text-neutral-500 leading-relaxed">
                      Rejected applications cannot be approved directly. Reopen for review or allow the merchant to revise and resubmit.
                    </p>
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => executeModerationAction('reopen')}
                      className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reopen Application for Review
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-sky-500" /> Moderation Audit Trail
            </h2>
            {!activeBiz.statusAudit || activeBiz.statusAudit.length === 0 ? (
              <p className="text-xs text-neutral-500">No review history recorded yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {activeBiz.statusAudit.map((entry: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-800 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold uppercase text-[10px] text-neutral-900 dark:text-white">
                        {entry.status}
                      </span>
                      <span className="text-[10px] text-neutral-400">
                        {new Date(entry.changedAt).toLocaleString()}
                      </span>
                    </div>
                    {entry.reason && (
                      <p className="text-neutral-600 dark:text-neutral-300">{entry.reason}</p>
                    )}
                    <p className="text-[10px] text-neutral-400">By {entry.changedBy}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Secure Document Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                  {previewDoc.title || previewDoc.fileName}
                </h3>
                <p className="text-[11px] text-neutral-500">
                  {previewDoc.fileName} ({previewDoc.mimeType})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="max-h-[65vh] overflow-auto rounded-xl bg-neutral-100 dark:bg-neutral-800 p-3 flex items-center justify-center">
              {previewDoc.mimeType.startsWith('image/') && previewDoc.dataUrl ? (
                <img
                  src={previewDoc.dataUrl}
                  alt={previewDoc.fileName}
                  className="max-w-full max-h-[58vh] rounded-lg"
                />
              ) : previewDoc.mimeType === 'application/pdf' && previewDoc.dataUrl ? (
                <iframe
                  src={previewDoc.dataUrl}
                  title={previewDoc.fileName}
                  className="w-full h-[55vh] rounded-lg"
                />
              ) : (
                <p className="text-xs text-neutral-500">Preview unavailable for this file.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
