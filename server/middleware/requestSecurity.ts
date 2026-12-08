import { NextFunction, Request, Response } from 'express';

const SENSITIVE_KEY_RE =
  /(password|confirmPassword|newPassword|token|refreshToken|accessToken|secret|apiKey|authorization|signature|razorpay_signature|storageData|dataUrl|cvv|cardNumber)/i;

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
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map(item => redactSensitiveForLog(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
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
