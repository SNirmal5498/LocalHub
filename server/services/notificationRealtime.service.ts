import type { Response } from 'express';

export interface RealtimeNotificationEvent {
  type:
    | 'connected'
    | 'notification:created'
    | 'notification:read'
    | 'notification:read_all'
    | 'notification:deleted';
  notification?: Record<string, any>;
  notificationId?: string;
  unreadCount?: number;
  timestamp: string;
}

export interface RealtimeOrderMessageEvent {
  type:
    | 'connected'
    | 'order_message:created'
    | 'order_message:read'
    | 'order_message:unread_updated';
  conversationId?: string;
  orderId?: string;
  message?: Record<string, any>;
  readByRole?: 'customer' | 'merchant';
  readAt?: string;
  unreadCount?: number;
  conversationUnreadCount?: number;
  timestamp: string;
}

interface OrderMessageStreamClient {
  res: Response;
  conversationId?: string;
}

const MAX_STREAMS_PER_USER = 6;
const HEARTBEAT_INTERVAL_MS = 25000;

const userStreams = new Map<string, Set<Response>>();
const orderMessageStreams = new Map<string, Set<OrderMessageStreamClient>>();

function formatSseFrame(eventName: string, data: Record<string, any>): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Registers an authenticated SSE response stream scoped strictly to `userId`.
 * Automatically removes disconnected sockets and enforces per-user socket limits.
 */
export function registerNotificationStreamClient(userId: string, res: Response): () => void {
  const cleanUserId = String(userId);
  let sockets = userStreams.get(cleanUserId);
  if (!sockets) {
    sockets = new Set<Response>();
    userStreams.set(cleanUserId, sockets);
  }

  // Evict oldest socket if client opens many parallel browser tabs
  while (sockets.size >= MAX_STREAMS_PER_USER) {
    const oldest = sockets.values().next().value as Response | undefined;
    if (!oldest) break;
    sockets.delete(oldest);
    try {
      oldest.end();
    } catch {
      // Ignore already closed stream
    }
  }

  sockets.add(res);

  try {
    res.write(
      formatSseFrame('connected', {
        type: 'connected',
        timestamp: new Date().toISOString(),
      })
    );
  } catch {
    // Client closed immediately
  }

  const heartbeat = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      cleanup();
    }
  }, HEARTBEAT_INTERVAL_MS);
  if (typeof heartbeat.unref === 'function') {
    heartbeat.unref();
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    const active = userStreams.get(cleanUserId);
    if (active) {
      active.delete(res);
      if (active.size === 0) {
        userStreams.delete(cleanUserId);
      }
    }
  };

  return cleanup;
}

export function emitNotificationRealtimeEvent(
  userId: string,
  payload: Omit<RealtimeNotificationEvent, 'timestamp'>
): void {
  const cleanUserId = String(userId);
  const sockets = userStreams.get(cleanUserId);
  if (!sockets || sockets.size === 0) return;

  const frame = formatSseFrame(payload.type, {
    ...payload,
    timestamp: new Date().toISOString(),
  });

  for (const res of Array.from(sockets)) {
    try {
      res.write(frame);
    } catch {
      sockets.delete(res);
    }
  }
  if (sockets.size === 0) {
    userStreams.delete(cleanUserId);
  }
}

export function getActiveNotificationStreamCount(userId?: string): number {
  if (userId) {
    return userStreams.get(String(userId))?.size || 0;
  }
  let total = 0;
  for (const set of userStreams.values()) {
    total += set.size;
  }
  return total;
}

export function registerOrderMessageStreamClient(
  userId: string,
  res: Response,
  conversationId?: string
): () => void {
  const cleanUserId = String(userId);
  let clients = orderMessageStreams.get(cleanUserId);
  if (!clients) {
    clients = new Set<OrderMessageStreamClient>();
    orderMessageStreams.set(cleanUserId, clients);
  }

  while (clients.size >= MAX_STREAMS_PER_USER) {
    const oldest = clients.values().next().value as OrderMessageStreamClient | undefined;
    if (!oldest) break;
    clients.delete(oldest);
    try {
      oldest.res.end();
    } catch {
      // Ignore already closed stream
    }
  }

  const entry: OrderMessageStreamClient = {
    res,
    conversationId: conversationId ? String(conversationId) : undefined,
  };
  clients.add(entry);

  try {
    res.write(
      formatSseFrame('connected', {
        type: 'connected',
        conversationId: entry.conversationId || '',
        timestamp: new Date().toISOString(),
      })
    );
  } catch {
    // Client closed immediately
  }

  const heartbeat = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      cleanup();
    }
  }, HEARTBEAT_INTERVAL_MS);
  if (typeof heartbeat.unref === 'function') {
    heartbeat.unref();
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    const active = orderMessageStreams.get(cleanUserId);
    if (active) {
      active.delete(entry);
      if (active.size === 0) {
        orderMessageStreams.delete(cleanUserId);
      }
    }
  };

  return cleanup;
}

export function emitOrderMessageRealtimeEvent(
  userId: string,
  payload: Omit<RealtimeOrderMessageEvent, 'timestamp'>
): void {
  const cleanUserId = String(userId);
  const clients = orderMessageStreams.get(cleanUserId);
  if (!clients || clients.size === 0) return;

  const frame = formatSseFrame(payload.type, {
    ...payload,
    timestamp: new Date().toISOString(),
  });

  for (const client of Array.from(clients)) {
    if (
      client.conversationId &&
      payload.conversationId &&
      client.conversationId !== payload.conversationId &&
      payload.type !== 'order_message:unread_updated'
    ) {
      continue;
    }
    try {
      client.res.write(frame);
    } catch {
      clients.delete(client);
    }
  }
  if (clients.size === 0) {
    orderMessageStreams.delete(cleanUserId);
  }
}

export function getActiveOrderMessageStreamCount(userId?: string): number {
  if (userId) {
    return orderMessageStreams.get(String(userId))?.size || 0;
  }
  let total = 0;
  for (const set of orderMessageStreams.values()) {
    total += set.size;
  }
  return total;
}

export function closeAllNotificationStreamsForTesting(): void {
  for (const sockets of userStreams.values()) {
    for (const res of sockets) {
      try {
        res.end();
      } catch {
        // Ignore
      }
    }
  }
  userStreams.clear();
  for (const clients of orderMessageStreams.values()) {
    for (const c of clients) {
      try {
        c.res.end();
      } catch {
        // Ignore
      }
    }
  }
  orderMessageStreams.clear();
}
