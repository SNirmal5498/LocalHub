import React, { useState } from 'react';
import { Link, useLocation, Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.js';
import { AdminNotificationsBell } from '../admin/AdminNotificationsBell.js';
import {
  Bell,
  Shield,
  Users,
  UserCheck,
  Store,
  ShoppingBag,
  Star,
  Tags,
  BarChart,
  Settings,
  Menu,
  X,
  ArrowLeft,
  LogOut,
  RotateCcw,
  Percent,
  Landmark,
  FileText,
  Package,
  CreditCard,
  ShieldAlert,
  LifeBuoy,
  Truck,
  BarChart3,
  FileClock,
  Award,
} from 'lucide-react';

export const AdminDashboardLayout: React.FC = () => {
  const location = useLocation();
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const adminNav = [
    { label: 'Platform Overview', icon: BarChart, path: '/admin/dashboard' },
    { label: 'Users', icon: Users, path: '/admin/users' },
    ...(user?.role === 'superadmin'
      ? [{ label: 'Merchants', icon: UserCheck, path: '/admin/merchants' }]
      : []),
    {
      label: user?.role === 'superadmin' ? 'Business Approvals' : 'Manage Businesses',
      icon: Store,
      path: '/admin/businesses',
    },
    {
      label: user?.role === 'superadmin' ? 'Orders Management' : 'Platform Orders',
      icon: ShoppingBag,
      path: '/admin/orders',
    },
    ...(user?.role === 'superadmin'
      ? [{ label: 'Payments', icon: CreditCard, path: '/admin/payments' }]
      : []),
    { label: 'Refund Management', icon: RotateCcw, path: '/admin/refunds' },
    { label: 'Commissions', icon: Percent, path: '/admin/commissions' },
    { label: 'Settlements', icon: Landmark, path: '/admin/settlements' },
    { label: 'Invoices & Receipts', icon: FileText, path: '/admin/documents' },
    { label: 'Review Moderation', icon: Star, path: '/admin/reviews' },
    ...(user?.role === 'superadmin'
      ? [
        { label: 'Campaigns & Coupons', icon: Tags, path: '/admin/campaigns' },
        { label: 'Loyalty & Referrals', icon: Award, path: '/admin/loyalty' },
        { label: 'Returns & Disputes', icon: RotateCcw, path: '/admin/returns' },
        { label: 'Disputes', icon: ShieldAlert, path: '/admin/disputes' },
        { label: 'Support Tickets', icon: LifeBuoy, path: '/admin/support' },
      ]
      : []),
    ...(user?.role === 'superadmin'
      ? [{ label: 'Products', icon: Package, path: '/admin/products' }]
      : []),
    { label: 'Categories', icon: Tags, path: '/admin/categories' },
    ...(user?.role === 'superadmin'
      ? [{ label: 'Delivery Settings', icon: Truck, path: '/admin/delivery-settings' }]
      : []),
    ...(user?.role === 'superadmin'
      ? [
        { label: 'Reports & Analytics', icon: BarChart3, path: '/admin/reports' },
        { label: 'Audit Logs', icon: FileClock, path: '/admin/audit-logs' },
      ]
      : []),
    { label: 'Notifications', icon: Bell, path: '/admin/notifications' },
    { label: 'Settings', icon: Settings, path: '/admin/settings' },
  ];

  return (
    <div className="min-h-screen bg-neutral-100/60 dark:bg-neutral-950 flex flex-col">
      {/* Top Bar */}
      <header className="bg-neutral-900 text-white px-4 sm:px-6 h-16 flex items-center justify-between z-30 sticky top-0">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-2 text-neutral-400 hover:text-white"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <Link to="/admin/dashboard" className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-sky-500 text-white font-black flex items-center justify-center text-sm shadow-xs">
              <Shield className="w-4 h-4" />
            </span>
            <span className="font-bold text-sm tracking-wide">
              {user?.role === 'superadmin' ? 'LocalHub SuperAdmin' : 'LocalHub Admin Console'}
            </span>
            {user && (
              <span
                className={`hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${user.role === 'superadmin'
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-400/30'
                    : 'bg-neutral-800 text-neutral-300 border border-neutral-700'
                  }`}
              >
                {user.role === 'superadmin' ? 'SuperAdmin' : 'Admin'}
              </span>
            )}
          </Link>
        </div>

        <div className="flex items-center gap-3">
          <AdminNotificationsBell />
          <Link
            to="/"
            className="flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white font-medium transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Storefront
          </Link>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        {/* Desktop Sidebar */}
        <aside className="hidden md:flex flex-col w-64 bg-white dark:bg-neutral-900 border-r border-neutral-200 dark:border-neutral-800 p-4 space-y-1">
          <div className="flex-1 space-y-1">
            {adminNav.map(item => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
              return (
                <Link
                  key={item.label}
                  to={item.path}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors ${isActive
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>

          {/* Admin User Profile Card */}
          {user && (
            <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
              <div className="truncate pr-2">
                <span className="text-xs font-bold text-neutral-900 dark:text-white block truncate">
                  {user.name}
                </span>
                <span className="text-[10px] text-neutral-400 block truncate">{user.email}</span>
              </div>
              <button
                onClick={logout}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                title="Sign out of SuperAdmin console"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </aside>

        {/* Mobile menu */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-64 bg-white dark:bg-neutral-900 h-full p-4 flex flex-col z-50 overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-neutral-200 dark:border-neutral-800 mb-3">
                <span className="font-bold text-sm text-neutral-900 dark:text-white">
                  {user?.role === 'superadmin' ? 'SuperAdmin Menu' : 'Admin Navigation'}
                </span>
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                >
                  <X className="w-5 h-5 text-neutral-400" />
                </button>
              </div>
              <nav className="flex-1 space-y-1">
                {adminNav.map(item => {
                  const Icon = item.icon;
                  const isActive = location.pathname === item.path;
                  return (
                    <Link
                      key={item.label}
                      to={item.path}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold ${isActive
                          ? 'bg-sky-600 text-white font-bold'
                          : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                        }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
              {user && (
                <div className="pt-3 mt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
                  <div className="truncate pr-2">
                    <span className="text-xs font-bold text-neutral-900 dark:text-white block truncate">
                      {user.name}
                    </span>
                    <span className="text-[10px] text-neutral-400 block truncate">{user.email}</span>
                  </div>
                  <button
                    onClick={() => {
                      setMobileMenuOpen(false);
                      logout();
                    }}
                    className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                    title="Sign out"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Content */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
