import {
  AuditLog,
  Business,
  Order,
  Product,
  RefreshToken,
  User,
} from '../db/db.js';
import { isPrivilegedRole, isSuperAdminRole } from '../middleware/rbac.js';
import { UserStatus } from '../models/User.js';

export class SuperAdminManagementError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'SuperAdminManagementError';
    this.statusCode = statusCode;
  }
}

export type MerchantVerificationStatus =
  | 'verified'
  | 'pending_verification'
  | 'action_required'
  | 'unsubmitted';

const VALID_ACCOUNT_STATUSES = ['active', 'suspended', 'disabled'] as const;
const VALID_ROLES = [
  'customer',
  'owner',
  'business_owner',
  'delivery_person',
  'admin',
  'superadmin',
] as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeManagedAccountStatus(raw: unknown): UserStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'inactive') return 'disabled';
  if ((VALID_ACCOUNT_STATUSES as readonly string[]).includes(s)) {
    return s as UserStatus;
  }
  throw new SuperAdminManagementError(
    400,
    'Invalid account status. Supported values: active, inactive (disabled), suspended.'
  );
}

export function sanitizeUserAccount(
  user: any,
  extras?: {
    orderCount?: number;
    lastOrderAt?: Date | null;
    lastActivityAt?: Date | null;
    businessCount?: number;
  }
) {
  if (!user) return null;
  const obj = typeof user.toObject === 'function' ? user.toObject() : { ...user };
  const addresses = Array.isArray(obj.addresses) ? obj.addresses : [];
  const lastLoginAt = obj.lastLoginAt ? new Date(obj.lastLoginAt) : null;
  const derivedLastActivity = extras?.lastActivityAt ?? lastLoginAt ?? null;

  return {
    _id: String(obj._id),
    name: String(obj.name || ''),
    email: String(obj.email || ''),
    phone: String(obj.phone || ''),
    role: String(obj.role || 'customer'),
    assignedBusiness: obj.assignedBusiness ? String(obj.assignedBusiness) : null,
    status: (obj.status || 'active') as UserStatus,
    statusReason: String(obj.statusReason || ''),
    statusUpdatedAt: obj.statusUpdatedAt || null,
    profileImage: String(obj.profileImage || ''),
    addressesCount: addresses.length,
    orderCount: Number(extras?.orderCount || 0),
    businessCount: Number(extras?.businessCount || 0),
    lastLoginAt,
    lastActivityAt: derivedLastActivity,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

function serializeSafeOrderSummary(order: any) {
  return {
    _id: String(order._id),
    orderNumber: String(order.orderNumber || ''),
    businessId: String(order.business || ''),
    businessName: String(order.businessName || ''),
    orderStatus: String(order.orderStatus || 'Pending'),
    paymentStatus: String(order.paymentStatus || 'pending'),
    paymentMethod: String(order.paymentMethod || ''),
    deliveryType: String(order.deliveryType || 'delivery'),
    totalAmount: Number(order.totalAmount || 0),
    itemCount: Array.isArray(order.items) ? order.items.length : 0,
    createdAt: order.createdAt,
  };
}

function deriveVerificationForBusinesses(businesses: any[]): MerchantVerificationStatus {
  if (!Array.isArray(businesses) || businesses.length === 0) {
    return 'unsubmitted';
  }
  if (businesses.some((b) => b.status === 'active')) {
    return 'verified';
  }
  if (
    businesses.some((b) =>
      ['changes_requested', 'rejected', 'suspended'].includes(String(b.status || ''))
    )
  ) {
    return 'action_required';
  }
  return 'pending_verification';
}

function serializeMerchantBusiness(b: any) {
  const docs = Array.isArray(b.documents) ? b.documents : [];
  const verificationStatus: MerchantVerificationStatus =
    b.status === 'active'
      ? 'verified'
      : ['changes_requested', 'rejected', 'suspended'].includes(String(b.status || ''))
        ? 'action_required'
        : 'pending_verification';

  return {
    _id: String(b._id),
    name: String(b.name || ''),
    slug: String(b.slug || ''),
    category: String(b.category || ''),
    phone: String(b.phone || ''),
    email: String(b.email || ''),
    address: String(b.address || ''),
    city: String(b.city || ''),
    state: String(b.state || ''),
    postalCode: String(b.postalCode || ''),
    status: String(b.status || 'pending'),
    statusReason: String(b.statusReason || ''),
    verificationStatus,
    submittedAt: b.submittedAt || null,
    reviewedAt: b.reviewedAt || null,
    reviewedBy: b.reviewedBy ? String(b.reviewedBy) : null,
    rating: Number(b.rating || 0),
    reviewCount: Number(b.reviewCount || 0),
    deliveryAvailable: Boolean(b.deliveryAvailable),
    pickupAvailable: Boolean(b.pickupAvailable),
    documentsCount: docs.length,
    documents: docs.map((d: any) => ({
      _id: String(d._id),
      title: String(d.title || ''),
      documentType: String(d.documentType || ''),
      fileName: String(d.fileName || ''),
      mimeType: String(d.mimeType || ''),
      sizeBytes: Number(d.sizeBytes || 0),
      uploadedAt: d.uploadedAt || null,
    })),
    applicantDetails: b.applicantDetails || null,
    registrationDetails: b.registrationDetails || null,
    createdAt: b.createdAt,
  };
}

function maxValidDate(...dates: Array<Date | string | null | undefined>): Date | null {
  let latest: Date | null = null;
  for (const candidate of dates) {
    if (!candidate) continue;
    const d = candidate instanceof Date ? candidate : new Date(candidate);
    if (Number.isNaN(d.getTime())) continue;
    if (!latest || d.getTime() > latest.getTime()) {
      latest = d;
    }
  }
  return latest;
}

async function writeManagementAuditLog(params: {
  actorId: string;
  actorRole: string;
  actorEmail: string;
  action: string;
  targetType: 'user' | 'business';
  targetId: string;
  details: Record<string, any>;
}) {
  try {
    await AuditLog.create({
      actor: String(params.actorId || 'system'),
      actorRole: String(params.actorRole || 'unknown'),
      actorEmail: String(params.actorEmail || ''),
      action: params.action,
      targetType: params.targetType,
      targetId: String(params.targetId || ''),
      details: params.details,
    });
  } catch (err) {
    console.error('Failed to write SuperAdmin management audit log:', err);
  }
}

/**
 * Revokes all active refresh tokens and bumps tokenVersion so existing JWTs and refresh tokens
 * become permanently unusable even if the account is later reactivated.
 */
export async function revokeUserSessionsAndTokens(
  userId: string,
  reason: string
): Promise<number> {
  const cleanUserId = String(userId);
  const [, updatedUser] = await Promise.all([
    RefreshToken.updateMany(
      { user: cleanUserId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } }
    ),
    User.findByIdAndUpdate(
      cleanUserId,
      { $inc: { tokenVersion: 1 } },
      { returnDocument: 'after' }
    ).select('tokenVersion'),
  ]);
  return Number(updatedUser?.tokenVersion || 0);
}

/**
 * Shared guard checking if mutating/disabling a target privileged user would leave zero active
 * superadmins or zero active administrators, or target the caller themselves.
 */
export async function assertSafeAccountPrivilegeOrStatusChange(params: {
  targetUser: any;
  actorId: string;
  nextRole?: string;
  nextStatus?: UserStatus;
}) {
  const { targetUser, actorId, nextRole, nextStatus } = params;
  const targetId = String(targetUser._id);
  const currentRole = String(targetUser.role || 'customer');
  const currentStatus = (targetUser.status || 'active') as UserStatus;

  if (nextStatus !== undefined && nextStatus !== 'active' && targetId === String(actorId)) {
    throw new SuperAdminManagementError(
      400,
      'You cannot suspend or deactivate your own SuperAdmin account while signed in.'
    );
  }

  if (nextRole !== undefined && nextRole !== currentRole && targetId === String(actorId)) {
    throw new SuperAdminManagementError(
      400,
      'You cannot change your own role while signed in.'
    );
  }

  const targetFinalRole = nextRole ?? currentRole;
  const targetFinalStatus = nextStatus ?? currentStatus;

  // Guard 1: Preserve at least one active SuperAdmin on the platform
  const wasActiveSuperAdmin = currentRole === 'superadmin' && currentStatus === 'active';
  const remainsActiveSuperAdmin =
    targetFinalRole === 'superadmin' && targetFinalStatus === 'active';

  if (wasActiveSuperAdmin && !remainsActiveSuperAdmin) {
    const otherActiveSuperAdmins = await User.countDocuments({
      _id: { $ne: targetId },
      role: 'superadmin',
      $or: [{ status: 'active' }, { status: { $exists: false } }, { status: null }],
    });
    if (otherActiveSuperAdmins === 0) {
      throw new SuperAdminManagementError(
        400,
        'Cannot suspend, deactivate, or demote the last active SuperAdmin account.'
      );
    }
  }

  // Guard 2: Preserve at least one active platform admin/superadmin
  const wasActiveAdmin = isPrivilegedRole(currentRole) && currentStatus === 'active';
  const remainsActiveAdmin =
    isPrivilegedRole(targetFinalRole) && targetFinalStatus === 'active';

  if (wasActiveAdmin && !remainsActiveAdmin) {
    const otherActiveAdmins = await User.countDocuments({
      _id: { $ne: targetId },
      role: { $in: ['admin', 'superadmin'] },
      $or: [{ status: 'active' }, { status: { $exists: false } }, { status: null }],
    });
    if (otherActiveAdmins === 0) {
      throw new SuperAdminManagementError(
        400,
        'Cannot leave the platform without any active administrator account.'
      );
    }
  }
}

/**
 * 1. SuperAdmin Paginated User Management Listing
 */
export async function listSuperAdminUsers(params: {
  q?: unknown;
  role?: unknown;
  status?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const filter: Record<string, any> = {};

  if (params.role && String(params.role).trim() && String(params.role).trim() !== 'all') {
    const roleVal = String(params.role).trim();
    if (roleVal === 'owner') {
      filter.role = { $in: ['owner', 'business_owner'] };
    } else if ((VALID_ROLES as readonly string[]).includes(roleVal)) {
      filter.role = roleVal;
    } else {
      throw new SuperAdminManagementError(400, 'Invalid role filter.');
    }
  }

  if (params.status && String(params.status).trim() && String(params.status).trim() !== 'all') {
    const normalizedStatus = normalizeManagedAccountStatus(params.status);
    if (normalizedStatus === 'active') {
      filter.$and = [
        ...(filter.$and || []),
        { $or: [{ status: 'active' }, { status: { $exists: false } }, { status: null }] },
      ];
    } else {
      filter.status = normalizedStatus;
    }
  }

  if (params.q && String(params.q).trim()) {
    const safeQ = escapeRegex(String(params.q).trim());
    filter.$or = [
      { name: { $regex: safeQ, $options: 'i' } },
      { email: { $regex: safeQ, $options: 'i' } },
      { phone: { $regex: safeQ, $options: 'i' } },
    ];
  }

  const sortFieldRaw = params.sortBy ? String(params.sortBy).trim() : 'createdAt';
  const sortBy = sortFieldRaw === 'name' ? 'name' : 'createdAt';
  const sortOrderNum = String(params.sortOrder || 'desc').toLowerCase() === 'asc' ? 1 : -1;

  const page = Math.max(1, Math.floor(Number(params.page || 1) || 1));
  const limit = Math.min(50, Math.max(1, Math.floor(Number(params.limit || 15) || 15)));
  const skip = (page - 1) * limit;

  const [total, rawUsers, summaryAgg] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpiresAt')
      .sort({ [sortBy]: sortOrderNum, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    User.aggregate([
      {
        $group: {
          _id: null,
          totalUsers: { $sum: 1 },
          activeUsers: {
            $sum: {
              $cond: [
                { $in: [{ $ifNull: ['$status', 'active'] }, ['active']] },
                1,
                0,
              ],
            },
          },
          suspendedUsers: {
            $sum: { $cond: [{ $eq: ['$status', 'suspended'] }, 1, 0] },
          },
          disabledUsers: {
            $sum: { $cond: [{ $eq: ['$status', 'disabled'] }, 1, 0] },
          },
          customers: { $sum: { $cond: [{ $eq: ['$role', 'customer'] }, 1, 0] } },
          merchants: {
            $sum: { $cond: [{ $in: ['$role', ['owner', 'business_owner']] }, 1, 0] },
          },
          deliveryStaff: { $sum: { $cond: [{ $eq: ['$role', 'delivery_person'] }, 1, 0] } },
          admins: { $sum: { $cond: [{ $in: ['$role', ['admin', 'superadmin']] }, 1, 0] } },
        },
      },
    ]),
  ]);

  const pageUserIds = rawUsers.map((u: any) => String(u._id));
  const orderStatsMap = new Map<string, { count: number; lastOrderAt: Date | null }>();
  const businessCountMap = new Map<string, number>();
  const auditLastMap = new Map<string, Date | null>();

  if (pageUserIds.length > 0) {
    const [orderAgg, bizAgg, auditAgg] = await Promise.all([
      Order.aggregate([
        { $match: { customer: { $in: pageUserIds } } },
        {
          $group: {
            _id: '$customer',
            count: { $sum: 1 },
            lastOrderAt: { $max: '$createdAt' },
          },
        },
      ]),
      Business.aggregate([
        { $match: { owner: { $in: pageUserIds }, isDeleted: { $ne: true } } },
        { $group: { _id: '$owner', count: { $sum: 1 } } },
      ]),
      AuditLog.aggregate([
        { $match: { actor: { $in: pageUserIds } } },
        { $group: { _id: '$actor', lastAuditAt: { $max: '$createdAt' } } },
      ]),
    ]);

    for (const row of orderAgg) {
      orderStatsMap.set(String(row._id), {
        count: Number(row.count || 0),
        lastOrderAt: row.lastOrderAt || null,
      });
    }
    for (const row of bizAgg) {
      businessCountMap.set(String(row._id), Number(row.count || 0));
    }
    for (const row of auditAgg) {
      auditLastMap.set(String(row._id), row.lastAuditAt || null);
    }
  }

  const items = rawUsers.map((u: any) => {
    const uid = String(u._id);
    const oStat = orderStatsMap.get(uid);
    const lastAuditAt = auditLastMap.get(uid);
    const lastActivityAt = maxValidDate(u.lastLoginAt, oStat?.lastOrderAt, lastAuditAt);
    return sanitizeUserAccount(u, {
      orderCount: oStat?.count || 0,
      lastOrderAt: oStat?.lastOrderAt || null,
      businessCount: businessCountMap.get(uid) || 0,
      lastActivityAt,
    });
  });

  const s = summaryAgg[0] || {};
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    summary: {
      totalUsers: Number(s.totalUsers || 0),
      activeUsers: Number(s.activeUsers || 0),
      suspendedUsers: Number(s.suspendedUsers || 0),
      disabledUsers: Number(s.disabledUsers || 0),
      customers: Number(s.customers || 0),
      merchants: Number(s.merchants || 0),
      deliveryStaff: Number(s.deliveryStaff || 0),
      admins: Number(s.admins || 0),
    },
    items,
    pagination: {
      total,
      page,
      limit,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
}

/**
 * 2. SuperAdmin Single User Details + Paginated Order History + Recent Account Audits
 */
export async function getSuperAdminUserDetail(params: {
  userId: string;
  ordersPage?: unknown;
  ordersLimit?: unknown;
}) {
  const userId = String(params.userId || '').trim();
  if (!userId) {
    throw new SuperAdminManagementError(400, 'Valid user ID is required.');
  }

  const user = await User.findById(userId)
    .select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpiresAt')
    .lean();
  if (!user) {
    throw new SuperAdminManagementError(404, 'User account not found.');
  }

  const ordersPage = Math.max(1, Math.floor(Number(params.ordersPage || 1) || 1));
  const ordersLimit = Math.min(25, Math.max(1, Math.floor(Number(params.ordersLimit || 10) || 10)));
  const ordersSkip = (ordersPage - 1) * ordersLimit;

  const [ordersTotal, ordersRaw, ownedBusinessesRaw, latestActorAudit, targetAuditLogs] =
    await Promise.all([
      Order.countDocuments({ customer: userId }),
      Order.find({ customer: userId })
        .select(
          '_id orderNumber business businessName items subtotal totalAmount deliveryType paymentMethod paymentStatus orderStatus createdAt'
        )
        .sort({ createdAt: -1 })
        .skip(ordersSkip)
        .limit(ordersLimit)
        .lean(),
      Business.find({ owner: userId, isDeleted: { $ne: true } })
        .select('-documents.storageData -settlementConfig.linkedAccountId')
        .sort({ createdAt: -1 })
        .lean(),
      AuditLog.findOne({ actor: userId }).sort({ createdAt: -1 }).select('createdAt').lean(),
      AuditLog.find({ targetType: 'user', targetId: userId })
        .select('_id actorRole actorEmail action targetId details createdAt')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
    ]);

  const lastOrderAt = ordersRaw[0]?.createdAt || null;
  const lastActivityAt = maxValidDate(
    (user as any).lastLoginAt,
    lastOrderAt,
    (latestActorAudit as any)?.createdAt
  );

  const safeUser = sanitizeUserAccount(user, {
    orderCount: ordersTotal,
    businessCount: ownedBusinessesRaw.length,
    lastActivityAt,
  });

  const addressesSummary = Array.isArray((user as any).addresses)
    ? (user as any).addresses.map((addr: any) => ({
        _id: addr._id ? String(addr._id) : '',
        addressType: String(addr.addressType || 'Home'),
        label: String(addr.label || ''),
        city: String(addr.city || ''),
        state: String(addr.state || ''),
        postalCode: String(addr.postalCode || ''),
        isDefault: Boolean(addr.isDefault),
      }))
    : [];

  const totalOrderPages = Math.max(1, Math.ceil(ordersTotal / ordersLimit));

  return {
    user: {
      ...safeUser,
      addressesSummary,
    },
    ownedBusinesses: ownedBusinessesRaw.map(serializeMerchantBusiness),
    orders: {
      items: ordersRaw.map(serializeSafeOrderSummary),
      pagination: {
        total: ordersTotal,
        page: ordersPage,
        limit: ordersLimit,
        totalPages: totalOrderPages,
        hasNextPage: ordersPage < totalOrderPages,
        hasPrevPage: ordersPage > 1,
      },
    },
    auditLogs: targetAuditLogs.map((a: any) => ({
      _id: String(a._id),
      actorRole: String(a.actorRole || ''),
      actorEmail: String(a.actorEmail || ''),
      action: String(a.action || ''),
      details: a.details || {},
      createdAt: a.createdAt,
    })),
  };
}

/**
 * 3. SuperAdmin Permitted User Info Update (strict field allowlist, privilege & session guards)
 */
export async function updateSuperAdminUserDetails(params: {
  targetUserId: string;
  actor: { _id: string; role: string; email: string };
  body: Record<string, any>;
}) {
  const { targetUserId, actor, body } = params;
  if (!isSuperAdminRole(actor.role)) {
    throw new SuperAdminManagementError(
      403,
      'Forbidden. Only a SuperAdmin can perform this action.'
    );
  }

  const targetUser = await User.findById(String(targetUserId || '').trim());
  if (!targetUser) {
    throw new SuperAdminManagementError(404, 'User account not found.');
  }

  // Reject mass-assignment attempts against immutable or sensitive auth fields
  const forbiddenKeys = [
    'password',
    'tokenVersion',
    'passwordResetTokenHash',
    'passwordResetExpiresAt',
    'passwordChangedAt',
    'isSuperAdmin',
    'isAdmin',
    'permissions',
    '_id',
  ];
  for (const key of forbiddenKeys) {
    if (Object.prototype.hasOwnProperty.call(body, key)) {
      throw new SuperAdminManagementError(
        400,
        `Field "${key}" cannot be modified through this endpoint.`
      );
    }
  }

  const { name, phone, role, confirmSuperAdminGrant } = body;
  const changes: Record<string, { from: any; to: any }> = {};
  let nextRole: string | undefined;

  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
      throw new SuperAdminManagementError(
        400,
        'Name must be between 2 and 100 characters.'
      );
    }
    const cleanName = name.trim();
    if (cleanName !== targetUser.name) {
      changes.name = { from: targetUser.name, to: cleanName };
      targetUser.name = cleanName;
    }
  }

  if (phone !== undefined) {
    if (phone !== null && typeof phone !== 'string') {
      throw new SuperAdminManagementError(400, 'Invalid phone number format.');
    }
    const cleanPhone = String(phone || '').trim();
    if (cleanPhone.length > 25 || (cleanPhone && !/^[0-9+\-\s()]{7,25}$/.test(cleanPhone))) {
      throw new SuperAdminManagementError(
        400,
        'Phone number must be 7-25 characters using digits, +, spaces, hyphens, or parentheses.'
      );
    }
    if (cleanPhone !== (targetUser.phone || '')) {
      changes.phone = { from: targetUser.phone || '', to: cleanPhone };
      targetUser.phone = cleanPhone;
    }
  }

  if (role !== undefined) {
    const cleanRole = String(role).trim();
    if (!(VALID_ROLES as readonly string[]).includes(cleanRole)) {
      throw new SuperAdminManagementError(400, 'Invalid role specified.');
    }

    if (cleanRole !== targetUser.role) {
      if (cleanRole === 'superadmin' && confirmSuperAdminGrant !== true) {
        throw new SuperAdminManagementError(
          400,
          'Explicit confirmation (confirmSuperAdminGrant: true) is required before granting SuperAdmin privileges.'
        );
      }

      if (cleanRole === 'delivery_person' && !targetUser.assignedBusiness) {
        const cleanAssignedBiz =
          typeof body.assignedBusiness === 'string' ? body.assignedBusiness.trim() : '';
        if (!cleanAssignedBiz) {
          throw new SuperAdminManagementError(
            400,
            'A delivery_person account must specify a valid assignedBusiness ID.'
          );
        }
        const biz = await Business.findById(cleanAssignedBiz).select('_id isDeleted').lean();
        if (!biz || (biz as any).isDeleted) {
          throw new SuperAdminManagementError(404, 'Assigned business not found.');
        }
        targetUser.assignedBusiness = cleanAssignedBiz;
      }

      nextRole = cleanRole;
    }
  }

  await assertSafeAccountPrivilegeOrStatusChange({
    targetUser,
    actorId: actor._id,
    nextRole,
  });

  let sessionsRevoked = false;
  if (nextRole) {
    changes.role = { from: targetUser.role, to: nextRole };
    targetUser.role = nextRole as any;
    sessionsRevoked = true;
  }

  await targetUser.save();

  if (sessionsRevoked) {
    await revokeUserSessionsAndTokens(
      String(targetUser._id),
      `Role changed from ${changes.role.from} to ${changes.role.to} by SuperAdmin`
    );
  }

  if (Object.keys(changes).length > 0) {
    await writeManagementAuditLog({
      actorId: actor._id,
      actorRole: actor.role,
      actorEmail: actor.email,
      action: 'user.update',
      targetType: 'user',
      targetId: String(targetUser._id),
      details: { changes, sessionsRevoked },
    });
  }

  const fresh = await User.findById(String(targetUser._id))
    .select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpiresAt')
    .lean();

  return {
    user: sanitizeUserAccount(fresh),
    sessionsRevoked,
  };
}

/**
 * 4. SuperAdmin User / Merchant Account Status Update (active / disabled / suspended)
 * Revokes existing JWT & refresh sessions when disabled or suspended and preserves ownership.
 */
export async function updateSuperAdminAccountStatus(params: {
  targetUserId: string;
  actor: { _id: string; role: string; email: string };
  status: unknown;
  reason?: unknown;
  requireMerchantRole?: boolean;
}) {
  const { targetUserId, actor, reason, requireMerchantRole } = params;
  if (!isSuperAdminRole(actor.role)) {
    throw new SuperAdminManagementError(
      403,
      'Forbidden. Only a SuperAdmin can change user account status.'
    );
  }

  const nextStatus = normalizeManagedAccountStatus(params.status);
  const cleanReason =
    typeof reason === 'string' ? reason.trim().slice(0, 300) : '';

  const targetUser = await User.findById(String(targetUserId || '').trim());
  if (!targetUser) {
    throw new SuperAdminManagementError(404, 'User account not found.');
  }

  if (requireMerchantRole) {
    const ownsBusiness = await Business.exists({
      owner: String(targetUser._id),
      isDeleted: { $ne: true },
    });
    const isMerchant = ['owner', 'business_owner'].includes(String(targetUser.role));
    if (!isMerchant && !ownsBusiness) {
      throw new SuperAdminManagementError(404, 'Merchant account not found.');
    }
  }

  const previousStatus = (targetUser.status || 'active') as UserStatus;

  await assertSafeAccountPrivilegeOrStatusChange({
    targetUser,
    actorId: actor._id,
    nextStatus,
  });

  // Protect critical admin accounts: require clear reason when suspending/deactivating any admin/superadmin
  if (
    nextStatus !== 'active' &&
    isPrivilegedRole(targetUser.role) &&
    cleanReason.length < 3
  ) {
    throw new SuperAdminManagementError(
      400,
      'A clear reason (at least 3 characters) is required to suspend or deactivate a privileged administrator account.'
    );
  }

  targetUser.status = nextStatus;
  targetUser.statusReason = nextStatus === 'active' ? cleanReason : cleanReason;
  targetUser.statusUpdatedAt = new Date();
  await targetUser.save();

  let sessionsRevoked = false;
  let newTokenVersion = Number(targetUser.tokenVersion || 0);
  if (nextStatus !== 'active') {
    newTokenVersion = await revokeUserSessionsAndTokens(
      String(targetUser._id),
      nextStatus === 'suspended'
        ? `Account suspended by SuperAdmin${cleanReason ? `: ${cleanReason}` : ''}`
        : `Account deactivated by SuperAdmin${cleanReason ? `: ${cleanReason}` : ''}`
    );
    sessionsRevoked = true;
  }

  await writeManagementAuditLog({
    actorId: actor._id,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: `user.status.${nextStatus}`,
    targetType: 'user',
    targetId: String(targetUser._id),
    details: {
      previousStatus,
      newStatus: nextStatus,
      reason: cleanReason,
      targetRole: targetUser.role,
      sessionsRevoked,
      tokenVersion: newTokenVersion,
    },
  });

  const fresh = await User.findById(String(targetUser._id))
    .select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpiresAt')
    .lean();

  return {
    user: sanitizeUserAccount(fresh),
    previousStatus,
    newStatus: nextStatus,
    sessionsRevoked,
  };
}

/**
 * 5. SuperAdmin Merchant Management Listing (Aggregated with Business, Product & Order counts)
 */
export async function listSuperAdminMerchants(params: {
  q?: unknown;
  accountStatus?: unknown;
  approvalStatus?: unknown;
  verificationStatus?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const businessCollection = Business.collection.name;
  const productCollection = Product.collection.name;
  const orderCollection = Order.collection.name;

  const page = Math.max(1, Math.floor(Number(params.page || 1) || 1));
  const limit = Math.min(50, Math.max(1, Math.floor(Number(params.limit || 15) || 15)));
  const skip = (page - 1) * limit;

  const sortOrderNum = String(params.sortOrder || 'desc').toLowerCase() === 'asc' ? 1 : -1;
  const sortFieldRaw = String(params.sortBy || 'createdAt').trim();

  const postLookupMatches: Record<string, any>[] = [
    {
      $or: [
        { role: { $in: ['owner', 'business_owner'] } },
        { businessCount: { $gt: 0 } },
      ],
    },
  ];

  if (
    params.accountStatus &&
    String(params.accountStatus).trim() &&
    String(params.accountStatus).trim() !== 'all'
  ) {
    const normalizedAcc = normalizeManagedAccountStatus(params.accountStatus);
    postLookupMatches.push({ accountStatus: normalizedAcc });
  }

  if (
    params.approvalStatus &&
    String(params.approvalStatus).trim() &&
    String(params.approvalStatus).trim() !== 'all'
  ) {
    const appVal = String(params.approvalStatus).trim();
    const allowedBiz = [
      'draft',
      'pending',
      'under_review',
      'active',
      'changes_requested',
      'rejected',
      'suspended',
      'no_store',
    ];
    if (!allowedBiz.includes(appVal)) {
      throw new SuperAdminManagementError(400, 'Invalid approvalStatus filter.');
    }
    if (appVal === 'no_store') {
      postLookupMatches.push({ businessCount: 0 });
    } else {
      postLookupMatches.push({ 'businesses.status': appVal });
    }
  }

  if (
    params.verificationStatus &&
    String(params.verificationStatus).trim() &&
    String(params.verificationStatus).trim() !== 'all'
  ) {
    const verVal = String(params.verificationStatus).trim();
    const allowedVer: MerchantVerificationStatus[] = [
      'verified',
      'pending_verification',
      'action_required',
      'unsubmitted',
    ];
    if (!allowedVer.includes(verVal as MerchantVerificationStatus)) {
      throw new SuperAdminManagementError(400, 'Invalid verificationStatus filter.');
    }
    postLookupMatches.push({ verificationStatus: verVal });
  }

  if (params.q && String(params.q).trim()) {
    const safeQ = escapeRegex(String(params.q).trim());
    postLookupMatches.push({
      $or: [
        { name: { $regex: safeQ, $options: 'i' } },
        { email: { $regex: safeQ, $options: 'i' } },
        { phone: { $regex: safeQ, $options: 'i' } },
        { 'businesses.name': { $regex: safeQ, $options: 'i' } },
        { 'businesses.city': { $regex: safeQ, $options: 'i' } },
      ],
    });
  }

  const sortStage: Record<string, 1 | -1> =
    sortFieldRaw === 'name'
      ? { name: sortOrderNum, _id: -1 }
      : sortFieldRaw === 'businessCount'
        ? { businessCount: sortOrderNum, createdAt: -1 }
        : sortFieldRaw === 'productCount'
          ? { totalProductCount: sortOrderNum, createdAt: -1 }
          : sortFieldRaw === 'orderCount'
            ? { totalOrderCount: sortOrderNum, createdAt: -1 }
            : { createdAt: sortOrderNum, _id: -1 };

  const basePipeline: any[] = [
    {
      $lookup: {
        from: businessCollection,
        let: { ownerId: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$owner', '$$ownerId'] },
              isDeleted: { $ne: true },
            },
          },
          {
            $project: {
              _id: 1,
              name: 1,
              slug: 1,
              category: 1,
              city: 1,
              state: 1,
              status: 1,
              statusReason: 1,
              submittedAt: 1,
              reviewedAt: 1,
              rating: 1,
              reviewCount: 1,
              documentsCount: { $size: { $ifNull: ['$documents', []] } },
              createdAt: 1,
            },
          },
          { $sort: { createdAt: -1 } },
        ],
        as: 'businesses',
      },
    },
    {
      $lookup: {
        from: productCollection,
        let: { bizIds: '$businesses._id' },
        pipeline: [
          {
            $match: {
              $expr: { $in: ['$business', '$$bizIds'] },
              isDeleted: { $ne: true },
            },
          },
          { $count: 'count' },
        ],
        as: 'prodCountRows',
      },
    },
    {
      $lookup: {
        from: orderCollection,
        let: { bizIds: '$businesses._id' },
        pipeline: [
          {
            $match: {
              $expr: { $in: ['$business', '$$bizIds'] },
            },
          },
          { $count: 'count' },
        ],
        as: 'ordCountRows',
      },
    },
    {
      $addFields: {
        accountStatus: { $ifNull: ['$status', 'active'] },
        businessCount: { $size: '$businesses' },
        totalProductCount: { $ifNull: [{ $arrayElemAt: ['$prodCountRows.count', 0] }, 0] },
        totalOrderCount: { $ifNull: [{ $arrayElemAt: ['$ordCountRows.count', 0] }, 0] },
        verificationStatus: {
          $cond: [
            { $eq: [{ $size: '$businesses' }, 0] },
            'unsubmitted',
            {
              $cond: [
                { $in: ['active', '$businesses.status'] },
                'verified',
                {
                  $cond: [
                    {
                      $gt: [
                        {
                          $size: {
                            $filter: {
                              input: '$businesses',
                              as: 'b',
                              cond: {
                                $in: [
                                  '$$b.status',
                                  ['changes_requested', 'rejected', 'suspended'],
                                ],
                              },
                            },
                          },
                        },
                        0,
                      ],
                    },
                    'action_required',
                    'pending_verification',
                  ],
                },
              ],
            },
          ],
        },
      },
    },
    {
      $match: {
        $and: postLookupMatches,
      },
    },
    {
      $project: {
        password: 0,
        tokenVersion: 0,
        passwordResetTokenHash: 0,
        passwordResetExpiresAt: 0,
        favorites: 0,
        addresses: 0,
        prodCountRows: 0,
        ordCountRows: 0,
      },
    },
  ];

  const [facetRes] = await User.aggregate([
    ...basePipeline,
    {
      $facet: {
        totalCount: [{ $count: 'count' }],
        items: [{ $sort: sortStage }, { $skip: skip }, { $limit: limit }],
        summary: [
          {
            $group: {
              _id: null,
              totalMerchants: { $sum: 1 },
              activeAccounts: {
                $sum: { $cond: [{ $eq: ['$accountStatus', 'active'] }, 1, 0] },
              },
              suspendedOrDisabledAccounts: {
                $sum: { $cond: [{ $ne: ['$accountStatus', 'active'] }, 1, 0] },
              },
              verifiedMerchants: {
                $sum: { $cond: [{ $eq: ['$verificationStatus', 'verified'] }, 1, 0] },
              },
              pendingVerificationMerchants: {
                $sum: {
                  $cond: [{ $eq: ['$verificationStatus', 'pending_verification'] }, 1, 0],
                },
              },
            },
          },
        ],
      },
    },
  ]);

  const rawItems = facetRes?.items || [];
  const total = Number(facetRes?.totalCount?.[0]?.count || 0);
  const summaryRow = facetRes?.summary?.[0] || {};

  // Batch count products & orders strictly for businesses owned by this page of merchants
  const allPageBusinessIds: string[] = [];
  for (const m of rawItems) {
    for (const b of m.businesses || []) {
      allPageBusinessIds.push(String(b._id));
    }
  }

  const productCountByBiz = new Map<string, number>();
  const orderCountByBiz = new Map<string, number>();

  if (allPageBusinessIds.length > 0) {
    const [prodCounts, ordCounts] = await Promise.all([
      Product.aggregate([
        { $match: { business: { $in: allPageBusinessIds }, isDeleted: { $ne: true } } },
        { $group: { _id: '$business', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { business: { $in: allPageBusinessIds } } },
        { $group: { _id: '$business', count: { $sum: 1 } } },
      ]),
    ]);
    for (const r of prodCounts) productCountByBiz.set(String(r._id), Number(r.count || 0));
    for (const r of ordCounts) orderCountByBiz.set(String(r._id), Number(r.count || 0));
  }

  const items = rawItems.map((m: any) => {
    const businesses = (m.businesses || []).map((b: any) => ({
      _id: String(b._id),
      name: String(b.name || ''),
      slug: String(b.slug || ''),
      category: String(b.category || ''),
      city: String(b.city || ''),
      state: String(b.state || ''),
      status: String(b.status || 'pending'),
      statusReason: String(b.statusReason || ''),
      submittedAt: b.submittedAt || null,
      reviewedAt: b.reviewedAt || null,
      documentsCount: Number(b.documentsCount || 0),
      rating: Number(b.rating || 0),
      reviewCount: Number(b.reviewCount || 0),
      productCount: productCountByBiz.get(String(b._id)) || 0,
      orderCount: orderCountByBiz.get(String(b._id)) || 0,
    }));

    const productCount = businesses.reduce((sum: number, b: any) => sum + b.productCount, 0);
    const orderCount = businesses.reduce((sum: number, b: any) => sum + b.orderCount, 0);
    const primaryBusiness =
      businesses.find((b: any) => b.status === 'active') || businesses[0] || null;

    return {
      _id: String(m._id),
      name: String(m.name || ''),
      email: String(m.email || ''),
      phone: String(m.phone || ''),
      role: String(m.role || 'owner'),
      accountStatus: (m.accountStatus || 'active') as UserStatus,
      statusReason: String(m.statusReason || ''),
      verificationStatus: deriveVerificationForBusinesses(businesses),
      businessCount: businesses.length,
      primaryBusiness,
      businesses,
      productCount,
      orderCount,
      lastLoginAt: m.lastLoginAt || null,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    };
  });

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    summary: {
      totalMerchants: Number(summaryRow.totalMerchants || 0),
      activeAccounts: Number(summaryRow.activeAccounts || 0),
      suspendedOrDisabledAccounts: Number(summaryRow.suspendedOrDisabledAccounts || 0),
      verifiedMerchants: Number(summaryRow.verifiedMerchants || 0),
      pendingVerificationMerchants: Number(summaryRow.pendingVerificationMerchants || 0),
    },
    items,
    pagination: {
      total,
      page,
      limit,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
    meta: {
      productCollection,
      orderCollection,
    },
  };
}

/**
 * 6. SuperAdmin Single Merchant Profile, Onboarding Docs Meta, Businesses, Paginated Products & Orders
 */
export async function getSuperAdminMerchantDetail(params: {
  merchantId: string;
  productsPage?: unknown;
  productsLimit?: unknown;
  ordersPage?: unknown;
  ordersLimit?: unknown;
}) {
  const merchantId = String(params.merchantId || '').trim();
  if (!merchantId) {
    throw new SuperAdminManagementError(400, 'Valid merchant user ID is required.');
  }

  const merchant = await User.findById(merchantId)
    .select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpiresAt')
    .lean();
  if (!merchant) {
    throw new SuperAdminManagementError(404, 'Merchant account not found.');
  }

  const ownedBusinessesRaw = await Business.find({
    owner: merchantId,
    isDeleted: { $ne: true },
  })
    .select('-documents.storageData -settlementConfig.linkedAccountId')
    .sort({ createdAt: -1 })
    .lean();

  const isMerchantRole = ['owner', 'business_owner'].includes(String((merchant as any).role));
  if (!isMerchantRole && ownedBusinessesRaw.length === 0) {
    throw new SuperAdminManagementError(404, 'Merchant account not found.');
  }

  const bizIds = ownedBusinessesRaw.map((b: any) => String(b._id));

  const productsPage = Math.max(1, Math.floor(Number(params.productsPage || 1) || 1));
  const productsLimit = Math.min(25, Math.max(1, Math.floor(Number(params.productsLimit || 8) || 8)));
  const productsSkip = (productsPage - 1) * productsLimit;

  const ordersPage = Math.max(1, Math.floor(Number(params.ordersPage || 1) || 1));
  const ordersLimit = Math.min(25, Math.max(1, Math.floor(Number(params.ordersLimit || 8) || 8)));
  const ordersSkip = (ordersPage - 1) * ordersLimit;

  const [
    productsTotal,
    productsRaw,
    ordersTotal,
    ordersRaw,
    prodCountPerBiz,
    orderCountPerBiz,
    auditLogs,
  ] = await Promise.all([
    bizIds.length
      ? Product.countDocuments({ business: { $in: bizIds }, isDeleted: { $ne: true } })
      : Promise.resolve(0),
    bizIds.length
      ? Product.find({ business: { $in: bizIds }, isDeleted: { $ne: true } })
          .select('_id business name price discountPrice category stock isAvailable sku hasVariants rating createdAt')
          .sort({ createdAt: -1 })
          .skip(productsSkip)
          .limit(productsLimit)
          .lean()
      : Promise.resolve([]),
    bizIds.length ? Order.countDocuments({ business: { $in: bizIds } }) : Promise.resolve(0),
    bizIds.length
      ? Order.find({ business: { $in: bizIds } })
          .select('_id orderNumber business businessName items subtotal totalAmount deliveryType paymentMethod paymentStatus orderStatus createdAt')
          .sort({ createdAt: -1 })
          .skip(ordersSkip)
          .limit(ordersLimit)
          .lean()
      : Promise.resolve([]),
    bizIds.length
      ? Product.aggregate([
          { $match: { business: { $in: bizIds }, isDeleted: { $ne: true } } },
          { $group: { _id: '$business', count: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
    bizIds.length
      ? Order.aggregate([
          { $match: { business: { $in: bizIds } } },
          { $group: { _id: '$business', count: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
    AuditLog.find({
      $or: [
        { targetType: 'user', targetId: merchantId },
        ...(bizIds.length ? [{ targetType: 'business', targetId: { $in: bizIds } }] : []),
      ],
    })
      .select('_id actorRole actorEmail action targetType targetId details createdAt')
      .sort({ createdAt: -1 })
      .limit(12)
      .lean(),
  ]);

  const prodMap = new Map<string, number>(prodCountPerBiz.map((r: any) => [String(r._id), Number(r.count || 0)]));
  const ordMap = new Map<string, number>(orderCountPerBiz.map((r: any) => [String(r._id), Number(r.count || 0)]));
  const bizNameMap = new Map<string, string>(
    ownedBusinessesRaw.map((b: any) => [String(b._id), String(b.name || '')])
  );

  const businesses = ownedBusinessesRaw.map((b: any) => ({
    ...serializeMerchantBusiness(b),
    productCount: prodMap.get(String(b._id)) || 0,
    orderCount: ordMap.get(String(b._id)) || 0,
  }));

  const safeMerchant = sanitizeUserAccount(merchant, {
    orderCount: ordersTotal,
    businessCount: businesses.length,
    lastActivityAt: maxValidDate((merchant as any).lastLoginAt, ordersRaw[0]?.createdAt),
  });

  const totalProdPages = Math.max(1, Math.ceil(productsTotal / productsLimit));
  const totalOrderPages = Math.max(1, Math.ceil(ordersTotal / ordersLimit));

  return {
    merchant: {
      ...safeMerchant,
      accountStatus: safeMerchant!.status,
      verificationStatus: deriveVerificationForBusinesses(businesses),
    },
    businesses,
    products: {
      items: productsRaw.map((p: any) => ({
        _id: String(p._id),
        businessId: String(p.business || ''),
        businessName: bizNameMap.get(String(p.business || '')) || '',
        name: String(p.name || ''),
        category: String(p.category || ''),
        price: Number(p.price || 0),
        discountPrice: p.discountPrice ?? null,
        stock: Number(p.stock || 0),
        isAvailable: Boolean(p.isAvailable),
        sku: String(p.sku || ''),
        hasVariants: Boolean(p.hasVariants),
        createdAt: p.createdAt,
      })),
      pagination: {
        total: productsTotal,
        page: productsPage,
        limit: productsLimit,
        totalPages: totalProdPages,
        hasNextPage: productsPage < totalProdPages,
        hasPrevPage: productsPage > 1,
      },
    },
    orders: {
      items: ordersRaw.map(serializeSafeOrderSummary),
      pagination: {
        total: ordersTotal,
        page: ordersPage,
        limit: ordersLimit,
        totalPages: totalOrderPages,
        hasNextPage: ordersPage < totalOrderPages,
        hasPrevPage: ordersPage > 1,
      },
    },
    auditLogs: auditLogs.map((a: any) => ({
      _id: String(a._id),
      actorRole: String(a.actorRole || ''),
      actorEmail: String(a.actorEmail || ''),
      action: String(a.action || ''),
      targetType: String(a.targetType || ''),
      targetId: String(a.targetId || ''),
      details: a.details || {},
      createdAt: a.createdAt,
    })),
  };
}
