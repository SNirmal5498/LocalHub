import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

export interface AuditRequestContext {
  correlationId: string;
}

export const auditRequestContextStorage = new AsyncLocalStorage<AuditRequestContext>();

export function getAuditCorrelationId(): string {
  return auditRequestContextStorage.getStore()?.correlationId || '';
}

export function generateCorrelationId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `corr_${crypto.randomBytes(12).toString('hex')}`;
}

const SENSITIVE_KEY_PATTERNS = [
  'password',
  'passwordhash',
  'token',
  'refreshtoken',
  'accesstoken',
  'jwt',
  'secret',
  'webhooksecret',
  'apikey',
  'api_key',
  'authorization',
  'linkedaccountid',
  'cvv',
  'cardnumber',
  'otp',
  'pin',
  'rawbody',
  'signature',
  'privatekey',
  'storagedata',
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!normalized) return false;
  if (normalized === 'tokenversion' || normalized === 'payoutproviderconfigured') return false;
  return SENSITIVE_KEY_PATTERNS.some((pat) => normalized === pat || normalized.endsWith(pat));
}

export function sanitizeAuditPayload(value: unknown, depth = 0): any {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[TRUNCATED]';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    // Redact Bearer tokens accidentally embedded in message strings
    return value.replace(/bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]').slice(0, 2000);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeAuditPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeAuditPayload(v, depth + 1);
      }
    }
    return out;
  }
  return String(value).slice(0, 500);
}

export function extractBeforeAfterAndReason(details: Record<string, any> | undefined | null): {
  previousValue?: any;
  newValue?: any;
  reason?: string;
} {
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return {};
  }

  let previousValue: any = undefined;
  let newValue: any = undefined;

  if (details.previousValue !== undefined) previousValue = details.previousValue;
  else if (details.previousConfig !== undefined) previousValue = details.previousConfig;
  else if (details.previousStatus !== undefined) previousValue = details.previousStatus;
  else if (details.fromStatus !== undefined) previousValue = details.fromStatus;
  else if (details.previous !== undefined) previousValue = details.previous;

  if (details.newValue !== undefined) newValue = details.newValue;
  else if (details.newConfig !== undefined) newValue = details.newConfig;
  else if (details.newStatus !== undefined) newValue = details.newStatus;
  else if (details.toStatus !== undefined) newValue = details.toStatus;
  else if (details.next !== undefined) newValue = details.next;

  const rawReason = details.reason ?? details.explanation ?? details.notes ?? '';
  const reason = typeof rawReason === 'string' ? rawReason.trim().slice(0, 600) : '';

  return {
    ...(previousValue !== undefined ? { previousValue } : {}),
    ...(newValue !== undefined ? { newValue } : {}),
    ...(reason ? { reason } : {}),
  };
}
