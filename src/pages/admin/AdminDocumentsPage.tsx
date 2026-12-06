import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  Landmark,
  Loader2,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  AdminDocumentsDashboardData,
  FinancialDocumentRecord,
  FinancialDocumentType,
  PlatformDocumentConfig,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

const TYPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All Documents' },
  { value: 'invoice', label: 'Order Invoices' },
  { value: 'payment_receipt', label: 'Payment Receipts' },
  { value: 'refund_receipt', label: 'Refund Receipts' },
  { value: 'credit_note', label: 'Credit Notes' },
];

const DOC_BADGE: Record<FinancialDocumentType, string> = {
  invoice: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300',
  payment_receipt: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  refund_receipt: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  credit_note: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
};

const DOC_LABEL: Record<FinancialDocumentType, string> = {
  invoice: 'Order Invoice',
  payment_receipt: 'Payment Receipt',
  refund_receipt: 'Refund Receipt',
  credit_note: 'Credit Note',
};

export const AdminDocumentsPage: React.FC = () => {
  const [data, setData] = useState<AdminDocumentsDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [q, setQ] = useState('');
  const [documentType, setDocumentType] = useState('all');
  const [generationStatus, setGenerationStatus] = useState('all');
  const [businessId, setBusinessId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [configOpen, setConfigOpen] = useState(false);
  const [configLoading, setConfigLoading] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configForm, setConfigForm] = useState<PlatformDocumentConfig>({
    invoicePrefix: 'LH-INV',
    receiptPrefix: 'LH-RCT',
    refundPrefix: 'LH-RFN',
    creditNotePrefix: 'LH-CN',
    platformBrandName: 'LocalHub Marketplace',
    platformSupportEmail: 'support@localhub.platform',
  });

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getAdminDocuments({
        q: q.trim() || undefined,
        documentType,
        generationStatus,
        businessId: businessId || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        page,
        limit: 20,
      });
      if (res.success && res.data) {
        setData(res.data as AdminDocumentsDashboardData);
      } else {
        setError(res.message || 'Failed to load financial documents.');
      }
    } catch {
      setError('Failed to connect to financial documents service.');
    } finally {
      setLoading(false);
    }
  }, [q, documentType, generationStatus, businessId, startDate, endDate, page]);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  const loadConfig = async () => {
    setConfigLoading(true);
    try {
      const res = await api.getAdminDocumentConfig();
      if (res.success && res.data) {
        setConfigForm(res.data as PlatformDocumentConfig);
      }
    } finally {
      setConfigLoading(false);
    }
  };

  const handleToggleConfig = () => {
    const next = !configOpen;
    setConfigOpen(next);
    if (next) {
      loadConfig();
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setBanner(null);
    try {
      const res = await api.updateAdminDocumentConfig(configForm);
      if (res.success && res.data) {
        setConfigForm(res.data as PlatformDocumentConfig);
        setBanner({ type: 'success', text: res.message || 'Document numbering configuration updated.' });
        setConfigOpen(false);
      } else {
        setBanner({ type: 'error', text: res.message || 'Could not update configuration.' });
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDownloadPdf = async (doc: FinancialDocumentRecord) => {
    setBusyId(doc._id);
    setBanner(null);
    try {
      const res = await api.downloadAdminDocumentPdf(doc._id, `${doc.documentNumber}.pdf`);
      if (!res.success) {
        setBanner({ type: 'error', text: res.message || `Failed rendering ${doc.documentNumber}.` });
      } else {
        setBanner({ type: 'success', text: `Downloaded ${res.filename || `${doc.documentNumber}.pdf`}.` });
      }
      await loadDocuments();
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryPdf = async (doc: FinancialDocumentRecord) => {
    setBusyId(doc._id);
    setBanner(null);
    try {
      const res = await api.retryAdminDocument(doc._id);
      if (res.success) {
        setBanner({
          type: 'success',
          text: res.message || `Regenerated ${doc.documentNumber} successfully.`,
        });
      } else {
        setBanner({ type: 'error', text: res.message || 'PDF regeneration failed.' });
      }
      await loadDocuments();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2.5">
            <FileText className="w-6 h-6 text-sky-600" />
            Invoices, Receipts &amp; Credit Notes
          </h1>
          <p className="text-xs text-neutral-500 mt-1">
            Platform registry of immutable customer order invoices, verified payment receipts, refund confirmations, and credit adjustment notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/settlements"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Landmark className="w-3.5 h-3.5 text-amber-600" />
            Merchant Settlements
            <ExternalLink className="w-3 h-3 opacity-60" />
          </Link>
          <button
            type="button"
            onClick={handleToggleConfig}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Settings className="w-3.5 h-3.5" />
            Prefixes &amp; Branding
          </button>
          <button
            type="button"
            onClick={loadDocuments}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-start gap-2 rounded-xl px-4 py-3 text-xs font-semibold border ${
            banner.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {banner.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Prefix & Branding Config Drawer */}
      {configOpen && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Document Sequence Prefixes &amp; Platform Branding
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Controls prefixes for newly issued numbers. Already issued document numbers remain immutable forever.
              </p>
            </div>
            {configLoading && <Loader2 className="w-4 h-4 animate-spin text-sky-600" />}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">Invoice Prefix</span>
              <input
                type="text"
                value={configForm.invoicePrefix}
                onChange={e => setConfigForm(f => ({ ...f, invoicePrefix: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">Receipt Prefix</span>
              <input
                type="text"
                value={configForm.receiptPrefix}
                onChange={e => setConfigForm(f => ({ ...f, receiptPrefix: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">Refund Receipt Prefix</span>
              <input
                type="text"
                value={configForm.refundPrefix}
                onChange={e => setConfigForm(f => ({ ...f, refundPrefix: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">Credit Note Prefix</span>
              <input
                type="text"
                value={configForm.creditNotePrefix}
                onChange={e => setConfigForm(f => ({ ...f, creditNotePrefix: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">Platform Brand Name</span>
              <input
                type="text"
                value={configForm.platformBrandName}
                onChange={e => setConfigForm(f => ({ ...f, platformBrandName: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-neutral-600 dark:text-neutral-300">Support Email</span>
              <input
                type="email"
                value={configForm.platformSupportEmail}
                onChange={e => setConfigForm(f => ({ ...f, platformSupportEmail: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingConfig}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {savingConfig ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs text-neutral-500">
            <span>Order Invoices</span>
            <FileText className="w-4 h-4 text-sky-600" />
          </div>
          <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1.5">
            {data?.summary.totalInvoices ?? '—'}
          </p>
        </div>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs text-neutral-500">
            <span>Verified Receipts</span>
            <Receipt className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1.5">
            {data?.summary.totalReceipts ?? '—'}
          </p>
        </div>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs text-neutral-500">
            <span>Refund &amp; Credit Notes</span>
            <FileCheck2 className="w-4 h-4 text-purple-600" />
          </div>
          <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1.5">
            {data?.summary.totalRefundAndCreditNotes ?? '—'}
          </p>
        </div>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs text-neutral-500">
            <span>Render Failures</span>
            <AlertCircle className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1.5">
            {data?.summary.failedGenerationCount ?? '—'}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search doc #, order #, seller, customer, refund ref..."
            value={q}
            onChange={e => {
              setPage(1);
              setQ(e.target.value);
            }}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
          />
        </div>
        <select
          value={documentType}
          onChange={e => {
            setPage(1);
            setDocumentType(e.target.value);
          }}
          className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
        >
          {TYPE_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          value={generationStatus}
          onChange={e => {
            setPage(1);
            setGenerationStatus(e.target.value);
          }}
          className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
        >
          <option value="all">All Statuses</option>
          <option value="ready">Ready</option>
          <option value="failed">Render Failed</option>
        </select>
        <select
          value={businessId}
          onChange={e => {
            setPage(1);
            setBusinessId(e.target.value);
          }}
          className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
        >
          <option value="">All Stores</option>
          {(data?.businesses || []).map(b => (
            <option key={b._id} value={b._id}>
              {b.name}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <input
            type="date"
            value={startDate}
            onChange={e => {
              setPage(1);
              setStartDate(e.target.value);
            }}
            className="w-full px-2 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-[11px]"
            title="Start Date"
          />
          <input
            type="date"
            value={endDate}
            onChange={e => {
              setPage(1);
              setEndDate(e.target.value);
            }}
            className="w-full px-2 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-[11px]"
            title="End Date"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
        {error ? (
          <div className="p-6 text-xs text-rose-600 font-semibold">{error}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-[11px] uppercase tracking-wider text-neutral-500">
                  <th className="py-3 px-4">Document #</th>
                  <th className="py-3 px-4">Type &amp; Compliance</th>
                  <th className="py-3 px-4">Order / Linked Ref</th>
                  <th className="py-3 px-4">Store &amp; Customer</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {!data || data.items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-neutral-500">
                      {loading ? 'Loading documents...' : 'No financial documents match your current filters.'}
                    </td>
                  </tr>
                ) : (
                  data.items.map(doc => {
                    const isBusy = busyId === doc._id;
                    const amt =
                      doc.refundSummary?.refundAmount !== undefined
                        ? doc.refundSummary.refundAmount
                        : doc.documentType === 'payment_receipt'
                          ? doc.financialSummary.paidAmount || doc.financialSummary.totalAmount
                          : doc.financialSummary.totalAmount;

                    return (
                      <tr key={doc._id} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-neutral-900 dark:text-white">
                            {doc.documentNumber}
                          </div>
                          <div className="text-[11px] text-neutral-500">
                            {new Date(doc.issueDate).toLocaleString('en-IN')}
                          </div>
                        </td>
                        <td className="py-3 px-4 space-y-1">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              DOC_BADGE[doc.documentType]
                            }`}
                          >
                            {DOC_LABEL[doc.documentType]}
                          </span>
                          <div className="text-[10px] text-neutral-500">
                            {doc.documentType === 'invoice'
                              ? doc.isTaxInvoice
                                ? `Tax Invoice (${doc.sellerSnapshot?.taxId || 'Verified'})`
                                : 'Non-Tax Order Invoice'
                              : doc.paymentSummary.paymentMethod.toUpperCase()}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                            {doc.orderNumber}
                          </div>
                          {doc.parentDocumentNumber && (
                            <div className="text-[10px] text-purple-600 dark:text-purple-400 font-mono">
                              Parent: {doc.parentDocumentNumber}
                            </div>
                          )}
                          {doc.refundReference && (
                            <div className="text-[10px] text-neutral-500 font-mono">
                              Refund Ref: {doc.refundReference}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-neutral-900 dark:text-white">
                            {doc.sellerSnapshot?.businessName || '—'}
                          </div>
                          <div className="text-[11px] text-neutral-500">
                            {doc.customerSnapshot?.customerName || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-neutral-900 dark:text-white">
                          {doc.documentType === 'credit_note'
                            ? `-${formatCurrency(amt)}`
                            : formatCurrency(amt)}
                        </td>
                        <td className="py-3 px-4">
                          {doc.generationStatus === 'failed' ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300 text-[11px] font-bold">
                                <AlertCircle className="w-3 h-3" />
                                Failed
                              </span>
                              {doc.lastGenerationError && (
                                <p className="text-[10px] text-rose-600 max-w-[180px] truncate" title={doc.lastGenerationError}>
                                  {doc.lastGenerationError}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 text-[11px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              Ready ({doc.downloadCount || 0} DL)
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                          {doc.generationStatus === 'failed' && (
                            <button
                              type="button"
                              onClick={() => handleRetryPdf(doc)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold hover:bg-amber-700 disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDownloadPdf(doc)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 text-white text-[11px] font-semibold hover:bg-sky-700 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            PDF
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {data && data.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
            <span>
              Page {data.pagination.page} of {data.pagination.totalPages} ({data.pagination.total} documents)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!data.pagination.hasPrevPage}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={!data.pagination.hasNextPage}
                onClick={() => setPage(p => p + 1)}
                className="px-3 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
