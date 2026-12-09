import { useEffect, useRef, useState } from 'react';
import { api, API_BASE } from '../services/api.js';
import type { OrderConversationMessageItem } from '../types/index.js';

export interface OrderMessageRealtimePayload {
  type:
    | 'connected'
    | 'order_message:created'
    | 'order_message:read'
    | 'order_message:unread_updated';
  conversationId?: string;
  orderId?: string;
  message?: OrderConversationMessageItem;
  readByRole?: 'customer' | 'merchant';
  readAt?: string;
  unreadCount?: number;
  conversationUnreadCount?: number;
  timestamp?: string;
}

interface UseOrderMessagingRealtimeOptions {
  enabled: boolean;
  conversationId?: string;
  onEvent: (payload: OrderMessageRealtimePayload) => void;
}

export function useOrderMessagingRealtime({
  enabled,
  conversationId,
  onEvent,
}: UseOrderMessagingRealtimeOptions) {
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled) {
      setRealtimeConnected(false);
      return;
    }

    const abortController = new AbortController();
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let backoffMs = 2000;

    const connect = async () => {
      if (cancelled) return;
      const token = api.getAuthTokenForStream();
      if (!token) {
        setRealtimeConnected(false);
        return;
      }

      const qs = conversationId
        ? `?conversationId=${encodeURIComponent(conversationId)}`
        : '';

      try {
        const res = await fetch(`${API_BASE}/order-messages/stream${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: abortController.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error(`Stream unavailable (${res.status})`);
        }

        setRealtimeConnected(true);
        backoffMs = 2000;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIndex: number;
          while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
            const rawBlock = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            if (!rawBlock.trim() || rawBlock.startsWith(':')) continue;

            let evName = 'message';
            const dataLines: string[] = [];
            for (const line of rawBlock.split(/\r?\n/)) {
              if (line.startsWith('event:')) {
                evName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length > 0) {
              try {
                const parsed = JSON.parse(dataLines.join('\n'));
                onEventRef.current({
                  ...parsed,
                  type: evName as OrderMessageRealtimePayload['type'],
                });
              } catch {
                // Ignore malformed SSE keepalive/event frame
              }
            }
          }
        }
      } catch {
        // Fallback polling continues seamlessly while reconnecting
      }

      setRealtimeConnected(false);
      if (!cancelled && !abortController.signal.aborted) {
        const delay = backoffMs;
        backoffMs = Math.min(30000, backoffMs * 2);
        reconnectTimer = setTimeout(() => {
          void connect();
        }, delay);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      abortController.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      setRealtimeConnected(false);
    };
  }, [conversationId, enabled]);

  return { realtimeConnected };
}
