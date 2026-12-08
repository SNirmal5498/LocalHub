import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  LifeBuoy,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { readFileAsDataUrl, validateClientUploadFile } from '../../utils/fileUpload.js';
import type {
  Order,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketMessageItem,
  SupportTicketPriority,
  SupportTicketStatus,
} from '../../types/index.js';

export const SUPPORT_CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  order_issue: 'Order-related issue',
  payment_issue: 'Payment issue',
  refund_cancellation: 'Refund or cancellation issue',
  delivery_issue: 'Delivery issue',
  product_service: 'Product or service issue',
  account_login: 'Account or login issue',
  merchant_business: 'Merchant / business issue',
  technical_issue: 'Technical issue',
  other: 'Other',
};

export const SUPPORT_STATUS_STYLE: Record<SupportTicketStatus, string> = {
  Open: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300',
  'In Progress': 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300',
  'Waiting for Customer': 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
  Resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300',
  Closed: 'bg-neutral-200 text-neutral-700 border-neutral-300 dark:bg-neutral-800 dark:text-neutral-300',
};

export const SUPPORT_PRIORITY_STYLE: Record<SupportTicketPriority, string> = {
  low: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  medium: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
  high: 'bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300',
  urgent: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
};

interface AttachmentInput {
  fileName: string;
  mimeType: string;
  dataUrl: string;
}

async function fileToAttachmentInput(file: File): Promise<AttachmentInput> {
  const check = await validateClientUploadFile(file, 'support');
  if (!check.valid) {
    throw new Error(check.error);
  }
  const dataUrl = await readFileAsDataUrl(file);
  return {
    fileName: file.name,
    mimeType: check.normalizedMime,
    dataUrl,
  };
}

interface SupportTicketsWorkspaceProps {
  mode: 'customer' | 'merchant';
  businessId?: string;
  businessName?: string;
  initialTicketId?: string;
}

export const SupportTicketsWorkspace: React.FC<SupportTicketsWorkspaceProps> = ({
  mode,
  businessId,
  businessName,
  initialTicketId = '',
}) => {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Filters
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Orders list for linking
  const [linkableOrders, setLinkableOrders] = useState<Order[]>([]);

  // Selected Ticket + Messages
  const [selectedTicketId, setSelectedTicketId] = useState(initialTicketId);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportTicketMessageItem[]>([]);
  const [msgPage, setMsgPage] = useState(1);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);

  // Create Form Modal
  const [showCreate, setShowCreate] = useState(false);
  const [newCategory, setNewCategory] = useState<SupportTicketCategory>(
    mode === 'merchant' ? 'merchant_business' : 'order_issue'
  );
  const [newPriority, setNewPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [newOrderId, setNewOrderId] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newAttachments, setNewAttachments] = useState<AttachmentInput[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Reply & Actions
  const [replyDraft, setReplyDraft] = useState('');
  const [replyAttachments, setReplyAttachments] = useState<AttachmentInput[]>([]);
  const [sendingReply, setSendingReply] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [closingBusy, setClosingBusy] = useState(false);

  // Permitted Open Edit
  const [editingOpen, setEditingOpen] = useState(false);
  const [editSubject, setEditSubject] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const loadTickets = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    const res = await api.getMySupportTickets({
      search: searchQuery || undefined,
      status: statusFilter,
      category: categoryFilter,
      page,
      limit: 12,
    });
    if (res?.success && res.data) {
      const items = (res.data.items || []) as SupportTicket[];
      setTickets(items);
      setPagination({
        page: res.data.pagination?.page || 1,
        totalPages: res.data.pagination?.totalPages || 1,
        total: res.data.pagination?.total || items.length,
      });
      if (!selectedTicketId && items.length > 0) {
        setSelectedTicketId(items[0]._id);
      }
    } else {
      setListError(res?.message || 'Failed to load your support tickets.');
    }
    setLoadingList(false);
  }, [categoryFilter, page, searchQuery, selectedTicketId, statusFilter]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    void (async () => {
      try {
        if (mode === 'merchant' && businessId) {
          const res = await api.getBusinessOrders(businessId, { limit: 30 });
          if (res?.success && Array.isArray(res.data)) {
            setLinkableOrders(res.data);
          }
        } else if (mode === 'customer') {
          const res = await api.getMyOrders();
          if (res?.success && Array.isArray(res.data)) {
            setLinkableOrders(res.data.slice(0, 30));
          }
        }
      } catch {
        // Non-blocking order options lookup
      }
    })();
  }, [businessId, mode]);

  const loadTicketThread = useCallback(async (ticketId: string) => {
    if (!ticketId) {
      setSelectedTicket(null);
      setMessages([]);
      return;
    }
    setLoadingThread(true);
    setThreadError(null);
    const res = await api.getSupportTicketMessages(ticketId, { page: 1, limit: 25 });
    if (res?.success && res.data) {
      setSelectedTicket(res.data.ticket);
      setMessages(res.data.messages || []);
      setMsgPage(1);
      setHasMoreOlder(Boolean(res.data.pagination?.hasMoreOlder));
      setEditingOpen(false);
      setEditSubject(res.data.ticket.subject || '');
      setEditDescription(res.data.ticket.description || '');
    } else {
      setThreadError(res?.message || 'Unable to load support ticket conversation.');
    }
    setLoadingThread(false);
  }, []);

  useEffect(() => {
    if (selectedTicketId) {
      void loadTicketThread(selectedTicketId);
    }
  }, [selectedTicketId, loadTicketThread]);

  const handleLoadOlderMessages = async () => {
    if (!selectedTicketId || !hasMoreOlder) return;
    const nextPage = msgPage + 1;
    const res = await api.getSupportTicketMessages(selectedTicketId, {
      page: nextPage,
      limit: 25,
    });
    if (res?.success && res.data) {
      const older = (res.data.messages || []) as SupportTicketMessageItem[];
      setMessages(prev => {
        const seen = new Set(prev.map(m => m._id));
        return [...older.filter(m => !seen.has(m._id)), ...prev];
      });
      setMsgPage(nextPage);
      setHasMoreOlder(Boolean(res.data.pagination?.hasMoreOlder));
    }
  };

  const handleAttachmentSelect = async (
    files: FileList | null,
    target: 'create' | 'reply',
    maxCount: number
  ) => {
    if (!files || files.length === 0) return;
    try {
      const current = target === 'create' ? newAttachments : replyAttachments;
      const room = Math.max(0, maxCount - current.length);
      if (room === 0) return;
      const sliced = Array.from(files).slice(0, room);
      const encoded = await Promise.all(sliced.map(fileToAttachmentInput));
      if (target === 'create') {
        setNewAttachments(prev => [...prev, ...encoded].slice(0, maxCount));
      } else {
        setReplyAttachments(prev => [...prev, ...encoded].slice(0, maxCount));
      }
    } catch (err: any) {
      setActionBanner({ type: 'err', text: err?.message || 'Could not read attachment file.' });
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    if (newSubject.trim().length < 5) {
      setCreateError('Subject must be at least 5 characters.');
      return;
    }
    if (newDescription.trim().length < 15) {
      setCreateError('Please enter a detailed description of at least 15 characters.');
      return;
    }

    setCreating(true);
    const res = await api.createSupportTicket({
      subject: newSubject.trim(),
      description: newDescription.trim(),
      category: newCategory,
      priority: newPriority,
      relatedOrderId: newOrderId || undefined,
      relatedBusinessId: mode === 'merchant' && businessId ? businessId : undefined,
      attachments: newAttachments.length > 0 ? newAttachments : undefined,
    });
    setCreating(false);

    if (!res?.success || !res.data) {
      setCreateError(res?.message || 'Unable to submit support ticket.');
      return;
    }

    const created = res.data as SupportTicket;
    setShowCreate(false);
    setNewSubject('');
    setNewDescription('');
    setNewOrderId('');
    setNewAttachments([]);
    setSelectedTicketId(created._id);
    setActionBanner({ type: 'ok', text: `Ticket ${created.ticketRef} created.` });
    void loadTickets();
  };

  const handleReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || sendingReply || selectedTicket.status === 'Closed') return;
    if (replyDraft.trim().length < 2) return;

    setSendingReply(true);
    setActionBanner(null);
    const res = await api.replySupportTicket(selectedTicket._id, {
      content: replyDraft.trim(),
      attachments: replyAttachments.length > 0 ? replyAttachments : undefined,
    });
    setSendingReply(false);

    if (!res?.success || !res.data) {
      setActionBanner({ type: 'err', text: res?.message || 'Failed to send reply.' });
      return;
    }

    setReplyDraft('');
    setReplyAttachments([]);
    setSelectedTicket(res.data.ticket);
    setMessages(prev => [...prev, res.data.message]);
    setActionBanner({ type: 'ok', text: 'Reply sent to LocalHub Support.' });
    void loadTickets();
  };

  const handleCloseResolved = async () => {
    if (!selectedTicket || selectedTicket.status !== 'Resolved' || closingBusy) return;
    setClosingBusy(true);
    setActionBanner(null);
    const res = await api.closeSupportTicket(
      selectedTicket._id,
      'Confirmed resolved by requester.'
    );
    setClosingBusy(false);
    if (!res?.success || !res.data) {
      setActionBanner({ type: 'err', text: res?.message || 'Failed to close ticket.' });
      return;
    }
    setSelectedTicket(res.data);
    setActionBanner({ type: 'ok', text: `Ticket ${selectedTicket.ticketRef} closed.` });
    void loadTickets();
  };

  const handleSaveOpenEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || selectedTicket.status !== 'Open') return;
    setSavingEdit(true);
    const res = await api.updateSupportTicketPermitted(selectedTicket._id, {
      subject: editSubject.trim(),
      description: editDescription.trim(),
    });
    setSavingEdit(false);
    if (!res?.success || !res.data) {
      setActionBanner({ type: 'err', text: res?.message || 'Failed to save edits.' });
      return;
    }
    setSelectedTicket(res.data);
    setEditingOpen(false);
    setActionBanner({ type: 'ok', text: 'Ticket details updated.' });
    void loadTickets();
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <LifeBuoy className="w-6 h-6 text-amber-500" />
            {mode === 'merchant' ? 'Merchant Support Center' : 'My Support Tickets'}
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            {mode === 'merchant'
              ? `Submit and track operational, order, settlement, or account tickets for ${businessName || 'your store'}.`
              : 'Get tracked assistance on orders, payments, refunds, deliveries, or your account.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              void loadTickets();
              if (selectedTicketId) void loadTicketThread(selectedTicketId);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-bold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
            New Ticket
          </button>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-semibold flex items-center gap-2 border ${
            actionBanner.type === 'err'
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {actionBanner.type === 'err' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span className="flex-1">{actionBanner.text}</span>
          <button type="button" onClick={() => setActionBanner(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Create Ticket Form Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-neutral-100 dark:border-neutral-800 pb-3">
              <h2 className="text-base font-black text-neutral-900 dark:text-white">
                Open a Support Ticket
              </h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-xs text-rose-700 dark:text-rose-300">
                {createError}
              </div>
            )}

            <form onSubmit={e => void handleCreateSubmit(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                    Category *
                  </label>
                  <select
                    value={newCategory}
                    onChange={e => setNewCategory(e.target.value as SupportTicketCategory)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium"
                  >
                    {Object.entries(SUPPORT_CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                    Priority
                  </label>
                  <select
                    value={newPriority}
                    onChange={e => setNewPriority(e.target.value as 'low' | 'medium' | 'high')}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
              </div>

              {linkableOrders.length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                    Related Order (Optional)
                  </label>
                  <select
                    value={newOrderId}
                    onChange={e => setNewOrderId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium"
                  >
                    <option value="">No specific order linked</option>
                    {linkableOrders.map(ord => (
                      <option key={ord._id} value={ord._id}>
                        #{ord.orderNumber} — {ord.orderStatus} (₹{Number(ord.totalAmount || 0).toFixed(0)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                  Subject * (min 5 chars)
                </label>
                <input
                  type="text"
                  maxLength={180}
                  required
                  value={newSubject}
                  onChange={e => setNewSubject(e.target.value)}
                  placeholder="Brief summary of your issue"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                  Detailed Description * (min 15 chars)
                </label>
                <textarea
                  rows={4}
                  maxLength={3000}
                  required
                  value={newDescription}
                  onChange={e => setNewDescription(e.target.value)}
                  placeholder="Explain what happened and include helpful details..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium resize-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1.5">
                  Supporting Attachments (Optional, PDF/PNG/JPG/WEBP up to 3 files · Max 10 MB)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800">
                    <Paperclip className="w-3.5 h-3.5 text-amber-500" />
                    Attach File
                    <input
                      type="file"
                      multiple
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={e => void handleAttachmentSelect(e.target.files, 'create', 3)}
                    />
                  </label>
                  {newAttachments.map((att, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px]"
                    >
                      {att.fileName}
                      <button
                        type="button"
                        onClick={() =>
                          setNewAttachments(prev => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-black disabled:opacity-50"
                >
                  {creating ? 'Submitting...' : 'Submit Ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <form
        onSubmit={e => {
          e.preventDefault();
          setPage(1);
          setSearchQuery(searchInput.trim());
        }}
        className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex flex-wrap items-center gap-3"
      >
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder="Search by ticket ref (SUP-...), subject, or order #..."
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
          />
        </div>

        <select
          value={statusFilter}
          onChange={e => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium"
        >
          <option value="all">All Statuses</option>
          <option value="Open">Open</option>
          <option value="In Progress">In Progress</option>
          <option value="Waiting for Customer">Waiting for Customer</option>
          <option value="Resolved">Resolved</option>
          <option value="Closed">Closed</option>
        </select>

        <select
          value={categoryFilter}
          onChange={e => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-medium"
        >
          <option value="all">All Categories</option>
          {Object.entries(SUPPORT_CATEGORY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>

        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-neutral-800 text-white text-xs font-bold"
        >
          Search
        </button>
      </form>

      {/* Split Workspace: Ticket List + Conversation Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs font-bold text-neutral-700 dark:text-neutral-300">
            <span>Submitted Tickets ({pagination.total})</span>
            {pagination.totalPages > 1 && (
              <span>
                Page {pagination.page}/{pagination.totalPages}
              </span>
            )}
          </div>

          {loadingList && tickets.length === 0 ? (
            <div className="py-14 text-center text-xs text-neutral-500">
              <Loader2 className="w-5 h-5 animate-spin text-amber-500 mx-auto mb-2" />
              Loading tickets...
            </div>
          ) : listError ? (
            <div className="p-6 text-center text-xs text-rose-600">{listError}</div>
          ) : tickets.length === 0 ? (
            <div className="py-14 px-5 text-center space-y-2">
              <LifeBuoy className="w-8 h-8 text-neutral-300 dark:text-neutral-700 mx-auto" />
              <p className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                No support tickets yet
              </p>
              <p className="text-[11px] text-neutral-500">
                Click &ldquo;New Ticket&rdquo; whenever you need assistance from LocalHub Support.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-[36rem] overflow-y-auto">
              {tickets.map(t => {
                const isSelected = t._id === selectedTicketId;
                return (
                  <button
                    key={t._id}
                    type="button"
                    onClick={() => setSelectedTicketId(t._id)}
                    className={`w-full text-left p-4 space-y-1.5 transition-colors ${
                      isSelected
                        ? 'bg-amber-50/70 dark:bg-amber-950/20 border-l-4 border-l-amber-500'
                        : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-400">
                        {t.ticketRef}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          SUPPORT_STATUS_STYLE[t.status]
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                      {t.subject}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-neutral-500">
                      <span className={`px-1.5 py-0.5 rounded font-bold uppercase ${SUPPORT_PRIORITY_STYLE[t.priority]}`}>
                        {t.priority}
                      </span>
                      <span>{SUPPORT_CATEGORY_LABELS[t.category]}</span>
                      {t.relatedOrderNumber && <span>· Order #{t.relatedOrderNumber}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {pagination.totalPages > 1 && (
            <div className="p-3 border-t border-neutral-100 dark:border-neutral-800 flex justify-between text-xs">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage(p => p + 1)}
                className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </div>

        {/* Right: Ticket Thread & Controls */}
        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
          {!selectedTicketId ? (
            <div className="py-20 text-center text-xs text-neutral-500">
              Select a support ticket from the list to inspect responses and reply.
            </div>
          ) : loadingThread ? (
            <div className="py-20 text-center text-xs text-neutral-500">
              <Loader2 className="w-5 h-5 animate-spin text-amber-500 mx-auto mb-2" />
              Loading ticket conversation...
            </div>
          ) : threadError || !selectedTicket ? (
            <div className="p-6 text-center text-xs text-rose-600">
              {threadError || 'Ticket could not be loaded.'}
            </div>
          ) : (
            <div className="flex flex-col">
              {/* Ticket Header Summary */}
              <div className="p-5 border-b border-neutral-100 dark:border-neutral-800 space-y-3 bg-neutral-50/60 dark:bg-neutral-950/30">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono font-black text-amber-600 dark:text-amber-400">
                        {selectedTicket.ticketRef}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          SUPPORT_STATUS_STYLE[selectedTicket.status]
                        }`}
                      >
                        {selectedTicket.status}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          SUPPORT_PRIORITY_STYLE[selectedTicket.priority]
                        }`}
                      >
                        {selectedTicket.priority} priority
                      </span>
                    </div>
                    <h2 className="text-base font-black text-neutral-900 dark:text-white mt-1">
                      {selectedTicket.subject}
                    </h2>
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      {SUPPORT_CATEGORY_LABELS[selectedTicket.category]}
                      {selectedTicket.relatedOrderNumber
                        ? ` · Order #${selectedTicket.relatedOrderNumber}`
                        : ''}
                      {selectedTicket.assignedAdminName
                        ? ` · Assigned to ${selectedTicket.assignedAdminName}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {selectedTicket.status === 'Open' && (
                      <button
                        type="button"
                        onClick={() => setEditingOpen(v => !v)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-[11px] font-bold"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                    )}
                    {selectedTicket.status === 'Resolved' && (
                      <button
                        type="button"
                        disabled={closingBusy}
                        onClick={() => void handleCloseResolved()}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-50"
                      >
                        {closingBusy ? 'Closing...' : 'Close Resolved Ticket'}
                      </button>
                    )}
                  </div>
                </div>

                {editingOpen && selectedTicket.status === 'Open' ? (
                  <form onSubmit={e => void handleSaveOpenEdit(e)} className="space-y-2.5 pt-2">
                    <input
                      type="text"
                      value={editSubject}
                      onChange={e => setEditSubject(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                    />
                    <textarea
                      rows={3}
                      value={editDescription}
                      onChange={e => setEditDescription(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingOpen(false)}
                        className="px-3 py-1.5 rounded-lg border text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingEdit}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-500 text-neutral-950 text-xs font-bold"
                      >
                        {savingEdit ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="text-xs text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap leading-relaxed">
                    {selectedTicket.description}
                  </p>
                )}

                {selectedTicket.attachments?.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {selectedTicket.attachments.map(att => (
                      <button
                        key={att.attachmentId}
                        type="button"
                        onClick={() =>
                          void api.openSupportTicketAttachment(
                            selectedTicket._id,
                            att.attachmentId,
                            att.fileName
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-100"
                      >
                        <Download className="w-3 h-3 text-amber-500" />
                        {att.fileName}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Conversation Thread */}
              <div className="p-4 space-y-3 max-h-96 overflow-y-auto bg-neutral-50/40 dark:bg-neutral-950/30">
                {hasMoreOlder && (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={() => void handleLoadOlderMessages()}
                      className="px-3 py-1 rounded-full border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-[11px] font-bold"
                    >
                      Load older replies
                    </button>
                  </div>
                )}

                {messages.length === 0 ? (
                  <p className="text-center py-8 text-xs text-neutral-500">
                    No support replies yet. Add a reply below if you have extra details to share.
                  </p>
                ) : (
                  messages.map(m => {
                    const isStaff = m.senderRole === 'superadmin' || m.senderRole === 'admin';
                    return (
                      <div
                        key={m._id}
                        className={`p-3.5 rounded-2xl border text-xs space-y-1.5 ${
                          isStaff
                            ? 'bg-white dark:bg-neutral-800 border-amber-300/70 dark:border-amber-800/60'
                            : 'bg-amber-500/10 border-amber-500/20 ml-6'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-neutral-900 dark:text-white">
                            {isStaff ? `${m.senderName} (LocalHub Support)` : `${m.senderName} (You)`}
                          </span>
                          <span className="text-[10px] text-neutral-400 flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5" />
                            {new Date(m.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-neutral-700 dark:text-neutral-200 whitespace-pre-wrap">
                          {m.content}
                        </p>
                        {m.attachments?.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {m.attachments.map(att => (
                              <button
                                key={att.attachmentId}
                                type="button"
                                onClick={() =>
                                  void api.openSupportTicketAttachment(
                                    selectedTicket._id,
                                    att.attachmentId,
                                    att.fileName
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 text-[10px]"
                              >
                                <Download className="w-2.5 h-2.5" /> {att.fileName}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Composer or Closed Banner */}
              {selectedTicket.status === 'Closed' ? (
                <div className="p-4 border-t border-neutral-100 dark:border-neutral-800 bg-neutral-100/70 dark:bg-neutral-950/60 text-xs text-neutral-600 dark:text-neutral-400 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-neutral-400 shrink-0" />
                  <span>
                    This ticket is Closed and cannot receive new replies. Submit a new ticket if you encounter a new issue.
                  </span>
                </div>
              ) : (
                <form
                  onSubmit={e => void handleReplySubmit(e)}
                  className="p-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2.5"
                >
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={replyDraft}
                    onChange={e => setReplyDraft(e.target.value)}
                    placeholder="Write a reply to LocalHub Support..."
                    className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs resize-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold cursor-pointer">
                        <Paperclip className="w-3 h-3 text-amber-500" />
                        Attach
                        <input
                          type="file"
                          multiple
                          accept=".pdf,.png,.jpg,.jpeg,.webp"
                          className="hidden"
                          onChange={e => void handleAttachmentSelect(e.target.files, 'reply', 2)}
                        />
                      </label>
                      {replyAttachments.map((att, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px]"
                        >
                          {att.fileName}
                          <button
                            type="button"
                            onClick={() =>
                              setReplyAttachments(prev => prev.filter((_, i) => i !== idx))
                            }
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>

                    <button
                      type="submit"
                      disabled={sendingReply || replyDraft.trim().length < 2}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-bold disabled:opacity-45"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {sendingReply ? 'Sending...' : 'Send Reply'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
