import { API_BASE } from '../services/api.js';

export type ClientErrorSource = 'error_boundary' | 'window_error' | 'unhandled_rejection';

export interface ClientErrorPayload {
  source: ClientErrorSource;
  name?: string;
  message: string;
  route?: string;
  stack?: string;
}

const REPORT_WINDOW_MS = 60_000;
const MAX_REPORTS_PER_WINDOW = 5;
const recentReportTimestamps: number[] = [];
const seenFingerprints = new Map<string, number>();
let globalListenersInstalled = false;

export function redactClientSensitiveString(input: string): string {
  return String(input || '')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    .replace(
      /([?&](?:token|access_token|refresh_token|password|secret|api_key|apikey|signature|auth)=)([^&\s#]+)/gi,
      '$1[REDACTED]'
    );
}

function shouldThrottleReport(fingerprint: string): boolean {
  const now = Date.now();
  while (recentReportTimestamps.length > 0 && now - recentReportTimestamps[0] > REPORT_WINDOW_MS) {
    recentReportTimestamps.shift();
  }
  if (recentReportTimestamps.length >= MAX_REPORTS_PER_WINDOW) {
    return true;
  }
  const prev = seenFingerprints.get(fingerprint);
  if (prev && now - prev < REPORT_WINDOW_MS) {
    return true;
  }
  recentReportTimestamps.push(now);
  seenFingerprints.set(fingerprint, now);
  return false;
}

export function reportClientError(payload: ClientErrorPayload): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;

  const cleanMessage = redactClientSensitiveString(payload.message).trim().slice(0, 350);
  if (!cleanMessage) return;

  const cleanRoute = payload.route
    ? payload.route.split('?')[0].slice(0, 200)
    : window.location?.pathname?.slice(0, 200) || '/';

  const fingerprint = `${payload.source}:${cleanRoute}:${cleanMessage}`;
  if (shouldThrottleReport(fingerprint)) return;

  const cleanStack = payload.stack
    ? redactClientSensitiveString(payload.stack).split('\n').slice(0, 6).join('\n').slice(0, 800)
    : undefined;

  void fetch(`${API_BASE}/monitoring/client-error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      source: payload.source,
      name: (payload.name || 'Error').slice(0, 80),
      message: cleanMessage,
      route: cleanRoute,
      ...(cleanStack ? { stack: cleanStack } : {}),
    }),
  }).catch(() => {
    // Ignore monitoring transport errors so error tracking never causes secondary failures
  });
}

export function installGlobalErrorHandlers(): void {
  if (typeof window === 'undefined' || globalListenersInstalled) return;
  globalListenersInstalled = true;

  window.addEventListener('error', (event) => {
    const err = event.error instanceof Error ? event.error : null;
    reportClientError({
      source: 'window_error',
      name: err?.name || 'WindowError',
      message: err?.message || event.message || 'Unhandled script error',
      stack: err?.stack,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const err = reason instanceof Error ? reason : null;
    reportClientError({
      source: 'unhandled_rejection',
      name: err?.name || 'UnhandledRejection',
      message: err?.message || (typeof reason === 'string' ? reason : 'Unhandled promise rejection'),
      stack: err?.stack,
    });
  });
}
