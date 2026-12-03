import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../services/api.js';
import { Business, BusinessDocumentMeta } from '../../types/index.js';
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
} from 'lucide-react';

export const AdminBusinessDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();

  const [business, setBusiness] = useState<Business | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ text: string; error: boolean } | null>(null);

  // Moderation form state
  const [reason, setReason] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Secure document preview modal
  const [previewDoc, setPreviewDoc] = useState<BusinessDocumentMeta | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);

  const loadDetail = async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    const res = await api.getAdminBusinessDetail(id);
    if (res.success && res.data) {
      setBusiness(res.data);
    } else {
      setError(res.message || 'Unable to load merchant application details.');
    }
    setLoading(false);
  };

  useEffect(() => {
    loadDetail();
  }, [id]);

  const handleOpenDocument = async (doc: BusinessDocumentMeta) => {
    if (!business) return;
    setLoadingDoc(true);
    const res = await api.getBusinessDocument(business._id, doc._id);
    setLoadingDoc(false);
    if (res.success && res.data) {
      setPreviewDoc(res.data);
    } else {
      setActionMsg({ text: res.message || 'Could not retrieve verification document.', error: true });
    }
  };

  const handleStatusUpdate = async (
    targetStatus: 'under_review' | 'active' | 'changes_requested' | 'rejected' | 'suspended'
  ) => {
    if (!business) return;
    setActionMsg(null);

    if (
      ['changes_requested', 'rejected', 'suspended'].includes(targetStatus) &&
      reason.trim().length < 3
    ) {
      setActionMsg({
        text: 'Please provide clear feedback or a reason (at least 3 characters).',
        error: true,
      });
      return;
    }

    setUpdatingStatus(true);
    const res = await api.updateBusinessStatus(business._id, targetStatus, reason.trim());
    setUpdatingStatus(false);

    if (res.success && res.data) {
      setReason('');
      setActionMsg({ text: `Application status updated to "${targetStatus}".`, error: false });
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

  if (error || !business) {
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

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            to="/admin/businesses"
            className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Businesses & Applications
          </Link>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Store className="w-6 h-6 text-sky-500" />
            {business.name}
          </h1>
          <p className="text-xs text-neutral-500">
            Category: {business.category} · Submitted{' '}
            {new Date(business.submittedAt || business.createdAt).toLocaleString()}
          </p>
        </div>

        <span className="px-3.5 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-neutral-900 text-white dark:bg-white dark:text-neutral-950">
          Status: {business.status}
        </span>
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Applicant & Business Information */}
        <div className="lg:col-span-2 space-y-6">
          {/* Applicant Details */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <User className="w-4 h-4 text-sky-500" /> Applicant Account & Contact
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-neutral-400 block text-[11px]">Applicant Name</span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {business.applicantDetails?.fullName || business.ownerDetails?.name || '—'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Email Address</span>
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  {business.applicantDetails?.email || business.ownerDetails?.email || '—'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Phone & Role</span>
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  {business.applicantDetails?.phone || business.ownerDetails?.phone || '—'} ({business.ownerDetails?.role || 'customer'})
                </span>
              </div>
            </div>
          </div>

          {/* Business Details */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <Store className="w-4 h-4 text-amber-500" /> Business & Registration Details
            </h2>
            {business.description && (
              <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                {business.description}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-neutral-400 shrink-0 mt-0.5" />
                <div>
                  <span className="text-neutral-400 block text-[11px]">Business Address</span>
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    {business.address}, {business.city}, {business.state} {business.postalCode},{' '}
                    {business.country || 'India'}
                  </span>
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
                  <Phone className="w-3.5 h-3.5 text-neutral-400" /> {business.phone}
                </div>
                <div className="flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
                  <Mail className="w-3.5 h-3.5 text-neutral-400" /> {business.email}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-xs">
              <div>
                <span className="text-neutral-400 block text-[11px]">License / Reg. Type</span>
                <span className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1">
                  <FileBadge className="w-3.5 h-3.5 text-sky-500" />
                  {business.registrationDetails?.licenseType || 'Not provided'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Registration Number</span>
                <span className="font-mono text-neutral-800 dark:text-neutral-200">
                  {business.registrationDetails?.registrationNumber || '—'}
                </span>
              </div>
              <div>
                <span className="text-neutral-400 block text-[11px]">Tax / GST ID</span>
                <span className="font-mono text-neutral-800 dark:text-neutral-200">
                  {business.registrationDetails?.taxId || '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Supporting Documents */}
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-500" /> Supporting Documents (Private Storage)
            </h2>
            {!business.documents || business.documents.length === 0 ? (
              <p className="text-xs text-neutral-500">No verification documents were attached to this application.</p>
            ) : (
              <div className="space-y-2.5">
                {business.documents.map(doc => (
                  <div
                    key={doc._id}
                    className="p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-neutral-900 dark:text-white">{doc.title || doc.fileName}</p>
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

        {/* Right: Verification Actions & History */}
        <div className="space-y-6">
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-sky-500" /> Verification Decision
            </h2>

            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Reviewer Notes / Feedback (required for Request Changes, Reject, Suspend)
              </label>
              <textarea
                rows={4}
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="Provide feedback on documents, address, or rejection details..."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>

            <div className="space-y-2">
              {business.status !== 'under_review' && business.status !== 'active' && (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => handleStatusUpdate('under_review')}
                  className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <SearchCheck className="w-3.5 h-3.5" /> Mark Under Review
                </button>
              )}

              {business.status !== 'active' && (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => handleStatusUpdate('active')}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" /> Approve & Activate Store
                </button>
              )}

              {business.status !== 'active' && (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => handleStatusUpdate('changes_requested')}
                  className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <AlertTriangle className="w-3.5 h-3.5" /> Request Changes
                </button>
              )}

              {business.status !== 'rejected' && business.status !== 'active' && (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => handleStatusUpdate('rejected')}
                  className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <X className="w-3.5 h-3.5" /> Reject Application
                </button>
              )}

              {business.status === 'active' && (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => handleStatusUpdate('suspended')}
                  className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <X className="w-3.5 h-3.5" /> Suspend Storefront
                </button>
              )}
            </div>
          </div>

          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3 shadow-xs">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-sky-500" /> Verification Audit Trail
            </h2>
            {(!business.statusAudit || business.statusAudit.length === 0) ? (
              <p className="text-xs text-neutral-500">No review history recorded yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {business.statusAudit.map((entry, idx) => (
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
                    {entry.reason && <p className="text-neutral-600 dark:text-neutral-300">{entry.reason}</p>}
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
              <button onClick={() => setPreviewDoc(null)} className="text-neutral-400 hover:text-neutral-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="max-h-[65vh] overflow-auto rounded-xl bg-neutral-100 dark:bg-neutral-800 p-3 flex items-center justify-center">
              {previewDoc.mimeType.startsWith('image/') && previewDoc.dataUrl ? (
                <img src={previewDoc.dataUrl} alt={previewDoc.fileName} className="max-w-full max-h-[58vh] rounded-lg" />
              ) : previewDoc.mimeType === 'application/pdf' && previewDoc.dataUrl ? (
                <iframe src={previewDoc.dataUrl} title={previewDoc.fileName} className="w-full h-[55vh] rounded-lg" />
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

