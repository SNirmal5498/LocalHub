import cors, { CorsOptions } from 'cors';
import {
  getAllowedCorsOrigins,
  getAppEnvironment,
  getCorsAllowCredentials,
  getCorsMaxAgeSeconds,
} from '../config/env.js';

export const ALLOWED_CORS_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
];

export const ALLOWED_CORS_HEADERS = [
  'Content-Type',
  'Authorization',
  'Idempotency-Key',
  'X-Idempotency-Key',
  'X-Correlation-Id',
  'X-Request-Id',
  'X-Requested-With',
  'Accept',
  'Origin',
  'Cache-Control',
  'Last-Event-ID',
];

export const EXPOSED_CORS_HEADERS = [
  'Content-Disposition',
  'X-Document-Number',
  'X-Correlation-Id',
];

const REJECT_LOG_WINDOW_MS = 60_000;
const rejectedOriginLogBuckets = new Map<string, number>();

export function clearCorsLogThrottleForTesting(): void {
  rejectedOriginLogBuckets.clear();
}

function logRejectedOriginThrottled(origin: string, mode: string) {
  const safeOrigin = String(origin || '').replace(/[\r\n]/g, '').slice(0, 160);
  const now = Date.now();
  const lastLogged = rejectedOriginLogBuckets.get(safeOrigin) || 0;
  if (now - lastLogged < REJECT_LOG_WINDOW_MS) {
    return;
  }
  if (rejectedOriginLogBuckets.size > 500) {
    rejectedOriginLogBuckets.clear();
  }
  rejectedOriginLogBuckets.set(safeOrigin, now);
  console.warn('[CORS Blocked]', {
    mode,
    rejectedOrigin: safeOrigin,
    reason: 'Origin not present in environment allowlist',
  });
}

function normalizeIncomingOrigin(rawOrigin: string): string | null {
  try {
    const parsed = new URL(rawOrigin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function createCorsMiddleware() {
  return cors((req, callback) => {
    const mode = getAppEnvironment();
    const allowlist = new Set(getAllowedCorsOrigins());
    const rawOrigin = req.headers.origin;
    const allowCredentials = getCorsAllowCredentials();
    const maxAge = getCorsMaxAgeSeconds();

    const baseOptions: CorsOptions = {
      methods: ALLOWED_CORS_METHODS,
      allowedHeaders: ALLOWED_CORS_HEADERS,
      exposedHeaders: EXPOSED_CORS_HEADERS,
      maxAge,
      optionsSuccessStatus: 204,
      preflightContinue: false,
      credentials: false,
    };

    // Non-browser API clients (curl, webhooks, server-to-server) send no Origin header:
    // skip CORS headers cleanly without opening cross-origin browser access.
    if (!rawOrigin) {
      return callback(null, {
        ...baseOptions,
        origin: false,
      });
    }

    const normalized = normalizeIncomingOrigin(String(rawOrigin));
    if (normalized && allowlist.has(normalized)) {
      return callback(null, {
        ...baseOptions,
        // Always reflect explicit validated origin string (never `*`) alongside credentials
        origin: normalized,
        credentials: allowCredentials,
      });
    }

    logRejectedOriginThrottled(String(rawOrigin), mode);
    const corsErr: any = new Error('Cross-origin request blocked by CORS policy.');
    corsErr.status = 403;
    corsErr.code = 'CORS_ORIGIN_FORBIDDEN';
    return callback(corsErr, {
      ...baseOptions,
      origin: false,
    });
  });
}
