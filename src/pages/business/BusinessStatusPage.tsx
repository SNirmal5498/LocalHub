import React from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Clock, ShieldAlert, XCircle, Store, Mail, Compass, CheckCircle2 } from 'lucide-react';
import { Business } from '../../types/index.js';

export const BusinessStatusPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business | null }>();

  if (!business) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center space-y-4">
        <Store className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="text-xl font-black text-neutral-900 dark:text-white">
          No Storefront Registered Yet
        </h1>
        <p className="text-xs text-neutral-500">
          Submit your business profile to launch on LocalHub.
        </p>
        <Link
          to="/business/new"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
        >
          Create Business Profile
        </Link>
      </div>
    );
  }

  const isPending = business.status === 'pending';
  const isSuspended = business.status === 'suspended';
  const isRejected = business.status === 'rejected';

  return (
    <div className="max-w-2xl mx-auto py-6">
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-8 space-y-6 shadow-sm">
        <div className="flex items-start gap-4">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
              isPending
                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                : isSuspended || isRejected
                  ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                  : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {isPending && <Clock className="w-6 h-6" />}
            {isSuspended && <ShieldAlert className="w-6 h-6" />}
            {isRejected && <XCircle className="w-6 h-6" />}
            {business.status === 'active' && <CheckCircle2 className="w-6 h-6" />}
          </div>

          <div className="space-y-1.5 flex-1">
            <span
              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                isPending
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  : isSuspended || isRejected
                    ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
              }`}
            >
              Status: {business.status}
            </span>
            <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
              {isPending && 'Storefront Pending Administrator Approval'}
              {isSuspended && 'Storefront Currently Suspended'}
              {isRejected && 'Storefront Application Rejected'}
              {business.status === 'active' && `${business.name} is Active`}
            </h1>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {isPending &&
                `Your store "${business.name}" has been received and is awaiting platform verification. Operational catalog, order fulfillment, and analytics features unlock automatically once approved.`}
              {isSuspended &&
                `Operations for "${business.name}" are temporarily restricted while this listing is suspended. Orders and catalog edits are paused until an administrator reactivates your account.`}
              {isRejected &&
                `Your application for "${business.name}" was not approved. Review the administrator feedback below and contact support for assistance.`}
              {business.status === 'active' &&
                `Your storefront "${business.name}" is verified and live in local search.`}
            </p>
          </div>
        </div>

        {(business.statusReason || isSuspended || isRejected) && (
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/70 border border-neutral-200 dark:border-neutral-700 space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
              Administrator Note
            </p>
            <p className="text-xs text-neutral-800 dark:text-neutral-200">
              {business.statusReason || 'No additional reason provided. Please reach out to LocalHub Support.'}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {business.status === 'active' ? (
            <Link
              to="/business/dashboard"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center gap-1.5"
            >
              <Store className="w-3.5 h-3.5" /> Open Merchant Dashboard
            </Link>
          ) : isRejected ? (
            <Link
              to={`/merchant/apply?edit=${business._id}`}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center gap-1.5"
            >
              <Store className="w-3.5 h-3.5" /> Revise & Resubmit Application
            </Link>
          ) : (
            <Link
              to="/merchant/status"
              className="px-4 py-2.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs inline-flex items-center gap-1.5"
            >
              <Store className="w-3.5 h-3.5" /> View Application Status
            </Link>
          )}
          <Link
            to="/contact"
            className="px-4 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-neutral-200 dark:hover:bg-neutral-700"
          >
            <Mail className="w-3.5 h-3.5" /> Contact Support
          </Link>
          <Link
            to="/businesses"
            className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 font-semibold text-xs inline-flex items-center gap-1.5"
          >
            <Compass className="w-3.5 h-3.5" /> Browse Public Marketplace
          </Link>
        </div>
      </div>
    </div>
  );
};
