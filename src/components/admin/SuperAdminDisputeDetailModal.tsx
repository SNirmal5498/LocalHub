import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  History,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  DisputeDetailResponse,
  DisputeStatus,
  OrderConversationMessageItem,
} from '../../types/index.js';

interface Props {
  detail: DisputeDetailResponse;
  admins: Array<{ _id: string; name: string; email?: string }>;
  onClose: () => void;
  onUpdated: (updatedDetail: DisputeDetailResponse) => void;
}

const STATUS_BADGE: Record<DisputeStatus, string> = {
  open: 'bg-rose-50 text-rose-700 border-rose-200',
  under_review: 'bg-blue-50 text-blue-700 border-blue-200',
  awaiting_customer: 'bg-amber-50 text-amber-700 border-amber-200',
  awaiting_merchant: 'bg-purple-50 text-purple-700 border-purple-200',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-slate-100 text-slate-700 border-slate-300',
  closed: 'bg-slate-200 text-slate-800 border-slate-300',
};

function formatDate(val?: string | null) {
  if (!val) return '—';
  return new Date(val).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const SuperAdminDisputeDetailModal: React.FC<Props> = ({
  detail,
  admins,
  onClose,
  onUpdated,
}) => {
  const { dispute, orderSummary } = detail;

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [assignee, setAssignee] = useState(dispute.assignedAdmin || '');
  const [messageText, setMessageText] = useState('');
  const [internalNoteText, setInternalNoteText] = useState('');
  const [findingText, setFindingText] = useState('');
  const [findingVisibility, setFindingVisibility] = useState<'internal' | 'participants'>('internal');

  // Workflow Transition Confirm Panel
  const [pendingStatus, setPendingStatus] = useState<DisputeStatus | null>(null);
  const [transitionReason, setTransitionReason] = useState('');
  const [transitionNotes, setTransitionNotes] = useState('');
  const [resolutionOutcome, setResolutionOutcome] = useState('mutual_resolution');

  // Refund Initiation Panel
  const [showRefundPanel, setShowRefundPanel] = useState(false);
  const [refundMode, setRefundMode] = useState<'initiate' | 'link_existing'>('initiate');
  const [existingRefundId, setExistingRefundId] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('Approved return or dispute');

  // Strictly gated audited SuperAdmin access to order conversation
  const [auditChatReason, setAuditChatReason] = useState(`Dispute review #${dispute.disputeNumber}`);
  const [auditedMessages, setAuditedMessages] = useState<OrderConversationMessageItem[] | null>(null);
  const [loadingAuditChat, setLoadingAuditChat] = useState(false);

  const handleLoadAuditedOrderChat = async () => {
    setFeedback(null);
    if (auditChatReason.trim().length < 10) {
      setFeedback({ type: 'err', text: 'Enter at least 10 characters justifying audited transcript access.' });
      return;
    }
    setLoadingAuditChat(true);
    const res = await api.getSuperAdminAuditedOrderConversation(
      dispute.orderId,
      auditChatReason.trim(),
      dispute._id
    );
    setLoadingAuditChat(false);
    if (res?.success && res.data?.messages) {
      setAuditedMessages(res.data.messages);
      setFeedback({ type: 'ok', text: 'Audited conversation transcript retrieved and logged to AuditLog.' });
    } else {
      setFeedback({ type: 'err', text: res?.message || 'Unable to load order conversation transcript.' });
    }
  };

  const refreshDetail = async (okMsg?: string) => {
    const res = await api.getSuperAdminDisputeDetail(dispute._id);
    if (res.success && res.data) {
      onUpdated(res.data);
      if (okMsg) setFeedback({ type: 'ok', text: okMsg });
    }
  };

  const handleAssign = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await api.assignSuperAdminDispute(dispute._id, assignee || null);
    setBusy(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Assignment failed.' });
      return;
    }
    await refreshDetail(res.message || 'Assignment updated.');
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (messageText.trim().length < 2) return;
    setBusy(true);
    setFeedback(null);
    const res = await api.postSuperAdminDisputeMessage(dispute._id, { body: messageText.trim() });
    setBusy(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Failed to send message.' });
      return;
    }
    setMessageText('');
    await refreshDetail('Message posted to dispute thread.');
  };

  const handleAddInternalNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (internalNoteText.trim().length < 3) return;
    setBusy(true);
    setFeedback(null);
    const res = await api.addSuperAdminDisputeNote(dispute._id, internalNoteText.trim());
    setBusy(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Failed to save internal note.' });
      return;
    }
    setInternalNoteText('');
    await refreshDetail('Private admin note recorded.');
  };

  const handleAddFinding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (findingText.trim().length < 5) return;
    setBusy(true);
    setFeedback(null);
    const res = await api.addSuperAdminDisputeFinding(dispute._id, {
      summary: findingText.trim(),
      visibility: findingVisibility,
    });
    setBusy(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Failed to save finding.' });
      return;
    }
    setFindingText('');
    await refreshDetail('Investigation finding recorded.');
  };

  const handleConfirmTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingStatus) return;
    setBusy(true);
    setFeedback(null);
    const res = await api.updateSuperAdminDisputeStatus(dispute._id, {
      status: pendingStatus,
      reason: transitionReason.trim() || undefined,
      notes: transitionNotes.trim() || undefined,
      resolutionOutcome:
        pendingStatus === 'resolved' || pendingStatus === 'rejected' ? resolutionOutcome : undefined,
    });
    setBusy(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Failed to update status.' });
      return;
    }
    setPendingStatus(null);
    setTransitionReason('');
    setTransitionNotes('');
    await refreshDetail(res.message || 'Dispute status updated.');
  };

  const handleInitiateRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await api.initiateSuperAdminDisputeRefund(dispute._id, {
      mode: refundMode,
      existingRefundId: refundMode === 'link_existing' ? existingRefundId || undefined : undefined,
      requestedAmount:
        refundMode === 'initiate' && refundAmount ? Number(refundAmount) : undefined,
      reason: refundReason.trim() || 'Approved return or dispute',
    });
    setBusy(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Failed to queue refund request.' });
      return;
    }
    setShowRefundPanel(false);
    await refreshDetail(res.message || 'Refund request linked to dispute.');
  };

  const canReopen = ['resolved', 'rejected', 'closed'].includes(dispute.status);
  const existingRefunds = orderSummary?.refunds || [];
  const availableRefundAmount = orderSummary?.refundBalance?.availableToRequestAmount ?? 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-5xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                {dispute.disputeNumber}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${
                  STATUS_BADGE[dispute.status]
                }`}
              >
                {dispute.status.replace(/_/g, ' ')}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-neutral-800 text-xs font-medium capitalize text-slate-700 dark:text-neutral-300">
                {dispute.category.replace(/_/g, ' ')}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-xs font-semibold uppercase">
                {dispute.priority}
              </span>
            </div>
            <p className="text-sm font-semibold text-slate-700 dark:text-neutral-200 mt-1">
              {dispute.subject}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-neutral-800 text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {feedback && (
            <div
              className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center gap-2 border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              {feedback.text}
            </div>
          )}

          {/* Top Grid: Order & Financial Snapshot + Assignment */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Linked Order & Payment Summary
                </h3>
                <Link
                  to={`/admin/orders?q=${encodeURIComponent(dispute.orderNumber)}`}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 hover:underline"
                >
                  Open Order #{dispute.orderNumber} <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <p className="text-slate-400">Customer</p>
                  <p className="font-semibold text-slate-900 dark:text-white">{dispute.customerName}</p>
                  <p className="text-slate-500 truncate">{dispute.customerEmail || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-400">Business / Merchant</p>
                  <p className="font-semibold text-slate-900 dark:text-white">{dispute.businessName}</p>
                  <p className="text-slate-500">{dispute.merchantName}</p>
                </div>
                <div>
                  <p className="text-slate-400">Order Status & Total</p>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {orderSummary?.orderStatus || '—'} • ₹{Number(orderSummary?.totalAmount ?? dispute.orderTotalAtFiling ?? 0).toFixed(2)}
                  </p>
                  <p className="text-slate-500 capitalize">
                    {orderSummary?.fulfilmentMethod || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Payment</p>
                  <p className="font-semibold text-slate-900 dark:text-white capitalize">
                    {orderSummary?.paymentMethod || dispute.paymentMethod || '—'} ({orderSummary?.paymentStatus || dispute.paymentStatusAtFiling || '—'})
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 truncate">
                    {orderSummary?.paymentReference || dispute.paymentReference || 'No ref'}
                  </p>
                </div>
              </div>

              {dispute.linkedRefundReference && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-2">
                  <span>
                    Linked Refund: <strong className="font-mono">{dispute.linkedRefundReference}</strong>
                  </span>
                  <Link
                    to="/admin/payments"
                    className="font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1"
                  >
                    Manage Payout in Payments <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
              )}
            </div>

            {/* Admin Assignment Box */}
            <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5" /> Assigned SuperAdmin
              </h3>
              <select
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
              >
                <option value="">Unassigned</option>
                {admins.map((a) => (
                  <option key={a._id} value={a._id}>
                    {a.name} ({a.email})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAssign()}
                className="w-full py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
              >
                Update Assignment
              </button>
              <p className="text-[11px] text-slate-400">
                Filed: {formatDate(dispute.createdAt)}
              </p>
            </div>
          </div>

          {/* Workflow Controls & Refund Integration */}
          <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-3 bg-slate-50/50 dark:bg-neutral-800/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Resolution Workflow & Actions
              </h3>
              {!dispute.linkedRefundId && orderSummary?.paymentStatus === 'paid' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowRefundPanel((prev) => !prev);
                    setPendingStatus(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
                >
                  {existingRefunds.length > 0 ? 'Link / Initiate Refund' : 'Queue Refund Request'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {dispute.status === 'open' && (
                <button
                  type="button"
                  onClick={() => {
                    setPendingStatus('under_review');
                    setTransitionReason('Started SuperAdmin investigation.');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                >
                  Start Investigation
                </button>
              )}
              {!canReopen && (
                <>
                  {dispute.status !== 'awaiting_customer' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingStatus('awaiting_customer');
                        setTransitionReason('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                    >
                      Request Customer Info
                    </button>
                  )}
                  {dispute.status !== 'awaiting_merchant' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingStatus('awaiting_merchant');
                        setTransitionReason('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-semibold"
                    >
                      Request Merchant Response
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPendingStatus('resolved');
                      setResolutionOutcome('mutual_resolution');
                      setTransitionReason('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                  >
                    Resolve Dispute
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingStatus('rejected');
                      setResolutionOutcome('rejected');
                      setTransitionReason('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                  >
                    Reject Claim
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingStatus('closed');
                      setTransitionReason('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-semibold"
                  >
                    Close Dispute
                  </button>
                </>
              )}
              {canReopen && (
                <>
                  {dispute.status !== 'closed' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingStatus('closed');
                        setTransitionReason('Archived resolved dispute.');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-semibold"
                    >
                      Close Case
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPendingStatus('under_review');
                      setTransitionReason('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reopen Dispute
                  </button>
                </>
              )}
            </div>

            {pendingStatus && (
              <form
                onSubmit={handleConfirmTransition}
                className="p-4 rounded-xl bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 space-y-3"
              >
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Confirm Transition to{' '}
                  <span className="uppercase text-amber-600">{pendingStatus.replace(/_/g, ' ')}</span>
                </p>

                {(pendingStatus === 'resolved' || pendingStatus === 'rejected') && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Resolution Outcome
                    </label>
                    <select
                      value={resolutionOutcome}
                      onChange={(e) => setResolutionOutcome(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
                    >
                      <option value="favor_customer">In Favor of Customer</option>
                      <option value="favor_merchant">In Favor of Merchant</option>
                      <option value="mutual_resolution">Mutual Resolution</option>
                      <option value="refund_initiated">Refund Initiated</option>
                      <option value="rejected">Rejected / Unsupported Claim</option>
                      <option value="no_action_needed">No Action Needed</option>
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {pendingStatus === 'awaiting_customer' || pendingStatus === 'awaiting_merchant'
                      ? 'Information Requested (visible to participant)'
                      : 'Mandatory Reason / Explanation'}
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={transitionReason}
                    onChange={(e) => setTransitionReason(e.target.value)}
                    placeholder="Provide clear explanation (minimum 5 characters)..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
                  />
                </div>

                <textarea
                  rows={2}
                  value={transitionNotes}
                  onChange={(e) => setTransitionNotes(e.target.value)}
                  placeholder="Optional additional resolution notes..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
                />

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingStatus(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                  >
                    {busy ? 'Saving...' : 'Confirm Status Change'}
                  </button>
                </div>
              </form>
            )}

            {showRefundPanel && (
              <form
                onSubmit={handleInitiateRefund}
                className="p-4 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/50 space-y-3"
              >
                <p className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                  Safe Dispute Refund Queue (No Auto-Completion)
                </p>
                <p className="text-[11px] text-indigo-700 dark:text-indigo-300">
                  Creates a verified refund request in the Payments & Refunds workflow without forcing completion or altering commissions/settlements. Available refundable balance: ₹{availableRefundAmount.toFixed(2)}.
                </p>

                {existingRefunds.length > 0 && (
                  <div className="flex gap-3 text-xs">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        checked={refundMode === 'link_existing'}
                        onChange={() => setRefundMode('link_existing')}
                      />
                      Link Existing Refund
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        checked={refundMode === 'initiate'}
                        onChange={() => setRefundMode('initiate')}
                      />
                      Queue New Refund Request
                    </label>
                  </div>
                )}

                {refundMode === 'link_existing' ? (
                  <select
                    value={existingRefundId}
                    onChange={(e) => setExistingRefundId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-indigo-200 bg-white text-xs"
                  >
                    <option value="">Select primary refund on order</option>
                    {existingRefunds.map((rf) => (
                      <option key={rf.refundId} value={rf.refundId}>
                        {rf.refundReference} — ₹{rf.requestedAmount.toFixed(2)} ({rf.status})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-indigo-900 mb-1">
                        Requested Amount (₹, leave blank for max ₹{availableRefundAmount.toFixed(2)})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="1"
                        max={availableRefundAmount || undefined}
                        value={refundAmount}
                        onChange={(e) => setRefundAmount(e.target.value)}
                        placeholder={String(availableRefundAmount)}
                        className="w-full px-3 py-2 rounded-lg border border-indigo-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-indigo-900 mb-1">
                        Refund Reason
                      </label>
                      <input
                        type="text"
                        value={refundReason}
                        onChange={(e) => setRefundReason(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-indigo-200 bg-white text-xs"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRefundPanel(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                  >
                    {busy ? 'Submitting...' : refundMode === 'link_existing' ? 'Link Refund' : 'Queue Refund Request'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Evidence Attachments */}
          {Array.isArray(dispute.attachments) && dispute.attachments.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" /> Evidence Attachments ({dispute.attachments.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                {dispute.attachments.map((att) => (
                  <button
                    key={att.attachmentId}
                    type="button"
                    onClick={() =>
                      void api.openDisputeAttachment(dispute._id, att.attachmentId, att.fileName, true)
                    }
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-800 text-xs font-medium hover:bg-slate-100"
                  >
                    <Download className="w-3.5 h-3.5 text-amber-600" />
                    <span>{att.fileName}</span>
                    <span className="text-[10px] text-slate-400">
                      ({att.uploadedByRole}, {Math.round(att.sizeBytes / 1024)} KB)
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Two Columns: Participant Conversation vs Private Investigation Notes & Findings */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Participant Thread */}
            <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" /> Dispute Thread
              </h3>
              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {dispute.messages.map((msg) => (
                  <div
                    key={msg.messageId}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-neutral-800/60 border border-slate-100 dark:border-neutral-800 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {msg.senderName}{' '}
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-neutral-700 text-slate-600 dark:text-neutral-300">
                          {msg.senderRole}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-400">{formatDate(msg.createdAt)}</span>
                    </div>
                    <p className="text-slate-700 dark:text-neutral-300 whitespace-pre-wrap">{msg.body}</p>
                  </div>
                ))}
              </div>

              <form onSubmit={handleSendMessage} className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder="Send message visible to customer & merchant..."
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
                />
                <button
                  type="submit"
                  disabled={busy || messageText.trim().length < 2}
                  className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </form>
            </div>

            {/* Private Notes & Investigation Findings */}
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/30 dark:bg-amber-950/10 p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" /> Private SuperAdmin Notes (Never Visible to Users)
                </h3>
                <div className="space-y-2 max-h-36 overflow-y-auto">
                  {(dispute.internalNotes || []).length === 0 ? (
                    <p className="text-xs text-slate-400">No internal notes recorded yet.</p>
                  ) : (
                    (dispute.internalNotes || []).map((n) => (
                      <div key={n.noteId} className="text-xs bg-white dark:bg-neutral-900 p-2.5 rounded-lg border border-amber-200/70">
                        <p className="text-slate-700 dark:text-neutral-200">{n.note}</p>
                        <p className="text-[10px] text-slate-400 mt-1">
                          {n.authorName} • {formatDate(n.createdAt)}
                        </p>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={handleAddInternalNote} className="flex gap-2">
                  <input
                    type="text"
                    value={internalNoteText}
                    onChange={(e) => setInternalNoteText(e.target.value)}
                    placeholder="Add private internal investigation note..."
                    className="flex-1 px-3 py-1.5 rounded-lg border border-amber-200 bg-white dark:bg-neutral-900 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy || internalNoteText.trim().length < 3}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    Save Note
                  </button>
                </form>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" /> Investigation Findings
                </h3>
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {dispute.findings.length === 0 ? (
                    <p className="text-xs text-slate-400">No investigation findings logged yet.</p>
                  ) : (
                    dispute.findings.map((f) => (
                      <div key={f.findingId} className="text-xs p-2 rounded-lg bg-slate-50 dark:bg-neutral-800">
                        <p className="text-slate-800 dark:text-neutral-200">{f.summary}</p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          {f.authorName} • Visibility: {f.visibility} • {formatDate(f.createdAt)}
                        </p>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={handleAddFinding} className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={findingText}
                      onChange={(e) => setFindingText(e.target.value)}
                      placeholder="Record investigation finding (min 5 chars)..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
                    />
                    <select
                      value={findingVisibility}
                      onChange={(e) =>
                        setFindingVisibility(e.target.value as 'internal' | 'participants')
                      }
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
                    >
                      <option value="internal">Internal Only</option>
                      <option value="participants">Share with Participants</option>
                    </select>
                    <button
                      type="submit"
                      disabled={busy || findingText.trim().length < 5}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
                    >
                      Add
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>

          {/* Audited Moderation Inspection of Customer-Merchant Order Chat */}
          <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-500" />
                Customer–Merchant Order Chat (Audited Access Only)
              </h3>
              <span className="text-[10px] font-semibold text-slate-400">
                Hidden by default · Every view writes an immutable AuditLog entry
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={auditChatReason}
                onChange={e => setAuditChatReason(e.target.value)}
                placeholder="Documented moderation justification (min 10 chars)..."
                className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
              />
              <button
                type="button"
                disabled={loadingAuditChat || auditChatReason.trim().length < 10}
                onClick={() => void handleLoadAuditedOrderChat()}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-45 shrink-0"
              >
                {loadingAuditChat ? 'Auditing Access...' : 'View Transcript (Audited)'}
              </button>
            </div>

            {auditedMessages && (
              <div className="space-y-2 max-h-48 overflow-y-auto pt-1">
                {auditedMessages.length === 0 ? (
                  <p className="text-xs text-slate-400">No messages exist in this order conversation.</p>
                ) : (
                  auditedMessages.map(m => (
                    <div
                      key={m._id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-neutral-800/70 border border-slate-100 dark:border-neutral-800 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {m.senderName} ({m.senderRole})
                        </span>
                        <span className="text-[10px] text-slate-400">{formatDate(m.createdAt)}</span>
                      </div>
                      <p className="text-slate-700 dark:text-neutral-300 mt-0.5 whitespace-pre-wrap">
                        {m.content}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Status History & Audit Trail */}
          <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" /> Status History & Audit Log
            </h3>
            <div className="space-y-1.5">
              {dispute.statusHistory.map((h, i) => (
                <div key={i} className="text-xs border-l-2 border-slate-300 pl-3 py-0.5">
                  <span className="font-semibold">
                    {h.fromStatus ? `${h.fromStatus} → ` : ''}
                    {h.toStatus}
                  </span>{' '}
                  • {h.reason || 'Updated'} —{' '}
                  <span className="text-slate-400">
                    {h.changedByName} ({h.changedByRole}) • {formatDate(h.timestamp)}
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
