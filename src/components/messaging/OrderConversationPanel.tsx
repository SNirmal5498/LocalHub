import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCheck,
  Clock,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from '../../services/api.js';
import type {
  OrderConversation,
  OrderConversationMessageItem,
} from '../../types/index.js';
import {
  OrderMessageRealtimePayload,
  useOrderMessagingRealtime,
} from '../../utils/useOrderMessagingRealtime.js';

interface OrderConversationPanelProps {
  orderId?: string;
  conversationId?: string;
  initialConversation?: OrderConversation | null;
  orderNumber?: string;
  viewerRole: 'customer' | 'merchant';
  autoFocus?: boolean;
  compact?: boolean;
  onConversationUpdated?: (conversation: OrderConversation, totalUnread?: number) => void;
}

const MAX_MESSAGE_CHARS = 1500;

export const OrderConversationPanel: React.FC<OrderConversationPanelProps> = ({
  orderId,
  conversationId: propConversationId,
  initialConversation = null,
  orderNumber,
  viewerRole,
  autoFocus = false,
  compact = false,
  onConversationUpdated,
}) => {
  const [conversation, setConversation] = useState<OrderConversation | null>(
    initialConversation
  );
  const [messages, setMessages] = useState<OrderConversationMessageItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [policyBlockedMsg, setPolicyBlockedMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const activeConversationId = conversation?._id || propConversationId || '';

  const markAsReadQuietly = useCallback(
    async (convId: string) => {
      try {
        const readRes = await api.markOrderConversationRead(convId);
        if (readRes?.success && readRes.data?.conversation) {
          setConversation(readRes.data.conversation);
          onConversationUpdated?.(
            readRes.data.conversation,
            readRes.data.totalUnreadCount
          );
        }
      } catch {
        // Non-blocking read sync
      }
    },
    [onConversationUpdated]
  );

  const loadConversationAndLatest = useCallback(
    async (showSpinner = true) => {
      if (!orderId && !propConversationId) {
        setLoading(false);
        return;
      }

      if (showSpinner) setLoading(true);
      setError(null);
      setPolicyBlockedMsg(null);

      try {
        let targetConvId = propConversationId || '';
        let convData: OrderConversation | null = null;

        if (!targetConvId && orderId) {
          const openRes = await api.getOrCreateOrderConversation(orderId);
          if (!openRes?.success || !openRes.data?._id) {
            if (openRes?.code === 'CONVERSATION_NOT_ELIGIBLE') {
              setPolicyBlockedMsg(
                openRes.message || 'Messaging is not available for this order status.'
              );
              setLoading(false);
              return;
            }
            setError(openRes?.message || 'Unable to open order conversation.');
            setLoading(false);
            return;
          }
          convData = openRes.data as OrderConversation;
          targetConvId = convData._id;
        }

        const msgRes = await api.getOrderConversationMessages(targetConvId, {
          page: 1,
          limit: 30,
        });
        if (!msgRes?.success || !msgRes.data) {
          setError(msgRes?.message || 'Could not load conversation history.');
          setLoading(false);
          return;
        }

        const loadedConv = (msgRes.data.conversation || convData) as OrderConversation;
        const loadedMsgs = Array.isArray(msgRes.data.messages)
          ? (msgRes.data.messages as OrderConversationMessageItem[])
          : [];

        setConversation(loadedConv);
        setMessages(loadedMsgs);
        setPage(1);
        setHasMoreOlder(Boolean(msgRes.data.pagination?.hasMoreOlder));
        onConversationUpdated?.(loadedConv);

        const hasUnreadFromOther = loadedMsgs.some(
          m => m.senderRole !== viewerRole && !m.isRead
        );
        if (hasUnreadFromOther || (loadedConv?.unreadCount || 0) > 0) {
          void markAsReadQuietly(targetConvId);
        }
      } catch (err: any) {
        setError(err?.message || 'Failed to load conversation messages.');
      } finally {
        setLoading(false);
      }
    },
    [markAsReadQuietly, onConversationUpdated, orderId, propConversationId, viewerRole]
  );

  useEffect(() => {
    setConversation(initialConversation);
    setMessages([]);
    setPage(1);
    setHasMoreOlder(false);
    void loadConversationAndLatest(true);
  }, [orderId, propConversationId, loadConversationAndLatest]);

  useEffect(() => {
    if (autoFocus && !loading && conversation?.canSend && inputRef.current) {
      inputRef.current.focus();
    }
  }, [autoFocus, conversation?.canSend, loading]);

  const handleLoadOlder = async () => {
    if (!activeConversationId || loadingOlder || !hasMoreOlder) return;
    setLoadingOlder(true);
    try {
      const nextPage = page + 1;
      const res = await api.getOrderConversationMessages(activeConversationId, {
        page: nextPage,
        limit: 30,
      });
      if (res?.success && res.data) {
        const older = (res.data.messages || []) as OrderConversationMessageItem[];
        setMessages(prev => {
          const existingIds = new Set(prev.map(m => m._id));
          const uniqueOlder = older.filter(m => !existingIds.has(m._id));
          return [...uniqueOlder, ...prev];
        });
        setPage(nextPage);
        setHasMoreOlder(Boolean(res.data.pagination?.hasMoreOlder));
      }
    } catch {
      // Keep current messages cleanly
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleRealtimeEvent = useCallback(
    (payload: OrderMessageRealtimePayload) => {
      if (!activeConversationId || payload.conversationId !== activeConversationId) return;

      if (payload.type === 'order_message:created' && payload.message?._id) {
        const incoming = payload.message;
        setMessages(prev => {
          if (prev.some(m => m._id === incoming._id)) return prev;
          return [...prev, incoming];
        });
        setConversation(prev =>
          prev
            ? {
                ...prev,
                lastMessagePreview: incoming.content.slice(0, 160),
                lastMessageAt: incoming.createdAt,
                lastMessageSenderRole: incoming.senderRole,
              }
            : prev
        );
        if (incoming.senderRole !== viewerRole) {
          void markAsReadQuietly(activeConversationId);
        }
        setTimeout(() => {
          threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 60);
      } else if (payload.type === 'order_message:read' && payload.readByRole) {
        if (payload.readByRole !== viewerRole) {
          setMessages(prev =>
            prev.map(m =>
              m.senderRole === viewerRole && !m.isRead
                ? { ...m, isRead: true, readAt: payload.readAt || new Date().toISOString() }
                : m
            )
          );
        }
      }
    },
    [activeConversationId, markAsReadQuietly, viewerRole]
  );

  const { realtimeConnected } = useOrderMessagingRealtime({
    enabled: Boolean(activeConversationId),
    conversationId: activeConversationId || undefined,
    onEvent: handleRealtimeEvent,
  });

  // Periodic polling fallback when real-time stream disconnects or page refreshes cleanly
  useEffect(() => {
    if (!activeConversationId) return;
    const intervalMs = realtimeConnected ? 20000 : 8000;
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void loadConversationAndLatest(false);
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [activeConversationId, loadConversationAndLatest, realtimeConnected]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConversationId || sending || !conversation?.canSend) return;
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_MESSAGE_CHARS) {
      setError(`Message cannot exceed ${MAX_MESSAGE_CHARS} characters.`);
      return;
    }

    setSending(true);
    setError(null);
    try {
      const res = await api.sendOrderConversationMessage(activeConversationId, trimmed);
      if (res?.success && res.data?.message) {
        const saved = res.data.message as OrderConversationMessageItem;
        setMessages(prev => (prev.some(m => m._id === saved._id) ? prev : [...prev, saved]));
        if (res.data.conversation) {
          setConversation(res.data.conversation);
          onConversationUpdated?.(res.data.conversation);
        }
        setDraft('');
        setTimeout(() => {
          threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 50);
      } else {
        setError(res?.message || 'Failed to send message.');
      }
    } catch (err: any) {
      setError(err?.message || 'Network error while sending message.');
    } finally {
      setSending(false);
    }
  };

  const counterpartyLabel =
    viewerRole === 'customer'
      ? conversation?.businessName || 'Store Merchant'
      : conversation?.customerDisplayName || 'Customer';

  return (
    <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 bg-neutral-50/70 dark:bg-neutral-950/40">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-amber-500 shrink-0" />
            <h3 className="text-sm font-black text-neutral-900 dark:text-white truncate">
              {viewerRole === 'customer'
                ? `Chat with ${counterpartyLabel}`
                : `Conversation with ${counterpartyLabel}`}
            </h3>
          </div>
          <p className="text-[11px] text-neutral-500 mt-0.5 truncate">
            Order #{conversation?.orderNumber || orderNumber || orderId}
            {conversation?.orderStatusSnapshot ? ` · ${conversation.orderStatusSnapshot}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            title={
              realtimeConnected
                ? 'Live stream active'
                : 'Using automatic background polling fallback'
            }
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
              realtimeConnected
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            {realtimeConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {realtimeConnected ? 'Live' : 'Auto-sync'}
          </span>

          <button
            type="button"
            onClick={() => void loadConversationAndLatest(false)}
            className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-white dark:hover:bg-neutral-800 transition-colors"
            title="Refresh messages"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      {loading ? (
        <div className={`${compact ? 'py-10' : 'py-16'} flex flex-col items-center justify-center gap-2 text-xs text-neutral-500`}>
          <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
          Loading conversation...
        </div>
      ) : policyBlockedMsg ? (
        <div className="p-5 text-xs text-neutral-600 dark:text-neutral-300 flex items-start gap-2.5 bg-neutral-50/50 dark:bg-neutral-950/30">
          <Lock className="w-4 h-4 text-neutral-400 shrink-0 mt-0.5" />
          <span>{policyBlockedMsg}</span>
        </div>
      ) : (
        <>
          {error && (
            <div className="mx-4 mt-3 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadConversationAndLatest(true)}
                className="text-[11px] font-bold underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* Message List */}
          <div
            className={`${
              compact ? 'max-h-72 min-h-[12rem]' : 'max-h-[26rem] min-h-[16rem]'
            } overflow-y-auto p-4 space-y-3 bg-neutral-50/40 dark:bg-neutral-950/30`}
          >
            {hasMoreOlder && (
              <div className="text-center">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={() => void handleLoadOlder()}
                  className="px-3 py-1 rounded-full bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[11px] font-bold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
                >
                  {loadingOlder ? 'Loading older...' : 'Load older messages'}
                </button>
              </div>
            )}

            {messages.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <MessageSquare className="w-7 h-7 text-neutral-300 dark:text-neutral-700 mx-auto" />
                <p className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                  No messages yet on Order #{conversation?.orderNumber || orderNumber}
                </p>
                <p className="text-[11px] text-neutral-500 max-w-xs mx-auto">
                  {viewerRole === 'customer'
                    ? 'Ask the store about preparation timing, pickup details, or order instructions below.'
                    : 'Customer questions and your order replies will appear here.'}
                </p>
              </div>
            ) : (
              messages.map(msg => {
                const isOwn = msg.senderRole === viewerRole;
                return (
                  <div
                    key={msg._id}
                    className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs ${
                        isOwn
                          ? 'bg-amber-500 text-neutral-950 rounded-br-md'
                          : 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 border border-neutral-200/80 dark:border-neutral-700 rounded-bl-md'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <span
                          className={`text-[10px] font-black uppercase tracking-wide ${
                            isOwn ? 'text-neutral-900/75' : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {isOwn ? 'You' : msg.senderName}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap break-words font-medium">
                        {msg.content}
                      </p>
                    </div>
                    <div className="mt-1 px-1 flex items-center gap-1.5 text-[10px] text-neutral-400">
                      <Clock className="w-2.5 h-2.5" />
                      <span>
                        {new Date(msg.createdAt).toLocaleString('en-IN', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {isOwn && (
                        <span
                          className={`inline-flex items-center gap-0.5 font-semibold ${
                            msg.isRead
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-neutral-400'
                          }`}
                        >
                          · <CheckCheck className="w-3 h-3" />
                          {msg.isRead ? 'Read' : 'Sent'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={threadEndRef} />
          </div>

          {/* Composer or Read-Only Policy Banner */}
          {conversation && !conversation.canSend ? (
            <div className="p-3.5 border-t border-neutral-100 dark:border-neutral-800 bg-neutral-100/70 dark:bg-neutral-950/60 text-xs text-neutral-600 dark:text-neutral-400 flex items-center gap-2">
              <Lock className="w-4 h-4 text-neutral-400 shrink-0" />
              <span>{conversation.readOnlyReason || 'This conversation is read-only.'}</span>
            </div>
          ) : (
            <form
              onSubmit={e => void handleSend(e)}
              className="p-3 sm:p-4 border-t border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-2"
            >
              <div className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  rows={2}
                  maxLength={MAX_MESSAGE_CHARS}
                  value={draft}
                  disabled={sending || !activeConversationId}
                  onChange={e => setDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={`Message ${counterpartyLabel} about Order #${conversation?.orderNumber || orderNumber || ''}...`}
                  className="flex-1 resize-none px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500/40"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim() || !activeConversationId}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs transition-colors disabled:opacity-45 shrink-0"
                >
                  {sending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Send
                </button>
              </div>
              <div className="flex items-center justify-between text-[10px] text-neutral-400 px-0.5">
                <span>Order-scoped chat · Do not share sensitive passwords or payment PINs</span>
                <span className="tabular-nums">
                  {draft.length}/{MAX_MESSAGE_CHARS}
                </span>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
};
