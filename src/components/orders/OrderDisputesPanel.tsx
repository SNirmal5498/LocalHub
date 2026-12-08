import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { readFileAsDataUrl, validateClientUploadFile } from '../../utils/fileUpload.js';
import {
  DisputeAttachmentInput,
  DisputeCategory,
  DisputeRecord,
  DisputeStatus,
} from '../../types/index.js';

interface Props {
  orderId: string;
  orderNumber: string;
  viewerRole: 'customer' | 'merchant';
}

const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  product_not_received: 'Product Not Received',
  incorrect_or_damaged: 'Incorrect or Damaged Product',
  order_cancellation_issue: 'Order Cancellation Issue',
  refund_not_received: 'Refund Not Received',
  payment_issue: 'Payment Issue',
  merchant_customer_complaint: 'Merchant / Customer Complaint',
  other: 'Other Issue',
};

const STATUS_STYLE: Record<DisputeStatus, string> = {
  open: 'bg-rose-50 text-rose-700 border-rose-200',
  under_review: 'bg-blue-50 text-blue-700 border-blue-200',
  awaiting_customer: 'bg-amber-50 text-amber-700 border-amber-200',
  awaiting_merchant: 'bg-purple-50 text-purple-700 border-purple-200',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-slate-100 text-slate-700 border-slate-300',
  closed: 'bg-slate-200 text-slate-800 border-slate-300',
};

async function fileToAttachmentInput(file: File): Promise<DisputeAttachmentInput> {
  const check = await validateClientUploadFile(file, 'dispute');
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

export const OrderDisputesPanel: React.FC<Props> = ({
  orderId,
  orderNumber,
  viewerRole,
}) => {
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [category, setCategory] = useState<DisputeCategory>('product_not_received');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [attachments, setAttachments] = useState<DisputeAttachmentInput[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyBusyId, setReplyBusyId] = useState<string | null>(null);

  const loadOrderDisputes = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res =
      viewerRole === 'customer'
        ? await api.getMyDisputes({ orderId, limit: 20 })
        : await api.getMerchantDisputes({ orderId, limit: 20 });

    if (res.success && res.data?.items) {
      setDisputes(res.data.items);
    } else if (!res.success) {
      setError(res.message || 'Could not load order disputes.');
    }
    setLoading(false);
  }, [orderId, viewerRole]);

  useEffect(() => {
    void loadOrderDisputes();
  }, [loadOrderDisputes]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 3);
    if (files.length === 0) return;
    try {
      const converted = await Promise.all(files.map(fileToAttachmentInput));
      setAttachments(converted);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Unable to process selected files.');
    }
  };

  const handleCreateDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await api.createCustomerDispute({
      orderId,
      category,
      subject: subject.trim(),
      description: description.trim(),
      attachments: attachments.length > 0 ? attachments : undefined,
    });
    setSubmitting(false);
    if (!res.success) {
      setError(res.message || 'Could not submit dispute.');
      return;
    }
    setShowCreateForm(false);
    setSubject('');
    setDescription('');
    setAttachments([]);
    await loadOrderDisputes();
  };

  const handleSendReply = async (disputeId: string) => {
    const body = (replyDrafts[disputeId] || '').trim();
    if (body.length < 2) return;
    setReplyBusyId(disputeId);
    setError(null);
    const res = await api.postDisputeMessage(disputeId, { body });
    setReplyBusyId(null);
    if (!res.success) {
      setError(res.message || 'Could not send message.');
      return;
    }
    setReplyDrafts((prev) => ({ ...prev, [disputeId]: '' }));
    await loadOrderDisputes();
  };

  return (
    <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-500" /> Order Disputes & Support Resolution
          </h3>
          <p className="text-xs text-neutral-500 mt-0.5">
            {viewerRole === 'customer'
              ? `Report delivery, item, cancellation, or payment issues for Order #${orderNumber}.`
              : `View and respond to customer disputes opened on Order #${orderNumber}.`}
          </p>
        </div>

        {viewerRole === 'customer' && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-semibold text-xs"
          >
            <Plus className="w-3.5 h-3.5" /> {showCreateForm ? 'Close Form' : 'Raise a Dispute'}
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 px-3.5 py-2.5 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {viewerRole === 'customer' && showCreateForm && (
        <form
          onSubmit={handleCreateDispute}
          className="rounded-xl border border-amber-200/80 dark:border-amber-900/40 bg-amber-50/40 dark:bg-amber-950/15 p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Issue Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DisputeCategory)}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
              >
                {(Object.keys(DISPUTE_CATEGORY_LABELS) as DisputeCategory[]).map((key) => (
                  <option key={key} value={key}>
                    {DISPUTE_CATEGORY_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Summary Subject
              </label>
              <input
                type="text"
                required
                minLength={4}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief title of the issue..."
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Detailed Explanation
            </label>
            <textarea
              rows={3}
              required
              minLength={10}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain what went wrong so our team and merchant can investigate..."
              className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Optional Supporting Evidence (up to 3 files: PNG, JPG, WEBP, PDF · Max 10 MB)
            </label>
            <input
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,.pdf"
              onChange={(e) => void handleFileChange(e)}
              className="text-xs text-neutral-600"
            />
            {attachments.length > 0 && (
              <p className="text-[11px] text-emerald-700 mt-1 flex items-center gap-1">
                <Paperclip className="w-3 h-3" /> {attachments.length} file(s) attached
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 rounded-lg bg-neutral-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-xs font-semibold disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Dispute'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-xs text-neutral-400">Checking order disputes...</p>
      ) : disputes.length === 0 ? (
        <p className="text-xs text-neutral-500">No disputes filed for this order.</p>
      ) : (
        <div className="space-y-3">
          {disputes.map((d) => {
            const isClosed = ['resolved', 'rejected', 'closed'].includes(d.status);
            return (
              <div
                key={d._id}
                className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-neutral-900 dark:text-white">
                        {d.disputeNumber}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${
                          STATUS_STYLE[d.status]
                        }`}
                      >
                        {d.status.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        {DISPUTE_CATEGORY_LABELS[d.category]}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-200 mt-1">
                      {d.subject}
                    </p>
                  </div>
                  {d.linkedRefundReference && (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Refund: {d.linkedRefundReference}
                    </span>
                  )}
                </div>

                {d.infoRequestMessage && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    <strong>Platform Information Request:</strong> {d.infoRequestMessage}
                  </div>
                )}

                {d.resolutionReason && isClosed && (
                  <div className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900">
                    <strong>Resolution:</strong> {d.resolutionReason}
                  </div>
                )}

                {Array.isArray(d.attachments) && d.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {d.attachments.map((att) => (
                      <button
                        key={att.attachmentId}
                        type="button"
                        onClick={() =>
                          void api.openDisputeAttachment(d._id, att.attachmentId, att.fileName, false)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 text-[11px] font-medium hover:bg-neutral-50"
                      >
                        <Download className="w-3 h-3 text-amber-600" />
                        {att.fileName}
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {d.messages.map((m) => (
                    <div
                      key={m.messageId}
                      className="text-xs p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-800/60"
                    >
                      <span className="font-semibold text-neutral-900 dark:text-white">
                        {m.senderName} ({m.senderRole}):
                      </span>{' '}
                      <span className="text-neutral-700 dark:text-neutral-300">{m.body}</span>
                    </div>
                  ))}
                </div>

                {!isClosed && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={replyDrafts[d._id] || ''}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({ ...prev, [d._id]: e.target.value }))
                      }
                      placeholder="Reply with additional details..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                    />
                    <button
                      type="button"
                      disabled={replyBusyId === d._id || (replyDrafts[d._id] || '').trim().length < 2}
                      onClick={() => void handleSendReply(d._id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-xs font-semibold disabled:opacity-40"
                    >
                      <Send className="w-3 h-3" /> Send
                    </button>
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
