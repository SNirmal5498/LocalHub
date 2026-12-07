import {
  AuditLog,
  Business,
  DeliveryZone,
  Notification,
  Order,
  PlatformSetting,
  User,
} from '../db/db.js';
import {
  ensureNoZoneConflicts,
  resolveEffectivePlatformDeliveryConfig,
  validateAndNormalizeDeliveryZonePayload,
} from './deliveryZone.service.js';
import { getDeliveryProviderConfigStatus } from './deliveryProvider/registry.js';
import { IPlatformDeliveryConfig } from '../models/PlatformSetting.js';

export class SuperAdminDeliveryError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'SUPERADMIN_DELIVERY_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'SuperAdminDeliveryError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}

async function getOrCreateGlobalSettingDoc() {
  let setting = await PlatformSetting.findOne({ key: 'global' });
  if (!setting) {
    setting = await PlatformSetting.create({ key: 'global' });
  }
  return setting;
}

export async function getPlatformDeliverySettingsOverview() {
  const setting = await getOrCreateGlobalSettingDoc();
  const deliveryConfig = resolveEffectivePlatformDeliveryConfig(setting);
  const thirdPartyProvider = getDeliveryProviderConfigStatus();

  const [
    totalPlatformZones,
    activePlatformZones,
    totalBusinessZones,
    totalBusinesses,
    deliveryEnabledBusinesses,
    pickupEnabledBusinesses,
    thirdPartyOptedInBusinesses,
    zoneEnforcedBusinesses,
    recentAuditLogs,
  ] = await Promise.all([
    DeliveryZone.countDocuments({ scope: 'platform' }),
    DeliveryZone.countDocuments({ scope: 'platform', isActive: true }),
    DeliveryZone.countDocuments({ scope: { $ne: 'platform' } }),
    Business.countDocuments({ isDeleted: { $ne: true } }),
    Business.countDocuments({ isDeleted: { $ne: true }, deliveryAvailable: true }),
    Business.countDocuments({ isDeleted: { $ne: true }, pickupAvailable: true }),
    Business.countDocuments({
      isDeleted: { $ne: true },
      'deliveryConfig.thirdPartyDeliveryEnabled': true,
    }),
    Business.countDocuments({
      isDeleted: { $ne: true },
      'deliveryConfig.enforceZones': true,
    }),
    AuditLog.find({
      targetType: { $in: ['platform_setting', 'delivery_zone', 'business'] },
      action: {
        $in: [
          'platform_setting.delivery_updated',
          'delivery_zone.created',
          'delivery_zone.updated',
          'delivery_zone.status_toggled',
          'delivery_zone.deleted',
          'business.delivery_config_updated',
        ],
      },
    })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean(),
  ]);

  return {
    deliveryConfig,
    thirdPartyProvider,
    summary: {
      totalPlatformZones,
      activePlatformZones,
      totalBusinessZones,
      totalBusinesses,
      deliveryEnabledBusinesses,
      pickupEnabledBusinesses,
      thirdPartyOptedInBusinesses,
      zoneEnforcedBusinesses,
    },
    auditLogs: recentAuditLogs,
  };
}

export async function updateGlobalDeliverySettings(params: {
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  body: Record<string, unknown>;
}) {
  const body = params.body || {};
  const setting = await getOrCreateGlobalSettingDoc();
  const prevCfg = resolveEffectivePlatformDeliveryConfig(setting);

  const parseBool = (raw: unknown, fallback: boolean, label: string): boolean => {
    if (raw === undefined) return fallback;
    if (typeof raw !== 'boolean') {
      throw new SuperAdminDeliveryError(400, `${label} must be a boolean.`, 'INVALID_BOOLEAN');
    }
    return raw;
  };

  const parseNullableNonNegative = (
    raw: unknown,
    fallback: number | null,
    label: string
  ): number | null => {
    if (raw === undefined) return fallback;
    if (raw === null || raw === '') return null;
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) {
      throw new SuperAdminDeliveryError(
        400,
        `${label} cannot be negative and must be a valid finite number.`,
        'INVALID_CHARGE_VALUE'
      );
    }
    return roundMoney(num);
  };

  const platformDeliveryEnabled = parseBool(
    body.platformDeliveryEnabled,
    prevCfg.platformDeliveryEnabled,
    'platformDeliveryEnabled'
  );
  const pickupEnabled = parseBool(body.pickupEnabled, prevCfg.pickupEnabled, 'pickupEnabled');
  const merchantDeliveryEnabled = parseBool(
    body.merchantDeliveryEnabled,
    prevCfg.merchantDeliveryEnabled,
    'merchantDeliveryEnabled'
  );
  const thirdPartyDeliveryEnabled = parseBool(
    body.thirdPartyDeliveryEnabled,
    prevCfg.thirdPartyDeliveryEnabled,
    'thirdPartyDeliveryEnabled'
  );
  const enforceGlobalServiceAreas = parseBool(
    body.enforceGlobalServiceAreas,
    prevCfg.enforceGlobalServiceAreas,
    'enforceGlobalServiceAreas'
  );

  const defaultDeliveryCharge = parseNullableNonNegative(
    body.defaultDeliveryCharge,
    prevCfg.defaultDeliveryCharge,
    'Default delivery charge'
  );
  const minOrderAmountForDelivery =
    parseNullableNonNegative(
      body.minOrderAmountForDelivery,
      prevCfg.minOrderAmountForDelivery,
      'Minimum order amount for delivery'
    ) ?? 0;
  const freeDeliveryThreshold = parseNullableNonNegative(
    body.freeDeliveryThreshold,
    prevCfg.freeDeliveryThreshold,
    'Free delivery threshold'
  );

  let maxDeliveryDistanceKm: number | null = prevCfg.maxDeliveryDistanceKm;
  if (body.maxDeliveryDistanceKm !== undefined) {
    if (body.maxDeliveryDistanceKm === null || body.maxDeliveryDistanceKm === '') {
      maxDeliveryDistanceKm = null;
    } else {
      const dist = Number(body.maxDeliveryDistanceKm);
      if (!Number.isFinite(dist) || dist <= 0 || dist > 500) {
        throw new SuperAdminDeliveryError(
          400,
          'Maximum delivery distance must be greater than 0 and up to 500 km.',
          'INVALID_DISTANCE_LIMIT'
        );
      }
      maxDeliveryDistanceKm = Number(dist.toFixed(2));
    }
  }

  let defaultEstimatedTimeMin: number | null = prevCfg.defaultEstimatedTimeMin;
  let defaultEstimatedTimeMax: number | null = prevCfg.defaultEstimatedTimeMax;
  if (
    body.defaultEstimatedTimeMin !== undefined ||
    body.defaultEstimatedTimeMax !== undefined
  ) {
    const rawMin =
      body.defaultEstimatedTimeMin !== undefined
        ? body.defaultEstimatedTimeMin
        : prevCfg.defaultEstimatedTimeMin;
    const rawMax =
      body.defaultEstimatedTimeMax !== undefined
        ? body.defaultEstimatedTimeMax
        : prevCfg.defaultEstimatedTimeMax;
    const hasMin = rawMin !== null && rawMin !== undefined && rawMin !== '';
    const hasMax = rawMax !== null && rawMax !== undefined && rawMax !== '';
    if (!hasMin && !hasMax) {
      defaultEstimatedTimeMin = null;
      defaultEstimatedTimeMax = null;
    } else if (hasMin !== hasMax) {
      throw new SuperAdminDeliveryError(
        400,
        'Both minimum and maximum default estimated delivery time must be provided together.',
        'INVALID_ESTIMATE_PAIR'
      );
    } else {
      const nMin = Number(rawMin);
      const nMax = Number(rawMax);
      if (
        !Number.isInteger(nMin) ||
        !Number.isInteger(nMax) ||
        nMin < 5 ||
        nMax > 1440 ||
        nMin > nMax
      ) {
        throw new SuperAdminDeliveryError(
          400,
          'Default estimated delivery time must use whole minutes between 5 and 1440, with min <= max.',
          'INVALID_ESTIMATE_BOUNDS'
        );
      }
      defaultEstimatedTimeMin = nMin;
      defaultEstimatedTimeMax = nMax;
    }
  }

  if (enforceGlobalServiceAreas) {
    const activePlatformZones = await DeliveryZone.countDocuments({
      scope: 'platform',
      isActive: true,
    });
    if (activePlatformZones === 0) {
      throw new SuperAdminDeliveryError(
        400,
        'Create and activate at least one platform delivery zone before enforcing global service area boundaries.',
        'NO_ACTIVE_PLATFORM_ZONES'
      );
    }
  }

  const now = new Date();
  const nextConfig: IPlatformDeliveryConfig = {
    platformDeliveryEnabled,
    pickupEnabled,
    merchantDeliveryEnabled,
    thirdPartyDeliveryEnabled,
    enforceGlobalServiceAreas,
    defaultDeliveryCharge,
    minOrderAmountForDelivery,
    freeDeliveryThreshold,
    defaultEstimatedTimeMin,
    defaultEstimatedTimeMax,
    maxDeliveryDistanceKm,
    currency: 'INR',
    updatedBy: String(params.actorId),
    updatedAt: now,
  };

  setting.deliveryConfig = nextConfig;
  setting.updatedBy = String(params.actorId);
  await setting.save();

  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 500)
      : 'Updated global delivery configuration';

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: 'platform_setting.delivery_updated',
    targetType: 'platform_setting',
    targetId: String(setting._id),
    details: {
      reason,
      previousConfig: prevCfg,
      newConfig: nextConfig,
    },
  });

  return getPlatformDeliverySettingsOverview();
}

export async function listSuperAdminDeliveryZones(filters: {
  q?: unknown;
  scope?: unknown;
  businessId?: unknown;
  zoneType?: unknown;
  status?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const page = parsePositiveInt(filters.page, 1, 1000);
  const limit = parsePositiveInt(filters.limit, 20, 50);
  const skip = (page - 1) * limit;

  const query: Record<string, any> = {};

  if (filters.scope === 'platform') {
    query.scope = 'platform';
  } else if (filters.scope === 'business') {
    query.scope = { $ne: 'platform' };
  }

  if (typeof filters.businessId === 'string' && filters.businessId !== 'all' && filters.businessId.trim()) {
    query.business = filters.businessId.trim();
  }

  if (
    typeof filters.zoneType === 'string' &&
    ['pincode', 'locality', 'radius'].includes(filters.zoneType)
  ) {
    query.zoneType = filters.zoneType;
  }

  if (filters.status === 'active') {
    query.isActive = true;
  } else if (filters.status === 'inactive') {
    query.isActive = false;
  }

  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 120) : '';
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    query.$or = [
      { name: rx },
      { description: rx },
      { postalCodes: rx },
      { localities: rx },
    ];
  }

  const [zones, total, businesses] = await Promise.all([
    DeliveryZone.find(query)
      .sort({ scope: -1, priority: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    DeliveryZone.countDocuments(query),
    Business.find({ isDeleted: { $ne: true } })
      .select('_id name status')
      .sort({ name: 1 })
      .lean(),
  ]);

  const bizNameMap = new Map(businesses.map((b: any) => [String(b._id), b.name]));
  const zoneIds = zones.map((z: any) => String(z._id));

  const orderCounts =
    zoneIds.length > 0
      ? await Order.aggregate([
          {
            $match: {
              $or: [
                { deliveryZoneId: { $in: zoneIds } },
                { 'deliverySnapshot.zoneId': { $in: zoneIds } },
              ],
            },
          },
          {
            $project: {
              effectiveZoneId: { $ifNull: ['$deliverySnapshot.zoneId', '$deliveryZoneId'] },
            },
          },
          { $group: { _id: '$effectiveZoneId', count: { $sum: 1 } } },
        ])
      : [];

  const orderCountMap = new Map(orderCounts.map((c: any) => [String(c._id), c.count]));

  const items = zones.map((z: any) => ({
    ...z,
    scope: z.scope || (z.business ? 'business' : 'platform'),
    businessName: z.business ? bizNameMap.get(String(z.business)) || 'Unknown Business' : 'Platform Global',
    orderCount: orderCountMap.get(String(z._id)) || 0,
  }));

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
    businesses: businesses.map((b: any) => ({
      _id: String(b._id),
      name: b.name,
      status: b.status,
    })),
  };
}

export async function createSuperAdminDeliveryZone(params: {
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  body: Record<string, unknown>;
}) {
  const body = params.body || {};
  const scope = body.scope === 'business' ? 'business' : 'platform';
  let businessDoc: any = null;
  let existingZones: any[] = [];

  if (scope === 'business') {
    const bizId = typeof body.businessId === 'string' ? body.businessId.trim() : '';
    if (!bizId || !VALID_ID_RE.test(bizId)) {
      throw new SuperAdminDeliveryError(400, 'Valid businessId is required for a merchant zone.', 'INVALID_BUSINESS_ID');
    }
    businessDoc = await Business.findOne({ _id: bizId, isDeleted: { $ne: true } }).lean();
    if (!businessDoc) {
      throw new SuperAdminDeliveryError(404, 'Business not found.', 'BUSINESS_NOT_FOUND');
    }
    existingZones = await DeliveryZone.find({
      business: String(businessDoc._id),
      scope: { $ne: 'platform' },
    }).lean();
  } else {
    existingZones = await DeliveryZone.find({ scope: 'platform' }).lean();
  }

  const normalized = validateAndNormalizeDeliveryZonePayload(body, businessDoc);
  ensureNoZoneConflicts(normalized, existingZones as any);

  const zone = await DeliveryZone.create({
    scope,
    business: scope === 'business' ? String(businessDoc._id) : null,
    ...normalized,
  });

  if (scope === 'business' && !businessDoc.deliveryConfig?.enforceZones) {
    await Business.findByIdAndUpdate(businessDoc._id, {
      $set: { 'deliveryConfig.enforceZones': true },
    });
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: 'delivery_zone.created',
    targetType: 'delivery_zone',
    targetId: String(zone._id),
    details: {
      scope,
      businessId: zone.business,
      zoneName: zone.name,
      zoneType: zone.zoneType,
      postalCodes: zone.postalCodes,
      localities: zone.localities,
      deliveryFee: zone.deliveryFee,
      minOrderAmount: zone.minOrderAmount,
    },
  });

  return zone.toObject();
}

export async function updateSuperAdminDeliveryZone(params: {
  zoneId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  body: Record<string, unknown>;
}) {
  const cleanId = typeof params.zoneId === 'string' ? params.zoneId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SuperAdminDeliveryError(400, 'Invalid delivery zone ID.', 'INVALID_ZONE_ID');
  }

  const zone = await DeliveryZone.findById(cleanId);
  if (!zone) {
    throw new SuperAdminDeliveryError(404, 'Delivery zone not found.', 'ZONE_NOT_FOUND');
  }

  const scope = zone.scope === 'platform' || !zone.business ? 'platform' : 'business';
  const businessDoc =
    scope === 'business' && zone.business
      ? await Business.findById(String(zone.business)).lean()
      : null;

  const existingZones =
    scope === 'platform'
      ? await DeliveryZone.find({ scope: 'platform' }).lean()
      : await DeliveryZone.find({ business: String(zone.business), scope: { $ne: 'platform' } }).lean();

  const prevSnapshot = zone.toObject();
  const normalized = validateAndNormalizeDeliveryZonePayload(
    params.body || {},
    businessDoc,
    prevSnapshot
  );
  ensureNoZoneConflicts(normalized, existingZones as any, String(zone._id));

  Object.assign(zone, normalized);
  await zone.save();

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: 'delivery_zone.updated',
    targetType: 'delivery_zone',
    targetId: String(zone._id),
    details: {
      scope,
      businessId: zone.business,
      previousConfig: {
        name: prevSnapshot.name,
        deliveryFee: prevSnapshot.deliveryFee,
        minOrderAmount: prevSnapshot.minOrderAmount,
        postalCodes: prevSnapshot.postalCodes,
        isActive: prevSnapshot.isActive,
      },
      newConfig: {
        name: zone.name,
        deliveryFee: zone.deliveryFee,
        minOrderAmount: zone.minOrderAmount,
        postalCodes: zone.postalCodes,
        isActive: zone.isActive,
      },
    },
  });

  return zone.toObject();
}

export async function toggleSuperAdminDeliveryZone(params: {
  zoneId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  isActive?: unknown;
  reason?: unknown;
}) {
  const cleanId = typeof params.zoneId === 'string' ? params.zoneId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SuperAdminDeliveryError(400, 'Invalid delivery zone ID.', 'INVALID_ZONE_ID');
  }

  const zone = await DeliveryZone.findById(cleanId);
  if (!zone) {
    throw new SuperAdminDeliveryError(404, 'Delivery zone not found.', 'ZONE_NOT_FOUND');
  }

  const nextActive =
    typeof params.isActive === 'boolean' ? params.isActive : !Boolean(zone.isActive);
  if (nextActive === zone.isActive) {
    throw new SuperAdminDeliveryError(
      409,
      `Delivery zone is already ${nextActive ? 'active' : 'inactive'}.`,
      'DUPLICATE_ZONE_STATE'
    );
  }

  const scope = zone.scope === 'platform' || !zone.business ? 'platform' : 'business';
  if (nextActive) {
    const existingZones =
      scope === 'platform'
        ? await DeliveryZone.find({ scope: 'platform' }).lean()
        : await DeliveryZone.find({
            business: String(zone.business),
            scope: { $ne: 'platform' },
          }).lean();
    ensureNoZoneConflicts({ ...zone.toObject(), isActive: true } as any, existingZones as any, String(zone._id));
  }

  const prevActive = zone.isActive;
  zone.isActive = nextActive;
  await zone.save();

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: 'delivery_zone.status_toggled',
    targetType: 'delivery_zone',
    targetId: String(zone._id),
    details: {
      scope,
      zoneName: zone.name,
      previousConfig: { isActive: prevActive },
      newConfig: { isActive: nextActive },
      reason:
        typeof params.reason === 'string' && params.reason.trim()
          ? params.reason.trim().slice(0, 400)
          : `Zone ${nextActive ? 'activated' : 'deactivated'} by SuperAdmin`,
    },
  });

  return zone.toObject();
}

export async function deleteSuperAdminDeliveryZone(params: {
  zoneId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  const cleanId = typeof params.zoneId === 'string' ? params.zoneId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SuperAdminDeliveryError(400, 'Invalid delivery zone ID.', 'INVALID_ZONE_ID');
  }

  const zone = await DeliveryZone.findById(cleanId);
  if (!zone) {
    throw new SuperAdminDeliveryError(404, 'Delivery zone not found.', 'ZONE_NOT_FOUND');
  }

  const orderCount = await Order.countDocuments({
    $or: [
      { deliveryZoneId: String(zone._id) },
      { 'deliverySnapshot.zoneId': String(zone._id) },
    ],
  });
  if (orderCount > 0) {
    throw new SuperAdminDeliveryError(
      409,
      `Cannot permanently delete zone "${zone.name}" because ${orderCount} historical order(s) reference it. Deactivate the zone instead to preserve order snapshots.`,
      'ZONE_HAS_HISTORICAL_ORDERS'
    );
  }

  const snapshot = zone.toObject();
  await DeliveryZone.deleteOne({ _id: zone._id });

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: 'delivery_zone.deleted',
    targetType: 'delivery_zone',
    targetId: String(zone._id),
    details: {
      scope: snapshot.scope || 'platform',
      zoneName: snapshot.name,
      previousConfig: { name: snapshot.name, zoneType: snapshot.zoneType },
    },
  });

  return { deletedId: String(zone._id) };
}

export async function listSuperAdminMerchantDeliveryConfigs(filters: {
  q?: unknown;
  deliveryAvailable?: unknown;
  pickupAvailable?: unknown;
  thirdPartyEnabled?: unknown;
  status?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const page = parsePositiveInt(filters.page, 1, 1000);
  const limit = parsePositiveInt(filters.limit, 15, 50);
  const skip = (page - 1) * limit;

  const query: Record<string, any> = { isDeleted: { $ne: true } };

  if (typeof filters.status === 'string' && filters.status !== 'all') {
    query.status = filters.status.trim();
  }
  if (filters.deliveryAvailable === 'true') query.deliveryAvailable = true;
  if (filters.deliveryAvailable === 'false') query.deliveryAvailable = false;
  if (filters.pickupAvailable === 'true') query.pickupAvailable = true;
  if (filters.pickupAvailable === 'false') query.pickupAvailable = false;
  if (filters.thirdPartyEnabled === 'true') {
    query['deliveryConfig.thirdPartyDeliveryEnabled'] = true;
  } else if (filters.thirdPartyEnabled === 'false') {
    query['deliveryConfig.thirdPartyDeliveryEnabled'] = { $ne: true };
  }

  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 120) : '';
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    query.$or = [
      { _id: rx },
      { name: rx },
      { city: rx },
      { email: rx },
    ];
  }

  const [businesses, total] = await Promise.all([
    Business.find(query)
      .select(
        '_id name owner city state status isVerified deliveryAvailable pickupAvailable minOrderAmount deliveryConfig deliveryAdminControl createdAt'
      )
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Business.countDocuments(query),
  ]);

  const bizIds = businesses.map((b: any) => String(b._id));
  const ownerIds = businesses.map((b: any) => String(b.owner));

  const [zoneStats, owners] = await Promise.all([
    bizIds.length > 0
      ? DeliveryZone.aggregate([
          { $match: { business: { $in: bizIds }, scope: { $ne: 'platform' } } },
          {
            $group: {
              _id: '$business',
              totalZones: { $sum: 1 },
              activeZones: { $sum: { $cond: ['$isActive', 1, 0] } },
              zoneNames: { $push: '$name' },
            },
          },
        ])
      : [],
    ownerIds.length > 0
      ? User.find({ _id: { $in: ownerIds } }).select('_id name email phone').lean()
      : [],
  ]);

  const zoneMap = new Map(zoneStats.map((z: any) => [String(z._id), z]));
  const ownerMap = new Map(owners.map((o: any) => [String(o._id), o]));

  const items = businesses.map((b: any) => {
    const zInfo: any = zoneMap.get(String(b._id)) || {};
    const ownerInfo: any = ownerMap.get(String(b.owner)) || null;
    const cfg = b.deliveryConfig || {};
    return {
      _id: String(b._id),
      name: b.name,
      city: b.city,
      state: b.state,
      status: b.status,
      isVerified: Boolean(b.isVerified),
      owner: ownerInfo,
      deliveryAvailable: b.deliveryAvailable === true,
      pickupAvailable: b.pickupAvailable === true,
      minOrderAmount: Number(b.minOrderAmount || 0),
      deliveryConfig: {
        enforceZones: Boolean(cfg.enforceZones),
        usePlatformDefaults: Boolean(cfg.usePlatformDefaults),
        defaultDeliveryFee: cfg.defaultDeliveryFee ?? 0,
        freeDeliveryThreshold: cfg.freeDeliveryThreshold ?? null,
        estimatedTimeMin: cfg.estimatedTimeMin ?? null,
        estimatedTimeMax: cfg.estimatedTimeMax ?? null,
        thirdPartyDeliveryEnabled: Boolean(cfg.thirdPartyDeliveryEnabled),
      },
      zoneSummary: {
        totalZones: zInfo.totalZones || 0,
        activeZones: zInfo.activeZones || 0,
        zoneNames: (zInfo.zoneNames || []).slice(0, 5),
      },
      deliveryAdminControl: b.deliveryAdminControl || null,
    };
  });

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
}

export async function updateSuperAdminMerchantDeliveryConfig(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  body: Record<string, unknown>;
}) {
  const cleanId = typeof params.businessId === 'string' ? params.businessId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SuperAdminDeliveryError(400, 'Invalid business ID.', 'INVALID_BUSINESS_ID');
  }

  const body = params.body || {};
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  if (reason.length < 5) {
    throw new SuperAdminDeliveryError(
      400,
      'An explicit administrative reason (minimum 5 characters) is required when modifying merchant delivery settings.',
      'REASON_REQUIRED'
    );
  }

  const business = await Business.findOne({ _id: cleanId, isDeleted: { $ne: true } });
  if (!business) {
    throw new SuperAdminDeliveryError(404, 'Business not found.', 'BUSINESS_NOT_FOUND');
  }

  const prevSnapshot = {
    deliveryAvailable: business.deliveryAvailable === true,
    pickupAvailable: business.pickupAvailable === true,
    minOrderAmount: Number(business.minOrderAmount || 0),
    deliveryConfig: { ...(business.deliveryConfig || {}) },
  };

  if (body.deliveryAvailable !== undefined) {
    if (typeof body.deliveryAvailable !== 'boolean') {
      throw new SuperAdminDeliveryError(400, 'deliveryAvailable must be a boolean.');
    }
    business.deliveryAvailable = body.deliveryAvailable;
  }

  if (body.pickupAvailable !== undefined) {
    if (typeof body.pickupAvailable !== 'boolean') {
      throw new SuperAdminDeliveryError(400, 'pickupAvailable must be a boolean.');
    }
    business.pickupAvailable = body.pickupAvailable;
  }

  if (body.minOrderAmount !== undefined) {
    const numMin = Number(body.minOrderAmount);
    if (!Number.isFinite(numMin) || numMin < 0) {
      throw new SuperAdminDeliveryError(400, 'minOrderAmount must be a non-negative number.');
    }
    business.minOrderAmount = roundMoney(numMin);
    business.minOrderAmountPaise = Math.round(business.minOrderAmount * 100);
  }

  const cfg: Record<string, any> = {
    enforceZones: Boolean(business.deliveryConfig?.enforceZones),
    usePlatformDefaults: Boolean(business.deliveryConfig?.usePlatformDefaults),
    defaultDeliveryFee: business.deliveryConfig?.defaultDeliveryFee ?? 0,
    freeDeliveryThreshold: business.deliveryConfig?.freeDeliveryThreshold ?? null,
    estimatedTimeMin: business.deliveryConfig?.estimatedTimeMin ?? null,
    estimatedTimeMax: business.deliveryConfig?.estimatedTimeMax ?? null,
    thirdPartyDeliveryEnabled: Boolean(business.deliveryConfig?.thirdPartyDeliveryEnabled),
  };

  if (body.enforceZones !== undefined) cfg.enforceZones = Boolean(body.enforceZones);
  if (body.usePlatformDefaults !== undefined) {
    cfg.usePlatformDefaults = Boolean(body.usePlatformDefaults);
  }
  if (body.thirdPartyDeliveryEnabled !== undefined) {
    cfg.thirdPartyDeliveryEnabled = Boolean(body.thirdPartyDeliveryEnabled);
  }

  if (body.defaultDeliveryFee !== undefined) {
    const fee = Number(body.defaultDeliveryFee);
    if (!Number.isFinite(fee) || fee < 0) {
      throw new SuperAdminDeliveryError(400, 'defaultDeliveryFee cannot be negative.');
    }
    cfg.defaultDeliveryFee = roundMoney(fee);
  }

  if (body.freeDeliveryThreshold !== undefined) {
    if (body.freeDeliveryThreshold === null || body.freeDeliveryThreshold === '') {
      cfg.freeDeliveryThreshold = null;
    } else {
      const th = Number(body.freeDeliveryThreshold);
      if (!Number.isFinite(th) || th < 0) {
        throw new SuperAdminDeliveryError(400, 'freeDeliveryThreshold cannot be negative.');
      }
      cfg.freeDeliveryThreshold = roundMoney(th);
    }
  }

  if (body.estimatedTimeMin !== undefined || body.estimatedTimeMax !== undefined) {
    const rawMin = body.estimatedTimeMin !== undefined ? body.estimatedTimeMin : cfg.estimatedTimeMin;
    const rawMax = body.estimatedTimeMax !== undefined ? body.estimatedTimeMax : cfg.estimatedTimeMax;
    const hasMin = rawMin !== null && rawMin !== undefined && rawMin !== '';
    const hasMax = rawMax !== null && rawMax !== undefined && rawMax !== '';
    if (!hasMin && !hasMax) {
      cfg.estimatedTimeMin = null;
      cfg.estimatedTimeMax = null;
    } else if (hasMin !== hasMax) {
      throw new SuperAdminDeliveryError(
        400,
        'Both estimatedTimeMin and estimatedTimeMax must be set together.'
      );
    } else {
      const nMin = Number(rawMin);
      const nMax = Number(rawMax);
      if (!Number.isInteger(nMin) || !Number.isInteger(nMax) || nMin < 5 || nMax > 1440 || nMin > nMax) {
        throw new SuperAdminDeliveryError(
          400,
          'Estimated delivery time range must be integers between 5 and 1440 (min <= max).'
        );
      }
      cfg.estimatedTimeMin = nMin;
      cfg.estimatedTimeMax = nMax;
    }
  }

  const now = new Date();
  business.deliveryConfig = cfg as any;
  business.deliveryAdminControl = {
    lastOverrideBy: String(params.actorId),
    lastOverrideEmail: String(params.actorEmail || ''),
    lastOverrideReason: reason,
    lastOverrideAt: now,
  };
  await business.save();

  const newSnapshot = {
    deliveryAvailable: business.deliveryAvailable === true,
    pickupAvailable: business.pickupAvailable === true,
    minOrderAmount: Number(business.minOrderAmount || 0),
    deliveryConfig: { ...(business.deliveryConfig || {}) },
  };

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: 'business.delivery_config_updated',
    targetType: 'business',
    targetId: String(business._id),
    details: {
      businessName: business.name,
      reason,
      previousConfig: prevSnapshot,
      newConfig: newSnapshot,
    },
  });

  try {
    await Notification.create({
      user: String(business.owner),
      title: `Delivery Settings Updated for ${business.name}`,
      message: `Platform SuperAdmin updated delivery configuration for ${business.name}: ${reason}`,
      type: 'business',
      link: '/business/settings',
      isRead: false,
    });
  } catch (err) {
    console.warn('Non-blocking merchant delivery update notification failed:', err);
  }

  return {
    businessId: String(business._id),
    name: business.name,
    ...newSnapshot,
    deliveryAdminControl: business.deliveryAdminControl,
  };
}
