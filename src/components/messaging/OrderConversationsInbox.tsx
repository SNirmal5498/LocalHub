import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Loader2,
  MessageSquare,
  Search,
  ShoppingBag,
} from 'lucide-react';
import { api } from '../../services/api.js';
import type { OrderConversation } from '../../types/index.js';
import {
  OrderMessageRealtimePayload,
  useOrderMessagingRealtime,
} from '../../utils/useOrderMessagingRealtime.js';
import { OrderConversationPanel } from './OrderConversationPanel.js';

interface OrderConversationsInboxProps {
  mode: 'customer' | 'merchant';
  businessId?: string;
  businessName?: string;
  initialConversationId?: string;
  initialOrderId?: string;
  onTotalUnreadChange?: (unreadCount: number) => void;
}

export const OrderConversationsInbox: React.FC<OrderConversationsInboxProps> = ({
  mode,
  businessId,
  businessName,
  initialConversationId = '',
  initialOrderId = '',
  onTotalUnreadChange,
}) => {
  const [conversations, setConversations] = useState<OrderConversation[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [selectedId, setSelectedId] = useState<string>(initialConversationId);
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(initialConversationId || initialOrderId));

  const fetchConversations = useCallback(
    async (targetPage = 1, showSpinner = true) => {
      if (mode === 'merchant' && !businessId) {
        setLoading(false);
        return;
      }
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const res = await api.getOrderConversations({
          scope: mode,
          businessId: mode === 'merchant' ? businessId : undefined,
          search: search.trim() || undefined,
          unreadOnly,
          page: targetPage,
          limit: 20,
        });
        if (res?.success && res.data) {
          const items = (res.data.items || []) as OrderConversation[];
          setConversations(prev => (targetPage > 1 ? [...prev, ...items] : items));
          setHasNextPage(Boolean(res.data.pagination?.hasNextPage));
          setPage(targetPage);
          const unread = Number(res.data.totalUnreadCount || 0);
          setTotalUnread(unread);
          onTotalUnreadChange?.(unread);

          if (targetPage === 1 && items.length > 0) {
            if (initialConversationId && items.some(c => c._id === initialConversationId)) {
              setSelectedId(initialConversationId);
            } else if (initialOrderId) {
              const matched = items.find(c => c.order === initialOrderId);
              if (matched) setSelectedId(matched._id);
            } else if (!selectedId || !items.some(c => c._id === selectedId)) {
              setSelectedId(items[0]._id);
            }
          }
        } else {
          setError(res?.message || 'Unable to load order conversations.');
        }
      } catch (err: any) {
        setError(err?.message || 'Network error loading order conversations.');
      } finally {
        setLoading(false);
      }
    },
    [
      businessId,
      initialConversationId,
      initialOrderId,
      mode,
      onTotalUnreadChange,
      search,
      selectedId,
      unreadOnly,
    ]
  );

  // If caller opened inbox targeting an orderId that does not yet have a conversation row, create/open it
  useEffect(() => {
    if (!initialOrderId || loading) return;
    const alreadyExists = conversations.some(c => c.order === initialOrderId);
    if (alreadyExists) return;
    void (async () => {
      const res = await api.getOrCreateOrderConversation(initialOrderId);
      if (res?.success && res.data?._id) {
        setSelectedId(res.data._id);
        setMobileShowThread(true);
        void fetchConversations(1, false);
      }
    })();
  }, [conversations, fetchConversations, initialOrderId, loading]);

  useEffect(() => {
    void fetchConversations(1, true);
  }, [businessId, search, unreadOnly, mode]);

  const handleInboxRealtime = useCallback(
    (payload: OrderMessageRealtimePayload) => {
      if (
        payload.type === 'order_message:created' ||
        payload.type === 'order_message:read' ||
        payload.type === 'order_message:unread_updated'
      ) {
        if (typeof payload.unreadCount === 'number') {
          setTotalUnread(payload.unreadCount);
          onTotalUnreadChange?.(payload.unreadCount);
        }
        void fetchConversations(1, false);
      }
    },
    [fetchConversations, onTotalUnreadChange]
  );

  useOrderMessagingRealtime({
    enabled: mode === 'customer' || Boolean(businessId),
    onEvent: handleInboxRealtime,
  });

  // Periodic fallback refresh for sidebar & conversation list
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void fetchConversations(1, false);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [fetchConversations]);

  const selectedConversation = conversations.find(c => c._id === selectedId) || null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left: Conversation List */}
      <div
        className={`lg:col-span-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden ${
          mobileShowThread && selectedId ? 'hidden lg:block' : 'block'
        }`}
      >
        <div className="p-4 border-b border-neutral-100 dark:border-neutral-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-neutral-900 dark:text-white">
              {mode === 'merchant'
                ? `${businessName || 'Store'} Order Chats`
                : 'My Order Conversations'}
            </h2>
            {totalUnread > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500 text-neutral-950 text-[10px] font-black">
                {totalUnread} unread
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={
                  mode === 'merchant'
                    ? 'Search order # or customer...'
                    : 'Search order # or store...'
                }
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs focus:outline-hidden focus:ring-2 focus:ring-amber-500/30"
              />
            </div>

            <button
              type="button"
              onClick={() => setUnreadOnly(v => !v)}
              className={`px-3 py-2 rounded-xl text-[11px] font-bold border transition-colors shrink-0 ${
                unreadOnly
                  ? 'bg-amber-500 border-amber-500 text-neutral-950'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              Unread
            </button>
          </div>
        </div>

        {loading && conversations.length === 0 ? (
          <div className="py-12 text-center text-xs text-neutral-500 space-y-2">
            <Loader2 className="w-5 h-5 animate-spin text-amber-500 mx-auto" />
            <p>Loading conversations...</p>
          </div>
        ) : error ? (
          <div className="p-6 text-center space-y-2 text-xs text-rose-600 dark:text-rose-400">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => void fetchConversations(1, true)}
              className="px-3 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 font-bold"
            >
              Try Again
            </button>
          </div>
        ) : conversations.length === 0 ? (
          <div className="py-14 px-5 text-center space-y-2">
            <MessageSquare className="w-7 h-7 text-neutral-300 dark:text-neutral-700 mx-auto" />
            <p className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
              No order conversations found
            </p>
            <p className="text-[11px] text-neutral-500">
              {mode === 'merchant'
                ? 'Order chats appear here when customers message your store from an active order.'
                : 'Open any eligible order from My Orders and click "Message Merchant" to start chatting.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-[32rem] overflow-y-auto">
            {conversations.map(conv => {
              const active = conv._id === selectedId;
              const title =
                mode === 'merchant' ? conv.customerDisplayName : conv.businessName;
              return (
                <button
                  key={conv._id}
                  type="button"
                  onClick={() => {
                    setSelectedId(conv._id);
                    setMobileShowThread(true);
                  }}
                  className={`w-full text-left p-4 transition-colors ${
                    active
                      ? 'bg-amber-50/70 dark:bg-amber-950/20 border-l-4 border-l-amber-500'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-neutral-900 dark:text-white truncate">
                        {title}
                      </p>
                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1 mt-0.5">
                        <ShoppingBag className="w-3 h-3 shrink-0" />#{conv.orderNumber}
                        <span className="text-neutral-400 font-normal">
                          · {conv.orderStatusSnapshot}
                        </span>
                      </p>
                    </div>
                    {conv.unreadCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500 text-neutral-950 text-[10px] font-black shrink-0">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-1.5">
                    {conv.lastMessagePreview || 'Conversation started — no messages sent yet'}
                  </p>
                  {conv.lastMessageAt && (
                    <p className="text-[10px] text-neutral-400 mt-1">
                      {new Date(conv.lastMessageAt).toLocaleString('en-IN', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  )}
                </button>
              );
            })}

            {hasNextPage && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  onClick={() => void fetchConversations(page + 1, false)}
                  className="text-xs font-bold text-amber-600 hover:underline"
                >
                  Load more conversations
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Active Thread */}
      <div
        className={`lg:col-span-7 ${
          mobileShowThread && selectedId ? 'block' : 'hidden lg:block'
        }`}
      >
        {selectedId ? (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setMobileShowThread(false)}
              className="lg:hidden inline-flex items-center gap-1.5 text-xs font-bold text-neutral-600 dark:text-neutral-300 px-2 py-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to conversations
            </button>
            <OrderConversationPanel
              conversationId={selectedId}
              initialConversation={selectedConversation}
              orderNumber={selectedConversation?.orderNumber}
              viewerRole={mode}
              onConversationUpdated={(updatedConv, updatedTotalUnread) => {
                setConversations(prev =>
                  prev.map(c => (c._id === updatedConv._id ? updatedConv : c))
                );
                if (typeof updatedTotalUnread === 'number') {
                  setTotalUnread(updatedTotalUnread);
                  onTotalUnreadChange?.(updatedTotalUnread);
                }
              }}
            />
          </div>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 py-20 px-6 text-center space-y-2">
            <MessageSquare className="w-8 h-8 text-neutral-300 dark:text-neutral-700 mx-auto" />
            <p className="text-sm font-bold text-neutral-800 dark:text-neutral-200">
              Select an order conversation
            </p>
            <p className="text-xs text-neutral-500">
              Choose a thread on the left to view full history and reply in real time.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
