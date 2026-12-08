import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../db/db.js';
import { isProductionEnv } from '../config/env.js';
import { hasRole, AppRole } from './rbac.js';

const MIN_JWT_SECRET_LENGTH = 16;
const MIN_PROD_JWT_SECRET_LENGTH = 32;

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error('[Environment Error] JWT_SECRET is missing from server configuration.');
  }
  const trimmed = secret.trim();
  const minLen = isProductionEnv() ? MIN_PROD_JWT_SECRET_LENGTH : MIN_JWT_SECRET_LENGTH;
  if (trimmed.length < minLen) {
    throw new Error(`[Environment Error] JWT_SECRET must be at least ${minLen} characters long.`);
  }
  return trimmed;
}

export function getRefreshTokenSecret(): string {
  const explicit = process.env.JWT_REFRESH_SECRET;
  const minLen = isProductionEnv() ? MIN_PROD_JWT_SECRET_LENGTH : MIN_JWT_SECRET_LENGTH;
  if (explicit && explicit.trim().length >= minLen) {
    return explicit.trim();
  }
  // Domain-separated key derived from JWT_SECRET so access and refresh tokens cannot cross-verify
  return crypto.createHmac('sha256', getJwtSecret()).update('localhub-refresh-token-secret').digest('hex');
}

export interface AuthRequest extends Request {
  user?: {
    _id: string;
    email: string;
    role: AppRole;
    assignedBusiness?: string | null;
    status: 'active' | 'suspended' | 'disabled';
    name: string;
    favorites?: string[];
  };
}

export async function authenticateToken(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication required. No token provided.' });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
    }) as { id?: string; type?: string; exp?: number; tokenVersion?: number };

    if (!decoded || typeof decoded.id !== 'string' || !decoded.id.trim()) {
      return res.status(401).json({ success: false, message: 'Invalid authentication token.' });
    }

    if (typeof decoded.exp !== 'number') {
      return res.status(401).json({ success: false, message: 'Invalid authentication token.' });
    }

    if (decoded.type !== undefined && decoded.type !== 'access') {
      return res.status(401).json({ success: false, message: 'Invalid token type.' });
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ success: false, message: 'User session invalid. Please log in again.' });
    }

    const accountStatus = (user.status || 'active') as 'active' | 'suspended' | 'disabled';
    if (accountStatus !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended or disabled. Please contact support.',
      });
    }

    const dbTokenVersion = Number(user.tokenVersion || 0);
    if (
      (decoded.tokenVersion !== undefined && decoded.tokenVersion !== dbTokenVersion) ||
      (dbTokenVersion > 0 && decoded.tokenVersion !== dbTokenVersion)
    ) {
      return res.status(401).json({
        success: false,
        message: 'Session invalidated after password change. Please sign in again.',
      });
    }

    // Always use current database role rather than stale JWT claims
    req.user = {
      _id: String(user._id),
      email: user.email,
      role: user.role,
      assignedBusiness: user.assignedBusiness ? String(user.assignedBusiness) : null,
      status: accountStatus,
      name: user.name,
      favorites: user.favorites || [],
    };
    next();
  } catch (err: any) {
    if (err?.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Session expired. Please sign in again.' });
    }
    return res.status(401).json({ success: false, message: 'Invalid or malformed authentication token.' });
  }
}

export function requireRole(...allowedRoles: AppRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    if (!hasRole(req.user.role, allowedRoles)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden. This action requires one of the following roles: ${allowedRoles.join(', ')}.`,
      });
    }

    next();
  };
}

export function optionalAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
    }) as { id?: string; type?: string; exp?: number; tokenVersion?: number };

    if (
      !decoded ||
      typeof decoded.id !== 'string' ||
      !decoded.id.trim() ||
      typeof decoded.exp !== 'number' ||
      (decoded.type !== undefined && decoded.type !== 'access')
    ) {
      return next();
    }

    User.findById(decoded.id).then(user => {
      const dbTokenVersion = Number(user?.tokenVersion || 0);
      const versionMatches =
        (decoded.tokenVersion === undefined && dbTokenVersion === 0) ||
        decoded.tokenVersion === dbTokenVersion;
      if (user && (user.status || 'active') === 'active' && versionMatches) {
        req.user = {
          _id: String(user._id),
          email: user.email,
          role: user.role,
          status: 'active',
          name: user.name,
          favorites: user.favorites || [],
        };
      }
      next();
    }).catch(() => next());
  } catch {
    next();
  }
}
