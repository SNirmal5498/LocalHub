import { NextFunction, Response } from 'express';
import { AuthRequest } from './auth.js';
import {
  clearAllRateLimitsForTesting,
  createRateLimiter,
  RATE_LIMIT_POLICIES,
  setRateLimitPolicyOverrideForTesting,
} from './rateLimit.js';

export function clearUploadRateLimitsForTesting(): void {
  void clearAllRateLimitsForTesting();
}

export function setUploadRateLimitMaxForTesting(maxPerUserWindow: number | null): void {
  setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.uploadMedia.id, maxPerUserWindow);
}

const delegateUploadLimiter = createRateLimiter(RATE_LIMIT_POLICIES.uploadMedia);

export function uploadRateLimiter(req: AuthRequest, res: Response, next: NextFunction): void {
  void delegateUploadLimiter(req, res, next);
}
