import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileText,
  Gavel,
  Loader2,
  Lock,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { ReturnRequest, ReturnResolutionOutcome } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  PendingReturnUpload,
  readReturnEvidenceFiles,
  RESOLUTION_OUTCOME_LABELS,
  RETURN_PRIORITY_STYLES,
  RETURN_STATUS_STYLES,
} from '../returns/returnStatusConfig.js';

interface SuperAdminReturnDetailModalProps {
  request: ReturnRequest;
  onClose: () => void;
  onUpdated: (updated: ReturnRequest) => void;
}

export const SuperAdminReturnDetailModal: React.FC<SuperAdminReturnDetailModalProps> = ({
  request,
  onClose,
  onUpdated,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Public reply & info request
  const [publicMessage, setPublicMessage] = useState('');
  const [requestInfoMode, setRequestInfoMode] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingReturnUpload[]>([]);

  // Internal notes (strictly SuperAdmin only)
  const [internalNote, setInternalNote] = useState('');

  // Priority
  const [priority, setPriority] = useState(request.priority || 'medium');

  // Resolution form
  const [outcome, setOutcome] = useState<ReturnResolutionOutcome>(
    request.resolutionOutcome && request.resolutionOutcome !== 'none'
      ? request.resolutionOutcome
      : 'approved_refund'
  );
  const [resolutionReason, setResolutionReason] = useState(request.resolutionReason || '');
  const [resolutionNote, setResolutionNote] = useState(request.resolutionNote || '');
  const [approvedRefundAmount, setApprovedRefundAmount] = useState<string>(
    String(
      request.approvedRefundAmount ??
        request.eligibleRefundAmount ??
        request.orderPaymentSummary?.availableToRequestAmount ??
        0
    )
  );

  // Refund Execution form
  const [manualOfflineConfirmed, setManualOfflineConfirmed] = useState(false);
  const [manualRefundReference, setManualRefundReference] = useState('');

  const paymentSummary = request.orderPaymentSummary;
  const linkedOrderRefund = paymentSummary?.refunds?.find(
    (r) => r.refundId === request.linkedRefundId
  );

  const runIntervene = async (payload: Record<string, any>, successLabel: string) => {
    setSubmitting(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await api.interveneSuperAdminReturn(request._id, payload as any);
      if (res.success && res.data) {
        onUpdated(res.data);
        setSuccessMsg(successLabel);
        return res.data as ReturnRequest;
      } else {
        setError(res.message || 'Intervention failed.');
      }
    } catch (err: any) {
      setError(err?.message || 'Intervention failed.');
    } finally {
      setSubmitting(false);
    }
    return null;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const res = await readReturnEvidenceFiles(e.target.files, pendingFiles.length);
    if (res.errors.length > 0) setError(res.errors.join(' '));
    if (res.files.length > 0) setPendingFiles((prev) => [...prev, ...res.files].slice(0, 5));
    e.target.value = '';
  };

  const handleOpenAttachment = async (attachmentId: string, fileName: string) => {
    const res = await api.openReturnAttachment(request._id, attachmentId, fileName, true);
    if (!res.success) setError(res.message || 'Unable to load attachment.');
  };

  const isClosedOrRefunded = ['Refunded', 'Closed'].includes(request.status);
  const isRejectOrNoAction = ['rejected', 'favor_merchant', 'closed_no_action'].includes(outcome);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
      <div className="w-full max-w-5xl max-h-[94vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 px-6 py-4 bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xs border-b border-neutral-200 dark:border-neutral-800">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800">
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
                  <ShieldAlert className="w-3 h-3" /> Escalated Dispute
                </span>
              )}
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              Customer: <strong className="text-neutral-900 dark:text-white">{request.customerName}</strong> • Store:{' '}
              <strong className="text-neutral-900 dark:text-white">{request.businessName}</strong> ({request.merchantName}) • Order:{' '}
              <Link
                to={`/admin/orders?orderId=${encodeURIComponent(request.order)}`}
                className="text-amber-600 font-semibold hover:underline inline-flex items-center gap-1"
              >
                #{request.orderNumber} <ExternalLink className="w-3 h-3" />
              </Link>
              {request.linkedDispute && (
                <>
                  {' '}
                  • Linked Dispute:{' '}
                  <Link
                    to="/admin/disputes"
                    className="text-orange-600 font-semibold hover:underline"
                  >
                    {request.linkedDispute.disputeNumber} ({request.linkedDispute.status})
                  </Link>
                </>
              )}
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

          {/* Queue Management Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-800">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold text-neutral-500">Priority:</label>
              <select
                value={priority}
                onChange={(e) => {
                  const p = e.target.value as any;
                  setPriority(p);
                  runIntervene({ action: 'update_priority', priority: p }, 'Priority updated.');
                }}
                className="px-2.5 py-1 rounded-lg text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700"
              >
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
                <option value="urgent">urgent</option>
              </select>
              <button
                type="button"
                disabled={submitting}
                onClick={() => runIntervene({ action: 'assign_admin' }, 'Assigned to your queue.')}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 dark:bg-white text-white dark:text-neutral-900"
              >
                {request.assignedAdminName ? `Assigned: ${request.assignedAdminName}` : 'Assign to Me'}
              </button>
              {!isClosedOrRefunded && request.status !== 'Under Dispute Review' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    runIntervene(
                      { action: 'move_to_dispute_review', reason: 'Escalated by SuperAdmin for review' },
                      'Moved to Under Dispute Review.'
                    )
                  }
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-orange-600 text-white hover:bg-orange-700"
                >
                  Move to Dispute Review
                </button>
              )}
            </div>
            {!isClosedOrRefunded && request.status !== 'Refund Processing' && (
              <button
                type="button"
                disabled={submitting}
                onClick={() =>
                  runIntervene({ action: 'close', reason: 'Closed by SuperAdmin review' }, 'Return closed.')
                }
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-200 dark:bg-neutral-700 text-neutral-800 dark:text-neutral-200"
              >
                Close Request
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left Column: Items, Evidence, Public Conversation & Internal Notes */}
            <div className="space-y-5">
              {/* Items & Explanation */}
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                <div className="px-4 py-2.5 bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-200 dark:border-neutral-800 text-xs font-bold">
                  Return Items — Reason: {request.reason}
                </div>
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {request.items.map((it, idx) => (
                    <div key={idx} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-semibold text-neutral-900 dark:text-white">
                          {it.name} {it.variantName ? `(${it.variantName})` : ''}
                        </p>
                        <p className="text-neutral-500">
                          Qty {it.quantity} × {formatCurrency(it.unitPrice)}
                        </p>
                      </div>
                      <span className="font-bold">{formatCurrency(it.requestedAmount)}</span>
                    </div>
                  ))}
                </div>
                <div className="p-3 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-200 dark:border-neutral-800 text-xs space-y-1">
                  <p className="font-semibold text-neutral-500 uppercase">Customer Description</p>
                  <p className="text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap">
                    {request.description}
                  </p>
                  {request.disputeRaised && request.disputeReason && (
                    <p className="text-orange-700 dark:text-orange-300 pt-1">
                      <strong>Dispute Reason:</strong> {request.disputeReason}
                    </p>
                  )}
                </div>
              </div>

              {/* Evidence */}
              {request.attachments.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold uppercase text-neutral-500 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5" /> Evidence Files ({request.attachments.length})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {request.attachments.map((att) => (
                      <button
                        key={att.attachmentId}
                        type="button"
                        onClick={() => handleOpenAttachment(att.attachmentId, att.fileName)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 hover:bg-amber-500/15"
                      >
                        <FileText className="w-3.5 h-3.5 text-amber-500" /> {att.fileName} (
                        {att.uploadedByRole})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Public Messages & Info Request */}
              <div className="space-y-2.5">
                <p className="text-xs font-bold uppercase text-neutral-500">
                  Public Case Thread ({request.messages.length})
                </p>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {request.messages.map((m) => (
                    <div
                      key={m.messageId}
                      className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-800 text-xs space-y-1"
                    >
                      <div className="flex justify-between font-semibold">
                        <span>
                          {m.senderName} <span className="text-[10px] uppercase text-amber-600">({m.senderRole})</span>
                        </span>
                        <span className="text-[10px] text-neutral-400">
                          {new Date(m.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap">{m.body}</p>
                    </div>
                  ))}
                </div>
                {!isClosedOrRefunded && (
                  <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <label className="inline-flex items-center gap-1.5 font-medium">
                        <input
                          type="checkbox"
                          checked={requestInfoMode}
                          onChange={(e) => setRequestInfoMode(e.target.checked)}
                        />
                        Send as &quot;Request Customer Info&quot; (sets Awaiting Customer Information)
                      </label>
                    </div>
                    <textarea
                      rows={2}
                      value={publicMessage}
                      onChange={(e) => setPublicMessage(e.target.value)}
                      placeholder="Write a message visible to customer and merchant..."
                      className="w-full px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-neutral-100 dark:bg-neutral-800 cursor-pointer">
                        <Paperclip className="w-3 h-3" /> Attach ({pendingFiles.length})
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
                        disabled={submitting || (!publicMessage.trim() && pendingFiles.length === 0)}
                        onClick={async () => {
                          const ok = await runIntervene(
                            {
                              action: requestInfoMode ? 'request_info' : 'add_message',
                              message: publicMessage,
                              attachments: pendingFiles.map((f) => ({
                                fileName: f.fileName,
                                mimeType: f.mimeType,
                                dataUrl: f.dataUrl,
                              })),
                            },
                            requestInfoMode ? 'Info request sent to customer.' : 'Message posted.'
                          );
                          if (ok) {
                            setPublicMessage('');
                            setPendingFiles([]);
                            setRequestInfoMode(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" /> {requestInfoMode ? 'Request Info' : 'Post Message'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* SuperAdmin-Only Internal Notes */}
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5 space-y-2.5">
                <p className="text-xs font-bold uppercase text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" /> Internal SuperAdmin Notes (Hidden from Customer & Merchant)
                </p>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {(request.internalNotes || []).length === 0 ? (
                    <p className="text-xs text-neutral-500 italic">No internal notes yet.</p>
                  ) : (
                    request.internalNotes!.map((n) => (
                      <div key={n.noteId} className="p-2 rounded-lg bg-white/80 dark:bg-neutral-900/80 text-xs">
                        <div className="flex justify-between text-[11px] font-semibold">
                          <span>{n.authorName}</span>
                          <span className="text-neutral-400">{new Date(n.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="text-neutral-700 dark:text-neutral-300 mt-0.5">{n.note}</p>
                      </div>
                    ))
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={internalNote}
                    onChange={(e) => setInternalNote(e.target.value)}
                    placeholder="Add confidential admin investigation note..."
                    className="flex-1 px-3 py-1.5 rounded-lg text-xs bg-white dark:bg-neutral-900 border border-amber-500/30"
                  />
                  <button
                    type="button"
                    disabled={submitting || internalNote.trim().length < 3}
                    onClick={async () => {
                      const ok = await runIntervene(
                        { action: 'add_internal_note', note: internalNote },
                        'Internal note recorded.'
                      );
                      if (ok) setInternalNote('');
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    Save Note
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Verified Payment Summary, Resolution Form & Refund Execution */}
            <div className="space-y-5">
              {/* Verified Payment & Refund Ledger */}
              {paymentSummary && (
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3 bg-neutral-50/70 dark:bg-neutral-800/30">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase text-neutral-700 dark:text-neutral-200 flex items-center gap-1.5">
                      <CreditCard className="w-4 h-4 text-emerald-500" /> Verified Payment & Refund Ledger
                    </h3>
                    <span className="text-xs font-semibold uppercase px-2 py-0.5 rounded bg-neutral-200 dark:bg-neutral-700">
                      {paymentSummary.paymentMethod} • {paymentSummary.paymentStatus}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-neutral-500">Order Total:</span>{' '}
                      <strong>{formatCurrency(paymentSummary.totalAmount)}</strong>
                    </div>
                    <div>
                      <span className="text-neutral-500">Captured Paid:</span>{' '}
                      <strong>{formatCurrency(paymentSummary.capturedAmount)}</strong>
                    </div>
                    <div>
                      <span className="text-neutral-500">Already Refunded:</span>{' '}
                      <strong>{formatCurrency(paymentSummary.refundedAmount)}</strong>
                    </div>
                    <div>
                      <span className="text-neutral-500">Available Balance:</span>{' '}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(paymentSummary.remainingRefundableAmount)}
                      </strong>
                    </div>
                  </div>
                  {linkedOrderRefund && (
                    <div className="p-2.5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-xs space-y-1">
                      <div className="flex justify-between font-semibold">
                        <span>Linked Refund: {linkedOrderRefund.refundReference}</span>
                        <span>{linkedOrderRefund.status}</span>
                      </div>
                      {linkedOrderRefund.providerRefundReference && (
                        <p className="font-mono text-[11px] text-neutral-500">
                          Provider Ref: {linkedOrderRefund.providerRefundReference}
                        </p>
                      )}
                      {linkedOrderRefund.failureReason && (
                        <p className="text-rose-600 dark:text-rose-400">
                          Failure: {linkedOrderRefund.failureReason}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Dispute / Return Resolution Form */}
              {!isClosedOrRefunded && request.status !== 'Refund Processing' && (
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
                  <h3 className="text-xs font-bold uppercase text-neutral-700 dark:text-neutral-200 flex items-center gap-1.5">
                    <Gavel className="w-4 h-4 text-indigo-500" /> Record Official Resolution
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] font-semibold text-neutral-500 block mb-1">
                        Outcome
                      </label>
                      <select
                        value={outcome}
                        onChange={(e) => setOutcome(e.target.value as ReturnResolutionOutcome)}
                        className="w-full px-2.5 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                      >
                        {Object.entries(RESOLUTION_OUTCOME_LABELS)
                          .filter(([k]) => k !== 'none')
                          .map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                      </select>
                    </div>
                    {!isRejectOrNoAction && (
                      <div>
                        <label className="text-[11px] font-semibold text-neutral-500 block mb-1">
                          Approved Refund Amount (INR)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={approvedRefundAmount}
                          onChange={(e) => setApprovedRefundAmount(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                        />
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-neutral-500 block mb-1">
                      Mandatory Resolution Reason (min 5 chars)
                    </label>
                    <textarea
                      rows={2}
                      value={resolutionReason}
                      onChange={(e) => setResolutionReason(e.target.value)}
                      placeholder="Clear factual resolution reason..."
                      className="w-full px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                    />
                  </div>
                  <input
                    type="text"
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Optional additional note"
                    className="w-full px-3 py-2 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                  />
                  <button
                    type="button"
                    disabled={submitting || resolutionReason.trim().length < 5}
                    onClick={() =>
                      runIntervene(
                        {
                          action: 'resolve',
                          outcome,
                          reason: resolutionReason,
                          note: resolutionNote,
                          ...(!isRejectOrNoAction
                            ? { approvedRefundAmount: Number(approvedRefundAmount || 0) }
                            : {}),
                        },
                        'Resolution recorded.'
                      )
                    }
                    className="w-full py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Save Resolution (Without Auto-Refunding)
                  </button>
                </div>
              )}

              {/* Verified Refund Execution Controls */}
              {request.status !== 'Refunded' && request.status !== 'Closed' && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                  <h3 className="text-xs font-bold uppercase text-emerald-800 dark:text-emerald-300">
                    Verified Refund Execution
                  </h3>
                  {paymentSummary && paymentSummary.paymentStatus !== 'paid' ? (
                    <p className="text-xs text-rose-700 dark:text-rose-300">
                      Order payment status is &quot;{paymentSummary.paymentStatus}&quot;. Refunds are blocked unless payment is verified captured or collected.
                    </p>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
                          Refund Amount to Execute (INR)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={approvedRefundAmount}
                          onChange={(e) => setApprovedRefundAmount(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700"
                        />
                      </div>

                      {paymentSummary?.isOfflinePayment && (
                        <div className="p-3 rounded-lg bg-white dark:bg-neutral-900 border border-amber-500/40 space-y-2">
                          <label className="flex items-start gap-2 text-xs font-medium text-neutral-800 dark:text-neutral-200">
                            <input
                              type="checkbox"
                              checked={manualOfflineConfirmed}
                              onChange={(e) => setManualOfflineConfirmed(e.target.checked)}
                              className="mt-0.5"
                            />
                            <span>
                              I verify manual/offline refund ({paymentSummary.paymentMethod.toUpperCase()}) has actually been transferred to the customer.
                            </span>
                          </label>
                          <input
                            type="text"
                            value={manualRefundReference}
                            onChange={(e) => setManualRefundReference(e.target.value)}
                            placeholder="Offline payout reference (e.g. UPI/Bank/Cash receipt >= 4 chars)"
                            className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2">
                        {request.status !== 'Refund Processing' && (
                          <button
                            type="button"
                            disabled={
                              submitting ||
                              Number(approvedRefundAmount || 0) <= 0 ||
                              (paymentSummary?.isOfflinePayment &&
                                (!manualOfflineConfirmed || manualRefundReference.trim().length < 4))
                            }
                            onClick={() =>
                              runIntervene(
                                {
                                  action: 'execute_refund',
                                  approvedRefundAmount: Number(approvedRefundAmount),
                                  reason: resolutionReason || `Verified return refund ${request.requestRef}`,
                                  retry: linkedOrderRefund?.status === 'Failed',
                                  ...(paymentSummary?.isOfflinePayment
                                    ? {
                                        manualOfflineConfirmed: true,
                                        manualRefundReference: manualRefundReference.trim(),
                                      }
                                    : {}),
                                },
                                'Refund workflow executed via payment service.'
                              )
                            }
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                            {linkedOrderRefund?.status === 'Failed'
                              ? 'Retry Failed Gateway Refund'
                              : 'Execute Verified Refund'}
                          </button>
                        )}
                        {request.linkedRefundId && request.status === 'Refund Processing' && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              runIntervene(
                                { action: 'sync_refund' },
                                'Synced refund status from payment provider.'
                              )
                            }
                            className="inline-flex items-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50"
                          >
                            <RefreshCw className="w-3.5 h-3.5" /> Sync Provider Status
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* History */}
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase text-neutral-500">Status History</p>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {request.statusHistory.map((h, idx) => (
                    <div
                      key={idx}
                      className="text-[11px] p-2 rounded-lg bg-neutral-50 dark:bg-neutral-800/50 flex justify-between gap-2"
                    >
                      <div>
                        <strong className="text-neutral-900 dark:text-white">
                          {h.fromStatus ? `${h.fromStatus} → ${h.toStatus}` : h.toStatus}
                        </strong>{' '}
                        <span className="text-neutral-500">({h.changedByRole})</span>
                        {h.reason ? ` — ${h.reason}` : ''}
                      </div>
                      <span className="text-neutral-400 shrink-0">
                        {new Date(h.timestamp).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
