import type { OrderTrackingPayload } from '../types/index.js';

export interface TrackingPollFetchResult {
  success: boolean;
  status?: number;
  notModified?: boolean;
  etag?: string;
  data?: OrderTrackingPayload;
  message?: string;
}

export type TrackingPollState =
  | 'idle'
  | 'active'
  | 'stopped_terminal'
  | 'reconnecting'
  | 'offline';

export interface TrackingPollerOptions {
  baseIntervalMs?: number;
  maxBackoffMs?: number;
  isOnline?: () => boolean;
  isVisible?: () => boolean;
  fetcher: (etag: string | null) => Promise<TrackingPollFetchResult>;
  onUpdate: (data: OrderTrackingPayload, meta: { etag: string | null }) => void | Promise<void>;
  onStateChange: (state: TrackingPollState, note: string | null) => void;
  onFatalAccessError?: (status: number | undefined, message: string) => void;
}

export function createTrackingPoller(options: TrackingPollerOptions) {
  const baseIntervalMs = options.baseIntervalMs ?? 10000;
  const maxBackoffMs = options.maxBackoffMs ?? 30000;
  const checkOnline = options.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const checkVisible =
    options.isVisible ?? (() => (typeof document === 'undefined' ? true : document.visibilityState === 'visible'));

  let etag: string | null = null;
  let currentDelayMs = baseIntervalMs;
  let stopped = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearScheduled = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const stop = (finalState: TrackingPollState = 'stopped_terminal') => {
    stopped = true;
    clearScheduled();
    options.onStateChange(finalState, null);
  };

  const scheduleNext = () => {
    if (stopped) return;
    clearScheduled();
    timer = setTimeout(async () => {
      if (stopped) return;
      if (checkVisible()) {
        await pollOnce();
      }
      if (!stopped) {
        scheduleNext();
      }
    }, currentDelayMs);
  };

  const pollOnce = async (): Promise<boolean> => {
    if (stopped || inFlight) return false;
    if (!checkOnline()) {
      options.onStateChange(
        'offline',
        'You appear to be offline. Live tracking will resume automatically when reconnected.'
      );
      return false;
    }

    inFlight = true;
    try {
      const res = await options.fetcher(etag);
      if (stopped) return false;

      if (res.success && res.notModified) {
        if (res.etag) etag = res.etag;
        currentDelayMs = baseIntervalMs;
        options.onStateChange('active', null);
        return true;
      }

      if (res.success && res.data) {
        if (res.etag) etag = res.etag;
        currentDelayMs = baseIntervalMs;
        await options.onUpdate(res.data, { etag });
        if (res.data.isTerminal) {
          stop('stopped_terminal');
        } else {
          options.onStateChange('active', null);
        }
        return true;
      }

      if (res.status === 401 || res.status === 403 || res.status === 404) {
        stop('idle');
        options.onFatalAccessError?.(res.status, res.message || 'Unable to access order.');
        return false;
      }

      currentDelayMs = Math.min(maxBackoffMs, currentDelayMs * 2);
      const offlineNow = !checkOnline();
      options.onStateChange(
        offlineNow ? 'offline' : 'reconnecting',
        offlineNow
          ? 'You appear to be offline. Live tracking will resume automatically when reconnected.'
          : 'Connection interrupted while checking for updates. Retrying automatically...'
      );
      return false;
    } catch {
      if (stopped) return false;
      currentDelayMs = Math.min(maxBackoffMs, currentDelayMs * 2);
      const offlineNow = !checkOnline();
      options.onStateChange(
        offlineNow ? 'offline' : 'reconnecting',
        offlineNow
          ? 'You appear to be offline. Live tracking will resume automatically when reconnected.'
          : 'Connection interrupted while checking for updates. Retrying automatically...'
      );
      return false;
    } finally {
      inFlight = false;
    }
  };

  const start = (initialEtag?: string | null) => {
    if (stopped) return;
    if (initialEtag !== undefined) etag = initialEtag;
    currentDelayMs = baseIntervalMs;
    options.onStateChange('active', null);
    scheduleNext();
  };

  const handleReconnect = () => {
    if (stopped) return;
    currentDelayMs = baseIntervalMs;
    if (checkVisible()) {
      void pollOnce().then(() => {
        if (!stopped) scheduleNext();
      });
    }
  };

  const handleOffline = () => {
    if (stopped) return;
    options.onStateChange(
      'offline',
      'You appear to be offline. Live tracking will resume automatically when reconnected.'
    );
  };

  const setEtag = (nextEtag: string | null) => {
    etag = nextEtag;
  };

  return {
    start,
    stop,
    pollOnce,
    handleReconnect,
    handleOffline,
    setEtag,
    isStopped: () => stopped,
    getCurrentDelayMs: () => currentDelayMs,
    getEtag: () => etag,
  };
}
