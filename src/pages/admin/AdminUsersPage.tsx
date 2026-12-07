import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Eye,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShoppingBag,
  Store,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  AccountStatus,
  SuperAdminManagedUser,
  SuperAdminUserDetailResponse,
  SuperAdminUserListResponse,
  User,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { isSuperAdminRole } from '../../utils/roleRouting.js';
import { AccountStatusConfirmModal } from '../../components/admin/AccountStatusConfirmModal.js';

function statusBadgeClass(status: AccountStatus) {
  switch (status) {
    case 'active':
      return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800';
    case 'suspended':
      return 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800';
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700';
  }
}

function getRoleBadge(role: string) {
  switch (role) {
    case 'superadmin':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-400 border border-rose-200 dark:border-rose-800';
    case 'admin':
      return 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-400 border border-purple-200 dark:border-purple-800';
    case 'owner':
    case 'business_owner':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200 dark:border-amber-800';
    case 'delivery_person':
      return 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border border-teal-200 dark:border-teal-800';
    default:
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-400 border border-sky-200 dark:border-sky-800';
  }
}

export const AdminUsersPage: React.FC = () => {
  const { user: currentAdmin } = useAuth();
  const [searchParams] = useSearchParams();
  const initialRole = searchParams.get('role') || 'all';
  const isSuperAdmin = isSuperAdminRole(currentAdmin?.role);

  // SuperAdmin state
  const [saData, setSaData] = useState<SuperAdminUserListResponse | null>(null);
  // Standard Admin fallback state
  const [legacyUsers, setLegacyUsers] = useState<User[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Search, Filters, Sorting, Pagination
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState(initialRole);
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'createdAt' | 'name'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);

  // Add User Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'customer',
    password: '',
  });
  const [addError, setAddError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  // User Detail Modal
  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<SuperAdminUserDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailOrderPage, setDetailOrderPage] = useState(1);

  // Edit Permitted Info / Role Modal
  const [editUserTarget, setEditUserTarget] = useState<SuperAdminManagedUser | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    phone: '',
    role: 'customer',
    confirmSuperAdminGrant: false,
  });
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Status Confirmation Dialog
  const [statusDialog, setStatusDialog] = useState<{
    user: SuperAdminManagedUser;
    targetStatus: AccountStatus;
  } | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Delete User Modal
  const [userToDelete, setUserToDelete] = useState<{
    _id: string;
    name: string;
    email: string;
    role: string;
  } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const isPrivilegedRole = (role?: string) => role === 'admin' || role === 'superadmin';

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (isSuperAdmin) {
        const res = await api.getSuperAdminUsers({
          q: appliedSearch || undefined,
          role: roleFilter !== 'all' ? roleFilter : undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          sortBy,
          sortOrder,
          page,
          limit: 15,
        });
        if (res.success && res.data) {
          setSaData(res.data);
        } else {
          setError(res.message || 'Unable to load user directory.');
        }
      } else {
        const res = await api.getAdminUsers({
          q: appliedSearch || undefined,
          role: roleFilter !== 'all' ? roleFilter : undefined,
        });
        if (res.success && res.data) {
          setLegacyUsers(res.data);
        } else {
          setError(res.message || 'Unable to load user directory.');
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Unexpected error fetching users.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, appliedSearch, roleFilter, statusFilter, sortBy, sortOrder, page]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const loadUserDetail = useCallback(async (userId: string, ordPage = 1) => {
    setDetailLoading(true);
    try {
      const res = await api.getSuperAdminUserDetail(userId, {
        ordersPage: ordPage,
        ordersLimit: 6,
      });
      if (res.success && res.data) {
        setDetailData(res.data);
      } else {
        setError(res.message || 'Failed to load user details.');
      }
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openUserDetail = (userId: string) => {
    setDetailUserId(userId);
    setDetailOrderPage(1);
    loadUserDetail(userId, 1);
  };

  const openEditModal = (u: SuperAdminManagedUser) => {
    setEditUserTarget(u);
    setEditForm({
      name: u.name,
      phone: u.phone || '',
      role: u.role,
      confirmSuperAdminGrant: false,
    });
    setEditError(null);
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUserTarget) return;
    setEditError(null);

    if (editForm.name.trim().length < 2) {
      setEditError('Full name must be at least 2 characters.');
      return;
    }

    const isChangingRoleToSuperAdmin =
      editForm.role === 'superadmin' && editUserTarget.role !== 'superadmin';
    if (isChangingRoleToSuperAdmin && !editForm.confirmSuperAdminGrant) {
      setEditError('Confirm the SuperAdmin privilege elevation checkbox before saving.');
      return;
    }

    setIsSavingEdit(true);
    const res = await api.updateSuperAdminUser(editUserTarget._id, {
      name: editForm.name.trim(),
      phone: editForm.phone.trim(),
      role: editForm.role !== editUserTarget.role ? editForm.role : undefined,
      confirmSuperAdminGrant: isChangingRoleToSuperAdmin,
    });
    setIsSavingEdit(false);

    if (res.success) {
      setEditUserTarget(null);
      setSuccessMsg(
        `Updated account details for "${editForm.name.trim()}".${
          res.data?.sessionsRevoked ? ' Previous sessions revoked due to role change.' : ''
        }`
      );
      await loadUsers();
      if (detailUserId === editUserTarget._id) {
        loadUserDetail(detailUserId, detailOrderPage);
      }
    } else {
      setEditError(res.message || 'Failed to update user account.');
    }
  };

  const handleConfirmStatusChange = async (reason: string) => {
    if (!statusDialog) return;
    setStatusLoading(true);
    setStatusError(null);

    const res = await api.updateSuperAdminUserStatus(statusDialog.user._id, {
      status: statusDialog.targetStatus,
      reason,
    });
    setStatusLoading(false);

    if (res.success) {
      const label =
        statusDialog.targetStatus === 'disabled' ? 'inactive (disabled)' : statusDialog.targetStatus;
      setSuccessMsg(
        `Account "${statusDialog.user.name}" updated to ${label}.${
          statusDialog.targetStatus !== 'active' ? ' Active JWTs and refresh tokens revoked.' : ''
        }`
      );
      setStatusDialog(null);
      await loadUsers();
      if (detailUserId === statusDialog.user._id) {
        loadUserDetail(detailUserId, detailOrderPage);
      }
    } else {
      setStatusError(res.message || 'Failed to update account status.');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);

    if (addForm.name.trim().length < 2) {
      setAddError('Please provide a full name of at least 2 characters.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(addForm.email.trim())) {
      setAddError('Please enter a valid email address.');
      return;
    }

    if (addForm.password.length < 6) {
      setAddError('Password must be at least 6 characters long.');
      return;
    }

    setIsAdding(true);
    const res = await api.createAdminUser(addForm);
    setIsAdding(false);

    if (res.success && res.data) {
      setAddModalOpen(false);
      setAddForm({ name: '', email: '', phone: '', role: 'customer', password: '' });
      setSuccessMsg(`Created user account "${res.data.name}".`);
      await loadUsers();
    } else {
      setAddError(res.message || 'Failed to create user account.');
    }
  };

  const confirmDeleteUser = async () => {
    if (!userToDelete) return;

    if (userToDelete._id === currentAdmin?._id) {
      setDeleteError('You cannot delete your own administrator account while logged in.');
      return;
    }

    setIsDeleting(true);
    setDeleteError(null);
    const res = await api.deleteAdminUser(userToDelete._id);
    setIsDeleting(false);

    if (res.success) {
      setSuccessMsg(`Deleted account "${userToDelete.name}".`);
      setUserToDelete(null);
      await loadUsers();
    } else {
      setDeleteError(res.message || 'Failed to delete user account.');
    }
  };

  const usersList: SuperAdminManagedUser[] = isSuperAdmin
    ? saData?.items || []
    : legacyUsers.map((u) => ({
        _id: u._id,
        name: u.name,
        email: u.email,
        phone: u.phone || '',
        role: u.role,
        status: (u.status || 'active') as AccountStatus,
        statusReason: '',
        addressesCount: Array.isArray(u.addresses) ? u.addresses.length : 0,
        orderCount: 0,
        businessCount: 0,
        lastActivityAt: null,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      }));

  const summary = saData?.summary;
  const pagination = saData?.pagination;
  const adminCount = usersList.filter((u) => isPrivilegedRole(u.role)).length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Users className="w-6 h-6 text-sky-500" />
            {isSuperAdmin ? 'SuperAdmin User Management' : 'Platform User Accounts'}
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Search, inspect order history, edit permitted details, and manage account status across registered marketplace users
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={loadUsers}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs font-bold text-neutral-700 dark:text-neutral-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setAddError(null);
              setAddModalOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs shadow-xs transition-colors flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Add Account
          </button>
        </div>
      </div>

      {/* Role Notice for Standard Admins */}
      {!isSuperAdmin && currentAdmin && (
        <div className="p-3.5 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200 text-xs flex items-center gap-2.5">
          <Lock className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" />
          <span>
            Signed in as standard Admin. Account suspension/deactivation, order history inspection, and privileged role updates require <strong>SuperAdmin</strong> privileges.
          </span>
        </div>
      )}

      {/* SuperAdmin Summary Strip */}
      {isSuperAdmin && summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Accounts', val: summary.totalUsers, cls: 'text-neutral-900 dark:text-white' },
            { label: 'Active', val: summary.activeUsers, cls: 'text-emerald-600 dark:text-emerald-400' },
            { label: 'Suspended', val: summary.suspendedUsers, cls: 'text-rose-600 dark:text-rose-400' },
            { label: 'Inactive', val: summary.disabledUsers, cls: 'text-neutral-600 dark:text-neutral-400' },
            { label: 'Customers', val: summary.customers, cls: 'text-sky-600 dark:text-sky-400' },
            { label: 'Merchants', val: summary.merchants, cls: 'text-amber-600 dark:text-amber-400' },
          ].map((c) => (
            <div
              key={c.label}
              className="p-3.5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-2xs"
            >
              <span className="text-[11px] font-medium text-neutral-500 block">{c.label}</span>
              <span className={`text-xl font-black tabular-nums mt-0.5 block ${c.cls}`}>
                {c.val}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Success / Error Banners */}
      {successMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {successMsg}
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={loadUsers} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold">
            Retry
          </button>
        </div>
      )}

      {/* Search, Filters & Sort Controls */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-4 shadow-xs space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setAppliedSearch(searchInput.trim());
          }}
          className="relative"
        >
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search accounts by name, email, or phone..."
            className="w-full pl-9 pr-24 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
          <button
            type="submit"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors"
          >
            Search
          </button>
        </form>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: 'All Roles' },
              { id: 'customer', label: 'Customers' },
              { id: 'owner', label: 'Merchants' },
              { id: 'delivery_person', label: 'Delivery Staff' },
              { id: 'admin', label: 'Admins' },
              { id: 'superadmin', label: 'SuperAdmins' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setRoleFilter(tab.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  roleFilter === tab.id
                    ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {isSuperAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by account status"
                className="px-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              >
                <option value="all">All Account Statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="disabled">Inactive (Disabled)</option>
              </select>

              <select
                value={`${sortBy}:${sortOrder}`}
                onChange={(e) => {
                  const [f, o] = e.target.value.split(':');
                  setSortBy(f as 'createdAt' | 'name');
                  setSortOrder(o as 'asc' | 'desc');
                  setPage(1);
                }}
                aria-label="Sort user accounts"
                className="px-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              >
                <option value="createdAt:desc">Newest Registered</option>
                <option value="createdAt:asc">Oldest Registered</option>
                <option value="name:asc">Name (A–Z)</option>
                <option value="name:desc">Name (Z–A)</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Directory Table + Mobile Cards */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading user accounts...</p>
        </div>
      ) : usersList.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3 bg-white dark:bg-neutral-900">
          <Users className="w-10 h-10 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">No accounts found</h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Try adjusting your search criteria, role filter, or status filter.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">User Details</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Phone</th>
                    {isSuperAdmin && <th className="py-3 px-4 text-right">Orders</th>}
                    <th className="py-3 px-4">Registered / Last Activity</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {usersList.map((u) => {
                    const isCurrent = u._id === currentAdmin?._id;
                    const isSoleAdmin = isPrivilegedRole(u.role) && adminCount <= 1;

                    return (
                      <tr key={u._id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-neutral-900 dark:text-white">{u.name}</span>
                            {isCurrent && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 font-bold">
                                You
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-neutral-400 block">{u.email}</span>
                        </td>

                        <td className="py-3 px-4">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${getRoleBadge(
                              u.role
                            )}`}
                          >
                            {u.role === 'business_owner' ? 'owner' : u.role}
                          </span>
                        </td>

                        <td className="py-3 px-4">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${statusBadgeClass(
                              u.status
                            )}`}
                          >
                            {u.status === 'disabled' ? 'inactive' : u.status}
                          </span>
                        </td>

                        <td className="py-3 px-4 text-neutral-600 dark:text-neutral-400">
                          {u.phone || '—'}
                        </td>

                        {isSuperAdmin && (
                          <td className="py-3 px-4 text-right tabular-nums">
                            <span className="font-bold text-neutral-900 dark:text-white">
                              {u.orderCount}
                            </span>
                            {u.businessCount > 0 && (
                              <span className="block text-[10px] text-neutral-400">
                                {u.businessCount} store(s)
                              </span>
                            )}
                          </td>
                        )}

                        <td className="py-3 px-4 text-neutral-500">
                          <div>{new Date(u.createdAt).toLocaleDateString()}</div>
                          {isSuperAdmin && (
                            <div className="text-[10px] text-neutral-400">
                              Activity:{' '}
                              {u.lastActivityAt
                                ? new Date(u.lastActivityAt).toLocaleDateString()
                                : '—'}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isSuperAdmin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openUserDetail(u._id)}
                                  className="px-2 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-semibold text-neutral-800 dark:text-neutral-200 inline-flex items-center gap-1"
                                  title="View user profile & order history"
                                >
                                  <Eye className="w-3.5 h-3.5" /> Details
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(u)}
                                  className="p-1.5 rounded-lg text-neutral-500 hover:text-sky-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                  title="Edit user info & role"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {!isCurrent && (
                                  <>
                                    {u.status === 'active' ? (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setStatusError(null);
                                            setStatusDialog({ user: u, targetStatus: 'disabled' });
                                          }}
                                          className="px-2 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold hover:bg-neutral-200"
                                        >
                                          Deactivate
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setStatusError(null);
                                            setStatusDialog({ user: u, targetStatus: 'suspended' });
                                          }}
                                          className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold hover:bg-rose-100"
                                        >
                                          Suspend
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setStatusError(null);
                                          setStatusDialog({ user: u, targetStatus: 'active' });
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold hover:bg-emerald-100"
                                      >
                                        Activate
                                      </button>
                                    )}
                                  </>
                                )}
                              </>
                            )}
                            {!isCurrent && (
                              <button
                                type="button"
                                onClick={() => {
                                  setUserToDelete(u);
                                  setDeleteError(null);
                                }}
                                className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                                title={
                                  isSoleAdmin
                                    ? 'Cannot delete last administrator'
                                    : 'Delete user account'
                                }
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card Layout */}
          <div className="md:hidden space-y-3">
            {usersList.map((u) => {
              const isCurrent = u._id === currentAdmin?._id;
              return (
                <div
                  key={u._id}
                  className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-neutral-900 dark:text-white truncate">
                        {u.name} {isCurrent && <span className="text-xs text-sky-500">(You)</span>}
                      </p>
                      <p className="text-[11px] text-neutral-500 truncate">{u.email}</p>
                      <p className="text-[11px] text-neutral-400">{u.phone || 'No phone'}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${statusBadgeClass(u.status)}`}>
                      {u.status === 'disabled' ? 'inactive' : u.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className={`px-2 py-0.5 rounded font-bold uppercase ${getRoleBadge(u.role)}`}>
                      {u.role === 'business_owner' ? 'owner' : u.role}
                    </span>
                    <span className="text-neutral-500">
                      Joined {new Date(u.createdAt).toLocaleDateString()}
                    </span>
                    {isSuperAdmin && (
                      <span className="text-neutral-500">· {u.orderCount} orders</span>
                    )}
                  </div>
                  {isSuperAdmin && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                      <button
                        type="button"
                        onClick={() => openUserDetail(u._id)}
                        className="px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" /> Details
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        className="px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold flex items-center gap-1"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit
                      </button>
                      {!isCurrent && u.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusError(null);
                            setStatusDialog({ user: u, targetStatus: 'suspended' });
                          }}
                          className="px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold"
                        >
                          Suspend
                        </button>
                      ) : !isCurrent ? (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusError(null);
                            setStatusDialog({ user: u, targetStatus: 'active' });
                          }}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                        >
                          Activate
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {isSuperAdmin && pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs">
              <span className="text-neutral-500">
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} accounts)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!pagination.hasPrevPage}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-40 flex items-center gap-1 font-semibold"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={!pagination.hasNextPage}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-40 flex items-center gap-1 font-semibold"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* User Detail Modal */}
      {detailUserId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
                  <UserCheck className="w-5 h-5 text-sky-500" />
                  {detailData?.user.name || 'User Account Details'}
                </h3>
                <p className="text-xs text-neutral-500">
                  {detailData?.user.email} {detailData?.user.phone ? `· ${detailData.user.phone}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailUserId(null);
                  setDetailData(null);
                }}
                className="p-1.5 rounded-xl text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {detailLoading || !detailData ? (
                <div className="py-16 text-center text-xs text-neutral-500">Loading user profile...</div>
              ) : (
                <>
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${getRoleBadge(detailData.user.role)}`}>
                          {detailData.user.role}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${statusBadgeClass(detailData.user.status)}`}>
                          {detailData.user.status === 'disabled' ? 'inactive' : detailData.user.status}
                        </span>
                      </div>
                      <p className="text-neutral-500 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        Registered {new Date(detailData.user.createdAt).toLocaleString()} · Last activity:{' '}
                        {detailData.user.lastActivityAt
                          ? new Date(detailData.user.lastActivityAt).toLocaleString()
                          : 'Not recorded'}
                      </p>
                      {detailData.user.addressesSummary.length > 0 && (
                        <p className="text-[11px] text-neutral-500">
                          Saved locations ({detailData.user.addressesSummary.length}):{' '}
                          {detailData.user.addressesSummary
                            .map((a) => `${a.addressType} (${a.city}, ${a.state})`)
                            .join(', ')}
                        </p>
                      )}
                      {detailData.user.statusReason && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">
                          Status note: {detailData.user.statusReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(detailData.user)}
                        className="px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-xs font-bold"
                      >
                        Edit Details
                      </button>
                      {detailData.user._id !== currentAdmin?._id && (
                        detailData.user.status === 'active' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setStatusError(null);
                                setStatusDialog({ user: detailData.user, targetStatus: 'disabled' });
                              }}
                              className="px-3 py-1.5 rounded-xl bg-neutral-200 dark:bg-neutral-700 text-xs font-bold"
                            >
                              Deactivate
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStatusError(null);
                                setStatusDialog({ user: detailData.user, targetStatus: 'suspended' });
                              }}
                              className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold"
                            >
                              Suspend
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusError(null);
                              setStatusDialog({ user: detailData.user, targetStatus: 'active' });
                            }}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                          >
                            Activate
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {/* Owned Businesses if merchant */}
                  {detailData.ownedBusinesses.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                        Associated Stores ({detailData.ownedBusinesses.length})
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {detailData.ownedBusinesses.map((b) => (
                          <Link
                            key={b._id}
                            to={`/admin/businesses/${b._id}`}
                            className="p-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 hover:border-sky-500 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5 truncate">
                                <Store className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                {b.name}
                              </p>
                              <p className="text-[11px] text-neutral-500 truncate">
                                {b.category} · {b.city}
                              </p>
                            </div>
                            <span className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-bold capitalize">
                              {b.status.replace('_', ' ')}
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Paginated Customer Order History */}
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                      Order History ({detailData.orders.pagination.total})
                    </h4>
                    {detailData.orders.items.length === 0 ? (
                      <p className="text-xs text-neutral-400 py-6 text-center border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
                        No orders placed by this user yet.
                      </p>
                    ) : (
                      <>
                        <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-2xl px-4">
                          {detailData.orders.items.map((o) => (
                            <div key={o._id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <p className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                                  <ShoppingBag className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                  #{o.orderNumber} · {o.businessName}
                                </p>
                                <p className="text-[11px] text-neutral-500">
                                  {o.itemCount} item(s) · {o.paymentMethod.toUpperCase()} · {new Date(o.createdAt).toLocaleDateString()}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="font-bold tabular-nums block">{formatCurrency(o.totalAmount)}</span>
                                <span className="text-[10px] text-neutral-500">
                                  {o.orderStatus} · {o.paymentStatus}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                        {detailData.orders.pagination.totalPages > 1 && (
                          <div className="flex items-center justify-between pt-1 text-xs">
                            <span className="text-neutral-500">
                              Page {detailData.orders.pagination.page} of {detailData.orders.pagination.totalPages}
                            </span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={!detailData.orders.pagination.hasPrevPage}
                                onClick={() => {
                                  const np = Math.max(1, detailOrderPage - 1);
                                  setDetailOrderPage(np);
                                  loadUserDetail(detailUserId, np);
                                }}
                                className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                              >
                                Prev
                              </button>
                              <button
                                type="button"
                                disabled={!detailData.orders.pagination.hasNextPage}
                                onClick={() => {
                                  const np = detailOrderPage + 1;
                                  setDetailOrderPage(np);
                                  loadUserDetail(detailUserId, np);
                                }}
                                className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                              >
                                Next
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Audit Trail */}
                  {detailData.auditLogs.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                        Account Audit History
                      </h4>
                      <div className="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-2xl border border-neutral-200 dark:border-neutral-800 px-3">
                        {detailData.auditLogs.map((log) => (
                          <div key={log._id} className="py-2 flex items-center justify-between text-[11px]">
                            <div>
                              <span className="font-bold">{log.action}</span>
                              <span className="text-neutral-400 ml-2">by {log.actorEmail || log.actorRole}</span>
                            </div>
                            <span className="text-neutral-400">{new Date(log.createdAt).toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit User Info & Role Modal (SuperAdmin) */}
      {editUserTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Edit Account Information
              </h3>
              <button
                type="button"
                onClick={() => setEditUserTarget(null)}
                className="text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveUserEdit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  placeholder="+91 98765 43210"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Account Role
                </label>
                <select
                  value={editForm.role}
                  disabled={editUserTarget._id === currentAdmin?._id}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      role: e.target.value,
                      confirmSuperAdminGrant: false,
                    })
                  }
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-60"
                >
                  <option value="customer">Customer</option>
                  <option value="owner">Merchant (Owner)</option>
                  <option value="business_owner">Merchant (Business Owner)</option>
                  <option value="delivery_person">Delivery Staff</option>
                  <option value="admin">Platform Administrator</option>
                  <option value="superadmin">SuperAdmin</option>
                </select>
                {editUserTarget._id === currentAdmin?._id && (
                  <p className="text-[10px] text-neutral-400 mt-1">
                    Your own signed-in SuperAdmin role cannot be modified here.
                  </p>
                )}
              </div>

              {editForm.role === 'superadmin' && editUserTarget.role !== 'superadmin' && (
                <label className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editForm.confirmSuperAdminGrant}
                    onChange={(e) =>
                      setEditForm({ ...editForm, confirmSuperAdminGrant: e.target.checked })
                    }
                    className="mt-0.5"
                  />
                  <span>
                    I explicitly confirm granting full <strong>SuperAdmin</strong> privileges to this user account.
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setEditUserTarget(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white"
                >
                  {isSavingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Status Change Confirmation Dialog */}
      {statusDialog && (
        <AccountStatusConfirmModal
          isOpen={Boolean(statusDialog)}
          targetName={statusDialog.user.name}
          targetEmail={statusDialog.user.email}
          targetRole={statusDialog.user.role}
          currentStatus={statusDialog.user.status}
          targetStatus={statusDialog.targetStatus}
          isSelf={statusDialog.user._id === currentAdmin?._id}
          loading={statusLoading}
          error={statusError}
          onClose={() => setStatusDialog(null)}
          onConfirm={handleConfirmStatusChange}
        />
      )}

      {/* Add User Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Create User Account
              </h3>
              <button
                onClick={() => setAddModalOpen(false)}
                className="text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {addError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{addError}</span>
              </div>
            )}

            <form onSubmit={handleCreateUser} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={addForm.name}
                  onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                  placeholder="e.g. Vikramaditya Sen"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Email Address <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={addForm.email}
                  onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  placeholder="e.g. vikram@localhub.platform"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={addForm.phone}
                  onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                  placeholder="+91 98765 43210"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Account Role <span className="text-red-500">*</span>
                </label>
                <select
                  value={addForm.role}
                  onChange={(e) => setAddForm({ ...addForm, role: e.target.value })}
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="customer">Customer</option>
                  <option value="owner">Business Owner</option>
                  {isSuperAdmin && (
                    <>
                      <option value="admin">Platform Administrator</option>
                      <option value="superadmin">SuperAdmin</option>
                    </>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-neutral-700 dark:text-neutral-300">
                  Password <span className="text-red-500">*</span> (min 6 characters)
                </label>
                <input
                  type="password"
                  required
                  value={addForm.password}
                  onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                  placeholder="••••••••"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  disabled={isAdding}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAdding}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors"
                >
                  {isAdding ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {userToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-500" />
                Delete Account
              </h3>
              <button
                onClick={() => setUserToDelete(null)}
                className="text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Are you sure you want to permanently delete the account for{' '}
              <strong className="text-neutral-900 dark:text-white">{userToDelete.name}</strong> (
              {userToDelete.email})? This action cannot be reversed.
            </p>

            {userToDelete._id === currentAdmin?._id && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Safeguard: You cannot delete your own account while logged in.</span>
              </div>
            )}

            {isPrivilegedRole(userToDelete.role) && adminCount <= 1 && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  Safeguard: This is the last authorized administrator account. Deletion is prohibited.
                </span>
              </div>
            )}

            {deleteError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setUserToDelete(null)}
                disabled={isDeleting}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteUser}
                disabled={
                  isDeleting ||
                  userToDelete._id === currentAdmin?._id ||
                  (isPrivilegedRole(userToDelete.role) && adminCount <= 1)
                }
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white shadow-xs transition-colors disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
