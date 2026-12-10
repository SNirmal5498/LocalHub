import { NextFunction, Request, Response } from 'express';

const SENSITIVE_LOG_EXACT_OR_SUFFIX = [
  'password',
  'confirmpassword',
  'newpassword',
  'currentpassword',
  'passwordhash',
  'token',
  'refreshtoken',
  'accesstoken',
  'idtoken',
  'jwt',
  'secret',
  'webhooksecret',
  'apikey',
  'api_key',
  'authorization',
  'cookie',
  'cookies',
  'setcookie',
  'xauthtoken',
  'signature',
  'razorpay_signature',
  'privatekey',
  'encryptionkey',
  'backupencryptionkey',
  'mongouri',
  'mongodb_uri',
  'connectionstring',
  'dsn',
  'sentrydsn',
  'smtppass',
  'authtoken',
  'cvv',
  'cardnumber',
  'pan',
  'aadhaar',
  'otp',
  'pin',
  'rawbody',
  'storagedata',
  'dataurl',
  'linkedaccountid',
  'alertwebhookurl',
  'metricsauthtoken',
];

const NON_SENSITIVE_KEY_ALLOWLIST = new Set([
  'tokenversion',
  'payoutproviderconfigured',
  'uptimeseconds',
  'totaltokens',
  'maxtokens',
]);

function isSensitiveLogKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!normalized || NON_SENSITIVE_KEY_ALLOWLIST.has(normalized)) return false;
  return SENSITIVE_LOG_EXACT_OR_SUFFIX.some(
    (pat) => normalized === pat || normalized.endsWith(pat)
  );
}

/**
 * Redacts credentials, JWTs, auth schemes, DB URIs, and query secrets from strings cleanly.
 */
export function redactSensitiveString(raw: string): string {
  return raw
    .replace(/(mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|amqps?|https?):\/\/[^/\s:@]+:[^@\s]+@/gi, '$1://***:***@')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    .replace(
      /([?&](?:token|access_token|refresh_token|password|secret|api_key|apikey|signature|auth|key)=)([^&\s#]+)/gi,
      '$1[REDACTED]'
    )
    .replace(/\b(Cookie|Set-Cookie):\s*[^\r\n]+/gi, '$1: [REDACTED]');
}

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function inspectForUnsafeInput(value: unknown, depth = 0): string | null {
  if (depth > 20) {
    return 'Request payload exceeds maximum nesting depth.';
  }
  if (value === null || value === undefined) return null;

  if (typeof value === 'string') {
    if (value.includes('\0')) {
      return 'Null bytes are not permitted in request input.';
    }
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const err = inspectForUnsafeInput(item, depth + 1);
      if (err) return err;
    }
    return null;
  }

  if (typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
        return `Disallowed property key "${key}".`;
      }
      if (key.startsWith('$') || key.includes('\0')) {
        return `Disallowed query or operator key "${key}".`;
      }
      const err = inspectForUnsafeInput((value as Record<string, unknown>)[key], depth + 1);
      if (err) return err;
    }
  }

  return null;
}

/**
 * Blocks MongoDB `$`-operator injection, prototype pollution keys, null bytes, and excessive nesting
 * across `req.body`, `req.query`, and `req.params`.
 */
export function noSqlInjectionGuard(req: Request, res: Response, next: NextFunction): void {
  const sources: Array<[string, unknown]> = [
    ['params', req.params],
    ['query', req.query],
    ['body', Buffer.isBuffer(req.body) ? undefined : req.body],
  ];

  for (const [location, payload] of sources) {
    if (!payload) continue;
    const violation = inspectForUnsafeInput(payload, 0);
    if (violation) {
      res.status(400).json({
        success: false,
        code: 'NOSQL_INJECTION_BLOCKED',
        message: `Invalid request ${location}: ${violation}`,
      });
      return;
    }
  }

  next();
}

/**
 * Deeply redacts credentials, JWTs, secrets, and private attachments before writing logs.
 */
export function redactSensitiveForLog(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return redactSensitiveString(value);
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitiveString(value.message || 'Error'),
      ...(typeof (value as any).code === 'string' || typeof (value as any).code === 'number'
        ? { code: (value as any).code }
        : {}),
    };
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map(item => redactSensitiveForLog(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveLogKey(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitiveForLog(v, depth + 1);
    }
  }
  return out;
}

export function asyncHandler(
  fn: (req: any, res: Response, next: NextFunction) => Promise<any>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
