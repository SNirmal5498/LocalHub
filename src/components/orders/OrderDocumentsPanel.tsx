import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  FileText,
  Info,
  Loader2,
  Receipt,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { FinancialDocumentRecord, OrderDocumentsResponse } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

interface OrderDocumentsPanelProps {
  orderId: string;
  orderNumber?: string;
  paymentStatus?: string;
  refundCountHint?: number;
  viewerRole?: 'customer' | 'merchant' | 'admin';
  onRetryFailedDocument?: (docId: string) => Promise<void>;
}

const DOC_TYPE_STYLE: Record<
  FinancialDocumentRecord['documentType'],
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  invoice: {
    label: 'Order Invoice',
    badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300',
    icon: FileText,
  },
  payment_receipt: {
    label: 'Payment Receipt',
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    icon: Receipt,
  },
  refund_receipt: {
    label: 'Refund Confirmation',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
    icon: RotateCcw,
  },
  credit_note: {
    label: 'Credit Adjustment Note',
    badgeClass: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
    icon: FileCheck2,
  },
};

export const OrderDocumentsPanel: React.FC<OrderDocumentsPanelProps> = ({
  orderId,
  orderNumber,
  paymentStatus,
  refundCountHint = 0,
  viewerRole = 'customer',
}) => {
  const [data, setData] = useState<OrderDocumentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null
  );

  const loadDocuments = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.getOrderDocuments(orderId);
      if (res.success && res.data) {
        setData(res.data as OrderDocumentsResponse);
      } else {
        setError(res.message || 'Unable to load invoices and receipts.');
      }
    } catch {
      setError('Unable to load order documents right now.');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments, paymentStatus, refundCountHint]);

  const handleDownload = async (doc: FinancialDocumentRecord) => {
    setDownloadingId(doc._id);
    setDownloadFeedback(null);
    try {
      const res = await api.downloadOrderDocumentPdf(
        orderId,
        doc._id,
        `${doc.documentNumber}.pdf`
      );
      if (!res.success) {
        setDownloadFeedback({
          type: 'error',
          text: res.message || `Failed to download ${doc.documentNumber}.`,
        });
      } else {
        setDownloadFeedback({
          type: 'success',
          text: `Downloaded ${res.filename || `${doc.documentNumber}.pdf`}.`,
        });
        await loadDocuments();
      }
    } catch {
      setDownloadFeedback({
        type: 'error',
        text: 'Document PDF download failed unexpectedly. Please try again.',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleAdminRetry = async (docId: string) => {
    setDownloadingId(docId);
    setDownloadFeedback(null);
    try {
      const res = await api.retryAdminDocument(docId);
      if (res.success) {
        setDownloadFeedback({
          type: 'success',
          text: res.message || 'PDF generation recovered cleanly.',
        });
        await loadDocuments();
      } else {
        setDownloadFeedback({
          type: 'error',
          text: res.message || 'Retry failed.',
        });
      }
    } finally {
      setDownloadingId(null);
    }
  };

  const invoiceDoc = data?.documents.find(d => d.documentType === 'invoice');

  return (
    <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5 space-y-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            Invoices &amp; Payment Receipts
          </h3>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Verified billing records for order{' '}
            <span className="font-mono font-semibold text-neutral-700 dark:text-neutral-300">
              {data?.orderNumber || orderNumber || orderId}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={loadDocuments}
          disabled={loading}
          className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          title="Refresh document status"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {downloadFeedback && (
        <div
          className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs font-medium ${
            downloadFeedback.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
              : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
          }`}
        >
          {downloadFeedback.type === 'error' ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          )}
          <span>{downloadFeedback.text}</span>
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 py-4 text-xs text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
          <span>Loading verified documents...</span>
        </div>
      ) : error ? (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadDocuments}
            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700"
          >
            Retry
          </button>
        </div>
      ) : data ? (
        <div className="space-y-3">
          {/* Tax vs Non-Tax Compliance Disclosure */}
          {invoiceDoc && (
            <div
              className={`rounded-xl px-3 py-2 text-xs flex items-start gap-2 ${
                invoiceDoc.isTaxInvoice
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  : 'bg-neutral-50 dark:bg-neutral-800/70 border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">
                  {invoiceDoc.isTaxInvoice ? 'Verified Tax Invoice Eligible: ' : 'Non-Tax Order Invoice: '}
                </span>
                <span>
                  {invoiceDoc.isTaxInvoice
                    ? `Issued with verified seller Tax ID (${invoiceDoc.sellerSnapshot?.taxId || 'Verified'}) and order tax breakdown.`
                    : `Issued as a non-tax order summary (${
                        invoiceDoc.complianceFlags?.missingFields?.length
                          ? `missing ${invoiceDoc.complianceFlags.missingFields.join(', ')}`
                          : 'seller tax registration or tax rate details not configured'
                      }).`}
                </span>
              </div>
            </div>
          )}

          {/* Receipt Availability Restriction Disclosure for Unpaid/Failed Orders */}
          {!data.eligibility.receiptAvailable && data.eligibility.receiptUnavailableReason && (
            <div className="rounded-xl px-3 py-2 text-xs bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Payment Receipt Unavailable: </span>
                <span>{data.eligibility.receiptUnavailableReason}</span>
              </div>
            </div>
          )}

          {/* Pending Unsettled Refund Notice */}
          {data.eligibility.hasPendingUnsettledRefund && (
            <div className="rounded-xl px-3 py-2 text-xs bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 flex items-start gap-2">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                A refund request is currently in progress. Refund confirmation receipts and credit adjustment notes are generated once the refund succeeds.
              </span>
            </div>
          )}

          {/* Issued Documents List */}
          <div className="space-y-2">
            {data.documents.map(doc => {
              const style = DOC_TYPE_STYLE[doc.documentType];
              const Icon = style.icon;
              const isBusy = downloadingId === doc._id;
              const docAmount =
                doc.refundSummary?.refundAmount !== undefined
                  ? doc.refundSummary.refundAmount
                  : doc.documentType === 'payment_receipt'
                    ? doc.financialSummary.paidAmount || doc.financialSummary.totalAmount
                    : doc.financialSummary.totalAmount;

              return (
                <div
                  key={doc._id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/40 px-3.5 py-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${style.badgeClass}`}
                      >
                        <Icon className="w-3 h-3" />
                        {style.label}
                      </span>
                      <span className="font-mono text-xs font-bold text-neutral-900 dark:text-white">
                        {doc.documentNumber}
                      </span>
                      {doc.generationStatus === 'failed' && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300">
                          Render Error Recorded
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                      <span>Issued {new Date(doc.issueDate).toLocaleDateString('en-IN')}</span>
                      <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                        {doc.documentType === 'credit_note' ? `-${formatCurrency(docAmount)}` : formatCurrency(docAmount)}
                      </span>
                      {doc.parentDocumentNumber && (
                        <span className="font-mono text-[10px] text-purple-700 dark:text-purple-300">
                          Linked to {doc.parentDocumentNumber}
                        </span>
                      )}
                      {doc.refundReference && (
                        <span className="font-mono text-[10px]">Ref: {doc.refundReference}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {viewerRole === 'admin' && doc.generationStatus === 'failed' && (
                      <button
                        type="button"
                        onClick={() => handleAdminRetry(doc._id)}
                        disabled={isBusy}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                        Retry PDF
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDownload(doc)}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50 transition-colors"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {isBusy ? 'Preparing PDF...' : 'Download PDF'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
};
