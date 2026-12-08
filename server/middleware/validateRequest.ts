import { NextFunction, Request, Response } from 'express';
import { SchemaType, ValidationIssue } from '../utils/schema.js';

export interface ValidateRequestSpec {
  params?: SchemaType<any>;
  query?: SchemaType<any>;
  body?: SchemaType<any>;
}

/**
 * Centralized Express validation middleware for `req.params`, `req.query`, and `req.body`.
 * Returns standardized HTTP 400 JSON with field-level `errors` without exposing internals.
 */
export function validateRequest(spec: ValidateRequestSpec) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const issues: ValidationIssue[] = [];

    if (spec.params) {
      const pRes = spec.params.parse(req.params || {}, 'params');
      if (!pRes.ok) {
        issues.push(...pRes.issues);
      } else {
        (req as any).validatedParams = pRes.data;
      }
    }

    if (spec.query) {
      const qRes = spec.query.parse(req.query || {}, 'query');
      if (!qRes.ok) {
        issues.push(...qRes.issues);
      } else {
        (req as any).validatedQuery = qRes.data;
      }
    }

    if (spec.body) {
      const bRes = spec.body.parse(Buffer.isBuffer(req.body) ? undefined : req.body || {}, 'body');
      if (!bRes.ok) {
        issues.push(...bRes.issues);
      } else {
        req.body = bRes.data;
        (req as any).validatedBody = bRes.data;
      }
    }

    if (issues.length > 0) {
      const primary = issues[0];
      res.status(400).json({
        success: false,
        code: primary.code === 'VALIDATION_ERROR' ? 'VALIDATION_ERROR' : primary.code || 'VALIDATION_ERROR',
        message: primary.message,
        errors: issues.slice(0, 12),
      });
      return;
    }

    next();
  };
}
