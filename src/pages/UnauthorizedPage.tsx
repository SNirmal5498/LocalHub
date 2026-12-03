import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert, ArrowLeft, Store, User as UserIcon, Compass } from 'lucide-react';
import { useAuth } from '../context/AuthContext.js';
import { resolveDefaultHomeForUser, isAdminRole, isMerchantRole } from '../utils/roleRouting.js';

export const UnauthorizedPage: React.FC<{ requiredLabel?: string }> = ({ requiredLabel }) => {
  const { user, logout } = useAuth();
  const homePath = resolveDefaultHomeForUser(user);

  const portalLabel = isAdminRole(user?.role)
    ? 'Go to Admin Console'
    : isMerchantRole(user?.role)
      ? 'Go to Merchant Portal'
      : 'Go to Customer Orders';

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-16">
      <div className="max-w-md w-full rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-8 text-center space-y-5 shadow-lg">
        <div className="w-14 h-14 rounded-2xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <span className="inline-block px-3 py-1 rounded-full bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-[11px] font-bold uppercase tracking-wider">
            403 · Access Restricted
          </span>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Permission Required
          </h1>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            {requiredLabel
              ? `This area is restricted to ${requiredLabel}.`
              : 'Your current account role does not have permission to view this page.'}{' '}
            {user && (
              <span>
                Signed in as <strong>{user.email}</strong> ({user.role}).
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2 justify-center">
          {user ? (
            <Link
              to={homePath}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {isMerchantRole(user.role) ? <Store className="w-3.5 h-3.5" /> : <UserIcon className="w-3.5 h-3.5" />}
              {portalLabel}
            </Link>
          ) : (
            <Link
              to="/login"
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              Sign In
            </Link>
          )}
          <Link
            to="/businesses"
            className="px-4 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Compass className="w-3.5 h-3.5" />
            Explore Businesses
          </Link>
        </div>

        {user && (
          <button
            type="button"
            onClick={logout}
            className="text-[11px] font-semibold text-neutral-500 hover:text-red-600 transition-colors inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-3 h-3" /> Sign out and switch account
          </button>
        )}
      </div>
    </div>
  );
};
