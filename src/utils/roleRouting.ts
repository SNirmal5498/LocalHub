import { User, UserRole } from '../types/index.js';

export const isKnownRole = (role?: string): role is UserRole =>
  role === 'customer' ||
  role === 'owner' ||
  role === 'business_owner' ||
  role === 'delivery_person' ||
  role === 'admin' ||
  role === 'superadmin';

export const isMerchantRole = (role?: string): boolean =>
  role === 'owner' || role === 'business_owner';

export const isDeliveryPersonRole = (role?: string): boolean => role === 'delivery_person';

export const isAdminRole = (role?: string): boolean =>
  role === 'admin' || role === 'superadmin';

export const isSuperAdminRole = (role?: string): boolean => role === 'superadmin';

/**
 * Resolves the safe post-login landing path based strictly on backend user role
 * and server-verified owned business status.
 */
export function resolveDefaultHomeForUser(user: User | null | undefined): string {
  if (!user || !isKnownRole(user.role)) {
    return '/';
  }

  if (isAdminRole(user.role)) {
    return '/admin/dashboard';
  }

  if (isDeliveryPersonRole(user.role)) {
    return '/delivery/orders';
  }

  if (isMerchantRole(user.role)) {
    const summary = user.ownedBusinessesSummary;
    if (!summary || summary.count === 0) {
      return '/business/new';
    }
    if (summary.activeCount > 0) {
      return '/business/dashboard';
    }
    // Single or all owned stores are pending, suspended, or rejected
    return '/business/status';
  }

  return '/customer/orders';
}

const MERCHANT_PORTAL_PREFIXES = [
  '/business/dashboard',
  '/business/status',
  '/business/profile',
  '/business/products',
  '/business/services',
  '/business/offers',
  '/business/orders',
  '/business/returns',
  '/business/reviews',
  '/business/analytics',
  '/business/earnings',
  '/business/messages',
  '/business/support',
  '/business/settings',
];

/**
 * Checks whether `user` is permitted to navigate directly to `path`.
 */
export function canUserAccessPath(path: string, user: User | null | undefined): boolean {
  if (!user || !isKnownRole(user.role)) return false;

  const cleanPath = path.split('?')[0].split('#')[0];

  if (cleanPath.startsWith('/admin')) {
    return isAdminRole(user.role);
  }

  if (cleanPath.startsWith('/delivery')) {
    return isDeliveryPersonRole(user.role);
  }

  if (cleanPath === '/business/new' || cleanPath === '/business/register') {
    return true;
  }

  if (MERCHANT_PORTAL_PREFIXES.some(prefix => cleanPath === prefix || cleanPath.startsWith(`${prefix}/`))) {
    return isMerchantRole(user.role) || isAdminRole(user.role);
  }

  if (cleanPath.startsWith('/customer/') || cleanPath === '/checkout' || cleanPath.startsWith('/order-success')) {
    return true;
  }

  return true;
}

/**
 * Sanitizes a `?redirect=` URL to prevent open redirects, infinite auth loops,
 * and cross-role unauthorized detours right after login.
 */
export function resolveSafePostLoginRedirect(
  rawRedirect: string | null | undefined,
  user: User | null | undefined
): string {
  const defaultHome = resolveDefaultHomeForUser(user);
  if (!rawRedirect || typeof rawRedirect !== 'string') {
    return defaultHome;
  }

  const trimmed = rawRedirect.trim();
  // Only allow safe internal paths (no protocol-relative //evil.com or absolute URLs)
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('://')) {
    return defaultHome;
  }

  const basePath = trimmed.split('?')[0];
  if (basePath === '/' || basePath === '/login' || basePath === '/register') {
    return defaultHome;
  }

  if (!canUserAccessPath(trimmed, user)) {
    return defaultHome;
  }

  return trimmed;
}
