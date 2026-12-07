import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  Category,
  SuperAdminBusinessApplicationItem,
  SuperAdminBusinessListResponse,
  SuperAdminBusinessModerationAction,
} from '../../types/index.js';
import {
  Store,
  ShieldCheck,
  ShieldAlert,
  ExternalLink,
  MapPin,
  Search,
  Check,
  X,
  AlertTriangle,
  History,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  FileWarning,
  SearchCheck,
  CheckCircle2,
} from 'lucide-react';
import { formatCurrency } from '../../utils/currency.js';

interface ActionModalState {
  isOpen: boolean;
  business: any | null;
  action: SuperAdminBusinessModerationAction | null;
  reason: string;
  error?: string | null;
  loading: boolean;
}

const ACTION_COPY: Record<
  SuperAdminBusinessModerationAction,
  {
    title: string;
    confirmLabel: string;
    description: string;
    requiresReason: boolean;
    tone: 'emerald' | 'red' | 'amber' | 'sky';
    inputLabel: string;
    placeholder: string;
  }
> = {
  approve: {
    title: 'Approve & Activate Business',
    confirmLabel: 'Confirm Approval',
    description:
      'Approving publishes this storefront to marketplace discovery, enables ordering, and promotes customer applicants to merchant role.',
    requiresReason: false,
    tone: 'emerald',
    inputLabel: 'Approval Remarks (Optional)',
    placeholder: 'Optional verification note or welcome remarks...',
  },
  reject: {
    title: 'Reject Business Application',
    confirmLabel: 'Confirm Rejection',
    description:
      'Rejecting declines this application and sends your reason to the merchant. They can update details and resubmit later.',
    requiresReason: true,
    tone: 'red',
    inputLabel: 'Rejection Reason',
    placeholder: 'Explain clearly why the application is rejected (minimum 3 characters)...',
  },
  suspend: {
    title: 'Suspend Active Storefront',
    confirmLabel: 'Confirm Suspension',
    description:
      'Suspending hides this storefront and products from customers and blocks checkout/order edits while preserving all historical records and leaving sibling stores unaffected.',
    requiresReason: true,
    tone: 'red',
    inputLabel: 'Suspension Reason',
    placeholder: 'Explain the policy or compliance reason for suspension (minimum 3 characters)...',
  },
  reinstate: {
    title: 'Reinstate Suspended Storefront',
    confirmLabel: 'Confirm Reinstatement',
    description:
      'Reinstating restores this suspended business back to active marketplace visibility and normal merchant operations.',
    requiresReason: true,
    tone: 'emerald',
    inputLabel: 'Reinstatement Reason',
    placeholder: 'Record why this storefront is cleared for reinstatement (minimum 3 characters)...',
  },
  request_changes: {
    title: 'Request Application Changes',
    confirmLabel: 'Send Change Request',
    description:
      'Returns the application to the merchant with actionable feedback so they can update and resubmit.',
    requiresReason: true,
    tone: 'amber',
    inputLabel: 'Requested Changes Feedback',
    placeholder: 'Specify missing documents, address corrections, or profile updates...',
  },
  mark_under_review: {
    title: 'Move Application Under Review',
    confirmLabel: 'Mark Under Review',
    description: 'Marks this application as actively undergoing SuperAdmin verification.',
    requiresReason: false,
    tone: 'sky',
    inputLabel: 'Reviewer Note (Optional)',
    placeholder: 'Optional note about verification check started...',
  },
  reopen: {
    title: 'Reopen Rejected Application',
    confirmLabel: 'Reopen for Review',
    description:
      'Moves this rejected application back into pending review status so verification can proceed cleanly.',
    requiresReason: false,
    tone: 'sky',
    inputLabel: 'Reopen Note (Optional)',
    placeholder: 'Optional explanation for reopening this application...',
  },
};

export const AdminBusinessesPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';
  const [searchParams, setSearchParams] = useSearchParams();
  const initialStatus = searchParams.get('status') || 'all';

  const [superAdminData, setSuperAdminData] = useState<SuperAdminBusinessListResponse | null>(null);
  const [legacyBusinesses, setLegacyBusinesses] = useState<any[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{ text: string; isError: boolean } | null>(null);

  // Filters & Pagination
  const [searchTerm, setSearchTerm] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<string>(initialStatus);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [verificationStatus, setVerificationStatus] = useState<string>('all');
  const [incompleteOnly, setIncompleteOnly] = useState<boolean>(false);
  const [sortOption, setSortOption] = useState<string>('submittedAt:desc');
  const [page, setPage] = useState<number>(1);
  const limit = 12;

  // Audit history modal
  const [auditModalBiz, setAuditModalBiz] = useState<any | null>(null);

  // Action Confirmation Modal
  const [modalState, setModalState] = useState<ActionModalState>({
    isOpen: false,
    business: null,
    action: null,
    reason: '',
    error: null,
    loading: false,
  });

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);

    const [sortBy, sortOrder] = sortOption.split(':');

    if (isSuperAdmin) {
      const [saRes, catRes] = await Promise.all([
        api.getSuperAdminBusinesses({
          q: appliedSearch || undefined,
          status: selectedStatus !== 'all' ? selectedStatus : undefined,
          category: selectedCategory !== 'all' ? selectedCategory : undefined,
          verificationStatus: verificationStatus !== 'all' ? verificationStatus : undefined,
          incompleteOnly: incompleteOnly || undefined,
          sortBy: sortBy || 'submittedAt',
          sortOrder: sortOrder || 'desc',
          page,
          limit,
        }),
        api.getCategories(true),
      ]);

      if (saRes.success && saRes.data) {
        setSuperAdminData(saRes.data);
      } else {
        setLoadError(saRes.message || 'Failed to load business applications.');
      }
      if (catRes.success && catRes.data) {
        setCategories(catRes.data);
      }
    } else {
      const [bizRes, catRes] = await Promise.all([
        api.getAdminBusinesses({
          q: appliedSearch || undefined,
          status: selectedStatus !== 'all' ? selectedStatus : undefined,
          category: selectedCategory !== 'all' ? selectedCategory : undefined,
        }),
        api.getCategories(true),
      ]);

      if (bizRes.success && bizRes.data) {
        setLegacyBusinesses(bizRes.data);
      } else {
        setLoadError(bizRes.message || 'Failed to load businesses.');
      }
      if (catRes.success && catRes.data) {
        setCategories(catRes.data);
      }
    }

    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [
    isSuperAdmin,
    selectedStatus,
    selectedCategory,
    verificationStatus,
    incompleteOnly,
    sortOption,
    page,
    appliedSearch,
  ]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchTerm.trim());
  };

  const handleResetFilters = () => {
    setSearchTerm('');
    setAppliedSearch('');
    setSelectedStatus('all');
    setSelectedCategory('all');
    setVerificationStatus('all');
    setIncompleteOnly(false);
    setSortOption('submittedAt:desc');
    setPage(1);
    setSearchParams({});
  };

  const openActionModal = (business: any, action: SuperAdminBusinessModerationAction) => {
    setModalState({
      isOpen: true,
      business,
      action,
      reason: '',
      error: null,
      loading: false,
    });
  };

  const closeActionModal = () => {
    setModalState({
      isOpen: false,
      business: null,
      action: null,
      reason: '',
      error: null,
      loading: false,
    });
  };

  const handleConfirmAction = async () => {
    if (!modalState.business || !modalState.action) return;

    const meta = ACTION_COPY[modalState.action];
    const trimmedReason = modalState.reason.trim();

    if (meta.requiresReason && trimmedReason.length < 3) {
      setModalState(prev => ({
        ...prev,
        error: 'Please provide a clear reason (minimum 3 characters) for this action.',
      }));
      return;
    }

    setModalState(prev => ({ ...prev, loading: true, error: null }));

    let res: any;
    const bizId = modalState.business._id;

    if (isSuperAdmin) {
      if (modalState.action === 'approve') {
        res = await api.approveSuperAdminBusiness(bizId, { remarks: trimmedReason || undefined });
      } else if (modalState.action === 'reject') {
        res = await api.rejectSuperAdminBusiness(bizId, { reason: trimmedReason });
      } else if (modalState.action === 'suspend') {
        res = await api.suspendSuperAdminBusiness(bizId, { reason: trimmedReason });
      } else if (modalState.action === 'reinstate') {
        res = await api.reinstateSuperAdminBusiness(bizId, { reason: trimmedReason });
      } else {
        res = await api.updateSuperAdminBusinessReviewState(bizId, {
          action: modalState.action,
          reason: trimmedReason || undefined,
        });
      }
    } else {
      const nextStatus =
        modalState.action === 'approve' || modalState.action === 'reinstate'
          ? 'active'
          : modalState.action === 'request_changes'
            ? 'changes_requested'
            : modalState.action === 'reject'
              ? 'rejected'
              : modalState.action === 'mark_under_review'
                ? 'under_review'
                : modalState.action === 'reopen'
                  ? 'pending'
                  : 'suspended';

      res = await api.updateBusinessStatus(bizId, nextStatus, trimmedReason || undefined);
    }

    if (res.success && res.data) {
      const notifInfo = res.data.notification || res.notification;
      const emailDetail = notifInfo?.emailAttempted
        ? notifInfo.emailSent
          ? ' Email & in-app notifications sent.'
          : ' In-app notification created (email skipped: provider not configured).'
        : '';

      setFeedbackBanner({
        text: `${res.message || `Updated "${modalState.business.name}" status.`}${emailDetail}`,
        isError: false,
      });
      closeActionModal();
      await loadData();
    } else {
      setModalState(prev => ({
        ...prev,
        loading: false,
        error: res.message || 'Failed to update business status.',
      }));
    }
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800';
      case 'pending':
        return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200 dark:border-amber-800';
      case 'under_review':
        return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-400 border border-sky-200 dark:border-sky-800';
      case 'changes_requested':
        return 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-400 border border-orange-200 dark:border-orange-800';
      case 'draft':
        return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700';
      case 'rejected':
        return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800';
      case 'suspended':
      default:
        return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-400 border border-red-200 dark:border-red-800';
    }
  };

  const verificationBadge = (ver?: string) => {
    switch (ver) {
      case 'verified':
        return {
          label: 'Verified',
          cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
        };
      case 'action_required':
        return {
          label: 'Action Required',
          cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
        };
      case 'unsubmitted':
        return {
          label: 'Unsubmitted',
          cls: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
        };
      case 'pending_verification':
      default:
        return {
          label: 'Pending Verification',
          cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
        };
    }
  };

  const rows: any[] = isSuperAdmin ? superAdminData?.businesses || [] : legacyBusinesses;
  const summary = superAdminData?.summary;
  const pagination = superAdminData?.pagination;
  const mergedCategoryNames = Array.from(
    new Set([
      ...(superAdminData?.categories || []),
      ...categories.map(c => c.name).filter(Boolean),
    ])
  ).sort((a, b) => a.localeCompare(b));

  const statusTabs = [
    { id: 'all', label: 'All Stores', count: summary?.total },
    { id: 'pending', label: 'Pending Approval', count: summary?.pending },
    { id: 'under_review', label: 'Under Review', count: summary?.underReview },
    { id: 'changes_requested', label: 'Changes Requested', count: summary?.changesRequested },
    { id: 'active', label: 'Approved / Active', count: summary?.active },
    { id: 'suspended', label: 'Suspended', count: summary?.suspended },
    { id: 'rejected', label: 'Rejected', count: summary?.rejected },
    { id: 'draft', label: 'Drafts', count: summary?.draft },
  ];

  const renderActionButtons = (biz: any) => (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <Link
        to={`/admin/businesses/${biz._id}`}
        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 transition-colors"
      >
        Inspect
      </Link>

      {(biz.status === 'pending' || biz.status === 'under_review' || biz.status === 'changes_requested') && (
        <>
          <button
            type="button"
            onClick={() => openActionModal(biz, 'approve')}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors inline-flex items-center gap-1"
          >
            <Check className="w-3 h-3" /> Approve
          </button>
          {isSuperAdmin && biz.status !== 'under_review' && (
            <button
              type="button"
              onClick={() => openActionModal(biz, 'mark_under_review')}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 transition-colors inline-flex items-center gap-1"
            >
              <SearchCheck className="w-3 h-3" /> Review
            </button>
          )}
          <button
            type="button"
            onClick={() => openActionModal(biz, 'request_changes')}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 transition-colors"
          >
            Changes
          </button>
          <button
            type="button"
            onClick={() => openActionModal(biz, 'reject')}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-neutral-100 hover:bg-red-50 text-neutral-700 hover:text-red-600 dark:bg-neutral-800 dark:hover:bg-red-950/40 dark:text-neutral-300 dark:hover:text-red-400 transition-colors"
          >
            Reject
          </button>
        </>
      )}

      {biz.status === 'active' && (
        <button
          type="button"
          onClick={() => openActionModal(biz, 'suspend')}
          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-50 hover:bg-red-100 text-red-600 dark:bg-red-950/40 dark:text-red-400 transition-colors"
        >
          Suspend Store
        </button>
      )}

      {biz.status === 'suspended' && (
        <button
          type="button"
          onClick={() => openActionModal(biz, 'reinstate')}
          className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 transition-colors inline-flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" /> Reinstate
        </button>
      )}

      {biz.status === 'rejected' && (
        <button
          type="button"
          onClick={() => openActionModal(biz, 'reopen')}
          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 transition-colors inline-flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" /> Reopen Review
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-sky-500" />
            {isSuperAdmin ? 'Business Applications & Approvals' : 'Manage Businesses & Storefronts'}
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Review onboarding applications, inspect completeness & documents, approve storefronts, and enforce suspensions safely
          </p>
        </div>

        {isSuperAdmin && summary && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-bold border border-amber-200 dark:border-amber-800">
              {summary.pendingQueue} In Review Queue
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-800">
              {summary.active} Active
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 font-bold border border-red-200 dark:border-red-800">
              {summary.suspended} Suspended
            </span>
          </div>
        )}
      </div>

      {feedbackBanner && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between gap-3 border ${
            feedbackBanner.isError
              ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2 font-medium">
            {feedbackBanner.isError ? (
              <ShieldAlert className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            {feedbackBanner.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search and Filters Bar */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <form onSubmit={handleSearchSubmit} className="flex-1 relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search by business name, merchant name, email, phone, or city..."
              className="w-full pl-9 pr-20 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors"
            >
              Search
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by category"
              value={selectedCategory}
              onChange={e => {
                setPage(1);
                setSelectedCategory(e.target.value);
              }}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              <option value="all">All Categories</option>
              {mergedCategoryNames.map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            {isSuperAdmin && (
              <>
                <select
                  aria-label="Filter by verification status"
                  value={verificationStatus}
                  onChange={e => {
                    setPage(1);
                    setVerificationStatus(e.target.value);
                  }}
                  className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="all">All Verification</option>
                  <option value="verified">Verified</option>
                  <option value="pending_verification">Pending Verification</option>
                  <option value="action_required">Action Required</option>
                  <option value="unsubmitted">Unsubmitted</option>
                </select>

                <select
                  aria-label="Sort businesses"
                  value={sortOption}
                  onChange={e => {
                    setPage(1);
                    setSortOption(e.target.value);
                  }}
                  className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="submittedAt:desc">Newest Submitted</option>
                  <option value="submittedAt:asc">Oldest Submitted</option>
                  <option value="name:asc">Business Name (A–Z)</option>
                  <option value="name:desc">Business Name (Z–A)</option>
                </select>

                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={incompleteOnly}
                    onChange={e => {
                      setPage(1);
                      setIncompleteOnly(e.target.checked);
                    }}
                    className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                  />
                  Incomplete Only
                </label>
              </>
            )}
          </div>
        </div>

        {/* Status Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {statusTabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setPage(1);
                setSelectedStatus(tab.id);
                setSearchParams(tab.id === 'all' ? {} : { status: tab.id });
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
                selectedStatus === tab.id
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                    selectedStatus === tab.id
                      ? 'bg-white/20 text-white dark:bg-neutral-900/15 dark:text-neutral-900'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading business applications...</p>
        </div>
      ) : loadError ? (
        <div className="py-16 text-center rounded-3xl border border-red-200 dark:border-red-900 bg-white dark:bg-neutral-900 p-8 space-y-3">
          <AlertTriangle className="w-9 h-9 mx-auto text-red-500" />
          <p className="text-sm font-bold text-neutral-900 dark:text-white">{loadError}</p>
          <button
            type="button"
            onClick={loadData}
            className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold"
          >
            Retry
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3 bg-white dark:bg-neutral-900">
          <Store className="w-10 h-10 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            No business applications match these filters
          </h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Try clearing filters or selecting a different status tab to review pending or active businesses.
          </p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden lg:block rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Business & Submission</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Merchant & Contact</th>
                    <th className="py-3 px-4">Location</th>
                    <th className="py-3 px-4">Verification & Readiness</th>
                    <th className="py-3 px-4">Status & Reason</th>
                    <th className="py-3 px-4 text-right">Moderation Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {rows.map((biz: SuperAdminBusinessApplicationItem | any) => {
                    const ownerObj = biz.owner?.name || biz.owner?.email ? biz.owner : biz.ownerDetails;
                    const verMeta = verificationBadge(biz.verificationStatus);
                    const comp = biz.completeness;

                    return (
                      <tr key={biz._id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4 align-top">
                          <div className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                            <Link to={`/admin/businesses/${biz._id}`} className="hover:text-sky-600">
                              {biz.name}
                            </Link>
                            {biz.status === 'active' && (
                              <Link
                                to={`/store/${biz.slug}`}
                                target="_blank"
                                className="text-neutral-400 hover:text-sky-500"
                                title="View live storefront"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            )}
                          </div>
                          <span className="text-[11px] text-neutral-400 font-mono block">
                            /store/{biz.slug}
                          </span>
                          <span className="text-[10px] text-neutral-400 block mt-0.5">
                            Submitted:{' '}
                            {new Date(biz.submittedAt || biz.createdAt).toLocaleDateString()}
                          </span>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <span className="px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 font-medium text-[11px] text-neutral-700 dark:text-neutral-300">
                            {biz.category}
                          </span>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <span className="font-semibold text-neutral-900 dark:text-white block">
                            {ownerObj?.name || biz.applicantDetails?.fullName || 'Store Owner'}
                          </span>
                          <span className="text-[11px] text-neutral-400 block">
                            {ownerObj?.email || biz.applicantDetails?.email || biz.email}
                          </span>
                          <span className="text-[11px] text-neutral-400 block">
                            {ownerObj?.phone || biz.phone || '—'}
                          </span>
                        </td>

                        <td className="py-3 px-4 align-top text-neutral-600 dark:text-neutral-400">
                          <div className="flex items-start gap-1 max-w-[180px]">
                            <MapPin className="w-3 h-3 text-neutral-400 shrink-0 mt-0.5" />
                            <span>
                              {biz.address ? `${biz.address}, ` : ''}
                              {biz.city}
                              {biz.state ? `, ${biz.state}` : ''}
                            </span>
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top space-y-1">
                          <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${verMeta.cls}`}>
                            {verMeta.label}
                          </span>

                          {comp ? (
                            comp.complete ? (
                              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                                Profile & docs complete ({comp.passedCount}/{comp.totalChecks})
                              </div>
                            ) : (
                              <div
                                className="text-[11px] text-amber-600 dark:text-amber-400 font-medium flex items-center gap-1"
                                title={comp.missingFields.join(', ')}
                              >
                                <FileWarning className="w-3 h-3 shrink-0" />
                                <span>
                                  Incomplete ({comp.missingFields.length} missing)
                                </span>
                              </div>
                            )
                          ) : (
                            <div className="text-[11px] text-neutral-500">
                              {biz.orderCount || 0} orders · {formatCurrency(biz.totalRevenue || 0)}
                            </div>
                          )}

                          {isSuperAdmin && (
                            <div className="text-[10px] text-neutral-400">
                              {biz.documentsCount ?? (biz.documents?.length || 0)} docs · {biz.productCount || 0} products ·{' '}
                              {biz.orderCount || 0} orders
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className="space-y-1">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${statusBadge(
                                biz.status
                              )}`}
                            >
                              {biz.status}
                            </span>

                            {biz.statusReason && (
                              <p
                                className="text-[11px] text-neutral-500 max-w-[190px] truncate"
                                title={biz.statusReason}
                              >
                                {biz.statusReason}
                              </p>
                            )}

                            {biz.statusAudit && biz.statusAudit.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setAuditModalBiz(biz)}
                                className="text-[10px] text-sky-600 dark:text-sky-400 hover:underline flex items-center gap-1"
                              >
                                <History className="w-3 h-3" /> History ({biz.statusAudit.length})
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          {renderActionButtons(biz)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Cards */}
          <div className="lg:hidden space-y-3">
            {rows.map((biz: any) => {
              const ownerObj = biz.owner?.name || biz.owner?.email ? biz.owner : biz.ownerDetails;
              const verMeta = verificationBadge(biz.verificationStatus);
              return (
                <div
                  key={biz._id}
                  className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-4 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Link
                        to={`/admin/businesses/${biz._id}`}
                        className="font-bold text-sm text-neutral-900 dark:text-white"
                      >
                        {biz.name}
                      </Link>
                      <p className="text-[11px] text-neutral-500">
                        {biz.category} · {biz.city}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${statusBadge(
                        biz.status
                      )}`}
                    >
                      {biz.status}
                    </span>
                  </div>

                  <div className="text-xs text-neutral-600 dark:text-neutral-400 space-y-1">
                    <div>
                      <strong className="text-neutral-800 dark:text-neutral-200">Merchant:</strong>{' '}
                      {ownerObj?.name || 'Owner'} ({ownerObj?.email || biz.email})
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${verMeta.cls}`}>
                        {verMeta.label}
                      </span>
                      {biz.completeness && !biz.completeness.complete && (
                        <span className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                          Incomplete ({biz.completeness.missingFields.length} missing)
                        </span>
                      )}
                    </div>
                    {biz.statusReason && (
                      <p className="text-[11px] text-neutral-500">Note: {biz.statusReason}</p>
                    )}
                  </div>

                  <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    {renderActionButtons(biz)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {isSuperAdmin && pagination && pagination.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-neutral-500">
                Showing page <strong className="text-neutral-900 dark:text-white">{pagination.page}</strong> of{' '}
                <strong className="text-neutral-900 dark:text-white">{pagination.totalPages}</strong> ({pagination.total}{' '}
                matching businesses)
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Previous
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage(p => Math.min(pagination.totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Confirmation & Reason Modal */}
      {modalState.isOpen && modalState.business && modalState.action && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                {ACTION_COPY[modalState.action].title}
              </h3>
              <button
                type="button"
                onClick={closeActionModal}
                className="text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Business:{' '}
                <strong className="text-neutral-900 dark:text-white">
                  {modalState.business.name}
                </strong>{' '}
                ({modalState.business.city})
              </p>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                {ACTION_COPY[modalState.action].description}
              </p>
              {modalState.action === 'approve' &&
                modalState.business.completeness &&
                !modalState.business.completeness.complete && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
                    <strong>Completeness Notice:</strong> Missing{' '}
                    {modalState.business.completeness.missingFields.join(', ')}. You may still approve or choose Request Changes instead.
                  </div>
                )}
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-neutral-800 dark:text-neutral-200">
                {ACTION_COPY[modalState.action].inputLabel}{' '}
                {ACTION_COPY[modalState.action].requiresReason && <span className="text-red-500">*</span>}
              </label>
              <textarea
                rows={3}
                value={modalState.reason}
                onChange={e => setModalState(prev => ({ ...prev, reason: e.target.value }))}
                placeholder={ACTION_COPY[modalState.action].placeholder}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <span className="text-[10px] text-neutral-400">
                Recorded in the SuperAdmin audit log and included in merchant notification.
              </span>
            </div>

            {modalState.error && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {modalState.error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={closeActionModal}
                disabled={modalState.loading}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAction}
                disabled={modalState.loading}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white shadow-xs transition-colors flex items-center gap-1.5 ${
                  ACTION_COPY[modalState.action].tone === 'red'
                    ? 'bg-red-600 hover:bg-red-700'
                    : ACTION_COPY[modalState.action].tone === 'amber'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : ACTION_COPY[modalState.action].tone === 'sky'
                        ? 'bg-sky-600 hover:bg-sky-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {modalState.loading ? 'Saving...' : ACTION_COPY[modalState.action].confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audit History Modal */}
      {auditModalBiz && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                  Business Moderation Audit Log
                </h3>
                <p className="text-xs text-neutral-500">{auditModalBiz.name}</p>
              </div>
              <button type="button" onClick={() => setAuditModalBiz(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-3 pr-1">
              {auditModalBiz.statusAudit?.map((entry: any, idx: number) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-700/60 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${statusBadge(
                        entry.status
                      )}`}
                    >
                      {entry.status}
                    </span>
                    <span className="text-[11px] text-neutral-400">
                      {new Date(entry.changedAt).toLocaleString()}
                    </span>
                  </div>
                  {entry.reason && (
                    <p className="text-neutral-700 dark:text-neutral-300">
                      <strong className="text-neutral-900 dark:text-white">Reason:</strong>{' '}
                      {entry.reason}
                    </p>
                  )}
                  <p className="text-[10px] text-neutral-400">
                    Moderated by: {entry.changedBy || 'Administrator'}
                  </p>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setAuditModalBiz(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
