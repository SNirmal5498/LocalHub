import React from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  IndianRupee,
  Landmark,
  Package,
  Percent,
  ShieldAlert,
  ShoppingBag,
  Store,
  Users,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { SuperAdminKpis } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

interface SuperAdminKpiGridProps {
  kpis: SuperAdminKpis;
  isAllTime: boolean;
}

export const SuperAdminKpiGrid: React.FC<SuperAdminKpiGridProps> = ({ kpis, isAllTime }) => {
  const completionRate =
    kpis.totalOrders > 0 ? Math.round((kpis.completedOrders / kpis.totalOrders) * 100) : 0;

  const cards: Array<{
    key: string;
    label: string;
    value: string | number;
    subtext: string;
    icon: React.FC<{ className?: string }>;
    tone: string;
    linkTo?: string;
    highlight?: boolean;
  }> = [
    {
      key: 'customers',
      label: 'Total Registered Customers',
      value: kpis.totalCustomers,
      subtext: isAllTime
        ? 'Active marketplace shopper accounts'
        : `${kpis.allTimeCustomers} total platform-wide`,
      icon: Users,
      tone: 'bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400',
      linkTo: '/admin/users?role=customer',
    },
    {
      key: 'merchants',
      label: 'Total Registered Merchants',
      value: kpis.totalMerchants,
      subtext: isAllTime
        ? 'Registered vendor owner accounts'
        : `${kpis.allTimeMerchants} total platform-wide`,
      icon: UserCheck,
      tone: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400',
      linkTo: '/admin/users?role=owner',
    },
    {
      key: 'approvedBusinesses',
      label: 'Total Approved Businesses',
      value: kpis.totalApprovedBusinesses,
      subtext: `${kpis.totalBusinesses} stores total · ${kpis.suspendedBusinesses} suspended`,
      icon: Store,
      tone: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400',
      linkTo: '/admin/businesses?status=active',
    },
    {
      key: 'pendingApprovals',
      label: 'Pending Business Approvals',
      value: kpis.pendingBusinessApprovals,
      subtext: isAllTime
        ? 'Awaiting moderation / review'
        : `${kpis.allTimePendingBusinessApprovals} in live queue`,
      icon: ShieldAlert,
      tone:
        kpis.allTimePendingBusinessApprovals > 0
          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
          : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400',
      linkTo: '/admin/businesses?status=pending',
      highlight: kpis.pendingBusinessApprovals > 0,
    },
    {
      key: 'products',
      label: 'Total Products Listed',
      value: kpis.totalProducts,
      subtext: isAllTime
        ? `${kpis.activeProducts} currently available in catalog`
        : `${kpis.activeProducts} active in range · ${kpis.allTimeProducts} all-time`,
      icon: Package,
      tone: 'bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400',
    },
    {
      key: 'totalOrders',
      label: 'Total Orders',
      value: kpis.totalOrders,
      subtext: `${kpis.paidOrdersCount} paid · AOV ${formatCurrency(kpis.averageOrderValue)}`,
      icon: ShoppingBag,
      tone: 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400',
      linkTo: '/admin/orders',
    },
    {
      key: 'pendingOrders',
      label: 'Pending Orders',
      value: kpis.pendingOrders,
      subtext: `${kpis.awaitingAcceptanceOrders} new awaiting acceptance`,
      icon: Clock,
      tone: 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400',
      linkTo: '/admin/orders?status=Pending',
    },
    {
      key: 'completedOrders',
      label: 'Completed Orders',
      value: kpis.completedOrders,
      subtext: `${completionRate}% completion rate across period`,
      icon: CheckCircle2,
      tone: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400',
      linkTo: '/admin/orders?status=Completed',
    },
    {
      key: 'cancelledOrders',
      label: 'Cancelled Orders',
      value: kpis.cancelledOrders,
      subtext: 'Includes cancelled & merchant-rejected orders',
      icon: XCircle,
      tone: 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400',
      linkTo: '/admin/orders?status=Cancelled',
    },
    {
      key: 'revenue',
      label: 'Total Marketplace Revenue',
      value: formatCurrency(kpis.totalMarketplaceRevenue),
      subtext: `Paid net of ${formatCurrency(kpis.refundedAmount)} refunds · ${formatCurrency(
        kpis.unpaidPendingAmount
      )} unpaid excl.`,
      icon: IndianRupee,
      tone: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400',
      linkTo: '/admin/orders?paymentStatus=paid',
    },
    {
      key: 'commission',
      label: 'Platform Commission Earned',
      value: formatCurrency(kpis.platformCommissionEarned),
      subtext: `Gross ${formatCurrency(kpis.grossCommissionEarned)} · Adj ${formatCurrency(
        kpis.commissionReversals
      )}`,
      icon: Percent,
      tone: 'bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400',
      linkTo: '/admin/commissions',
    },
    {
      key: 'settlements',
      label: 'Pending Merchant Settlements',
      value: formatCurrency(kpis.pendingMerchantSettlements),
      subtext: `${formatCurrency(kpis.pendingSettlementBatchesAmount)} in ${
        kpis.pendingSettlementBatchesCount
      } batch · ${formatCurrency(kpis.unsettledPayableAmount)} unbatched`,
      icon: Landmark,
      tone: 'bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400',
      linkTo: '/admin/settlements',
    },
  ];

  return (
    <div
      data-testid="superadmin-kpi-grid"
      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        const inner = (
          <div
            className={`p-5 rounded-2xl bg-white dark:bg-neutral-900 border transition-all shadow-xs h-full flex flex-col justify-between space-y-2.5 ${
              card.highlight
                ? 'border-amber-300 dark:border-amber-700/70'
                : 'border-neutral-200/80 dark:border-neutral-800'
            } ${card.linkTo ? 'hover:border-sky-500/70 hover:shadow-sm' : ''}`}
          >
            <div className="flex items-start justify-between gap-2 text-neutral-500 dark:text-neutral-400">
              <span className="text-xs font-semibold leading-snug">{card.label}</span>
              <span
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${card.tone}`}
              >
                <Icon className="w-4 h-4" />
              </span>
            </div>
            <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums tracking-tight">
              {card.value}
            </div>
            <div className="text-[11px] pt-1.5 border-t border-neutral-100 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400 leading-relaxed">
              {card.subtext}
            </div>
          </div>
        );

        return card.linkTo ? (
          <Link key={card.key} to={card.linkTo} className="block focus:outline-none">
            {inner}
          </Link>
        ) : (
          <div key={card.key}>{inner}</div>
        );
      })}
    </div>
  );
};
