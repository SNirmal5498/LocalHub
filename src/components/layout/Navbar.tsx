import React, { useState, useRef, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.js';
import { useCart } from '../../context/CartContext.js';
import { useTheme } from '../../context/ThemeContext.js';
import { useNotifications } from '../../context/NotificationContext.js';
import { resolveNotificationsCenterPath, resolveNotificationTargetRoute } from '../../utils/notificationLinks.js';
import { useWishlist } from '../../context/WishlistContext.js';
import { useRecentlyViewed } from '../../context/RecentlyViewedContext.js';
import { usePlatformSettings } from '../../context/PlatformSettingsContext.js';
import {
  ShoppingBag,
  Bell,
  Heart,
  Clock,
  Search,
  Sun,
  Moon,
  Menu,
  X,
  User as UserIcon,
  Store,
  Shield,
  LogOut,
  ChevronDown,
  CheckCheck,
  Truck,
  Trash2,
  Loader2,
  AlertCircle,
  MessageSquare,
  LifeBuoy,
  RotateCcw,
  Tag,
  Award,
} from 'lucide-react';

export const Navbar: React.FC = () => {
  const { user, logout } = useAuth();
  const { itemCount, setIsCartOpen } = useCart();
  const { theme, toggleTheme } = useTheme();
  const { notifications, unreadCount, loading: notifLoading, error: notifError, refreshNotifications, markAsRead, markAllAsRead, deleteNotification } = useNotifications();
  const { count: wishlistCount } = useWishlist();
  const { count: recentCount } = useRecentlyViewed();
  const { publicSettings } = usePlatformSettings();
  const navigate = useNavigate();
  const location = useLocation();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false);
  const [headerSearch, setHeaderSearch] = useState('');

  const handleHeaderSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = headerSearch.trim();
    setMobileMenuOpen(false);
    navigate(trimmed ? `/products?q=${encodeURIComponent(trimmed)}` : '/products');
  };

  const userDropdownRef = useRef<HTMLDivElement>(null);
  const notifDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (userDropdownRef.current && !userDropdownRef.current.contains(e.target as Node)) {
        setUserDropdownOpen(false);
      }
      if (notifDropdownRef.current && !notifDropdownRef.current.contains(e.target as Node)) {
        setNotifDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Close mobile menu on page transition
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const isMerchant = user && ['owner', 'business_owner'].includes(user.role);
  const hasCustomerApplication = Boolean(
    user && user.role === 'customer' && (user.ownedBusinessesSummary?.count || 0) > 0
  );

  const navLinks = [
    { label: 'Explore', href: '/businesses' },
    { label: 'Products', href: '/products' },
    { label: 'Categories', href: '/categories' },
    {
      label: isMerchant ? 'Merchant Portal' : hasCustomerApplication ? 'Application Status' : 'Become a Merchant',
      href: isMerchant
        ? '/business/dashboard'
        : hasCustomerApplication
          ? '/merchant/status'
          : user
            ? '/merchant/apply'
            : '/business/register',
    },
    { label: 'About', href: '/about' },
    { label: 'Contact', href: '/contact' },
  ];

  return (
    <header className="sticky top-0 z-40 bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md border-b border-neutral-200/80 dark:border-neutral-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Zone 1: Brand Wordmark */}
        <Link
          to="/"
          className="text-xl sm:text-2xl font-black tracking-tight text-neutral-900 dark:text-neutral-50 hover:opacity-90 transition-opacity flex items-center gap-1.5 shrink-0"
        >
          {publicSettings.platformLogo ? (
            <img
              src={publicSettings.platformLogo}
              alt={publicSettings.platformName}
              className="w-8 h-8 rounded-lg object-cover border border-neutral-200 dark:border-neutral-700"
            />
          ) : (
            <span className="w-8 h-8 rounded-lg bg-amber-500 text-neutral-950 font-black flex items-center justify-center text-lg shadow-xs">
              {(publicSettings.platformName || 'L').charAt(0).toUpperCase()}
            </span>
          )}
          <span>{publicSettings.platformName || 'LocalHub'}</span>
        </Link>

        {/* Zone 2: 4-6 Clean Text Navigation Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-neutral-600 dark:text-neutral-300">
          {navLinks.map(link => {
            const isActive =
              location.pathname === link.href ||
              (link.href === '/businesses' && (location.pathname === '/businesses' || location.pathname === '/explore')) ||
              (link.href === '/categories' && location.pathname.startsWith('/categories')) ||
              (link.href === '/products' && location.pathname.startsWith('/products'));
            return (
              <Link
                key={link.label}
                to={link.href}
                className={`transition-colors hover:text-neutral-900 dark:hover:text-white rounded-md py-1 px-1 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 ${isActive ? 'text-amber-500 font-semibold' : ''
                  }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Primary Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Header Inline Search */}
          <form onSubmit={handleHeaderSearch} className="hidden lg:flex items-center bg-neutral-100 dark:bg-neutral-800 rounded-xl px-2.5 py-1 border border-neutral-200/80 dark:border-neutral-700 focus-within:ring-2 focus-within:ring-amber-500">
            <Search className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            <input
              type="text"
              value={headerSearch}
              onChange={e => setHeaderSearch(e.target.value)}
              placeholder="Search products or stores..."
              aria-label="Search products or businesses"
              className="w-44 bg-transparent border-none px-2 py-1 text-xs text-neutral-900 dark:text-white focus:outline-hidden"
            />
          </form>

          {/* Compact Search Icon (tablet/mobile) */}
          <Link
            to="/products"
            className="lg:hidden p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500"
            title="Search products & filters"
            aria-label="Search marketplace products"
          >
            <Search className="w-4 h-4" />
          </Link>

          {/* Recently Viewed (Quick History) */}
          {(user || recentCount > 0) && (
            <Link
              to="/recently-viewed"
              className="hidden sm:inline-flex p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors relative focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500"
              title="Recently Viewed"
              aria-label="Recently Viewed"
            >
              <Clock className="w-4 h-4" />
            </Link>
          )}

          {/* Wishlist (Customer) */}
          {user && (
            <Link
              to="/customer/wishlist"
              className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors relative focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500"
              title="My Wishlist"
              aria-label="My Wishlist"
            >
              <Heart className={`w-4 h-4 ${wishlistCount > 0 ? 'fill-rose-500 text-rose-500' : ''}`} />
              {wishlistCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-rose-500 text-white text-[10px] font-bold min-w-4 h-4 px-1 rounded-full flex items-center justify-center shadow-xs">
                  {wishlistCount}
                </span>
              )}
            </Link>
          )}

          {/* Cart Button with Count Badge */}
          <button
            type="button"
            onClick={() => setIsCartOpen(true)}
            className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors relative focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
            title="Shopping Cart"
            aria-label="Shopping Cart"
          >
            <ShoppingBag className="w-4 h-4" />
            {itemCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-amber-500 text-neutral-950 text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center shadow-xs">
                {itemCount}
              </span>
            )}
          </button>

          {/* Notifications Dropdown (If Logged In) */}
          {user && (
            <div className="relative" ref={notifDropdownRef}>
              <button
                type="button"
                onClick={() => setNotifDropdownOpen(!notifDropdownOpen)}
                className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors relative focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
                title="Notifications"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifDropdownOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-white dark:bg-neutral-900 shadow-xl border border-neutral-200 dark:border-neutral-800 py-2 z-50">
                  <div className="px-4 py-2 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
                    <span className="font-bold text-sm text-neutral-900 dark:text-neutral-100">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <button
                        onClick={markAllAsRead}
                        className="text-xs text-amber-500 hover:text-amber-600 font-medium flex items-center gap-1"
                      >
                        <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                      </button>
                    )}
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800">
                    {notifLoading && notifications.length === 0 ? (
                      <div className="p-5 flex items-center justify-center gap-2 text-xs text-neutral-500">
                        <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                        Loading notifications...
                      </div>
                    ) : notifError && notifications.length === 0 ? (
                      <div className="p-4 text-center space-y-1.5">
                        <AlertCircle className="w-4 h-4 text-rose-500 mx-auto" />
                        <p className="text-xs text-neutral-500">{notifError}</p>
                        <button
                          type="button"
                          onClick={() => void refreshNotifications()}
                          className="text-xs font-semibold text-amber-500 hover:underline"
                        >
                          Retry
                        </button>
                      </div>
                    ) : notifications.length === 0 ? (
                      <div className="p-4 text-center text-xs text-neutral-500">
                        No notifications yet.
                      </div>
                    ) : (
                      notifications.slice(0, 10).map(n => {
                        const target = resolveNotificationTargetRoute(n, user.role);
                        return (
                          <div
                            key={n._id}
                            className={`p-3 text-xs flex items-start gap-2 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors ${!n.isRead ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''
                              }`}
                          >
                            <button
                              type="button"
                              onClick={async () => {
                                if (!n.isRead) await markAsRead(n._id);
                                setNotifDropdownOpen(false);
                                if (target) navigate(target);
                              }}
                              className="flex-1 text-left min-w-0 cursor-pointer"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                                  {n.title}
                                </span>
                                <span className="text-[10px] text-neutral-400 shrink-0">
                                  {new Date(n.createdAt).toLocaleDateString('en-IN')}
                                </span>
                              </div>
                              <p className="text-neutral-600 dark:text-neutral-400 mt-1 line-clamp-2">
                                {n.message}
                              </p>
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteNotification(n._id)}
                              title="Delete notification"
                              aria-label="Delete notification"
                              className="p-1 rounded-md text-neutral-400 hover:text-rose-500 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                  <div className="px-4 py-2 border-t border-neutral-100 dark:border-neutral-800 text-center">
                    <Link
                      to={resolveNotificationsCenterPath(user.role)}
                      onClick={() => setNotifDropdownOpen(false)}
                      className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                    >
                      View all notifications →
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Dark / Light Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* User Menu / Auth Buttons */}
          {user ? (
            <div className="relative" ref={userDropdownRef}>
              <button
                type="button"
                onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                className="flex items-center gap-2 p-1.5 pl-2.5 rounded-full border border-neutral-200 dark:border-neutral-700 hover:border-neutral-300 dark:hover:border-neutral-600 transition-colors text-xs font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
                aria-label="User account menu"
              >
                <span className="max-w-[100px] truncate text-neutral-800 dark:text-neutral-200">
                  {user.name.split(' ')[0]}
                </span>
                <div className="w-6 h-6 rounded-full bg-amber-500 text-neutral-950 flex items-center justify-center font-bold text-xs shrink-0">
                  {user.name.charAt(0)}
                </div>
                <ChevronDown className="w-3 h-3 text-neutral-400" />
              </button>

              {userDropdownOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-xl bg-white dark:bg-neutral-900 shadow-xl border border-neutral-200 dark:border-neutral-800 py-1.5 z-50">
                  <div className="px-4 py-2 border-b border-neutral-100 dark:border-neutral-800">
                    <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">
                      {user.name}
                    </p>
                    <p className="text-[11px] text-neutral-500 truncate">{user.email}</p>
                    <div className="mt-1">
                      <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                        {user.role} role
                      </span>
                    </div>
                  </div>

                  {/* Customer Links */}
                  <Link
                    to="/customer/orders"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <ShoppingBag className="w-3.5 h-3.5 text-amber-500" /> My Orders
                  </Link>

                  <Link
                    to="/notifications"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center justify-between px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bell className="w-3.5 h-3.5 text-amber-500" /> Notifications
                    </span>
                    {unreadCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 text-[10px] font-bold tabular-nums">
                        {unreadCount}
                      </span>
                    )}
                  </Link>

                  <Link
                    to="/customer/messages"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-amber-500" /> Messages
                  </Link>

                  <Link
                    to="/customer/support"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <LifeBuoy className="w-3.5 h-3.5 text-amber-500" /> My Support Tickets
                  </Link>

                  <Link
                    to="/customer/returns"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-amber-500" /> My Returns & Refunds
                  </Link>

                  <Link
                    to="/customer/coupons"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Tag className="w-3.5 h-3.5 text-amber-500" /> Coupons & Offers
                  </Link>

                  <Link
                    to="/customer/rewards"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Award className="w-3.5 h-3.5 text-amber-500" /> Rewards & Referrals
                  </Link>

                  <Link
                    to="/customer/wishlist"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center justify-between px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <span className="flex items-center gap-2.5">
                      <Heart className="w-3.5 h-3.5 text-rose-500" /> My Wishlist
                    </span>
                    {wishlistCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 text-[10px] font-bold tabular-nums">
                        {wishlistCount}
                      </span>
                    )}
                  </Link>

                  <Link
                    to="/customer/favorites"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Store className="w-3.5 h-3.5 text-rose-500" /> Saved Stores
                  </Link>

                  <Link
                    to="/recently-viewed"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center justify-between px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <span className="flex items-center gap-2.5">
                      <Clock className="w-3.5 h-3.5 text-amber-500" /> Recently Viewed
                    </span>
                    {recentCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-[10px] font-bold tabular-nums">
                        {recentCount}
                      </span>
                    )}
                  </Link>

                  <Link
                    to="/customer/profile"
                    onClick={() => setUserDropdownOpen(false)}
                    className="flex items-center gap-2.5 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <UserIcon className="w-3.5 h-3.5 text-neutral-500" /> Profile & Settings
                  </Link>

                  {/* Delivery Staff Specific */}
                  {user.role === 'delivery_person' && (
                    <div className="border-t border-neutral-100 dark:border-neutral-800 my-1 pt-1">
                      <Link
                        to="/delivery/orders"
                        onClick={() => setUserDropdownOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Truck className="w-3.5 h-3.5" /> Delivery Portal
                      </Link>
                    </div>
                  )}

                  {/* Customer Onboarding Link */}
                  {user.role === 'customer' && (
                    <div className="border-t border-neutral-100 dark:border-neutral-800 my-1 pt-1">
                      <Link
                        to={hasCustomerApplication ? '/merchant/status' : '/merchant/apply'}
                        onClick={() => setUserDropdownOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Store className="w-3.5 h-3.5" />
                        {hasCustomerApplication ? 'Merchant Application' : 'Become a Merchant'}
                      </Link>
                    </div>
                  )}

                  {/* Owner Specific */}
                  {(user.role === 'owner' || user.role === 'business_owner') && (
                    <div className="border-t border-neutral-100 dark:border-neutral-800 my-1 pt-1">
                      <Link
                        to="/business/dashboard"
                        onClick={() => setUserDropdownOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Store className="w-3.5 h-3.5" /> Owner Dashboard
                      </Link>
                    </div>
                  )}

                  {/* Admin Specific */}
                  {(user.role === 'admin' || user.role === 'superadmin') && (
                    <div className="border-t border-neutral-100 dark:border-neutral-800 my-1 pt-1">
                      <Link
                        to="/admin/dashboard"
                        onClick={() => setUserDropdownOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Shield className="w-3.5 h-3.5" /> Admin Console
                      </Link>
                    </div>
                  )}

                  <div className="border-t border-neutral-100 dark:border-neutral-800 my-1 pt-1">
                    <button
                      onClick={() => {
                        logout();
                        setUserDropdownOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-red-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <LogOut className="w-3.5 h-3.5" /> Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="px-3 py-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white transition-colors"
              >
                Sign In
              </Link>
              <Link
                to="/register"
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                Sign Up
              </Link>
            </div>
          )}

          {/* Mobile hamburger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-4 pt-2 pb-6 space-y-3">
          <form onSubmit={handleHeaderSearch} className="flex items-center gap-2 pt-1">
            <div className="flex-1 flex items-center bg-neutral-100 dark:bg-neutral-800 rounded-xl px-3 py-2 border border-neutral-200 dark:border-neutral-700">
              <Search className="w-4 h-4 text-neutral-400 shrink-0" />
              <input
                type="text"
                value={headerSearch}
                onChange={e => setHeaderSearch(e.target.value)}
                placeholder="Search products or stores..."
                className="flex-1 bg-transparent border-none pl-2 text-xs text-neutral-900 dark:text-white focus:outline-hidden"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-2 rounded-xl bg-amber-500 text-neutral-950 text-xs font-bold"
            >
              Go
            </button>
          </form>

          <nav className="flex flex-col space-y-1">
            {navLinks.map(link => {
              const isActive =
                location.pathname === link.href ||
                (link.href === '/businesses' && (location.pathname === '/businesses' || location.pathname === '/explore')) ||
                (link.href === '/categories' && location.pathname.startsWith('/categories')) ||
                (link.href === '/products' && location.pathname.startsWith('/products'));
              return (
                <Link
                  key={link.label}
                  to={link.href}
                  className={`px-3 py-2 rounded-xl text-sm font-medium transition-colors ${isActive
                      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 font-bold'
                      : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                    }`}
                >
                  {link.label}
                </Link>
              );
            })}
            {user && (
              <>
                <Link to="/customer/orders" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  My Orders
                </Link>
                <Link to="/customer/messages" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  Messages
                </Link>
                <Link to="/customer/support" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  My Support Tickets
                </Link>
                <Link to="/customer/returns" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  My Returns & Refunds
                </Link>
                <Link to="/customer/coupons" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  Coupons & Offers
                </Link>
                <Link to="/customer/rewards" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  Rewards & Referrals
                </Link>
                <Link to="/customer/wishlist" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-between">
                  <span>My Wishlist</span>
                  {wishlistCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-bold tabular-nums">
                      {wishlistCount}
                    </span>
                  )}
                </Link>
                <Link to="/customer/favorites" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  Saved Stores
                </Link>
                <Link to="/recently-viewed" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-between">
                  <span>Recently Viewed</span>
                  {recentCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-xs font-bold tabular-nums">
                      {recentCount}
                    </span>
                  )}
                </Link>
                <Link to="/customer/profile" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                  Profile & Addresses
                </Link>
                {user.role === 'delivery_person' && (
                  <Link to="/delivery/orders" className="px-3 py-2 rounded-xl text-sm font-semibold text-amber-600 dark:text-amber-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-2">
                    <Truck className="w-4 h-4" /> Delivery Portal
                  </Link>
                )}
              </>
            )}
            {!user && recentCount > 0 && (
              <Link to="/recently-viewed" className="px-3 py-2 rounded-xl text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-between">
                <span>Recently Viewed</span>
                <span className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-xs font-bold tabular-nums">
                  {recentCount}
                </span>
              </Link>
            )}
          </nav>
          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between px-3">
            <span className="text-xs font-semibold text-neutral-500">Theme</span>
            <button
              onClick={toggleTheme}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-1.5"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
