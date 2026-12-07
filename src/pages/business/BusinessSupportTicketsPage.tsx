import React from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import type { Business } from '../../types/index.js';
import { SupportTicketsWorkspace } from '../../components/support/SupportTicketsWorkspace.js';

export const BusinessSupportTicketsPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business }>();
  const [searchParams] = useSearchParams();
  const initialTicketId = searchParams.get('ticketId') || '';

  return (
    <div className="max-w-6xl mx-auto">
      <SupportTicketsWorkspace
        mode="merchant"
        businessId={business?._id}
        businessName={business?.name}
        initialTicketId={initialTicketId}
      />
    </div>
  );
};
