import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, MessageSquare, ShoppingBag } from 'lucide-react';
import { OrderConversationsInbox } from '../components/messaging/OrderConversationsInbox.js';

export const CustomerMessagesPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialConversationId = searchParams.get('conversationId') || '';
  const initialOrderId = searchParams.get('orderId') || '';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to="/customer/orders"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to My Orders
          </Link>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-amber-500" />
            Order Messages
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Communicate directly with merchants regarding your LocalHub orders.
          </p>
        </div>

        <Link
          to="/customer/orders"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-200 transition-colors"
        >
          <ShoppingBag className="w-3.5 h-3.5 text-amber-500" />
          Browse My Orders
        </Link>
      </div>

      <OrderConversationsInbox
        mode="customer"
        initialConversationId={initialConversationId}
        initialOrderId={initialOrderId}
      />
    </div>
  );
};
