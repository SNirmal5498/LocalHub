import { Response, NextFunction } from 'express';
import type { AuthRequest } from './auth.js';
import { Business } from '../models/Business.js';

export const ROLES = {
  CUSTOMER: 'customer',
  OWNER: 'owner',
  BUSINESS_OWNER: 'business_owner',
  DELIVERY_PERSON: 'delivery_person',
  ADMIN: 'admin',
  SUPERADMIN: 'superadmin',
} as const;

export type AppRole = (typeof ROLES)[keyof typeof ROLES];

export type Permission =
  | 'profile:read'
  | 'profile:update'
  | 'favorites:manage'
  | 'notifications:manage'
  | 'orders:create'
  | 'orders:read_own'
  | 'orders:cancel_own'
  | 'reviews:create'
  | 'reviews:manage_own'
  | 'business:onboard'
  | 'business:manage_own'
  | 'products:manage_own'
  | 'services:manage_own'
  | 'offers:manage_own'
  | 'orders:read_merchant'
  | 'orders:update_merchant'
  | 'orders:read_assigned_delivery'
  | 'orders:update_assigned_delivery'
  | 'payments:confirm_merchant'
  | 'messages:manage_own'
  | 'reviews:respond_own'
  | 'analytics:read_own'
  | 'admin:analytics'
  | 'admin:businesses_moderate'
  | 'admin:orders_manage'
  | 'admin:reviews_moderate'
  | 'admin:categories_manage'
  | 'admin:users_read'
  | 'admin:users_manage_standard'
  | 'superadmin:users_manage_privileged'
  | 'superadmin:platform_override';

const CUSTOMER_PERMISSIONS: readonly Permission[] = [
  'profile:read',
  'profile:update',
  'favorites:manage',
  'notifications:manage',
  'orders:create',
  'orders:read_own',
  'orders:cancel_own',
  'reviews:create',
  'reviews:manage_own',
  'business:onboard',
];

const MERCHANT_PERMISSIONS: readonly Permission[] = [
  ...CUSTOMER_PERMISSIONS,
  'business:manage_own',
  'products:manage_own',
  'services:manage_own',
  'offers:manage_own',
  'orders:read_merchant',
  'orders:update_merchant',
  'payments:confirm_merchant',
  'messages:manage_own',
  'reviews:respond_own',
  'analytics:read_own',
];

const DELIVERY_PERSON_PERMISSIONS: readonly Permission[] = [
  'profile:read',
  'profile:update',
  'notifications:manage',
  'orders:read_assigned_delivery',
  'orders:update_assigned_delivery',
];

const ADMIN_PERMISSIONS: readonly Permission[] = [
  ...MERCHANT_PERMISSIONS,
  'admin:analytics',
  'admin:businesses_moderate',
  'admin:orders_manage',
  'admin:reviews_moderate',
  'admin:categories_manage',
  'admin:users_read',
  'admin:users_manage_standard',
];

const SUPERADMIN_PERMISSIONS: readonly Permission[] = [
  ...ADMIN_PERMISSIONS,
  'superadmin:users_manage_privileged',
  'superadmin:platform_override',
];

export const PERMISSIONS_BY_ROLE: Record<AppRole, ReadonlySet<Permission>> = {
  [ROLES.CUSTOMER]: new Set(CUSTOMER_PERMISSIONS),
  [ROLES.OWNER]: new Set(MERCHANT_PERMISSIONS),
  [ROLES.BUSINESS_OWNER]: new Set(MERCHANT_PERMISSIONS),
  [ROLES.DELIVERY_PERSON]: new Set(DELIVERY_PERSON_PERMISSIONS),
  [ROLES.ADMIN]: new Set(ADMIN_PERMISSIONS),
  [ROLES.SUPERADMIN]: new Set(SUPERADMIN_PERMISSIONS),
};

export const isCustomerRole = (role?: string): boolean => role === ROLES.CUSTOMER;

export const isMerchantRole = (role?: string): boolean =>
  role === ROLES.OWNER || role === ROLES.BUSINESS_OWNER;

export const isDeliveryPersonRole = (role?: string): boolean =>
  role === ROLES.DELIVERY_PERSON;

export const isAdminRole = (role?: string): boolean =>
  role === ROLES.ADMIN || role === ROLES.SUPERADMIN;

export const isSuperAdminRole = (role?: string): boolean =>
  role === ROLES.SUPERADMIN;

export const isPrivilegedRole = (role?: string): boolean =>
  role === ROLES.ADMIN || role === ROLES.SUPERADMIN;

/**
 * Checks whether `userRole` satisfies any role in `allowedRoles`,
 * honoring canonical role aliases (owner <-> business_owner) and hierarchy
 * (superadmin inherits admin).
 */
export const hasRole = (
  userRole: string | undefined,
  allowedRoles: readonly string[]
): boolean => {
  if (!userRole || allowedRoles.length === 0) return false;

  if (allowedRoles.includes(userRole)) {
    return true;
  }

  if (
    isMerchantRole(userRole) &&
    (allowedRoles.includes(ROLES.OWNER) || allowedRoles.includes(ROLES.BUSINESS_OWNER))
  ) {
    return true;
  }

  if (isSuperAdminRole(userRole) && allowedRoles.includes(ROLES.ADMIN)) {
    return true;
  }

  return false;
};

export const hasPermission = (
  userRole: string | undefined,
  permission: Permission
): boolean => {
  if (!userRole) return false;
  const set = PERMISSIONS_BY_ROLE[userRole as AppRole];
  return set ? set.has(permission) : false;
};

export const requirePermission = (...permissions: Permission[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Access denied. Authentication required.',
      });
    }

    const granted = permissions.every((permission) =>
      hasPermission(req.user!.role, permission)
    );

    if (!granted) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to perform this action.',
      });
    }

    next();
  };
};

export interface BusinessOwnershipResult {
  ok: boolean;
  status?: number;
  message?: string;
  business?: any;
}

/**
 * Verifies that the authenticated user owns the target business (or is an admin/superadmin).
 * Returns 404 when the business does not exist or is soft-deleted, and 403 on ownership mismatch.
 */
export const verifyBusinessOwnership = async (
  businessId: string,
  user: { _id: string; role: string },
  options: { allowDeleted?: boolean } = {}
): Promise<BusinessOwnershipResult> => {
  if (!businessId || businessId === 'platform') {
    if (isAdminRole(user.role) && businessId === 'platform') {
      return { ok: true, business: null };
    }
    return {
      ok: false,
      status: 403,
      message: 'Forbidden. You do not own this business.',
    };
  }

  const business = await Business.findById(businessId);
  if (!business || (!options.allowDeleted && business.isDeleted)) {
    return {
      ok: false,
      status: 404,
      message: 'Business not found.',
    };
  }

  if (isAdminRole(user.role)) {
    return { ok: true, business };
  }

  if (String(business.owner) !== String(user._id)) {
    return {
      ok: false,
      status: 403,
      message: 'Forbidden. You do not own this business.',
    };
  }

  return { ok: true, business };
};
