import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { SupportTicketsWorkspace } from '../components/support/SupportTicketsWorkspace.js';

export const CustomerSupportTicketsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialTicketId = searchParams.get('ticketId') || '';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-4">
      <Link
        to="/customer/orders"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back to My Orders
      </Link>

      <SupportTicketsWorkspace mode="customer" initialTicketId={initialTicketId} />
    </div>
  );
};
