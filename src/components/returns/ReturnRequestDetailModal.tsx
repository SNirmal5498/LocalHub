import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  MessageSquare,
  PackageCheck,
  Paperclip,
  Send,
  ShieldAlert,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { ReturnRequest } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  PendingReturnUpload,
  readReturnEvidenceFiles,
  RESOLUTION_OUTCOME_LABELS,
  RETURN_PRIORITY_STYLES,
  RETURN_STATUS_STYLES,
} from './returnStatusConfig.js';

interface ReturnRequestDetailModalProps {
  request: ReturnRequest;
  viewerRole: 'customer' | 'merchant';
  onClose: () => void;
  onUpdated: (updated: ReturnRequest) => void;
}

export const ReturnRequestDetailModal: React.FC<ReturnRequestDetailModalProps> = ({
  request,
  viewerRole,
  onClose,
  onUpdated,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Reply / Info response form
  const [messageBody, setMessageBody] = useState('');
  const [pendingFiles, setPendingFiles] = useState<PendingReturnUpload[]>([]);

  // Customer In-transit & Dispute subforms
  const [trackingNote, setTrackingNote] = useState('');
  const [showDisputeBox, setShowDisputeBox] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');

  // Merchant review subforms
  const [merchantMode, setMerchantMode] = useState<
    'none' | 'approve' | 'reject' | 'request_info' | 'confirm_received'
  >('none');
  const [merchantInput, setMerchantInput] = useState('');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const res = await readReturnEvidenceFiles(e.target.files, pendingFiles.length);
    if (res.errors.length > 0) setError(res.errors.join(' '));
    if (res.files.length > 0) {
      setPendingFiles((prev) => [...prev, ...res.files].slice(0, 5));
    }
    e.target.value = '';
  };

  const handleOpenAttachment = async (attachmentId: string, fileName: string) => {
    const res = await api.openReturnAttachment(request._id, attachmentId, fileName, false);
    if (!res.success) {
      setError(res.message || 'Unable to open attachment.');
    }
  };

  const runCustomerAction = async (
    action: 'respond_info' | 'mark_in_transit' | 'open_dispute' | 'add_message' | 'close',
    extra: Record<string, any> = {}
  ) => {
    setSubmitting(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await api.submitReturnCustomerAction(request._id, {
        action,
        attachments: pendingFiles.map((f) => ({
          fileName: f.fileName,
          mimeType: f.mimeType,
          dataUrl: f.dataUrl,
        })),
        ...extra,
      });
      if (res.success && res.data) {
        onUpdated(res.data);
        setMessageBody('');
        setTrackingNote('');
        setDisputeReason('');
        setPendingFiles([]);
        setShowDisputeBox(false);
        setSuccessMsg('Return request updated.');
      } else {
        setError(res.message || 'Action failed.');
      }
    } catch (err: any) {
      setError(err?.message || 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const runMerchantAction = async (
    action:
      | 'start_review'
      | 'request_info'
      | 'approve'
      | 'reject'
      | 'confirm_received'
      | 'add_message',
    extra: Record<string, any> = {}
  ) => {
    setSubmitting(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await api.submitReturnMerchantReview(request._id, {
        action,
        attachments: pendingFiles.map((f) => ({
          fileName: f.fileName,
          mimeType: f.mimeType,
          dataUrl: f.dataUrl,
        })),
        ...extra,
      });
      if (res.success && res.data) {
        onUpdated(res.data);
        setMessageBody('');
        setMerchantInput('');
        setPendingFiles([]);
        setMerchantMode('none');
        setSuccessMsg('Merchant review recorded.');
      } else {
        setError(res.message || 'Action failed.');
      }
    } catch (err: any) {
      setError(err?.message || 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const orderLink =
    viewerRole === 'customer'
      ? `/customer/orders/${request.order}`
      : `/business/orders?orderId=${encodeURIComponent(request.order)}`;

  const isFinalized = ['Closed', 'Refunded'].includes(request.status);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 px-6 py-4 bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xs border-b border-neutral-200 dark:border-neutral-800">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200">
                {request.requestRef}
              </span>
              <span
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
                  RETURN_STATUS_STYLES[request.status] || RETURN_STATUS_STYLES.Requested
                }`}
              >
                {request.status}
              </span>
              <span
                className={`text-[11px] font-semibold uppercase px-2 py-0.5 rounded-full ${
                  RETURN_PRIORITY_STYLES[request.priority || 'medium']
                }`}
              >
                {request.priority}
              </span>
              {request.disputeRaised && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-700 dark:text-orange-300">
                  <ShieldAlert className="w-3 h-3" /> Disputed
                  {request.linkedDisputeNumber ? ` (${request.linkedDisputeNumber})` : ''}
                </span>
              )}
            </div>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Order{' '}
              <Link
                to={orderLink}
                className="font-semibold text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1"
              >
                #{request.orderNumber} <ExternalLink className="w-3 h-3" />
              </Link>{' '}
              • Store: <span className="font-medium text-neutral-900 dark:text-white">{request.businessName}</span> • Reason:{' '}
              <span className="font-medium text-neutral-900 dark:text-white">{request.reason}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Customer Info Requested Alert */}
          {request.status === 'Awaiting Customer Information' && request.infoRequestMessage && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1">
              <p className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wide">
                Information Requested ({request.infoRequestedByRole === 'superadmin' ? 'Platform Admin' : 'Merchant'})
              </p>
              <p className="text-sm text-neutral-800 dark:text-neutral-200">{request.infoRequestMessage}</p>
            </div>
          )}

          {/* Rejection / Resolution Summary */}
          {request.status === 'Rejected' && request.rejectionReason && (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1">
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300 uppercase">
                Rejection Reason ({request.rejectedByRole || 'reviewer'})
              </p>
              <p className="text-sm text-neutral-800 dark:text-neutral-200">{request.rejectionReason}</p>
            </div>
          )}

          {request.resolutionOutcome !== 'none' && request.resolutionReason && (
            <div className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/30 space-y-1">
              <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase">
                Resolution: {RESOLUTION_OUTCOME_LABELS[request.resolutionOutcome]}
              </p>
              <p className="text-sm text-neutral-800 dark:text-neutral-200">{request.resolutionReason}</p>
            </div>
          )}

          {/* Financial & Refund Progress Card */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-800">
              <p className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">
                Eligible Return Value
              </p>
              <p className="text-lg font-bold text-neutral-900 dark:text-white mt-0.5">
                {formatCurrency(request.eligibleRefundAmount)}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-800">
              <p className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">
                Approved Refund Ceiling
              </p>
              <p className="text-lg font-bold text-neutral-900 dark:text-white mt-0.5">
                {request.approvedRefundAmount !== null && request.approvedRefundAmount !== undefined
                  ? formatCurrency(request.approvedRefundAmount)
                  : 'Pending review'}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-800">
              <p className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">
                Verified Refund Settled
              </p>
              <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                {formatCurrency(request.refundedAmount)}
              </p>
              {request.linkedRefundReference && (
                <p className="text-[11px] font-mono text-neutral-500 mt-0.5">
                  Ref: {request.linkedRefundReference}
                </p>
              )}
            </div>
          </div>

          {/* Requested Items */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="px-4 py-2.5 bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <span className="text-xs font-bold text-neutral-700 dark:text-neutral-200">
                Returned Items ({request.items.length})
              </span>
              <span className="text-xs text-neutral-500">
                Opened {new Date(request.createdAt).toLocaleString()}
              </span>
            </div>
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {request.items.map((item, idx) => (
                <div key={`${item.product}-${idx}`} className="p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                      {item.name}
                      {item.variantName ? (
                        <span className="ml-1.5 text-xs font-normal text-neutral-500">
                          ({item.variantName})
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-neutral-500">
                      Qty: {item.quantity} • Unit Price: {formatCurrency(item.unitPrice)}
                    </p>
                  </div>
                  <span className="text-sm font-bold text-neutral-900 dark:text-white">
                    {formatCurrency(item.requestedAmount)}
                  </span>
                </div>
              ))}
            </div>
            <div className="px-4 py-3 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-200 dark:border-neutral-800">
              <p className="text-xs font-semibold text-neutral-500 uppercase mb-1">Customer Explanation</p>
              <p className="text-sm text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap">
                {request.description}
              </p>
            </div>
          </div>

          {/* Evidence Files */}
          {request.attachments && request.attachments.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-neutral-500 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" /> Supporting Evidence ({request.attachments.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {request.attachments.map((att) => (
                  <button
                    key={att.attachmentId}
                    type="button"
                    onClick={() => handleOpenAttachment(att.attachmentId, att.fileName)}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium bg-neutral-100 dark:bg-neutral-800 hover:bg-amber-500/15 text-neutral-800 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-700"
                  >
                    <FileText className="w-3.5 h-3.5 text-amber-500" />
                    <span>{att.fileName}</span>
                    <span className="text-[10px] text-neutral-500">({att.uploadedByRole})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Role Actions */}
          {viewerRole === 'customer' && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3 bg-neutral-50/50 dark:bg-neutral-800/20">
              <p className="text-xs font-bold uppercase tracking-wide text-neutral-700 dark:text-neutral-300">
                Customer Actions
              </p>
              <div className="flex flex-wrap gap-2">
                {request.status === 'Approved' && (
                  <div className="w-full flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={trackingNote}
                      onChange={(e) => setTrackingNote(e.target.value)}
                      placeholder="Optional tracking number / courier or handover note"
                      className="flex-1 min-w-[220px] px-3 py-2 rounded-xl text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => runCustomerAction('mark_in_transit', { trackingNote })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-cyan-600 text-white hover:bg-cyan-700 disabled:opacity-50"
                    >
                      <Truck className="w-3.5 h-3.5" /> Mark Return In Transit
                    </button>
                  </div>
                )}

                {!['Under Dispute Review', 'Refund Processing', 'Refunded', 'Closed'].includes(
                  request.status
                ) && (
                  <button
                    type="button"
                    onClick={() => setShowDisputeBox((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-orange-500/15 text-orange-700 dark:text-orange-300 hover:bg-orange-500/25"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" /> Open Platform Dispute
                  </button>
                )}

                {['Requested', 'Under Merchant Review', 'Awaiting Customer Information', 'Rejected'].includes(
                  request.status
                ) && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      runCustomerAction('close', { reason: 'Closed by customer' })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-700"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Withdraw / Close Request
                  </button>
                )}
              </div>

              {showDisputeBox && (
                <div className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-orange-500/30 space-y-2">
                  <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 block">
                    Dispute Explanation (required, min 8 characters)
                  </label>
                  <textarea
                    rows={3}
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                    placeholder="Explain why you need SuperAdmin intervention on this return or refund..."
                    className="w-full px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDisputeBox(false)}
                      className="px-3 py-1.5 rounded-lg text-xs text-neutral-600 dark:text-neutral-400"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submitting || disputeReason.trim().length < 8}
                      onClick={() =>
                        runCustomerAction('open_dispute', { reason: disputeReason })
                      }
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50"
                    >
                      Submit Dispute Escalation
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {viewerRole === 'merchant' && !isFinalized && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3 bg-neutral-50/50 dark:bg-neutral-800/20">
              <p className="text-xs font-bold uppercase tracking-wide text-neutral-700 dark:text-neutral-300">
                Merchant Review Actions
              </p>
              <div className="flex flex-wrap gap-2">
                {request.status === 'Requested' && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => runMerchantAction('start_review')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Clock className="w-3.5 h-3.5" /> Start Review
                  </button>
                )}

                {['Requested', 'Under Merchant Review', 'Awaiting Customer Information'].includes(
                  request.status
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      setMerchantMode('approve');
                      setMerchantInput('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve Return
                  </button>
                )}

                {['Requested', 'Under Merchant Review', 'Returned to Merchant'].includes(
                  request.status
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      setMerchantMode('request_info');
                      setMerchantInput('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600"
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> Request Info
                  </button>
                )}

                {[
                  'Requested',
                  'Under Merchant Review',
                  'Awaiting Customer Information',
                  'Returned to Merchant',
                ].includes(request.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      setMerchantMode('reject');
                      setMerchantInput('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Reject Return
                  </button>
                )}

                {['Approved', 'Return In Transit'].includes(request.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      setMerchantMode('confirm_received');
                      setMerchantInput('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700"
                  >
                    <PackageCheck className="w-3.5 h-3.5" /> Confirm Item Received
                  </button>
                )}
              </div>

              {merchantMode !== 'none' && (
                <div className="p-3.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 space-y-2.5">
                  <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                    {merchantMode === 'approve' &&
                      'Approve Return (Note: approving the return does NOT mark payment refunded until verified payout settlement)'}
                    {merchantMode === 'reject' && 'Rejection Reason (required, min 5 characters)'}
                    {merchantMode === 'request_info' &&
                      'Request Additional Info from Customer (required, min 5 characters)'}
                    {merchantMode === 'confirm_received' &&
                      'Confirm Returned Item Condition Note (optional)'}
                  </p>
                  <textarea
                    rows={3}
                    value={merchantInput}
                    onChange={(e) => setMerchantInput(e.target.value)}
                    placeholder="Enter instructions, inspection notes, or clear reason..."
                    className="w-full px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setMerchantMode('none')}
                      className="px-3 py-1.5 rounded-lg text-xs text-neutral-600 dark:text-neutral-400"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={
                        submitting ||
                        ((merchantMode === 'reject' || merchantMode === 'request_info') &&
                          merchantInput.trim().length < 5)
                      }
                      onClick={() => {
                        if (merchantMode === 'approve') {
                          runMerchantAction('approve', { note: merchantInput });
                        } else if (merchantMode === 'reject') {
                          runMerchantAction('reject', { reason: merchantInput });
                        } else if (merchantMode === 'request_info') {
                          runMerchantAction('request_info', { message: merchantInput });
                        } else if (merchantMode === 'confirm_received') {
                          runMerchantAction('confirm_received', { note: merchantInput });
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      Confirm Action
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Public Messages Thread & Composer */}
          <div className="space-y-3">
            <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">
              Communication History ({request.messages.length})
            </p>
            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {request.messages.map((msg) => (
                <div
                  key={msg.messageId}
                  className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-800 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      {msg.senderName}{' '}
                      <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-300">
                        {msg.senderRole}
                      </span>
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      {new Date(msg.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-sm text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap">
                    {msg.body}
                  </p>
                </div>
              ))}
            </div>

            {!isFinalized && request.status !== 'Refund Processing' && (
              <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2.5">
                <textarea
                  rows={2}
                  value={messageBody}
                  onChange={(e) => setMessageBody(e.target.value)}
                  placeholder={
                    viewerRole === 'customer' && request.status === 'Awaiting Customer Information'
                      ? 'Reply with the requested details...'
                      : 'Add a message or upload supporting photos...'
                  }
                  className="w-full px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
                />
                {pendingFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {pendingFiles.map((pf, idx) => (
                      <span
                        key={`${pf.fileName}-${idx}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs"
                      >
                        {pf.fileName}
                        <button
                          type="button"
                          onClick={() =>
                            setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 cursor-pointer">
                    <Paperclip className="w-3.5 h-3.5" /> Attach Photo/PDF
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,application/pdf"
                      multiple
                      className="hidden"
                      onChange={handleFileChange}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={submitting || (!messageBody.trim() && pendingFiles.length === 0)}
                    onClick={() => {
                      if (viewerRole === 'customer') {
                        runCustomerAction(
                          request.status === 'Awaiting Customer Information'
                            ? 'respond_info'
                            : 'add_message',
                          { message: messageBody }
                        );
                      } else {
                        runMerchantAction('add_message', { message: messageBody });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-50"
                  >
                    {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    {viewerRole === 'customer' && request.status === 'Awaiting Customer Information'
                      ? 'Submit Requested Info'
                      : 'Send Message'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Status History */}
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-neutral-500">
              Status & Audit Timeline
            </p>
            <div className="space-y-1.5">
              {request.statusHistory.map((h, i) => (
                <div
                  key={i}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs py-1.5 px-3 rounded-lg bg-neutral-50 dark:bg-neutral-800/40"
                >
                  <div>
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      {h.fromStatus ? `${h.fromStatus} → ${h.toStatus}` : h.toStatus}
                    </span>
                    <span className="text-neutral-500 ml-2">
                      by {h.changedByName} ({h.changedByRole})
                    </span>
                    {h.reason && (
                      <span className="text-neutral-600 dark:text-neutral-400 ml-2">— {h.reason}</span>
                    )}
                  </div>
                  <span className="text-[11px] text-neutral-400">
                    {new Date(h.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
