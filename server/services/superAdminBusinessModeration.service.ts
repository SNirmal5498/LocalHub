import {
  AuditLog,
  Business,
  Notification,
  Order,
  Product,
  Review,
  User,
} from '../db/db.js';
import { BusinessStatus } from '../models/Business.js';
import { isPrivilegedRole } from '../middleware/rbac.js';
import {
  buildBusinessStatusEmailContent,
  BusinessStatusEmailAction,
  EmailDeliveryResult,
  sendEmail,
} from './email.service.js';

export class SuperAdminBusinessError extends Error {
  statusCode: number;
  code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'SuperAdminBusinessError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type BusinessVerificationStatus =
  | 'verified'
  | 'pending_verification'
  | 'action_required'
  | 'unsubmitted';

export type BusinessModerationAction =
  | 'approve'
  | 'reject'
  | 'suspend'
  | 'reinstate'
  | 'mark_under_review'
  | 'request_changes'
  | 'reopen';

const ALL_BUSINESS_STATUSES: BusinessStatus[] = [
  'draft',
  'pending',
  'under_review',
  'changes_requested',
  'active',
  'rejected',
  'suspended',
];

const ALLOWED_TRANSITIONS: Record<BusinessStatus, BusinessStatus[]> = {
  draft: ['pending', 'rejected'],
  pending: ['under_review', 'active', 'changes_requested', 'rejected'],
  under_review: ['active', 'changes_requested', 'rejected', 'pending'],
  changes_requested: ['pending', 'under_review', 'active', 'rejected'],
  rejected: ['pending', 'under_review', 'changes_requested'],
  active: ['suspended'],
  suspended: ['active'],
};

const ACTION_TO_TARGET_STATUS: Record<BusinessModerationAction, BusinessStatus> = {
  approve: 'active',
  reject: 'rejected',
  suspend: 'suspended',
  reinstate: 'active',
  mark_under_review: 'under_review',
  request_changes: 'changes_requested',
  reopen: 'pending',
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function deriveBusinessVerificationStatus(status: unknown): BusinessVerificationStatus {
  const s = String(status || '').trim();
  if (s === 'active') return 'verified';
  if (s === 'draft') return 'unsubmitted';
  if (['changes_requested', 'rejected', 'suspended'].includes(s)) return 'action_required';
  return 'pending_verification';
}

export interface ApplicationCompletenessCheck {
  key: string;
  label: string;
  group: 'core' | 'verification';
  passed: boolean;
}

export interface ApplicationCompletenessResult {
  complete: boolean;
  coreComplete: boolean;
  hasDocuments: boolean;
  hasRegistrationDetails: boolean;
  hasApplicantDetails: boolean;
  missingCoreFields: string[];
  missingVerificationFields: string[];
  missingFields: string[];
  passedCount: number;
  totalChecks: number;
  checks: ApplicationCompletenessCheck[];
}

export function evaluateApplicationCompleteness(business: any): ApplicationCompletenessResult {
  const docs = Array.isArray(business?.documents) ? business.documents : [];
  const regNumber = String(business?.registrationDetails?.registrationNumber || '').trim();
  const licenseType = String(business?.registrationDetails?.licenseType || '').trim();
  const applicantName = String(business?.applicantDetails?.fullName || '').trim();
  const applicantEmail = String(business?.applicantDetails?.email || '').trim();
  const applicantPhone = String(business?.applicantDetails?.phone || '').trim();

  const checks: ApplicationCompletenessCheck[] = [
    {
      key: 'name',
      label: 'Business name',
      group: 'core',
      passed: Boolean(String(business?.name || '').trim()),
    },
    {
      key: 'category',
      label: 'Business category',
      group: 'core',
      passed: Boolean(String(business?.category || '').trim()),
    },
    {
      key: 'phone',
      label: 'Business phone',
      group: 'core',
      passed: Boolean(String(business?.phone || '').trim()),
    },
    {
      key: 'email',
      label: 'Contact email',
      group: 'core',
      passed: Boolean(String(business?.email || applicantEmail || '').trim()),
    },
    {
      key: 'address',
      label: 'Street address',
      group: 'core',
      passed: Boolean(String(business?.address || '').trim()),
    },
    {
      key: 'city',
      label: 'City',
      group: 'core',
      passed: Boolean(String(business?.city || '').trim()),
    },
    {
      key: 'applicantDetails',
      label: 'Applicant contact details',
      group: 'verification',
      passed: Boolean(applicantName && (applicantPhone || applicantEmail)),
    },
    {
      key: 'registrationDetails',
      label: 'Registration or license number',
      group: 'verification',
      passed: Boolean(regNumber || licenseType),
    },
    {
      key: 'documents',
      label: 'Verification document uploaded',
      group: 'verification',
      passed: docs.length > 0,
    },
  ];

  const missingCoreFields = checks
    .filter((c) => c.group === 'core' && !c.passed)
    .map((c) => c.label);
  const missingVerificationFields = checks
    .filter((c) => c.group === 'verification' && !c.passed)
    .map((c) => c.label);
  const missingFields = [...missingCoreFields, ...missingVerificationFields];
  const passedCount = checks.filter((c) => c.passed).length;

  return {
    complete: missingFields.length === 0,
    coreComplete: missingCoreFields.length === 0,
    hasDocuments: docs.length > 0,
    hasRegistrationDetails: Boolean(regNumber || licenseType),
    hasApplicantDetails: Boolean(applicantName && (applicantPhone || applicantEmail)),
    missingCoreFields,
    missingVerificationFields,
    missingFields,
    passedCount,
    totalChecks: checks.length,
    checks,
  };
}

export function getAllowedModerationActions(currentStatus: BusinessStatus): BusinessModerationAction[] {
  switch (currentStatus) {
    case 'draft':
      return ['reject'];
    case 'pending':
      return ['approve', 'mark_under_review', 'request_changes', 'reject'];
    case 'under_review':
      return ['approve', 'request_changes', 'reject'];
    case 'changes_requested':
      return ['approve', 'mark_under_review', 'reject'];
    case 'rejected':
      return ['reopen', 'request_changes'];
    case 'active':
      return ['suspend'];
    case 'suspended':
      return ['reinstate'];
    default:
      return [];
  }
}

function serializeDocumentMetadata(doc: any) {
  return {
    _id: String(doc._id),
    title: String(doc.title || ''),
    documentType: String(doc.documentType || ''),
    fileName: String(doc.fileName || ''),
    mimeType: String(doc.mimeType || ''),
    sizeBytes: Number(doc.sizeBytes || 0),
    uploadedAt: doc.uploadedAt || null,
  };
}

function serializeSafeSettlementSummary(config: any) {
  if (!config) {
    return {
      payoutMethodStatus: 'not_configured',
      linkedAccountStatus: 'not_configured',
      routeEligible: false,
      settlementFrequency: 'inherit',
    };
  }
  return {
    payoutMethodStatus: String(config.payoutMethodStatus || 'not_configured'),
    linkedAccountStatus: String(config.linkedAccountStatus || 'not_configured'),
    routeEligible: Boolean(config.routeEligible),
    settlementFrequency: String(config.settlementFrequency || 'inherit'),
    bankName: String(config.bankName || ''),
    maskedAccountNumber: String(config.maskedAccountNumber || ''),
  };
}

export function serializeBusinessApplicationSummary(
  business: any,
  extras?: {
    owner?: any;
    productCount?: number;
    orderCount?: number;
  }
) {
  const ownerObj = extras?.owner ?? business.ownerDoc ?? (typeof business.owner === 'object' ? business.owner : null);
  const ownerId =
    ownerObj && typeof ownerObj === 'object' && ownerObj._id
      ? String(ownerObj._id)
      : String(business.owner || '');
  const docs = Array.isArray(business.documents) ? business.documents : [];
  const status = (business.status || 'pending') as BusinessStatus;
  const completeness = evaluateApplicationCompleteness(business);
  const verificationStatus = deriveBusinessVerificationStatus(status);

  return {
    _id: String(business._id),
    name: String(business.name || ''),
    slug: String(business.slug || ''),
    category: String(business.category || ''),
    phone: String(business.phone || ''),
    email: String(business.email || ''),
    address: String(business.address || ''),
    city: String(business.city || ''),
    state: String(business.state || ''),
    postalCode: String(business.postalCode || ''),
    country: String(business.country || 'India'),
    status,
    statusReason: String(business.statusReason || ''),
    verificationStatus,
    submittedAt: business.submittedAt || null,
    effectiveSubmittedAt: business.submittedAt || business.createdAt || null,
    reviewedAt: business.reviewedAt || null,
    reviewedBy: business.reviewedBy ? String(business.reviewedBy) : null,
    createdAt: business.createdAt,
    updatedAt: business.updatedAt,
    deliveryAvailable: Boolean(business.deliveryAvailable),
    pickupAvailable: Boolean(business.pickupAvailable),
    rating: Number(business.rating || 0),
    reviewCount: Number(business.reviewCount || 0),
    applicantDetails: {
      fullName: String(business.applicantDetails?.fullName || ''),
      email: String(business.applicantDetails?.email || ''),
      phone: String(business.applicantDetails?.phone || ''),
    },
    registrationDetails: {
      registrationNumber: String(business.registrationDetails?.registrationNumber || ''),
      licenseType: String(business.registrationDetails?.licenseType || ''),
      taxId: String(business.registrationDetails?.taxId || ''),
    },
    owner: ownerObj
      ? {
          _id: ownerId,
          name: String(ownerObj.name || ''),
          email: String(ownerObj.email || ''),
          phone: String(ownerObj.phone || ''),
          role: String(ownerObj.role || 'customer'),
          status: String(ownerObj.status || 'active'),
        }
      : {
          _id: ownerId,
          name: '',
          email: '',
          phone: '',
          role: 'customer',
          status: 'active',
        },
    documentsCount: docs.length,
    documents: docs.map(serializeDocumentMetadata),
    statusAudit: Array.isArray(business.statusAudit) ? business.statusAudit : [],
    completeness,
    allowedActions: getAllowedModerationActions(status),
    productCount: Number(extras?.productCount ?? business.productCount ?? 0),
    orderCount: Number(extras?.orderCount ?? business.orderCount ?? 0),
  };
}

export async function listSuperAdminBusinessApplications(params: {
  search?: unknown;
  status?: unknown;
  category?: unknown;
  verificationStatus?: unknown;
  incompleteOnly?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const search = typeof params.search === 'string' ? params.search.trim() : '';
  const rawStatus = typeof params.status === 'string' ? params.status.trim().toLowerCase() : 'all';
  const rawCategory = typeof params.category === 'string' ? params.category.trim() : '';
  const rawVerification =
    typeof params.verificationStatus === 'string' ? params.verificationStatus.trim().toLowerCase() : 'all';
  const incompleteOnly =
    params.incompleteOnly === true || String(params.incompleteOnly || '').toLowerCase() === 'true';

  const pageNum = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(params.limit || '15'), 10) || 15));

  const sortByRaw = typeof params.sortBy === 'string' ? params.sortBy.trim() : 'submittedAt';
  const sortOrderNum = String(params.sortOrder || 'desc').toLowerCase() === 'asc' ? 1 : -1;

  let sortStage: Record<string, 1 | -1> = { effectiveSubmittedAt: sortOrderNum, createdAt: sortOrderNum };
  if (sortByRaw === 'name') {
    sortStage = { name: sortOrderNum, createdAt: -1 };
  } else if (sortByRaw === 'createdAt') {
    sortStage = { createdAt: sortOrderNum };
  } else if (sortByRaw === 'updatedAt') {
    sortStage = { updatedAt: sortOrderNum };
  }

  // Validate status filter
  const baseMatch: Record<string, any> = { isDeleted: { $ne: true } };
  if (rawStatus && rawStatus !== 'all') {
    if (rawStatus === 'pending_queue') {
      baseMatch.status = { $in: ['pending', 'under_review', 'changes_requested'] };
    } else {
      const requestedStatuses = rawStatus
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const invalid = requestedStatuses.filter(
        (s) => !ALL_BUSINESS_STATUSES.includes(s as BusinessStatus)
      );
      if (invalid.length > 0) {
        throw new SuperAdminBusinessError(400, `Invalid status filter: ${invalid.join(', ')}`);
      }
      baseMatch.status =
        requestedStatuses.length === 1 ? requestedStatuses[0] : { $in: requestedStatuses };
    }
  }

  if (rawCategory && rawCategory !== 'all') {
    baseMatch.category = new RegExp(`^${escapeRegex(rawCategory)}$`, 'i');
  }

  if (rawVerification && rawVerification !== 'all') {
    if (rawVerification === 'verified') {
      baseMatch.status = baseMatch.status
        ? { $in: (Array.isArray(baseMatch.status.$in) ? baseMatch.status.$in : [baseMatch.status]).filter((s: string) => s === 'active') }
        : 'active';
    } else if (rawVerification === 'pending_verification') {
      const queue = ['pending', 'under_review'];
      baseMatch.status = baseMatch.status
        ? { $in: (Array.isArray(baseMatch.status.$in) ? baseMatch.status.$in : [baseMatch.status]).filter((s: string) => queue.includes(s)) }
        : { $in: queue };
    } else if (rawVerification === 'action_required') {
      const actionReq = ['changes_requested', 'rejected', 'suspended'];
      baseMatch.status = baseMatch.status
        ? { $in: (Array.isArray(baseMatch.status.$in) ? baseMatch.status.$in : [baseMatch.status]).filter((s: string) => actionReq.includes(s)) }
        : { $in: actionReq };
    } else if (rawVerification === 'unsubmitted') {
      baseMatch.status = baseMatch.status
        ? { $in: (Array.isArray(baseMatch.status.$in) ? baseMatch.status.$in : [baseMatch.status]).filter((s: string) => s === 'draft') }
        : 'draft';
    } else {
      throw new SuperAdminBusinessError(400, `Invalid verificationStatus filter: ${rawVerification}`);
    }
  }

  // Global status summary & available categories across all non-deleted businesses
  const [summaryAgg, categoriesList] = await Promise.all([
    Business.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
        },
      },
    ]),
    Business.distinct('category', { isDeleted: { $ne: true }, category: { $nin: ['', null] } }),
  ]);

  const countsByStatus: Record<string, number> = {
    draft: 0,
    pending: 0,
    under_review: 0,
    changes_requested: 0,
    active: 0,
    rejected: 0,
    suspended: 0,
  };
  let totalAll = 0;
  for (const row of summaryAgg) {
    const key = String(row._id || 'pending');
    const c = Number(row.count || 0);
    countsByStatus[key] = c;
    totalAll += c;
  }

  const pipeline: any[] = [
    { $match: baseMatch },
    {
      $lookup: {
        from: 'users',
        localField: 'owner',
        foreignField: '_id',
        as: 'ownerArr',
      },
    },
    {
      $addFields: {
        ownerDoc: { $arrayElemAt: ['$ownerArr', 0] },
        effectiveSubmittedAt: { $ifNull: ['$submittedAt', '$createdAt'] },
        hasMissingFields: {
          $or: [
            { $eq: [{ $strLenCP: { $trim: { input: { $ifNull: ['$name', ''] } } } }, 0] },
            { $eq: [{ $strLenCP: { $trim: { input: { $ifNull: ['$category', ''] } } } }, 0] },
            { $eq: [{ $strLenCP: { $trim: { input: { $ifNull: ['$phone', ''] } } } }, 0] },
            { $eq: [{ $strLenCP: { $trim: { input: { $ifNull: ['$address', ''] } } } }, 0] },
            { $eq: [{ $strLenCP: { $trim: { input: { $ifNull: ['$city', ''] } } } }, 0] },
            {
              $and: [
                {
                  $eq: [
                    {
                      $strLenCP: {
                        $trim: {
                          input: { $ifNull: ['$registrationDetails.registrationNumber', ''] },
                        },
                      },
                    },
                    0,
                  ],
                },
                {
                  $eq: [
                    {
                      $strLenCP: {
                        $trim: {
                          input: { $ifNull: ['$registrationDetails.licenseType', ''] },
                        },
                      },
                    },
                    0,
                  ],
                },
              ],
            },
            { $eq: [{ $size: { $ifNull: ['$documents', []] } }, 0] },
          ],
        },
      },
    },
  ];

  const postLookupMatch: Record<string, any> = {};
  if (search) {
    const regex = new RegExp(escapeRegex(search), 'i');
    postLookupMatch.$or = [
      { name: regex },
      { category: regex },
      { city: regex },
      { email: regex },
      { phone: regex },
      { 'applicantDetails.fullName': regex },
      { 'applicantDetails.email': regex },
      { 'ownerDoc.name': regex },
      { 'ownerDoc.email': regex },
    ];
  }
  if (incompleteOnly) {
    postLookupMatch.hasMissingFields = true;
  }
  if (Object.keys(postLookupMatch).length > 0) {
    pipeline.push({ $match: postLookupMatch });
  }

  pipeline.push({
    $project: {
      ownerArr: 0,
      'documents.storageData': 0,
      'settlementConfig.linkedAccountId': 0,
    },
  });

  pipeline.push({
    $facet: {
      items: [
        { $sort: sortStage },
        { $skip: (pageNum - 1) * limitNum },
        { $limit: limitNum },
      ],
      totalCount: [{ $count: 'count' }],
    },
  });

  const aggResult = await Business.aggregate(pipeline);
  const facet = aggResult[0] || { items: [], totalCount: [] };
  const rawItems: any[] = facet.items || [];
  const totalFiltered = Number(facet.totalCount?.[0]?.count || 0);

  const pageBusinessIds = rawItems.map((b) => String(b._id));
  const [productAgg, orderAgg] =
    pageBusinessIds.length > 0
      ? await Promise.all([
          Product.aggregate([
            { $match: { business: { $in: pageBusinessIds }, isDeleted: { $ne: true } } },
            { $group: { _id: '$business', count: { $sum: 1 } } },
          ]),
          Order.aggregate([
            { $match: { business: { $in: pageBusinessIds } } },
            { $group: { _id: '$business', count: { $sum: 1 } } },
          ]),
        ])
      : [[], []];

  const productCountMap = new Map<string, number>();
  for (const p of productAgg) productCountMap.set(String(p._id), Number(p.count || 0));

  const orderCountMap = new Map<string, number>();
  for (const o of orderAgg) orderCountMap.set(String(o._id), Number(o.count || 0));

  const businesses = rawItems.map((b) =>
    serializeBusinessApplicationSummary(b, {
      owner: b.ownerDoc || null,
      productCount: productCountMap.get(String(b._id)) || 0,
      orderCount: orderCountMap.get(String(b._id)) || 0,
    })
  );

  return {
    businesses,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total: totalFiltered,
      totalPages: Math.max(1, Math.ceil(totalFiltered / limitNum)),
    },
    summary: {
      total: totalAll,
      pendingQueue:
        countsByStatus.pending + countsByStatus.under_review + countsByStatus.changes_requested,
      pending: countsByStatus.pending,
      underReview: countsByStatus.under_review,
      changesRequested: countsByStatus.changes_requested,
      active: countsByStatus.active,
      rejected: countsByStatus.rejected,
      suspended: countsByStatus.suspended,
      draft: countsByStatus.draft,
    },
    categories: categoriesList.filter(Boolean).sort((a, b) => String(a).localeCompare(String(b))),
  };
}

export async function getSuperAdminBusinessApplicationDetail(businessId: string) {
  const business = await Business.findOne({ _id: businessId, isDeleted: { $ne: true } })
    .select('-documents.storageData -settlementConfig.linkedAccountId')
    .lean();

  if (!business) {
    throw new SuperAdminBusinessError(404, 'Business application not found.', 'NOT_FOUND');
  }

  const [owner, siblingBusinesses, productStats, orderStats, reviewCount, auditLogs] = await Promise.all([
    User.findById(business.owner)
      .select('name email phone role status statusReason statusUpdatedAt lastLoginAt createdAt')
      .lean(),
    Business.find({
      owner: String(business.owner),
      _id: { $ne: String(business._id) },
      isDeleted: { $ne: true },
    })
      .select('name slug category status city createdAt')
      .lean(),
    Product.aggregate([
      { $match: { business: String(business._id), isDeleted: { $ne: true } } },
      {
        $group: {
          _id: null,
          totalProducts: { $sum: 1 },
          availableProducts: {
            $sum: { $cond: [{ $eq: ['$isAvailable', true] }, 1, 0] },
          },
        },
      },
    ]),
    Order.aggregate([
      { $match: { business: String(business._id) } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          completedOrders: {
            $sum: {
              $cond: [{ $in: ['$orderStatus', ['Delivered', 'Completed']] }, 1, 0],
            },
          },
          cancelledOrders: {
            $sum: {
              $cond: [{ $eq: ['$orderStatus', 'Cancelled'] }, 1, 0],
            },
          },
          grossRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$paymentStatus', 'paid'] },
                { $ifNull: ['$totalAmount', 0] },
                0,
              ],
            },
          },
        },
      },
    ]),
    Review.countDocuments({ business: String(business._id) }),
    AuditLog.find({ targetType: 'business', targetId: String(business._id) })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean(),
  ]);

  const summary = serializeBusinessApplicationSummary(business, {
    owner,
    productCount: Number(productStats[0]?.totalProducts || 0),
    orderCount: Number(orderStats[0]?.totalOrders || 0),
  });

  return {
    business: {
      ...summary,
      tagline: String(business.tagline || ''),
      description: String(business.description || ''),
      website: String(business.website || ''),
      logo: String(business.logo || ''),
      coverImage: String(business.coverImage || ''),
      minOrderAmount: Number(business.minOrderAmount || 0),
      commissionRate: business.commissionRate ?? null,
      paymentSettings: business.paymentSettings || {},
      settlementSummary: serializeSafeSettlementSummary(business.settlementConfig),
    },
    owner: owner
      ? {
          _id: String(owner._id),
          name: String(owner.name || ''),
          email: String(owner.email || ''),
          phone: String(owner.phone || ''),
          role: String(owner.role || 'customer'),
          status: String(owner.status || 'active'),
          statusReason: String(owner.statusReason || ''),
          lastLoginAt: owner.lastLoginAt || null,
          createdAt: owner.createdAt,
        }
      : null,
    otherBusinessesByOwner: siblingBusinesses.map((sb: any) => ({
      _id: String(sb._id),
      name: String(sb.name || ''),
      slug: String(sb.slug || ''),
      category: String(sb.category || ''),
      status: String(sb.status || 'pending'),
      city: String(sb.city || ''),
      createdAt: sb.createdAt,
    })),
    metrics: {
      totalProducts: Number(productStats[0]?.totalProducts || 0),
      availableProducts: Number(productStats[0]?.availableProducts || 0),
      totalOrders: Number(orderStats[0]?.totalOrders || 0),
      completedOrders: Number(orderStats[0]?.completedOrders || 0),
      cancelledOrders: Number(orderStats[0]?.cancelledOrders || 0),
      grossRevenue: Number(orderStats[0]?.grossRevenue || 0),
      reviewsCount: Number(reviewCount || 0),
    },
    auditLogs: auditLogs.map((log: any) => ({
      _id: String(log._id),
      action: String(log.action || ''),
      actorRole: String(log.actorRole || ''),
      actorEmail: String(log.actorEmail || ''),
      details: log.details || {},
      createdAt: log.createdAt,
    })),
  };
}

export async function moderateBusinessApplicationStatus(params: {
  businessId: string;
  targetStatus?: BusinessStatus;
  action?: BusinessModerationAction;
  reason?: string;
  remarks?: string;
  auditStyle?: 'superadmin' | 'legacy';
  actor: {
    _id: string;
    email?: string;
    role: string;
  };
}) {
  const businessId = String(params.businessId || '').trim();
  if (!businessId) {
    throw new SuperAdminBusinessError(400, 'Business ID is required.');
  }

  // Resolve target status either from explicit action or direct status parameter
  let nextStatus: BusinessStatus | undefined = params.targetStatus;
  if (params.action) {
    const mapped = ACTION_TO_TARGET_STATUS[params.action];
    if (!mapped) {
      throw new SuperAdminBusinessError(400, `Unsupported moderation action "${params.action}".`);
    }
    nextStatus = mapped;
  }

  if (!nextStatus || !ALL_BUSINESS_STATUSES.includes(nextStatus)) {
    throw new SuperAdminBusinessError(
      400,
      'Invalid business status transition target. Allowed: draft, pending, under_review, changes_requested, active, rejected, suspended.'
    );
  }

  const business = await Business.findOne({ _id: businessId, isDeleted: { $ne: true } })
    .select('-documents.storageData -settlementConfig.linkedAccountId');

  if (!business) {
    throw new SuperAdminBusinessError(404, 'Business application not found.', 'NOT_FOUND');
  }

  // Defense in depth: prevent any merchant/owner self-approval or self-reinstatement even if reached directly
  if (!isPrivilegedRole(params.actor.role)) {
    throw new SuperAdminBusinessError(
      403,
      'Forbidden. Business applications can only be moderated by authorized administrators.',
      'SELF_MODERATION_FORBIDDEN'
    );
  }
  if (
    String(business.owner) === String(params.actor._id) &&
    params.actor.role !== 'superadmin' &&
    params.actor.role !== 'admin'
  ) {
    throw new SuperAdminBusinessError(
      403,
      'Forbidden. Merchants cannot approve or moderate their own business applications.',
      'SELF_MODERATION_FORBIDDEN'
    );
  }

  const currentStatus = (business.status || 'pending') as BusinessStatus;

  // Enforce action vs current state preconditions when caller specifies explicit action
  if (params.action === 'reinstate' && currentStatus !== 'suspended') {
    throw new SuperAdminBusinessError(
      400,
      `Only suspended businesses can be reinstated. Current status is "${currentStatus}".`,
      'INVALID_TRANSITION'
    );
  }
  if (params.action === 'approve' && currentStatus === 'suspended') {
    throw new SuperAdminBusinessError(
      400,
      'Suspended businesses must be reinstated using the reinstatement workflow rather than initial approval.',
      'INVALID_TRANSITION'
    );
  }
  if (params.action === 'reopen' && currentStatus !== 'rejected') {
    throw new SuperAdminBusinessError(
      400,
      `Only rejected applications can be reopened for review. Current status is "${currentStatus}".`,
      'INVALID_TRANSITION'
    );
  }

  if (currentStatus === nextStatus) {
    throw new SuperAdminBusinessError(
      409,
      `Business is already "${currentStatus}". Duplicate transition rejected.`,
      'DUPLICATE_STATUS_TRANSITION'
    );
  }

  const allowedTargets = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowedTargets.includes(nextStatus)) {
    const extraHint =
      currentStatus === 'rejected' && nextStatus === 'active'
        ? ' Rejected applications must be reopened or resubmitted before approval.'
        : '';
    throw new SuperAdminBusinessError(
      400,
      `Invalid status transition from "${currentStatus}" to "${nextStatus}".${extraHint}`,
      'INVALID_TRANSITION'
    );
  }

  const rawReason = String(params.reason ?? '').trim();
  const rawRemarks = String(params.remarks ?? '').trim();
  const effectiveReasonText = rawReason || rawRemarks;
  const isReinstatement = currentStatus === 'suspended' && nextStatus === 'active';

  // Require substantive reason for rejection, suspension, changes requested, and reinstatement
  if (
    ['rejected', 'suspended', 'changes_requested'].includes(nextStatus) ||
    isReinstatement
  ) {
    if (effectiveReasonText.length < 3) {
      const actionLabel = isReinstatement ? 'reinstating a suspended business' : `setting status to "${nextStatus}"`;
      throw new SuperAdminBusinessError(
        400,
        `A clear reason (at least 3 characters) is required when ${actionLabel}.`,
        'REASON_REQUIRED'
      );
    }
  }

  const now = new Date();
  const actorLabel = params.actor.email || String(params.actor._id);
  const storedReason =
    ['rejected', 'suspended', 'changes_requested'].includes(nextStatus) || isReinstatement
      ? effectiveReasonText
      : nextStatus === 'active'
        ? rawRemarks || ''
        : rawReason || rawRemarks || '';

  const auditNote =
    storedReason ||
    (nextStatus === 'active'
      ? 'Application approved and storefront activated'
      : nextStatus === 'under_review'
        ? 'Application moved under review'
        : nextStatus === 'pending' && currentStatus === 'rejected'
          ? 'Rejected application reopened to pending review'
          : `Status changed to ${nextStatus}`);

  // Atomic conditional update ensures concurrent requests cannot double-approve or bypass checks
  const updatedBusiness = await Business.findOneAndUpdate(
    {
      _id: businessId,
      status: currentStatus,
      isDeleted: { $ne: true },
    },
    {
      $set: {
        status: nextStatus,
        statusReason: storedReason,
        reviewedAt: now,
        reviewedBy: String(params.actor._id),
      },
      $push: {
        statusAudit: {
          status: nextStatus,
          reason: auditNote,
          changedBy: actorLabel,
          changedAt: now,
        },
      },
    },
    {
      returnDocument: 'after',
      projection: {
        'documents.storageData': 0,
        'settlementConfig.linkedAccountId': 0,
      },
    }
  );

  if (!updatedBusiness) {
    throw new SuperAdminBusinessError(
      409,
      'Business status changed concurrently by another operation. Please refresh and retry.',
      'CONCURRENT_STATUS_CONFLICT'
    );
  }

  // Promote customer applicant to 'owner' only upon activation; never alter admin/superadmin/owner roles
  // and never suspend/disable User.status when moderating a business storefront.
  const ownerUser = await User.findById(updatedBusiness.owner);
  if (nextStatus === 'active' && ownerUser && ownerUser.role === 'customer') {
    ownerUser.role = 'owner';
    await ownerUser.save();
  }

  // Create in-app notification for the business owner
  let notificationTitle = `Business Status Updated (${nextStatus})`;
  let notificationMessage = `Your business "${updatedBusiness.name}" status changed to ${nextStatus}.`;
  let emailAction: BusinessStatusEmailAction | null = null;

  if (nextStatus === 'active' && isReinstatement) {
    notificationTitle = 'Storefront Reinstated';
    notificationMessage = `Your business "${updatedBusiness.name}" has been reinstated and is now active on LocalHub. Reason: ${effectiveReasonText}`;
    emailAction = 'reinstated';
  } else if (nextStatus === 'active') {
    notificationTitle = 'Merchant Application Approved!';
    notificationMessage = `Congratulations! Your business "${updatedBusiness.name}" is now active on LocalHub.${storedReason ? ` Remarks: ${storedReason}` : ''}`;
    emailAction = 'approved';
  } else if (nextStatus === 'rejected') {
    notificationTitle = 'Merchant Application Rejected';
    notificationMessage = `Your application for "${updatedBusiness.name}" was rejected. Reason: ${effectiveReasonText}. You can update your application and resubmit it for review.`;
    emailAction = 'rejected';
  } else if (nextStatus === 'suspended') {
    notificationTitle = 'Storefront Suspended';
    notificationMessage = `Your business "${updatedBusiness.name}" has been suspended. Reason: ${effectiveReasonText}`;
    emailAction = 'suspended';
  } else if (nextStatus === 'changes_requested') {
    notificationTitle = 'Action Required: Changes Requested';
    notificationMessage = `Changes were requested for "${updatedBusiness.name}": ${effectiveReasonText}`;
    emailAction = 'changes_requested';
  } else if (nextStatus === 'under_review') {
    notificationTitle = 'Application Under Review';
    notificationMessage = `Your application for "${updatedBusiness.name}" is currently under review.`;
    emailAction = 'under_review';
  } else if (nextStatus === 'pending' && currentStatus === 'rejected') {
    notificationTitle = 'Application Reopened for Review';
    notificationMessage = `Your rejected application for "${updatedBusiness.name}" has been reopened for review.${storedReason ? ` Note: ${storedReason}` : ''}`;
  }

  await Notification.create({
    user: String(updatedBusiness.owner),
    title: notificationTitle,
    message: notificationMessage,
    type: 'business_status',
    relatedId: String(updatedBusiness._id),
  });

  // Send email notification cleanly without claiming delivery if provider is unconfigured
  const recipientEmail =
    String(ownerUser?.email || '').trim() ||
    String(updatedBusiness.applicantDetails?.email || '').trim() ||
    String(updatedBusiness.email || '').trim();

  let emailResult: EmailDeliveryResult | null = null;
  if (emailAction && recipientEmail) {
    try {
      const emailContent = buildBusinessStatusEmailContent({
        recipientName: String(ownerUser?.name || updatedBusiness.applicantDetails?.fullName || 'Merchant'),
        businessName: String(updatedBusiness.name || ''),
        action: emailAction,
        reason: ['rejected', 'suspended', 'changes_requested'].includes(nextStatus) || isReinstatement
          ? effectiveReasonText
          : undefined,
        remarks: nextStatus === 'active' && !isReinstatement ? storedReason : undefined,
      });
      emailResult = await sendEmail({
        to: recipientEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
      });
    } catch (err: any) {
      emailResult = {
        sent: false,
        configured: false,
        error: err?.message || 'Email notification failed unexpectedly.',
      };
    }
  }

  const auditAction =
    params.auditStyle === 'legacy'
      ? `business.status.${nextStatus}`
      : isReinstatement
        ? 'superadmin_business_reinstated'
        : nextStatus === 'active'
          ? 'superadmin_business_approved'
          : nextStatus === 'rejected'
            ? 'superadmin_business_rejected'
            : nextStatus === 'suspended'
              ? 'superadmin_business_suspended'
              : `superadmin_business_status_${nextStatus}`;

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: auditAction,
    targetType: 'business',
    targetId: String(updatedBusiness._id),
    details: {
      businessName: String(updatedBusiness.name || ''),
      ownerId: String(updatedBusiness.owner || ''),
      previousStatus: currentStatus,
      newStatus: nextStatus,
      isReinstatement,
      reason: storedReason,
      remarks: rawRemarks,
      emailAttempted: Boolean(emailAction && recipientEmail),
      emailSent: Boolean(emailResult?.sent),
      emailConfigured: Boolean(emailResult?.configured),
    },
  });

  return {
    business: serializeBusinessApplicationSummary(updatedBusiness.toObject ? updatedBusiness.toObject() : updatedBusiness, {
      owner: ownerUser || null,
    }),
    rawBusiness: updatedBusiness,
    transition: {
      previousStatus: currentStatus,
      newStatus: nextStatus,
      isReinstatement,
    },
    notification: {
      inAppCreated: true,
      emailAttempted: Boolean(emailAction && recipientEmail),
      emailSent: Boolean(emailResult?.sent),
      emailConfigured: Boolean(emailResult?.configured),
      emailProvider: emailResult?.provider || null,
      emailError: emailResult?.error || null,
    },
  };
}
