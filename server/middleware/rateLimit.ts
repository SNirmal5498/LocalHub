import mongoose from 'mongoose';
import { NextFunction, Request, Response } from 'express';
import {
  getRateLimitStoreMode,
  isProductionEnv,
  isRateLimitEnabled,
  parseOptionalPositiveIntEnv,
} from '../config/env.js';
import { RateLimitBucket } from '../models/RateLimitBucket.js';
import { AuthRequest } from './auth.js';

export interface RateLimitConsumeResult {
  count: number;
  resetAtMs: number;
}

export interface RateLimitStore {
  consume(key: string, windowMs: number): Promise<RateLimitConsumeResult>;
  clear(): Promise<void>;
}

/**
 * Fast single-process fixed-window store used for local development and isolated tests.
 */
class MemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, { count: number; resetAtMs: number }>();

  async consume(key: string, windowMs: number): Promise<RateLimitConsumeResult> {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= now) {
      const entry = { count: 1, resetAtMs: now + windowMs };
      this.buckets.set(key, entry);
      if (this.buckets.size > 15_000) {
        for (const [k, v] of this.buckets.entries()) {
          if (v.resetAtMs <= now) this.buckets.delete(k);
        }
      }
      return entry;
    }
    existing.count += 1;
    return { count: existing.count, resetAtMs: existing.resetAtMs };
  }

  async clear(): Promise<void> {
    this.buckets.clear();
  }
}

/**
 * Shared atomic MongoDB TTL-backed counter store for multi-instance production deployments.
 * Reuses LocalHub's primary MongoDB infrastructure without requiring a separate Redis cluster.
 */
class MongoRateLimitStore implements RateLimitStore {
  private fallbackMemory = new MemoryRateLimitStore();

  async consume(key: string, windowMs: number): Promise<RateLimitConsumeResult> {
    if (mongoose.connection.readyState !== 1) {
      return this.fallbackMemory.consume(key, windowMs);
    }

    const now = new Date();
    const nextReset = new Date(now.getTime() + windowMs);

    const runPipeline = () =>
      RateLimitBucket.findOneAndUpdate(
        { key },
        [
          {
            $set: {
              key,
              count: {
                $cond: [
                  { $and: [{ $gt: ['$resetAt', now] }, { $gte: ['$count', 1] }] },
                  { $add: ['$count', 1] },
                  1,
                ],
              },
              resetAt: {
                $cond: [{ $gt: ['$resetAt', now] }, '$resetAt', nextReset],
              },
            },
          },
        ],
        { upsert: true, returnDocument: 'after', updatePipeline: true } as any
      ).lean();

    try {
      const doc: any = await runPipeline();
      return {
        count: Number(doc?.count || 1),
        resetAtMs: doc?.resetAt ? new Date(doc.resetAt).getTime() : nextReset.getTime(),
      };
    } catch (err: any) {
      // Handle concurrent upsert collision on brand-new bucket key once cleanly
      if (err?.code === 11000) {
        const retryDoc: any = await runPipeline().catch(() => null);
        if (retryDoc) {
          return {
            count: Number(retryDoc.count || 1),
            resetAtMs: retryDoc.resetAt
              ? new Date(retryDoc.resetAt).getTime()
              : nextReset.getTime(),
          };
        }
      }
      console.warn('[RateLimit] Shared Mongo store error; falling back to memory:', err?.message);
      return this.fallbackMemory.consume(key, windowMs);
    }
  }

  async clear(): Promise<void> {
    await this.fallbackMemory.clear();
    if (mongoose.connection.readyState === 1) {
      await RateLimitBucket.deleteMany({}).catch(() => {});
    }
  }
}

const memoryStore = new MemoryRateLimitStore();
const mongoStore = new MongoRateLimitStore();

let forcedStoreForTesting: 'memory' | 'mongo' | null = null;
const testMaxOverrides = new Map<string, number>();

export function setRateLimitStoreForTesting(mode: 'memory' | 'mongo' | null): void {
  forcedStoreForTesting = mode;
}

export function setRateLimitPolicyOverrideForTesting(policyId: string, maxRequests: number | null): void {
  if (maxRequests === null || !Number.isFinite(maxRequests) || maxRequests < 1) {
    testMaxOverrides.delete(policyId);
    return;
  }
  testMaxOverrides.set(policyId, Math.floor(maxRequests));
}

export async function clearAllRateLimitsForTesting(): Promise<void> {
  testMaxOverrides.clear();
  forcedStoreForTesting = null;
  await memoryStore.clear();
  await mongoStore.clear();
}

export function resolveActiveRateLimitStore(): RateLimitStore {
  if (forcedStoreForTesting === 'mongo') return mongoStore;
  if (forcedStoreForTesting === 'memory') return memoryStore;

  const configured = getRateLimitStoreMode();
  if (configured === 'mongo') return mongoStore;
  if (configured === 'memory') return memoryStore;
  return isProductionEnv() && mongoose.connection.readyState === 1 ? mongoStore : memoryStore;
}

/**
 * Extracts client IP strictly from Express `req.ip` (which obeys `trust proxy` configuration)
 * rather than reading unverified `X-Forwarded-For` headers that could be spoofed by attackers.
 */
export function resolveVerifiedClientIp(req: Request): string {
  const raw = String(req.ip || req.socket?.remoteAddress || 'unknown').trim();
  const normalized = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return normalized || 'unknown';
}

export type RateLimitKeyStrategy =
  | 'ip'
  | 'user_or_ip'
  | 'auth_identity_and_ip'
  | 'authenticated_user_with_ip_ceiling';

export interface RateLimitPolicyConfig {
  id: string;
  windowMs: number;
  max: number;
  keyStrategy: RateLimitKeyStrategy;
  /** Shared-NAT protection ceiling multiplier over IP when keyStrategy checks both user & IP */
  ipCeilingMultiplier?: number;
  code?: string;
  message: string;
}

export const RATE_LIMIT_POLICIES: Record<string, RateLimitPolicyConfig> = {
  authLogin: {
    id: 'auth_login',
    windowMs: 15 * 60 * 1000,
    max: parseOptionalPositiveIntEnv(
      process.env.RATE_LIMIT_AUTH_LOGIN_MAX,
      'RATE_LIMIT_AUTH_LOGIN_MAX',
      10,
      1000
    ),
    keyStrategy: 'auth_identity_and_ip',
    ipCeilingMultiplier: 3, // allows up to 30 shared-NAT IP attempts while blocking single-account credential stuffing at 10
    code: 'LOGIN_RATE_LIMITED',
    message: 'Too many sign-in attempts. Please wait a few minutes before trying again.',
  },
  authRegister: {
    id: 'auth_register',
    windowMs: 15 * 60 * 1000,
    max: parseOptionalPositiveIntEnv(
      process.env.RATE_LIMIT_AUTH_REGISTER_MAX,
      'RATE_LIMIT_AUTH_REGISTER_MAX',
      6,
      1000
    ),
    keyStrategy: 'auth_identity_and_ip',
    ipCeilingMultiplier: 5, // per-(ip, email) limit of 6 with 30/IP shared-NAT ceiling
    code: 'REGISTER_RATE_LIMITED',
    message: 'Too many account registration attempts. Please try again later.',
  },
  authForgotPassword: {
    id: 'auth_forgot_password',
    windowMs: 15 * 60 * 1000,
    max: parseOptionalPositiveIntEnv(
      process.env.RATE_LIMIT_AUTH_RESET_MAX,
      'RATE_LIMIT_AUTH_RESET_MAX',
      5,
      500
    ),
    keyStrategy: 'auth_identity_and_ip',
    ipCeilingMultiplier: 1,
    code: 'FORGOT_PASSWORD_RATE_LIMITED',
    message: 'Too many password reset requests. Please try again in a few minutes.',
  },
  authPasswordReset: {
    id: 'auth_password_reset',
    windowMs: 15 * 60 * 1000,
    max: parseOptionalPositiveIntEnv(
      process.env.RATE_LIMIT_AUTH_RESET_CONFIRM_MAX,
      'RATE_LIMIT_AUTH_RESET_CONFIRM_MAX',
      10,
      500
    ),
    keyStrategy: 'ip',
    code: 'PASSWORD_RESET_RATE_LIMITED',
    message: 'Too many password reset attempts. Please try again in a few minutes.',
  },
  authRefresh: {
    id: 'auth_refresh',
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyStrategy: 'ip',
    code: 'TOKEN_REFRESH_RATE_LIMITED',
    message: 'Too many session refresh requests. Please sign in again shortly.',
  },
  publicSearch: {
    id: 'public_search',
    windowMs: 60 * 1000,
    max: parseOptionalPositiveIntEnv(
      process.env.RATE_LIMIT_PUBLIC_SEARCH_MAX,
      'RATE_LIMIT_PUBLIC_SEARCH_MAX',
      120,
      10_000
    ),
    keyStrategy: 'ip',
    code: 'SEARCH_RATE_LIMITED',
    message: 'Search rate limit exceeded. Please slow down briefly before searching again.',
  },
  geocode: {
    id: 'geocode',
    windowMs: 60 * 1000,
    max: 30,
    keyStrategy: 'user_or_ip',
    ipCeilingMultiplier: 3,
    code: 'GEOCODE_RATE_LIMITED',
    message: 'Location lookup rate limit exceeded. Please wait a moment.',
  },
  couponValidate: {
    id: 'coupon_validate',
    windowMs: 60 * 1000,
    max: 30,
    keyStrategy: 'user_or_ip',
    ipCeilingMultiplier: 3,
    code: 'COUPON_VALIDATION_RATE_LIMIT',
    message: 'Too many coupon validation requests. Please wait a minute before trying another code.',
  },
  customerCheckout: {
    id: 'customer_checkout',
    windowMs: 5 * 60 * 1000,
    max: parseOptionalPositiveIntEnv(
      process.env.RATE_LIMIT_CHECKOUT_MAX,
      'RATE_LIMIT_CHECKOUT_MAX',
      15,
      1000
    ),
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 3,
    code: 'CHECKOUT_RATE_LIMITED',
    message: 'Too many checkout or order attempts in a short window. Please wait a moment before retrying.',
  },
  paymentOps: {
    id: 'payment_ops',
    windowMs: 5 * 60 * 1000,
    max: 25,
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 3,
    code: 'PAYMENT_RATE_LIMITED',
    message: 'Too many payment requests. Please wait before retrying payment verification.',
  },
  merchantCatalogWrite: {
    id: 'merchant_catalog_write',
    windowMs: 5 * 60 * 1000,
    max: 60,
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 3,
    code: 'CATALOG_RATE_LIMITED',
    message: 'Catalog or inventory write rate limit reached. Please pause briefly before saving more changes.',
  },
  merchantOrderOps: {
    id: 'merchant_order_ops',
    windowMs: 60 * 1000,
    max: 60,
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 3,
    code: 'ORDER_OPS_RATE_LIMITED',
    message: 'Too many order management updates per minute. Please wait briefly.',
  },
  reviewsWrite: {
    id: 'reviews_write',
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 3,
    code: 'REVIEW_RATE_LIMITED',
    message: 'Too many review submissions in a short period. Please try again later.',
  },
  supportAndReturnsCreate: {
    id: 'support_returns_create',
    windowMs: 10 * 60 * 1000,
    max: 15,
    keyStrategy: 'user_or_ip',
    ipCeilingMultiplier: 3,
    code: 'SUPPORT_RATE_LIMITED',
    message: 'Too many submissions in a short time. Please wait a few minutes before creating another request.',
  },
  messagingWrite: {
    id: 'messaging_write',
    windowMs: 60 * 1000,
    max: 45,
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 3,
    code: 'MESSAGING_RATE_LIMITED',
    message: 'You are sending messages or notification actions too quickly. Please wait a moment.',
  },
  uploadMedia: {
    id: 'upload_media',
    windowMs: 5 * 60 * 1000,
    max: 30,
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 2,
    code: 'UPLOAD_RATE_LIMITED',
    message: 'Upload rate limit exceeded for your account. Please wait before uploading more files.',
  },
  adminSensitive: {
    id: 'admin_sensitive',
    windowMs: 60 * 1000,
    max: parseOptionalPositiveIntEnv(
      process.env.RATE_LIMIT_ADMIN_MAX,
      'RATE_LIMIT_ADMIN_MAX',
      60,
      2000
    ),
    keyStrategy: 'authenticated_user_with_ip_ceiling',
    ipCeilingMultiplier: 3,
    code: 'ADMIN_RATE_LIMITED',
    message: 'Too many administrative write requests in a short window. Please pause briefly.',
  },
};

function getEffectivePolicyLimit(policy: RateLimitPolicyConfig): number {
  const override = testMaxOverrides.get(policy.id);
  return override ?? policy.max;
}

export interface RateCheckOutcome {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAtEpochSeconds: number;
}

export async function consumeRateLimitPolicy(
  policy: RateLimitPolicyConfig,
  req: AuthRequest,
  extraIdentity?: string
): Promise<RateCheckOutcome> {
  if (!isRateLimitEnabled()) {
    return {
      allowed: true,
      limit: policy.max,
      remaining: policy.max,
      retryAfterSeconds: 0,
      resetAtEpochSeconds: Math.floor((Date.now() + policy.windowMs) / 1000),
    };
  }

  const store = resolveActiveRateLimitStore();
  const ip = resolveVerifiedClientIp(req);
  const limit = getEffectivePolicyLimit(policy);
  const multiplier = Math.max(1, policy.ipCeilingMultiplier ?? 3);
  const ipCeiling = limit * multiplier;
  const userId = req.user?._id ? String(req.user._id) : '';
  const identity = String(extraIdentity || '').trim().toLowerCase().slice(0, 120);

  const checks: Array<{ key: string; maxAllowed: number }> = [];

  if (policy.keyStrategy === 'ip') {
    checks.push({ key: `${policy.id}:ip:${ip}`, maxAllowed: limit });
  } else if (policy.keyStrategy === 'auth_identity_and_ip') {
    const bucketId = identity || '__missing__';
    checks.push({ key: `${policy.id}:id:${ip}:${bucketId}`, maxAllowed: limit });
    checks.push({ key: `${policy.id}:ip:${ip}`, maxAllowed: ipCeiling });
  } else if (policy.keyStrategy === 'authenticated_user_with_ip_ceiling' || policy.keyStrategy === 'user_or_ip') {
    if (userId) {
      checks.push({ key: `${policy.id}:u:${userId}`, maxAllowed: limit });
      checks.push({ key: `${policy.id}:ip:${ip}`, maxAllowed: ipCeiling });
    } else {
      checks.push({ key: `${policy.id}:ip:${ip}`, maxAllowed: limit });
    }
  }

  let worstRemaining = limit;
  let maxResetAtMs = Date.now() + policy.windowMs;

  for (const check of checks) {
    const result = await store.consume(check.key, policy.windowMs);
    maxResetAtMs = Math.max(maxResetAtMs, result.resetAtMs);
    const remaining = Math.max(0, check.maxAllowed - result.count);
    worstRemaining = Math.min(worstRemaining, remaining);

    if (result.count > check.maxAllowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil((result.resetAtMs - Date.now()) / 1000));
      return {
        allowed: false,
        limit: check.maxAllowed,
        remaining: 0,
        retryAfterSeconds,
        resetAtEpochSeconds: Math.ceil(result.resetAtMs / 1000),
      };
    }
  }

  return {
    allowed: true,
    limit,
    remaining: worstRemaining,
    retryAfterSeconds: 0,
    resetAtEpochSeconds: Math.ceil(maxResetAtMs / 1000),
  };
}

export function createRateLimiter(
  policy: RateLimitPolicyConfig,
  options?: { identityExtractor?: (req: Request) => string | undefined }
) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const identity = options?.identityExtractor ? options.identityExtractor(req) : undefined;
      const outcome = await consumeRateLimitPolicy(policy, req, identity);

      res.setHeader('RateLimit-Limit', String(outcome.limit));
      res.setHeader('RateLimit-Remaining', String(outcome.remaining));
      res.setHeader('RateLimit-Reset', String(outcome.resetAtEpochSeconds));

      if (!outcome.allowed) {
        res.setHeader('Retry-After', String(outcome.retryAfterSeconds));
        res.status(429).json({
          success: false,
          code: policy.code || 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: outcome.retryAfterSeconds,
          message: policy.message,
        });
        return;
      }

      next();
    } catch {
      next();
    }
  };
}
