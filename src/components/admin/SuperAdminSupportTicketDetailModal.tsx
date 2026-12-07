import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  History,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import type {
  SupportTicket,
  SupportTicketMessageItem,
  SupportTicketPriority,
  SupportTicketStatus,
} from '../../types/index.js';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_PRIORITY_STYLE,
  SUPPORT_STATUS_STYLE,
} from '../support/SupportTicketsWorkspace.js';

interface Props {
  ticket: SupportTicket;
  admins: Array<{ _id: string; name: string; role: string }>;
  onClose: () => void;
  onUpdated: (updated: SupportTicket) => void;
}

const VALID_TRANSITIONS: Record<SupportTicketStatus, SupportTicketStatus[]> = {
  Open: ['In Progress', 'Waiting for Customer', 'Resolved', 'Closed'],
  'In Progress': ['Waiting for Customer', 'Resolved', 'Closed'],
  'Waiting for Customer': ['In Progress', 'Resolved', 'Closed'],
  Resolved: ['Closed', 'In Progress', 'Open'],
  Closed: ['Open', 'In Progress'],
};

export const SuperAdminSupportTicketDetailModal: React.FC<Props> = ({
  ticket: initialTicket,
  admins,
  onClose,
  onUpdated,
}) => {
  const [ticket, setTicket] = useState<SupportTicket>(initialTicket);
  const [messages, setMessages] = useState<SupportTicketMessageItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingMsgs, setLoadingMsgs] = useState(true);

  const [assignee, setAssignee] = useState(initialTicket.assignedAdmin || '');
  const [priority, setPriority] = useState<SupportTicketPriority>(initialTicket.priority);
  const [targetStatus, setTargetStatus] = useState<SupportTicketStatus | ''>('');
  const [statusReason, setStatusReason] = useState('');

  const [replyMode, setReplyMode] = useState<'public' | 'internal'>('public');
  const [replyText, setReplyText] = useState('');
  const [replyNextStatus, setReplyNextStatus] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadMessages = useCallback(async (targetPage = 1) => {
    setLoadingMsgs(targetPage === 1);
    const res = await api.getSuperAdminSupportTicketMessages(ticket._id, {
      page: targetPage,
      limit: 30,
    });
    if (res?.success && res.data) {
      if (res.data.ticket) {
        setTicket(res.data.ticket);
        setAssignee(res.data.ticket.assignedAdmin || '');
        setPriority(res.data.ticket.priority);
      }
      const slice = (res.data.messages || []) as SupportTicketMessageItem[];
      setMessages(prev =>
        targetPage > 1
          ? [...slice.filter(s => !prev.some(p => p._id === s._id)), ...prev]
          : slice
      );
      setPage(targetPage);
      setHasMoreOlder(Boolean(res.data.pagination?.hasMoreOlder));
    }
    setLoadingMsgs(false);
  }, [ticket._id]);

  useEffect(() => {
    void loadMessages(1);
  }, [ticket._id]);

  const applyUpdatedTicket = (updated: SupportTicket, msg: string) => {
    setTicket(updated);
    setAssignee(updated.assignedAdmin || '');
    setPriority(updated.priority);
    onUpdated(updated);
    setFeedback({ type: 'ok', text: msg });
  };

  const handleAssign = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await api.assignSuperAdminSupportTicket(ticket._id, assignee || null);
    setBusy(false);
    if (!res?.success || !res.data) {
      setFeedback({ type: 'err', text: res?.message || 'Assignment failed.' });
      return;
    }
    applyUpdatedTicket(res.data, res.message || 'Assignment updated.');
  };

  const handlePriorityUpdate = async (nextPri: SupportTicketPriority) => {
    setBusy(true);
    setFeedback(null);
    const res = await api.updateSuperAdminSupportTicketPriority(ticket._id, nextPri);
    setBusy(false);
    if (!res?.success || !res.data) {
      setFeedback({ type: 'err', text: res?.message || 'Priority update failed.' });
      return;
    }
    applyUpdatedTicket(res.data, res.message || 'Priority updated.');
  };

  const handleStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetStatus) return;
    setBusy(true);
    setFeedback(null);
    const res = await api.updateSuperAdminSupportTicketStatus(ticket._id, {
      status: targetStatus,
      reason: statusReason.trim() || undefined,
      resolutionSummary:
        targetStatus === 'Resolved' ? statusReason.trim() || undefined : undefined,
    });
    setBusy(false);
    if (!res?.success || !res.data) {
      setFeedback({ type: 'err', text: res?.message || 'Status update failed.' });
      return;
    }
    setTargetStatus('');
    setStatusReason('');
    applyUpdatedTicket(res.data, res.message || 'Ticket status updated.');
  };

  const handleReopen = async () => {
    setBusy(true);
    setFeedback(null);
    const res = await api.reopenSuperAdminSupportTicket(
      ticket._id,
      statusReason.trim() || 'Ticket reopened by SuperAdmin for follow-up.'
    );
    setBusy(false);
    if (!res?.success || !res.data) {
      setFeedback({ type: 'err', text: res?.message || 'Could not reopen ticket.' });
      return;
    }
    setStatusReason('');
    applyUpdatedTicket(res.data, res.message || 'Ticket reopened.');
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (replyText.trim().length < 2) return;
    setBusy(true);
    setFeedback(null);
    const res = await api.replySuperAdminSupportTicket(ticket._id, {
      content: replyText.trim(),
      isInternal: replyMode === 'internal',
      nextStatus: replyMode === 'public' && replyNextStatus ? replyNextStatus : undefined,
    });
    setBusy(false);
    if (!res?.success || !res.data) {
      setFeedback({ type: 'err', text: res?.message || 'Failed to post reply.' });
      return;
    }
    setReplyText('');
    setReplyNextStatus('');
    setMessages(prev => [...prev, res.data.message]);
    applyUpdatedTicket(
      res.data.ticket,
      replyMode === 'internal' ? 'Internal note added (hidden from users).' : 'Public reply sent.'
    );
  };

  const availableStatuses = VALID_TRANSITIONS[ticket.status] || [];

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 max-w-5xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-black text-amber-600">
                {ticket.ticketRef}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  SUPPORT_STATUS_STYLE[ticket.status]
                }`}
              >
                {ticket.status}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                  SUPPORT_PRIORITY_STYLE[ticket.priority]
                }`}
              >
                {ticket.priority}
              </span>
              <span className="text-[11px] font-semibold text-neutral-500">
                {ticket.createdByRole === 'merchant' ? 'Merchant' : 'Customer'}: {ticket.creatorDisplayName}
              </span>
            </div>
            <h2 className="text-base font-black text-neutral-900 dark:text-white mt-1">
              {ticket.subject}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {feedback && (
            <div
              className={`p-3 rounded-xl text-xs font-medium flex items-center gap-2 border ${
                feedback.type === 'err'
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              }`}
            >
              {feedback.type === 'err' ? (
                <AlertCircle className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Description & Context */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2 text-xs">
            <div className="flex flex-wrap gap-4 text-neutral-500">
              <span>
                <strong>Category:</strong> {SUPPORT_CATEGORY_LABELS[ticket.category]}
              </span>
              {ticket.relatedOrderNumber && (
                <span>
                  <strong>Order:</strong> #{ticket.relatedOrderNumber}
                </span>
              )}
              {ticket.relatedBusinessName && (
                <span>
                  <strong>Store:</strong> {ticket.relatedBusinessName}
                </span>
              )}
              <span>
                <strong>Submitted:</strong> {new Date(ticket.createdAt).toLocaleString()}
              </span>
            </div>
            <p className="text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap leading-relaxed pt-1">
              {ticket.description}
            </p>
            {ticket.attachments?.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {ticket.attachments.map(att => (
                  <button
                    key={att.attachmentId}
                    type="button"
                    onClick={() =>
                      void api.openSupportTicketAttachment(
                        ticket._id,
                        att.attachmentId,
                        att.fileName,
                        true
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-medium hover:bg-neutral-200"
                  >
                    <Download className="w-3 h-3 text-amber-500" /> {att.fileName}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Admin Action Controls: Assign, Priority, Status / Reopen */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-sky-600" /> Support Assignment
              </p>
              <div className="flex gap-2">
                <select
                  value={assignee}
                  onChange={e => setAssignee(e.target.value)}
                  className="flex-1 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                >
                  <option value="">Unassigned</option>
                  {admins.map(a => (
                    <option key={a._id} value={a._id}>
                      {a.name} ({a.role})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAssign()}
                  className="px-3 py-2 rounded-lg bg-neutral-900 text-white text-xs font-bold disabled:opacity-45"
                >
                  Assign
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                Priority Level
              </p>
              <div className="flex gap-2">
                <select
                  value={priority}
                  onChange={e => setPriority(e.target.value as SupportTicketPriority)}
                  className="flex-1 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
                <button
                  type="button"
                  disabled={busy || priority === ticket.priority}
                  onClick={() => void handlePriorityUpdate(priority)}
                  className="px-3 py-2 rounded-lg bg-amber-500 text-neutral-950 text-xs font-bold disabled:opacity-45"
                >
                  Update
                </button>
              </div>
            </div>

            <form
              onSubmit={e => void handleStatusUpdate(e)}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2"
            >
              <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                Workflow Transition
              </p>
              <div className="flex gap-2">
                <select
                  value={targetStatus}
                  onChange={e => setTargetStatus(e.target.value as SupportTicketStatus | '')}
                  className="flex-1 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs"
                >
                  <option value="">Choose next status...</option>
                  {availableStatuses.map(st => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={busy || !targetStatus}
                  className="px-3 py-2 rounded-lg bg-sky-600 text-white text-xs font-bold disabled:opacity-45"
                >
                  Apply
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={statusReason}
                  onChange={e => setStatusReason(e.target.value)}
                  placeholder="Optional transition / reopen note"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-[11px]"
                />
                {['Closed', 'Resolved'].includes(ticket.status) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReopen()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 text-amber-700 text-[11px] font-bold hover:bg-amber-50"
                  >
                    <RotateCcw className="w-3 h-3" /> Reopen
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Conversation & Internal Notes */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" /> Ticket Thread (Public &amp; Internal Notes)
              </h3>
              {hasMoreOlder && (
                <button
                  type="button"
                  onClick={() => void loadMessages(page + 1)}
                  className="text-[11px] font-bold text-amber-600 hover:underline"
                >
                  Load older messages
                </button>
              )}
            </div>

            {loadingMsgs ? (
              <p className="text-xs text-neutral-400 py-4">Loading messages...</p>
            ) : messages.length === 0 ? (
              <p className="text-xs text-neutral-400 py-4">
                No replies or internal notes recorded yet.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {messages.map(m => (
                  <div
                    key={m._id}
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      m.isInternal
                        ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800/70'
                        : 'bg-neutral-50 dark:bg-neutral-800/60 border-neutral-200/70 dark:border-neutral-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                        {m.isInternal && <Lock className="w-3 h-3 text-amber-600" />}
                        {m.senderName} ({m.senderRole})
                        {m.isInternal && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px]">
                            Internal Only
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] text-neutral-400">
                        {new Date(m.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-neutral-700 dark:text-neutral-200 whitespace-pre-wrap">
                      {m.content}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={e => void handleSendReply(e)} className="space-y-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setReplyMode('public')}
                  className={`px-3 py-1 rounded-lg font-bold ${
                    replyMode === 'public'
                      ? 'bg-neutral-900 text-white'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  Public Reply
                </button>
                <button
                  type="button"
                  onClick={() => setReplyMode('internal')}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg font-bold ${
                    replyMode === 'internal'
                      ? 'bg-amber-500 text-neutral-950'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  <Lock className="w-3 h-3" /> Internal Admin Note
                </button>

                {replyMode === 'public' && ticket.status !== 'Closed' && (
                  <select
                    value={replyNextStatus}
                    onChange={e => setReplyNextStatus(e.target.value)}
                    className="ml-auto px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-[11px]"
                  >
                    <option value="">Auto-update status</option>
                    <option value="In Progress">Set In Progress</option>
                    <option value="Waiting for Customer">Set Waiting for Customer</option>
                    <option value="Resolved">Set Resolved</option>
                  </select>
                )}
              </div>

              <div className="flex gap-2">
                <textarea
                  rows={2}
                  disabled={busy || (replyMode === 'public' && ticket.status === 'Closed')}
                  value={replyText}
                  onChange={e => setReplyText(e.target.value)}
                  placeholder={
                    replyMode === 'internal'
                      ? 'Add internal investigation note (never visible to requester)...'
                      : ticket.status === 'Closed'
                        ? 'Reopen ticket before posting public replies.'
                        : 'Write public response to customer/merchant...'
                  }
                  className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-xs resize-none"
                />
                <button
                  type="submit"
                  disabled={
                    busy ||
                    replyText.trim().length < 2 ||
                    (replyMode === 'public' && ticket.status === 'Closed')
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold disabled:opacity-45 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  {replyMode === 'internal' ? 'Save Note' : 'Send Reply'}
                </button>
              </div>
            </form>
          </div>

          {/* Audit Status History */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" /> Ticket Lifecycle &amp; Audit History
            </h3>
            <div className="space-y-1.5">
              {ticket.statusHistory.map((h, i) => (
                <div key={i} className="text-xs border-l-2 border-neutral-300 pl-3 py-0.5">
                  <span className="font-semibold">
                    {h.fromStatus ? `${h.fromStatus} → ` : ''}
                    {h.toStatus}
                  </span>{' '}
                  • {h.reason || 'Updated'} —{' '}
                  <span className="text-neutral-400">
                    {h.changedByName} ({h.changedByRole}) • {new Date(h.timestamp).toLocaleString()}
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
