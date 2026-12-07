import crypto from 'node:crypto';
import {
  Business,
  Campaign,
  Category,
  Notification,
  Offer,
  OfferRedemption,
  Order,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import {
  CAMPAIGN_STATUSES,
  CAMPAIGN_TYPES,
  CampaignStatus,
  CampaignTargetScope,
  CampaignType,
} from '../models/Campaign.js';
import { CouponOwnershipType } from '../models/Offer.js';
import { isAdminRole, isSuperAdminRole } from '../middleware/rbac.js';
import { escapeRegex, isOfferCurrentlyValid } from '../utils/offerHelpers.js';
import { createSafeAuditLog } from './auditLog.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import {
  OfferServiceError,
  serializeOfferWithStatus,
  validateAndNormalizeOfferPayload,
} from './offer.service.js';

export class CampaignError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'CAMPAIGN_ERROR') {
    super(message);
    this.name = 'CampaignError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function computeCampaignEffectiveState(campaign: any, now = new Date()): string {
  if (!campaign) return 'ended';
  if (campaign.status === 'suspended') return 'suspended';
  if (campaign.status === 'ended') return 'ended';
  if (campaign.status === 'paused') return 'paused';
  if (campaign.status === 'draft') return 'draft';
  if (campaign.endDate && new Date(campaign.endDate) < now) return 'ended';
  if (campaign.startDate && new Date(campaign.startDate) > now) return 'scheduled';
  return 'active';
}

function generateCampaignSlug(title: string): string {
  const base = String(title || 'campaign')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'campaign'}-${suffix}`;
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), max);
}

function maskCustomerDisplayForAnalytics(name?: string): string {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean) return 'Customer';
  const parts = clean.split(/\s+/);
  return parts
    .map((p) => (p.length <= 1 ? p : `${p[0]}***`))
    .join(' ')
    .slice(0, 40);
}

function sanitizeBannerUrl(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new CampaignError(400, 'bannerImage must be a string path or URL.', 'INVALID_BANNER');
  }
  const clean = raw.trim();
  if (!clean) return '';
  if (clean.startsWith('/uploads/') || clean.startsWith('/assets/')) {
    if (clean.includes('..') || clean.length > 400) {
      throw new CampaignError(400, 'Invalid local banner path.', 'INVALID_BANNER');
    }
    return clean;
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(clean)) {
    if (clean.length > 2_500_000) {
      throw new CampaignError(400, 'Banner data URL exceeds size limit.', 'BANNER_TOO_LARGE');
    }
    return clean;
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Invalid protocol');
    }
    return clean.slice(0, 500);
  } catch {
    throw new CampaignError(400, 'bannerImage must be an uploaded asset or valid HTTP(S) URL.', 'INVALID_BANNER');
  }
}

export async function dispatchPromotionalCampaignAlerts(params: {
  campaign?: any;
  coupon?: any;
  trigger: 'campaign_launched' | 'campaign_ending_soon' | 'eligible_coupon_available';
  actorId?: string;
}): Promise<{ notifiedCount: number; skippedReason?: string }> {
  const { campaign, coupon, trigger } = params;

  const settings = await PlatformSetting.findOne({ key: 'global' })
    .select('notificationConfig.inAppEnabled')
    .lean();
  if (settings?.notificationConfig?.inAppEnabled === false) {
    return { notifiedCount: 0, skippedReason: 'IN_APP_DISABLED' };
  }

  // Strictly only customers who explicitly consented / opted in to promotional campaign alerts
  const optedInCustomers = await User.find({
    role: 'customer',
    status: 'active',
    'notificationPreferences.promotionalCampaignOptIn': true,
  })
    .select('_id name')
    .limit(500)
    .lean();

  if (optedInCustomers.length === 0) {
    return { notifiedCount: 0, skippedReason: 'NO_OPTED_IN_CUSTOMERS' };
  }

  const refId = campaign ? String(campaign._id) : coupon ? String(coupon._id) : 'promo';
  const title =
    trigger === 'campaign_launched'
      ? `New Campaign: ${campaign?.title}`
      : trigger === 'campaign_ending_soon'
        ? `Ending Soon: ${campaign?.title}`
        : `Coupon Available: ${coupon?.couponCode}`;
  const message =
    trigger === 'campaign_launched'
      ? `${campaign?.title} is now live until ${new Date(campaign.endDate).toLocaleDateString()}. Browse Coupons & Offers for savings.`
      : trigger === 'campaign_ending_soon'
        ? `${campaign?.title} ends soon (${new Date(campaign.endDate).toLocaleDateString()}). Apply eligible coupons before expiry.`
        : `Use code ${coupon?.couponCode} (${coupon?.title}) before ${coupon?.endDate ? new Date(coupon.endDate).toLocaleDateString() : 'expiry'}.`;

  let sent = 0;
  for (const cust of optedInCustomers) {
    const res = await createSafeOrderNotification({
      userId: String(cust._id),
      recipientRole: 'customer',
      title,
      message,
      type: 'offer',
      eventType: trigger,
      eventKey: `promo:${trigger}:${refId}:${cust._id}`,
      metadata: {
        ...(campaign ? { campaignId: String(campaign._id), campaignTitle: String(campaign.title) } : {}),
        ...(coupon ? { couponCode: String(coupon.couponCode || ''), offerId: String(coupon._id) } : {}),
      },
    });
    if (res.created) sent += 1;
  }

  return { notifiedCount: sent };
}

async function computeCampaignPerformanceMap(campaignIds: string[]) {
  if (campaignIds.length === 0) {
    return new Map<
      string,
      {
        couponCount: number;
        activeCouponCount: number;
        totalRedemptions: number;
        totalDiscountGiven: number;
        grossOrderValue: number;
      }
    >();
  }

  const [coupons, redemptions] = await Promise.all([
    Offer.find({ campaign: { $in: campaignIds } }).select('_id campaign isActive isSuspendedByAdmin startDate endDate usageLimit usedCount').lean(),
    OfferRedemption.find({
      campaign: { $in: campaignIds },
      status: { $ne: 'restored' },
    })
      .select('campaign discountAmount finalTotal')
      .lean(),
  ]);

  const now = new Date();
  const map = new Map<
    string,
    {
      couponCount: number;
      activeCouponCount: number;
      totalRedemptions: number;
      totalDiscountGiven: number;
      grossOrderValue: number;
    }
  >();

  for (const cid of campaignIds) {
    map.set(cid, {
      couponCount: 0,
      activeCouponCount: 0,
      totalRedemptions: 0,
      totalDiscountGiven: 0,
      grossOrderValue: 0,
    });
  }

  for (const c of coupons) {
    const cid = String(c.campaign || '');
    const entry = map.get(cid);
    if (!entry) continue;
    entry.couponCount += 1;
    if (isOfferCurrentlyValid(c, now) && !c.isSuspendedByAdmin) {
      entry.activeCouponCount += 1;
    }
  }

  for (const r of redemptions) {
    const cid = String(r.campaign || '');
    const entry = map.get(cid);
    if (!entry) continue;
    entry.totalRedemptions += 1;
    entry.totalDiscountGiven = Number(
      (entry.totalDiscountGiven + Number(r.discountAmount || 0)).toFixed(2)
    );
    entry.grossOrderValue = Number(
      (entry.grossOrderValue + Number(r.finalTotal || 0)).toFixed(2)
    );
  }

  return map;
}

export async function createSuperAdminCampaign(params: {
  actorId: string;
  actorName?: string;
  actorRole: string;
  actorEmail?: string;
  payload: Record<string, any>;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new CampaignError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }

  const body = params.payload || {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 3 || title.length > 140) {
    throw new CampaignError(400, 'Campaign title must be 3–140 characters.', 'INVALID_TITLE');
  }

  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 1500) : '';
  const campaignType = String(body.campaignType || '').trim() as CampaignType;
  if (!CAMPAIGN_TYPES.includes(campaignType)) {
    throw new CampaignError(
      400,
      `campaignType must be one of: ${CAMPAIGN_TYPES.join(', ')}.`,
      'INVALID_CAMPAIGN_TYPE'
    );
  }

  const statusRaw = body.status !== undefined ? String(body.status).trim() : 'draft';
  if (!['draft', 'active', 'paused'].includes(statusRaw)) {
    throw new CampaignError(400, 'Initial campaign status must be draft, active, or paused.', 'INVALID_STATUS');
  }

  const startDate = body.startDate ? new Date(String(body.startDate)) : new Date();
  const endDate = body.endDate
    ? new Date(String(body.endDate))
    : new Date(startDate.getTime() + 14 * 86_400_000);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    throw new CampaignError(400, 'Valid startDate and endDate (after startDate) are required.', 'INVALID_DATES');
  }

  const targetScope = (body.targetScope || 'all') as CampaignTargetScope;
  if (!['all', 'businesses', 'categories', 'products'].includes(targetScope)) {
    throw new CampaignError(400, 'Invalid targetScope.', 'INVALID_TARGET_SCOPE');
  }

  const applicableBusinesses = Array.isArray(body.applicableBusinesses)
    ? Array.from(new Set(body.applicableBusinesses.map((x: any) => String(x || '').trim()).filter(Boolean)))
    : [];
  const applicableCategories = Array.isArray(body.applicableCategories)
    ? Array.from(new Set(body.applicableCategories.map((x: any) => String(x || '').trim()).filter(Boolean)))
    : [];
  const applicableProducts = Array.isArray(body.applicableProducts)
    ? Array.from(new Set(body.applicableProducts.map((x: any) => String(x || '').trim()).filter(Boolean)))
    : [];

  if (applicableBusinesses.length > 0) {
    const count = await Business.countDocuments({
      _id: { $in: applicableBusinesses },
      isDeleted: { $ne: true },
    });
    if (count !== applicableBusinesses.length) {
      throw new CampaignError(400, 'One or more target businesses do not exist.', 'INVALID_TARGET_BUSINESS');
    }
  }
  if (applicableProducts.length > 0) {
    const count = await Product.countDocuments({
      _id: { $in: applicableProducts },
      isDeleted: { $ne: true },
    });
    if (count !== applicableProducts.length) {
      throw new CampaignError(400, 'One or more target products do not exist.', 'INVALID_TARGET_PRODUCT');
    }
  }

  const bannerImage = sanitizeBannerUrl(body.bannerImage);
  const firstOrderOnly = Boolean(body.firstOrderOnly || campaignType === 'first_order_discount');
  const newCustomerOnly = Boolean(body.newCustomerOnly || campaignType === 'new_customer_offer');
  const rawDays = Number(body.newCustomerWindowDays ?? 30);
  const newCustomerWindowDays =
    Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= 365 ? rawDays : 30;

  const campaign = await Campaign.create({
    slug: generateCampaignSlug(title),
    title,
    description,
    campaignType,
    bannerImage,
    startDate,
    endDate,
    status: statusRaw as CampaignStatus,
    targetScope,
    applicableBusinesses,
    applicableCategories,
    applicableProducts,
    firstOrderOnly,
    newCustomerOnly,
    newCustomerWindowDays,
    createdBy: String(params.actorId),
    createdByName: String(params.actorName || 'SuperAdmin'),
    createdByRole: String(params.actorRole),
    updatedBy: String(params.actorId),
  });

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: 'campaign.created',
    targetType: 'campaign',
    targetId: String(campaign._id),
    details: {
      title: campaign.title,
      campaignType: campaign.campaignType,
      status: campaign.status,
      targetScope: campaign.targetScope,
    },
  });

  if (campaign.status === 'active' && computeCampaignEffectiveState(campaign) === 'active' && body.notifyCustomers === true) {
    const notifyRes = await dispatchPromotionalCampaignAlerts({
      campaign,
      trigger: 'campaign_launched',
      actorId: params.actorId,
    });
    if (notifyRes.notifiedCount > 0) {
      campaign.notifiedLaunchAt = new Date();
      await campaign.save();
    }
  }

  return getSuperAdminCampaignDetail({ campaignId: String(campaign._id) });
}

export async function listSuperAdminCampaigns(params: {
  q?: unknown;
  status?: unknown;
  campaignType?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const page = parsePositiveInt(params.page, 1, 500);
  const limit = parsePositiveInt(params.limit, 20, 100);
  const query: Record<string, any> = {};

  if (typeof params.status === 'string' && CAMPAIGN_STATUSES.includes(params.status as CampaignStatus)) {
    query.status = params.status;
  }
  if (typeof params.campaignType === 'string' && CAMPAIGN_TYPES.includes(params.campaignType as CampaignType)) {
    query.campaignType = params.campaignType;
  }
  if (typeof params.q === 'string' && params.q.trim()) {
    const rx = new RegExp(escapeRegex(params.q.trim().slice(0, 80)), 'i');
    query.$or = [{ title: rx }, { description: rx }, { slug: rx }];
  }

  const [campaigns, total, allCampaigns] = await Promise.all([
    Campaign.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Campaign.countDocuments(query),
    Campaign.find().select('status startDate endDate').lean(),
  ]);

  const ids = campaigns.map((c: any) => String(c._id));
  const perfMap = await computeCampaignPerformanceMap(ids);
  const now = new Date();

  const serialized = campaigns.map((c: any) => ({
    ...c,
    effectiveStatus: computeCampaignEffectiveState(c, now),
    performance: perfMap.get(String(c._id)) || {
      couponCount: 0,
      activeCouponCount: 0,
      totalRedemptions: 0,
      totalDiscountGiven: 0,
      grossOrderValue: 0,
    },
  }));

  let activeCount = 0;
  let pausedOrSuspendedCount = 0;
  for (const c of allCampaigns) {
    const eff = computeCampaignEffectiveState(c, now);
    if (eff === 'active') activeCount += 1;
    if (eff === 'paused' || eff === 'suspended') pausedOrSuspendedCount += 1;
  }

  return {
    campaigns: serialized,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    stats: {
      totalCampaigns: allCampaigns.length,
      activeCampaigns: activeCount,
      pausedOrSuspendedCampaigns: pausedOrSuspendedCount,
    },
  };
}

export async function getSuperAdminCampaignDetail(params: { campaignId: string }) {
  const campaign = await Campaign.findById(String(params.campaignId)).lean();
  if (!campaign) {
    throw new CampaignError(404, 'Campaign not found.', 'CAMPAIGN_NOT_FOUND');
  }

  const [coupons, redemptions, perfMap] = await Promise.all([
    Offer.find({ campaign: String(campaign._id) }).sort({ createdAt: -1 }).lean(),
    OfferRedemption.find({ campaign: String(campaign._id) })
      .sort({ createdAt: -1 })
      .limit(50)
      .select('_id orderNumber customerName couponCode offerTitle discountAmount subtotalBeforeDiscount finalTotal status restoredAt createdAt')
      .lean(),
    computeCampaignPerformanceMap([String(campaign._id)]),
  ]);

  const now = new Date();
  return {
    ...campaign,
    effectiveStatus: computeCampaignEffectiveState(campaign, now),
    performance: perfMap.get(String(campaign._id)) || {
      couponCount: 0,
      activeCouponCount: 0,
      totalRedemptions: 0,
      totalDiscountGiven: 0,
      grossOrderValue: 0,
    },
    coupons: coupons.map((c) => serializeOfferWithStatus(c, now)),
    recentRedemptions: redemptions.map((r: any) => ({
      _id: String(r._id),
      orderNumber: r.orderNumber,
      customerMasked: maskCustomerDisplayForAnalytics(r.customerName),
      couponCode: r.couponCode,
      offerTitle: r.offerTitle,
      discountAmount: Number(r.discountAmount || 0),
      subtotalBeforeDiscount: Number(r.subtotalBeforeDiscount || 0),
      finalTotal: Number(r.finalTotal || 0),
      status: r.status || 'active',
      restoredAt: r.restoredAt || null,
      createdAt: r.createdAt,
    })),
  };
}

export async function updateSuperAdminCampaign(params: {
  campaignId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  payload: Record<string, any>;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new CampaignError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const campaign = await Campaign.findById(String(params.campaignId));
  if (!campaign) {
    throw new CampaignError(404, 'Campaign not found.', 'CAMPAIGN_NOT_FOUND');
  }

  const body = params.payload || {};
  if (body.title !== undefined) {
    const cleanTitle = typeof body.title === 'string' ? body.title.trim() : '';
    if (cleanTitle.length < 3 || cleanTitle.length > 140) {
      throw new CampaignError(400, 'Campaign title must be 3–140 characters.', 'INVALID_TITLE');
    }
    campaign.title = cleanTitle;
  }
  if (body.description !== undefined) {
    campaign.description = typeof body.description === 'string' ? body.description.trim().slice(0, 1500) : '';
  }
  if (body.campaignType !== undefined) {
    if (!CAMPAIGN_TYPES.includes(body.campaignType)) {
      throw new CampaignError(400, 'Invalid campaignType.', 'INVALID_CAMPAIGN_TYPE');
    }
    campaign.campaignType = body.campaignType;
  }
  if (body.bannerImage !== undefined) {
    campaign.bannerImage = sanitizeBannerUrl(body.bannerImage);
  }
  if (body.startDate !== undefined || body.endDate !== undefined) {
    const nextStart = body.startDate ? new Date(String(body.startDate)) : new Date(campaign.startDate);
    const nextEnd = body.endDate ? new Date(String(body.endDate)) : new Date(campaign.endDate);
    if (Number.isNaN(nextStart.getTime()) || Number.isNaN(nextEnd.getTime()) || nextEnd <= nextStart) {
      throw new CampaignError(400, 'End date must be after start date.', 'INVALID_DATES');
    }
    campaign.startDate = nextStart;
    campaign.endDate = nextEnd;
  }
  if (body.targetScope !== undefined) {
    if (!['all', 'businesses', 'categories', 'products'].includes(body.targetScope)) {
      throw new CampaignError(400, 'Invalid targetScope.', 'INVALID_TARGET_SCOPE');
    }
    campaign.targetScope = body.targetScope;
  }
  if (body.applicableBusinesses !== undefined) {
    campaign.applicableBusinesses = Array.isArray(body.applicableBusinesses)
      ? Array.from(new Set(body.applicableBusinesses.map((x: any) => String(x || '').trim()).filter(Boolean)))
      : [];
  }
  if (body.applicableCategories !== undefined) {
    campaign.applicableCategories = Array.isArray(body.applicableCategories)
      ? Array.from(new Set(body.applicableCategories.map((x: any) => String(x || '').trim()).filter(Boolean)))
      : [];
  }
  if (body.applicableProducts !== undefined) {
    campaign.applicableProducts = Array.isArray(body.applicableProducts)
      ? Array.from(new Set(body.applicableProducts.map((x: any) => String(x || '').trim()).filter(Boolean)))
      : [];
  }
  if (body.firstOrderOnly !== undefined) campaign.firstOrderOnly = Boolean(body.firstOrderOnly);
  if (body.newCustomerOnly !== undefined) campaign.newCustomerOnly = Boolean(body.newCustomerOnly);
  if (body.newCustomerWindowDays !== undefined) {
    const days = Number(body.newCustomerWindowDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new CampaignError(400, 'newCustomerWindowDays must be between 1 and 365.', 'INVALID_DAYS');
    }
    campaign.newCustomerWindowDays = days;
  }
  campaign.updatedBy = String(params.actorId);

  await campaign.save();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: 'campaign.updated',
    targetType: 'campaign',
    targetId: String(campaign._id),
    details: { title: campaign.title, status: campaign.status },
  });

  return getSuperAdminCampaignDetail({ campaignId: String(campaign._id) });
}

export async function updateSuperAdminCampaignStatus(params: {
  campaignId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  status: unknown;
  reason?: unknown;
  notifyOptedIn?: boolean;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new CampaignError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const nextStatus = String(params.status || '').trim() as CampaignStatus;
  if (!CAMPAIGN_STATUSES.includes(nextStatus)) {
    throw new CampaignError(
      400,
      `Status must be one of: ${CAMPAIGN_STATUSES.join(', ')}.`,
      'INVALID_STATUS'
    );
  }
  const campaign = await Campaign.findById(String(params.campaignId));
  if (!campaign) {
    throw new CampaignError(404, 'Campaign not found.', 'CAMPAIGN_NOT_FOUND');
  }

  const prevStatus = campaign.status;
  const reason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 500) : '';
  if (nextStatus === 'suspended' && reason.length < 5) {
    throw new CampaignError(400, 'Suspension reason (min 5 characters) is required.', 'REASON_REQUIRED');
  }

  campaign.status = nextStatus;
  campaign.updatedBy = String(params.actorId);
  if (nextStatus === 'suspended') {
    campaign.suspensionReason = reason;
    campaign.suspendedBy = String(params.actorId);
    campaign.suspendedAt = new Date();
  } else if (nextStatus === 'active' && prevStatus === 'suspended') {
    campaign.suspensionReason = '';
    campaign.suspendedBy = null;
    campaign.suspendedAt = null;
  }
  await campaign.save();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: `campaign.status_${nextStatus}`,
    targetType: 'campaign',
    targetId: String(campaign._id),
    details: { title: campaign.title, previousStatus: prevStatus, newStatus: nextStatus, reason },
  });

  if (
    nextStatus === 'active' &&
    computeCampaignEffectiveState(campaign) === 'active' &&
    params.notifyOptedIn === true &&
    !campaign.notifiedLaunchAt
  ) {
    const res = await dispatchPromotionalCampaignAlerts({
      campaign,
      trigger: 'campaign_launched',
      actorId: params.actorId,
    });
    if (res.notifiedCount > 0) {
      campaign.notifiedLaunchAt = new Date();
      await campaign.save();
    }
  }

  return getSuperAdminCampaignDetail({ campaignId: String(campaign._id) });
}

export async function listSuperAdminCoupons(params: {
  q?: unknown;
  ownershipType?: unknown;
  status?: unknown;
  campaignId?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const page = parsePositiveInt(params.page, 1, 500);
  const limit = parsePositiveInt(params.limit, 25, 100);
  const query: Record<string, any> = {};

  if (
    typeof params.ownershipType === 'string' &&
    ['merchant', 'platform', 'campaign'].includes(params.ownershipType)
  ) {
    query.ownershipType = params.ownershipType;
  }
  if (typeof params.campaignId === 'string' && params.campaignId.trim()) {
    query.campaign = params.campaignId.trim();
  }
  if (typeof params.q === 'string' && params.q.trim()) {
    const rx = new RegExp(escapeRegex(params.q.trim().slice(0, 80)), 'i');
    query.$or = [{ couponCode: rx }, { title: rx }, { description: rx }];
  }

  const allMatching = await Offer.find(query).sort({ createdAt: -1 }).lean();
  const now = new Date();

  const businessIds = Array.from(
    new Set(allMatching.map((o: any) => String(o.business || '')).filter(Boolean))
  );
  const campaignIds = Array.from(
    new Set(allMatching.map((o: any) => String(o.campaign || '')).filter(Boolean))
  );
  const [businesses, campaigns, aggRedemptions] = await Promise.all([
    Business.find({ _id: { $in: businessIds } }).select('_id name slug').lean(),
    Campaign.find({ _id: { $in: campaignIds } }).select('_id title status').lean(),
    OfferRedemption.aggregate([
      { $match: { status: { $ne: 'restored' } } },
      {
        $group: {
          _id: null,
          totalRedemptions: { $sum: 1 },
          totalSavings: { $sum: '$discountAmount' },
        },
      },
    ]),
  ]);

  const bizMap = new Map(businesses.map((b: any) => [String(b._id), b]));
  const cmpMap = new Map(campaigns.map((c: any) => [String(c._id), c]));

  let serialized = allMatching.map((o: any) => {
    const s = serializeOfferWithStatus(o, now);
    const biz = o.business ? bizMap.get(String(o.business)) : null;
    const cmp = o.campaign ? cmpMap.get(String(o.campaign)) : null;
    return {
      ...s,
      businessName: biz?.name || null,
      campaignTitle: cmp?.title || null,
      campaignStatus: cmp?.status || null,
    };
  });

  if (typeof params.status === 'string' && params.status.trim() && params.status !== 'all') {
    serialized = serialized.filter((c) => c.lifecycleStatus === params.status);
  }

  const total = serialized.length;
  const paged = serialized.slice((page - 1) * limit, page * limit);

  const summary = aggRedemptions[0] || { totalRedemptions: 0, totalSavings: 0 };

  return {
    coupons: paged,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    stats: {
      totalCoupons: allMatching.length,
      platformOrCampaignCoupons: allMatching.filter(
        (o: any) => o.ownershipType === 'platform' || o.ownershipType === 'campaign'
      ).length,
      merchantCoupons: allMatching.filter((o: any) => !o.ownershipType || o.ownershipType === 'merchant').length,
      suspendedCoupons: allMatching.filter((o: any) => o.isSuspendedByAdmin).length,
      totalRedemptions: Number(summary.totalRedemptions || 0),
      totalSavings: Number(Number(summary.totalSavings || 0).toFixed(2)),
    },
  };
}

export async function createOrUpdateSuperAdminCoupon(params: {
  couponId?: string;
  actorId: string;
  actorName?: string;
  actorRole: string;
  actorEmail?: string;
  payload: Record<string, any>;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new CampaignError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }

  const existingOffer = params.couponId ? await Offer.findById(String(params.couponId)) : null;
  if (params.couponId && !existingOffer) {
    throw new CampaignError(404, 'Coupon not found.', 'COUPON_NOT_FOUND');
  }

  const ownershipType: CouponOwnershipType =
    params.payload?.ownershipType ||
    existingOffer?.ownershipType ||
    (params.payload?.campaignId ? 'campaign' : 'platform');

  if (ownershipType === 'merchant' && !existingOffer) {
    throw new CampaignError(
      400,
      'SuperAdmin creates "platform" or "campaign" coupons from this endpoint.',
      'INVALID_OWNERSHIP_TYPE'
    );
  }

  let normalized: Record<string, any>;
  try {
    normalized = await validateAndNormalizeOfferPayload({
      businessId: existingOffer?.business || null,
      ownershipType,
      campaignId: params.payload?.campaignId ?? existingOffer?.campaign ?? null,
      payload: params.payload || {},
      existingOffer,
      actorId: params.actorId,
      actorName: params.actorName,
      actorRole: params.actorRole,
    });
  } catch (err: any) {
    if (err instanceof OfferServiceError) {
      throw new CampaignError(err.statusCode, err.message, err.code);
    }
    throw err;
  }

  let saved: any;
  if (existingOffer) {
    saved = await Offer.findByIdAndUpdate(
      existingOffer._id,
      { $set: normalized },
      { returnDocument: 'after' }
    );
  } else {
    saved = await Offer.create({
      ...normalized,
      usedCount: 0,
      totalDiscountGiven: 0,
    });
  }

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: existingOffer ? 'offer.admin_updated' : 'offer.admin_created',
    targetType: 'offer',
    targetId: String(saved._id),
    details: {
      couponCode: saved.couponCode,
      ownershipType: saved.ownershipType,
      campaign: saved.campaign || null,
    },
  });

  if (!existingOffer && saved.isActive && params.payload?.notifyOptedIn === true) {
    await dispatchPromotionalCampaignAlerts({
      coupon: saved,
      trigger: 'eligible_coupon_available',
      actorId: params.actorId,
    });
  }

  return serializeOfferWithStatus(saved);
}

export async function suspendOrToggleSuperAdminCoupon(params: {
  couponId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  action: 'suspend' | 'unsuspend' | 'activate' | 'pause';
  reason?: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new CampaignError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const offer = await Offer.findById(String(params.couponId));
  if (!offer) {
    throw new CampaignError(404, 'Coupon not found.', 'COUPON_NOT_FOUND');
  }

  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 500) : '';
  const now = new Date();

  if (params.action === 'suspend') {
    if (cleanReason.length < 5) {
      throw new CampaignError(400, 'A suspension reason (min 5 characters) is required.', 'REASON_REQUIRED');
    }
    offer.isSuspendedByAdmin = true;
    offer.isActive = false;
    offer.suspendedReason = cleanReason;
    offer.suspendedBy = String(params.actorId);
    offer.suspendedAt = now;
  } else if (params.action === 'unsuspend') {
    offer.isSuspendedByAdmin = false;
    offer.isActive = true;
    offer.suspendedReason = '';
    offer.suspendedBy = null;
    offer.suspendedAt = null;
  } else if (params.action === 'pause') {
    offer.isActive = false;
  } else if (params.action === 'activate') {
    if (offer.isSuspendedByAdmin) {
      throw new CampaignError(400, 'Unsuspend the coupon before activating.', 'COUPON_SUSPENDED');
    }
    offer.isActive = true;
  }
  offer.updatedBy = String(params.actorId);
  await offer.save();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: `offer.admin_${params.action}`,
    targetType: 'offer',
    targetId: String(offer._id),
    details: { couponCode: offer.couponCode, reason: cleanReason || undefined },
  });

  return serializeOfferWithStatus(offer);
}

export async function getSuperAdminCouponRedemptionsAnonymized(params: {
  couponId: string;
  actorRole: string;
}) {
  if (!isAdminRole(params.actorRole)) {
    throw new CampaignError(403, 'Forbidden. Admin authorization required.', 'FORBIDDEN');
  }
  const offer = await Offer.findById(String(params.couponId)).lean();
  if (!offer) {
    throw new CampaignError(404, 'Coupon not found.', 'COUPON_NOT_FOUND');
  }

  const redemptions = await OfferRedemption.find({ offer: String(offer._id) })
    .sort({ createdAt: -1 })
    .limit(100)
    .select('_id orderNumber business customerName couponCode discountAmount subtotalBeforeDiscount finalTotal status restoredAt restoredReason createdAt')
    .lean();

  return {
    offer: serializeOfferWithStatus(offer),
    redemptions: redemptions.map((r: any) => ({
      _id: String(r._id),
      orderNumber: r.orderNumber,
      businessId: String(r.business),
      customerMasked: maskCustomerDisplayForAnalytics(r.customerName),
      couponCode: r.couponCode,
      discountAmount: Number(r.discountAmount || 0),
      subtotalBeforeDiscount: Number(r.subtotalBeforeDiscount || 0),
      finalTotal: Number(r.finalTotal || 0),
      status: r.status || 'active',
      restoredAt: r.restoredAt || null,
      restoredReason: r.restoredReason || '',
      createdAt: r.createdAt,
    })),
  };
}

export async function getCustomerAvailableCouponsAndCampaigns(params: {
  customerId?: string | null;
  businessId?: unknown;
  ownership?: unknown;
  q?: unknown;
}) {
  const now = new Date();
  const activeBizFilter =
    typeof params.businessId === 'string' && params.businessId.trim()
      ? params.businessId.trim()
      : null;

  const [activeBusinesses, activeCampaigns] = await Promise.all([
    Business.find({
      status: 'active',
      isDeleted: { $ne: true },
      ...(activeBizFilter ? { _id: activeBizFilter } : {}),
    })
      .select('_id name slug city category')
      .lean(),
    Campaign.find({
      status: 'active',
      startDate: { $lte: now },
      endDate: { $gte: now },
    })
      .sort({ endDate: 1 })
      .lean(),
  ]);

  const bizMap = new Map(activeBusinesses.map((b: any) => [String(b._id), b]));
  const activeBizIds = Array.from(bizMap.keys());
  const cmpMap = new Map(activeCampaigns.map((c: any) => [String(c._id), c]));

  const offerQuery: Record<string, any> = {
    isActive: true,
    isSuspendedByAdmin: { $ne: true },
    couponCode: { $gt: '' },
  };
  if (
    typeof params.ownership === 'string' &&
    ['merchant', 'platform', 'campaign'].includes(params.ownership)
  ) {
    offerQuery.ownershipType = params.ownership;
  }

  const rawOffers = await Offer.find(offerQuery).sort({ createdAt: -1 }).lean();

  // Check customer's prior non-cancelled orders & per-offer usage counts cleanly
  let customerPriorOrders = 0;
  const custUsedMap = new Map<string, number>();
  if (params.customerId) {
    const [priorCnt, custRedemptions] = await Promise.all([
      Order.countDocuments({
        customer: String(params.customerId),
        orderStatus: { $nin: ['Cancelled', 'Rejected'] },
      }),
      OfferRedemption.aggregate([
        {
          $match: {
            customer: String(params.customerId),
            status: { $ne: 'restored' },
          },
        },
        { $group: { _id: '$offer', count: { $sum: 1 } } },
      ]),
    ]);
    customerPriorOrders = priorCnt;
    for (const row of custRedemptions) {
      custUsedMap.set(String(row._id), Number(row.count || 0));
    }
  }

  const q = typeof params.q === 'string' ? params.q.trim().toLowerCase() : '';

  const availableCoupons = rawOffers
    .filter((o: any) => {
      if (!isOfferCurrentlyValid(o, now)) return false;
      const own = o.ownershipType || 'merchant';
      if (own === 'merchant') {
        if (!o.business || !bizMap.has(String(o.business))) return false;
      } else {
        if (own === 'campaign') {
          const cmp = o.campaign ? cmpMap.get(String(o.campaign)) : null;
          if (!cmp) return false;
          if (
            activeBizFilter &&
            Array.isArray(cmp.applicableBusinesses) &&
            cmp.applicableBusinesses.length > 0 &&
            !cmp.applicableBusinesses.map(String).includes(activeBizFilter)
          ) {
            return false;
          }
        }
        if (
          activeBizFilter &&
          Array.isArray(o.applicableBusinesses) &&
          o.applicableBusinesses.length > 0 &&
          !o.applicableBusinesses.map(String).includes(activeBizFilter)
        ) {
          return false;
        }
      }

      if (q) {
        const hay = `${o.title} ${o.couponCode} ${o.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((o: any) => {
      const s = serializeOfferWithStatus(o, now);
      const biz = o.business ? bizMap.get(String(o.business)) : null;
      const cmp = o.campaign ? cmpMap.get(String(o.campaign)) : null;
      const usedByMe = custUsedMap.get(String(o._id)) || 0;
      const remainingForMe =
        o.perCustomerLimit && o.perCustomerLimit > 0
          ? Math.max(0, Number(o.perCustomerLimit) - usedByMe)
          : null;
      const eligibleForCustomer =
        (!params.customerId ||
          ((!s.firstOrderOnly || customerPriorOrders === 0) &&
            (!s.newCustomerOnly || customerPriorOrders === 0) &&
            (remainingForMe === null || remainingForMe > 0)));

      return {
        ...s,
        businessName: biz?.name || null,
        businessSlug: biz?.slug || null,
        campaignTitle: cmp?.title || null,
        campaignType: cmp?.campaignType || null,
        usedByMe,
        remainingUsesForMe: remainingForMe,
        eligibleForCustomer,
      };
    })
    // Do not display per-customer exhausted or non-first-order coupons as currently usable if filtered strictly
    .filter((c) => !params.customerId || c.remainingUsesForMe === null || c.remainingUsesForMe > 0);

  const publicCampaigns = activeCampaigns
    .filter((cmp: any) => {
      if (
        activeBizFilter &&
        Array.isArray(cmp.applicableBusinesses) &&
        cmp.applicableBusinesses.length > 0 &&
        !cmp.applicableBusinesses.map(String).includes(activeBizFilter)
      ) {
        return false;
      }
      return true;
    })
    .map((cmp: any) => ({
      _id: String(cmp._id),
      title: cmp.title,
      description: cmp.description,
      campaignType: cmp.campaignType,
      bannerImage: cmp.bannerImage || '',
      startDate: cmp.startDate,
      endDate: cmp.endDate,
      targetScope: cmp.targetScope,
      firstOrderOnly: Boolean(cmp.firstOrderOnly),
      newCustomerOnly: Boolean(cmp.newCustomerOnly),
      couponCodes: availableCoupons
        .filter((c) => String(c.campaign || '') === String(cmp._id))
        .map((c) => ({
          couponCode: c.couponCode,
          title: c.title,
          ruleDescription: c.ruleDescription,
        })),
    }));

  return {
    campaigns: publicCampaigns,
    coupons: availableCoupons,
  };
}

export async function getCustomerRedemptionHistory(params: {
  customerId: string;
  page?: unknown;
  limit?: unknown;
}) {
  const page = parsePositiveInt(params.page, 1, 500);
  const limit = parsePositiveInt(params.limit, 20, 50);

  const [items, total] = await Promise.all([
    OfferRedemption.find({ customer: String(params.customerId) })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    OfferRedemption.countDocuments({ customer: String(params.customerId) }),
  ]);

  const bizIds = Array.from(new Set(items.map((r: any) => String(r.business || '')).filter(Boolean)));
  const businesses = await Business.find({ _id: { $in: bizIds } }).select('_id name').lean();
  const bizMap = new Map(businesses.map((b: any) => [String(b._id), b.name]));

  return {
    redemptions: items.map((r: any) => ({
      _id: String(r._id),
      offerId: String(r.offer),
      ownershipType: r.ownershipType || 'merchant',
      businessId: String(r.business),
      businessName: bizMap.get(String(r.business)) || 'Store',
      orderId: String(r.order),
      orderNumber: r.orderNumber,
      couponCode: r.couponCode,
      offerTitle: r.offerTitle,
      discountType: r.discountType,
      discountValue: Number(r.discountValue),
      discountAmount: Number(r.discountAmount),
      subtotalBeforeDiscount: Number(r.subtotalBeforeDiscount),
      finalTotal: Number(r.finalTotal),
      status: r.status || 'active',
      restoredAt: r.restoredAt || null,
      restoredReason: r.restoredReason || '',
      createdAt: r.createdAt,
    })),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getMerchantApplicableCampaigns(params: {
  actorId: string;
  actorRole: string;
  businessId: string;
}) {
  const business = await Business.findById(String(params.businessId))
    .select('_id owner category status isDeleted')
    .lean();
  if (!business || business.isDeleted) {
    throw new CampaignError(404, 'Business not found.', 'BUSINESS_NOT_FOUND');
  }
  if (!isAdminRole(params.actorRole) && String(business.owner) !== String(params.actorId)) {
    throw new CampaignError(403, 'Forbidden. You do not own this business.', 'FORBIDDEN');
  }

  const now = new Date();
  const activeOrScheduled = await Campaign.find({
    status: 'active',
    endDate: { $gte: now },
    $or: [
      { applicableBusinesses: { $size: 0 } },
      { applicableBusinesses: String(business._id) },
    ],
  })
    .sort({ startDate: 1 })
    .lean();

  const cmpIds = activeOrScheduled.map((c: any) => String(c._id));
  const coupons = await Offer.find({
    campaign: { $in: cmpIds },
    isActive: true,
    isSuspendedByAdmin: { $ne: true },
  })
    .select('_id campaign title couponCode discountType discountValue minimumOrder maximumDiscount endDate applicableBusinesses')
    .lean();

  return activeOrScheduled.map((c: any) => ({
    _id: String(c._id),
    title: c.title,
    description: c.description,
    campaignType: c.campaignType,
    startDate: c.startDate,
    endDate: c.endDate,
    effectiveStatus: computeCampaignEffectiveState(c, now),
    targetScope: c.targetScope,
    coupons: coupons
      .filter(
        (cp: any) =>
          String(cp.campaign) === String(c._id) &&
          (!Array.isArray(cp.applicableBusinesses) ||
            cp.applicableBusinesses.length === 0 ||
            cp.applicableBusinesses.map(String).includes(String(business._id)))
      )
      .map((cp: any) => ({
        _id: String(cp._id),
        couponCode: cp.couponCode,
        title: cp.title,
        discountType: cp.discountType,
        discountValue: cp.discountValue,
        minimumOrder: cp.minimumOrder,
        maximumDiscount: cp.maximumDiscount,
        endDate: cp.endDate,
      })),
  }));
}
