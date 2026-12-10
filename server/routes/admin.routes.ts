import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import { User, Business, Product, Order, Review, AuditLog, PlatformSetting, RefreshToken } from '../db/db.js';
import { getMonitoringSummarySnapshot, getReadinessReport } from '../services/monitoring.service.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { isPrivilegedRole, isSuperAdminRole } from '../middleware/rbac.js';
import {
  MODERATION_CATEGORIES,
  recalculateReviewTargetRating,
} from '../services/review.service.js';
import {
  createAdminSettlementBatch,
  EarningsError,
  exportAdminSettlementsCsv,
  getAdminCommissionConfigOverview,
  getAdminCommissionDashboard,
  getAdminMerchantPayableBalances,
  getAdminSettlementConfigOverview,
  getAdminSettlementDetail,
  getAdminSettlementsDashboard,
  initiateAdminSettlementPayout,
  reconcileAdminSettlement,
  retryAdminFailedSettlement,
  reviewAdminSettlement,
  sanitizeSettlementConfigForViewer,
  simulateMockSettlementOutcome,
  syncAdminSettlementPayoutStatus,
  updateAdminCategoryCommission,
  updateAdminCommissionConfig,
  updateAdminSettlementConfig,
  updateAdminSettlementStatus,
} from '../services/earnings.service.js';
import crypto from 'node:crypto';
import {
  getActivePaymentProviderAdapter,
  resolveConfiguredPaymentProviderMode,
  resolveWebhookSecretEnv,
} from '../services/paymentProvider/registry.js';
import {
  handleOnlinePaymentWebhook,
  PaymentError,
  reconcileOrderPaymentStatus,
  resolveOrderPaymentDiscrepancy,
} from '../services/payment.service.js';
import {
  CancellationRefundError,
  getAdminRefundsList,
  processVerifiedRefundRequest,
  reviewCancellationRequest,
  reviewRefundRequest,
  syncAdminRefundStatusFromProvider,
} from '../services/cancellationRefund.service.js';
import { MockPaymentProviderAdapter } from '../services/paymentProvider/adapters/mock.adapter.js';
import { serializeRefundForCaller } from '../services/paymentProvider/helpers.js';
import { sanitizeOrderForCaller } from '../services/pickupOtp.service.js';
import {
  DocumentServiceError,
  generateAndRecordPdfForDocument,
  getAdminDocumentConfig,
  retryAdminDocumentGeneration,
  searchAdminFinancialDocuments,
  updateAdminDocumentConfig,
} from '../services/document.service.js';
import {
  getLegacyAdminAnalyticsSummary,
  getSuperAdminDashboardActivity,
  getSuperAdminDashboardOverview,
  getSuperAdminDashboardTrends,
  SuperAdminAnalyticsError,
} from '../services/superAdminAnalytics.service.js';
import {
  createOrUpdateSuperAdminLoyaltyReward,
  getAdminCustomerLoyaltyDetail,
  listAdminLoyaltyRewards,
  LoyaltyError,
  searchAdminLoyaltyCustomers,
  superAdminAdjustCustomerLoyaltyPoints,
  updateSuperAdminLoyaltyConfig,
} from '../services/loyalty.service.js';
import {
  getAdminLoyaltyReferralDashboard,
  listAdminReferrals,
  reviewAdminReferralRecord,
  updateSuperAdminReferralConfig,
} from '../services/referral.service.js';
import {
  assertSafeAccountPrivilegeOrStatusChange,
  getSuperAdminMerchantDetail,
  getSuperAdminUserDetail,
  listSuperAdminMerchants,
  listSuperAdminUsers,
  normalizeManagedAccountStatus,
  revokeUserSessionsAndTokens,
  sanitizeUserAccount,
  SuperAdminManagementError,
  updateSuperAdminAccountStatus,
  updateSuperAdminUserDetails,
} from '../services/superAdminManagement.service.js';
import {
  BusinessModerationAction,
  getSuperAdminBusinessApplicationDetail,
  listSuperAdminBusinessApplications,
  moderateBusinessApplicationStatus,
  SuperAdminBusinessError,
} from '../services/superAdminBusinessModeration.service.js';
import {
  createSuperAdminCategory,
  deleteOrArchiveSuperAdminProduct,
  deleteSuperAdminCategory,
  getSuperAdminCategoryDetail,
  getSuperAdminProductDetail,
  listSuperAdminCategories,
  listSuperAdminProducts,
  moderateSuperAdminProduct,
  SuperAdminCatalogError,
  SuperAdminProductModerationAction,
  toggleSuperAdminCategoryStatus,
  updateSuperAdminCategory,
  updateSuperAdminProduct,
} from '../services/superAdminCatalog.service.js';
import {
  SuperAdminOrderError,
  addSuperAdminOrderNote,
  cancelSuperAdminOrder,
  escalateOrResolveSuperAdminOrder,
  getSuperAdminOrderDetail,
  listSuperAdminOrders,
} from '../services/superAdminOrders.service.js';
import {
  SuperAdminPaymentError,
  getSuperAdminPaymentDetail,
  listCodAndPayAtStoreReconciliation,
  listSuperAdminPayments,
  listSuperAdminWebhookEvents,
} from '../services/superAdminPayments.service.js';
import {
  getSuperAdminReviewDetail,
  listSuperAdminReviews,
  moderateSuperAdminReview,
  SuperAdminReviewError,
} from '../services/superAdminReviews.service.js';
import {
  addDisputeFinding,
  addDisputeInternalNote,
  addDisputeParticipantMessage,
  assignDisputeAdmin,
  DisputeError,
  getDisputeAttachmentAuthorized,
  getDisputeDetailAuthorized,
  initiateDisputeRefund,
  listSuperAdminDisputes,
  transitionDisputeStatus,
} from '../services/disputes.service.js';
import {
  getAuditedConversationForSuperAdmin,
  OrderMessagingError,
} from '../services/orderMessaging.service.js';
import {
  assignSupportTicketAdmin,
  getSupportTicketAttachmentAuthorized,
  getSupportTicketDetailAuthorized,
  listSuperAdminSupportTickets,
  listSupportTicketMessagesAuthorized,
  reopenSupportTicketByAdmin,
  replyToSupportTicket,
  SupportTicketError,
  updateSuperAdminSupportTicketStatus,
  updateSupportTicketPriority,
} from '../services/supportTickets.service.js';
import {
  getReturnAttachmentAuthorized,
  getReturnRequestDetailAuthorized,
  listSuperAdminReturnRequests,
  ReturnDisputeError,
  superAdminInterveneReturnRequest,
} from '../services/returnsDisputes.service.js';
import {
  CampaignError,
  createOrUpdateSuperAdminCoupon,
  createSuperAdminCampaign,
  dispatchPromotionalCampaignAlerts,
  getSuperAdminCampaignDetail,
  getSuperAdminCouponRedemptionsAnonymized,
  listSuperAdminCampaigns,
  listSuperAdminCoupons,
  suspendOrToggleSuperAdminCoupon,
  updateSuperAdminCampaign,
  updateSuperAdminCampaignStatus,
} from '../services/campaign.service.js';
import { Campaign } from '../db/db.js';
import { generateUniqueCouponCode } from '../services/offer.service.js';
import {
  createSuperAdminDeliveryZone,
  deleteSuperAdminDeliveryZone,
  getPlatformDeliverySettingsOverview,
  listSuperAdminDeliveryZones,
  listSuperAdminMerchantDeliveryConfigs,
  SuperAdminDeliveryError,
  toggleSuperAdminDeliveryZone,
  updateGlobalDeliverySettings,
  updateSuperAdminDeliveryZone,
  updateSuperAdminMerchantDeliveryConfig,
} from '../services/superAdminDelivery.service.js';
import {
  AuditLogServiceError,
  createSafeAuditLog,
  exportAuditLogsCsv,
  getSuperAdminAuditLogDetail,
  listSuperAdminAuditLogs,
} from '../services/auditLog.service.js';
import {
  exportSuperAdminReportCsv,
  getFinancialReport,
  getMerchantPerformanceReport,
  getProductsAndInventoryReport,
  getSalesAndOrdersReport,
  getSuperAdminReportsOverview,
  SuperAdminReportError,
} from '../services/superAdminReports.service.js';
import {
  getSuperAdminPlatformSettingsOverview,
  invalidatePlatformSettingsCache,
  PlatformSettingsSection,
  PlatformSettingsServiceError,
  resetSuperAdminPlatformSettingsSection,
  sendTestPlatformEmail,
  updateSuperAdminPlatformSettingsSection,
} from '../services/superAdminPlatformSettings.service.js';
import { AuditTargetType } from '../models/AuditLog.js';
import { sanitizeAuditPayload } from '../utils/auditContext.js';
import { DeliveryZoneError } from '../services/deliveryZone.service.js';
import { processImageUpload, validateImageAssetInput } from './upload.routes.js';
import { UploadSecurityError } from '../services/secureUpload.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  adminAccountStatusBodySchema,
  adminBusinessReviewStateBodySchema,
  idParamSchema,
} from '../validation/schemas.js';

const router = Router();
const adminSensitiveLimiter = createRateLimiter(RATE_LIMIT_POLICIES.adminSensitive);

async function recordAuditLog(
  req: AuthRequest,
  action: string,
  targetType: AuditTargetType,
  targetId: string,
  details: Record<string, any> = {},
  idempotencyKey?: string
) {
  await createSafeAuditLog({
    actor: String(req.user?._id || 'system'),
    actorRole: String(req.user?.role || 'unknown'),
    actorEmail: String(req.user?.email || ''),
    action,
    targetType,
    targetId: String(targetId || ''),
    details,
    correlationId: String((req as any).correlationId || ''),
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

// Middleware: all admin routes require role 'admin' + per-admin rate limiting on mutating operations
router.use(authenticateToken, requireRole('admin'));
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return adminSensitiveLimiter(req as AuthRequest, res, next);
});

// -------------------------------------------------------------
// 1. Platform Analytics & SuperAdmin Dashboard Overview
// -------------------------------------------------------------
router.get('/analytics', async (req: AuthRequest, res: Response) => {
  try {
    const data = await getLegacyAdminAnalyticsSummary({
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      timezone: req.query.timezone,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminAnalyticsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

function requireSuperAdminOnly(req: AuthRequest, res: Response): boolean {
  if (!req.user || !isSuperAdminRole(req.user.role)) {
    res.status(403).json({
      success: false,
      message: 'Forbidden. SuperAdmin authorization is required for this dashboard endpoint.',
    });
    return false;
  }
  return true;
}

function handleSuperAdminBusinessError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SuperAdminBusinessError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || fallbackMessage,
  });
}

function handleSuperAdminCatalogError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SuperAdminCatalogError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || fallbackMessage,
  });
}

function handleSuperAdminOrderError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SuperAdminOrderError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || fallbackMessage,
  });
}

function handleSuperAdminPaymentError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SuperAdminPaymentError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }
  if (error instanceof PaymentError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { data: error.details } : {}),
    });
  }
  if (error instanceof EarningsError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || fallbackMessage,
  });
}

router.get('/superadmin/overview', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminDashboardOverview({
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      timezone: req.query.timezone,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminAnalyticsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load SuperAdmin overview.' });
  }
});

router.get('/superadmin/trends', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminDashboardTrends({
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      granularity: req.query.granularity,
      timezone: req.query.timezone,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminAnalyticsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load SuperAdmin trends.' });
  }
});

router.get('/superadmin/activity', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminDashboardActivity({
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      timezone: req.query.timezone,
      section: req.query.section,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminAnalyticsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load SuperAdmin activity.' });
  }
});

// SuperAdmin User Management (Paginated, Searchable, Filterable, Sortable)
router.get('/superadmin/users', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminUsers({
      q: req.query.q,
      role: req.query.role,
      status: req.query.status,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load user accounts.' });
  }
});

router.get('/superadmin/users/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminUserDetail({
      userId: req.params.id,
      ordersPage: req.query.ordersPage,
      ordersLimit: req.query.ordersLimit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load user details.' });
  }
});

router.put('/superadmin/users/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await updateSuperAdminUserDetails({
      targetUserId: req.params.id,
      actor: {
        _id: String(req.user!._id),
        role: String(req.user!.role),
        email: String(req.user!.email || ''),
      },
      body: req.body || {},
    });
    return res.json({
      success: true,
      message: 'User account updated successfully.',
      data,
    });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to update user account.' });
  }
});

router.patch(
  '/superadmin/users/:id/status',
  validateRequest({ params: idParamSchema, body: adminAccountStatusBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await updateSuperAdminAccountStatus({
      targetUserId: req.params.id,
      actor: {
        _id: String(req.user!._id),
        role: String(req.user!.role),
        email: String(req.user!.email || ''),
      },
      status: req.body?.status,
      reason: req.body?.reason,
    });
    return res.json({
      success: true,
      message: `User account status updated to ${data.newStatus}.`,
      data,
    });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to update user status.' });
  }
});

// SuperAdmin Merchant Management (Merchants + Business Verification, Product & Order Metrics)
router.get('/superadmin/merchants', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminMerchants({
      q: req.query.q,
      accountStatus: req.query.accountStatus,
      approvalStatus: req.query.approvalStatus,
      verificationStatus: req.query.verificationStatus,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load merchant accounts.' });
  }
});

router.get('/superadmin/merchants/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminMerchantDetail({
      merchantId: req.params.id,
      productsPage: req.query.productsPage,
      productsLimit: req.query.productsLimit,
      ordersPage: req.query.ordersPage,
      ordersLimit: req.query.ordersLimit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load merchant details.' });
  }
});

router.patch(
  '/superadmin/merchants/:id/status',
  validateRequest({ params: idParamSchema, body: adminAccountStatusBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await updateSuperAdminAccountStatus({
      targetUserId: req.params.id,
      actor: {
        _id: String(req.user!._id),
        role: String(req.user!.role),
        email: String(req.user!.email || ''),
      },
      status: req.body?.status,
      reason: req.body?.reason,
      requireMerchantRole: true,
    });
    return res.json({
      success: true,
      message: `Merchant account status updated to ${data.newStatus}.`,
      data,
    });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to update merchant status.' });
  }
});

// -------------------------------------------------------------
// 1c. SuperAdmin Business Applications, Approval & Suspension
// -------------------------------------------------------------
router.get('/superadmin/businesses', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminBusinessApplications({
      search: req.query.q ?? req.query.search,
      status: req.query.status,
      category: req.query.category,
      verificationStatus: req.query.verificationStatus,
      incompleteOnly: req.query.incompleteOnly,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to load business applications.');
  }
});

router.get('/superadmin/businesses/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminBusinessApplicationDetail(req.params.id);
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to load business application details.');
  }
});

router.post('/superadmin/businesses/:id/approve', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const result = await moderateBusinessApplicationStatus({
      businessId: req.params.id,
      action: 'approve',
      remarks: req.body?.remarks ?? req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Business "${result.business.name}" approved and activated.`,
      data: {
        business: result.business,
        transition: result.transition,
        notification: result.notification,
      },
    });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to approve business application.');
  }
});

router.post('/superadmin/businesses/:id/reject', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const result = await moderateBusinessApplicationStatus({
      businessId: req.params.id,
      action: 'reject',
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Business "${result.business.name}" application rejected.`,
      data: {
        business: result.business,
        transition: result.transition,
        notification: result.notification,
      },
    });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to reject business application.');
  }
});

router.post('/superadmin/businesses/:id/suspend', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const result = await moderateBusinessApplicationStatus({
      businessId: req.params.id,
      action: 'suspend',
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Business "${result.business.name}" suspended.`,
      data: {
        business: result.business,
        transition: result.transition,
        notification: result.notification,
      },
    });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to suspend business.');
  }
});

router.post('/superadmin/businesses/:id/reinstate', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const result = await moderateBusinessApplicationStatus({
      businessId: req.params.id,
      action: 'reinstate',
      reason: req.body?.reason ?? req.body?.remarks,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Business "${result.business.name}" reinstated and reactivated.`,
      data: {
        business: result.business,
        transition: result.transition,
        notification: result.notification,
      },
    });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to reinstate business.');
  }
});

router.post(
  '/superadmin/businesses/:id/review-state',
  validateRequest({ params: idParamSchema, body: adminBusinessReviewStateBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const action = String(req.body?.action || '').trim() as BusinessModerationAction;
    if (!['mark_under_review', 'request_changes', 'reopen'].includes(action)) {
      return res.status(400).json({
        success: false,
        message: 'Allowed review-state actions: mark_under_review, request_changes, reopen.',
      });
    }
    const result = await moderateBusinessApplicationStatus({
      businessId: req.params.id,
      action,
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Business "${result.business.name}" moved to ${result.transition.newStatus}.`,
      data: {
        business: result.business,
        transition: result.transition,
        notification: result.notification,
      },
    });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to update business review state.');
  }
});

// -------------------------------------------------------------
// 1d. SuperAdmin Products & Moderation Management
// -------------------------------------------------------------
router.get('/superadmin/products', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminProducts({
      q: req.query.q,
      category: req.query.category,
      merchantId: req.query.merchantId,
      businessId: req.query.businessId,
      stockStatus: req.query.stockStatus,
      status: req.query.status,
      includeArchived: req.query.includeArchived,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to load marketplace products.');
  }
});

router.get('/superadmin/products/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminProductDetail(req.params.id);
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to load product details.');
  }
});

router.patch('/superadmin/products/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await updateSuperAdminProduct({
      productId: req.params.id,
      payload: req.body || {},
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Product "${data.name}" updated successfully.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to update product.');
  }
});

router.post('/superadmin/products/:id/moderate', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const action = String(req.body?.action || '').trim() as SuperAdminProductModerationAction;
    if (!['hide', 'restore', 'approve_review', 'flag_review', 'activate', 'deactivate'].includes(action)) {
      return res.status(400).json({
        success: false,
        message: 'Allowed moderation actions: hide, restore, approve_review, flag_review, activate, deactivate.',
      });
    }
    const data = await moderateSuperAdminProduct({
      productId: req.params.id,
      action,
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Product "${data.name}" moderation status updated (${action}).`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to moderate product.');
  }
});

router.delete('/superadmin/products/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const mode = req.query.mode === 'permanent' || req.body?.mode === 'permanent' ? 'permanent' : 'archive';
    const data = await deleteOrArchiveSuperAdminProduct({
      productId: req.params.id,
      mode,
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: data.deleted
        ? 'Product permanently deleted.'
        : `Product safely archived (${data.preservedOrdersCount} historical order(s) preserved).`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to remove or archive product.');
  }
});

// -------------------------------------------------------------
// 1e. SuperAdmin Category Management & Safe Image Upload
// -------------------------------------------------------------
router.post('/superadmin/categories/upload-image', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const validatedImage = validateImageAssetInput(req.body?.image, { category: 'category' });
    if (!validatedImage.valid) {
      return res.status(400).json({ success: false, message: validatedImage.message });
    }
    const result = await processImageUpload(validatedImage.url, 'localhub_categories', {
      category: 'category',
      ownerId: String(req.user!._id),
      ownerRole: String(req.user!.role),
      trackAsset: true,
    });
    return res.json({
      success: true,
      data: {
        url: result.url,
        provider: result.provider,
        publicId: result.publicId,
        optimized: result.optimized,
      },
      message: result.message,
    });
  } catch (error: any) {
    if (error instanceof UploadSecurityError) {
      return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Category image upload failed.' });
  }
});

router.get('/superadmin/categories', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminCategories({
      q: req.query.q,
      status: req.query.status,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to load categories.');
  }
});

router.get('/superadmin/categories/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminCategoryDetail(req.params.id, {
      productsPage: req.query.productsPage,
      productsLimit: req.query.productsLimit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to load category details.');
  }
});

router.post('/superadmin/categories', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await createSuperAdminCategory({
      name: req.body?.name,
      description: req.body?.description,
      icon: req.body?.icon,
      image: req.body?.image,
      isActive: req.body?.isActive,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.status(201).json({
      success: true,
      message: `Category "${data.name}" created successfully.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to create category.');
  }
});

router.patch('/superadmin/categories/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await updateSuperAdminCategory({
      categoryId: req.params.id,
      name: req.body?.name,
      description: req.body?.description,
      icon: req.body?.icon,
      image: req.body?.image,
      isActive: req.body?.isActive,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Category "${data.name}" updated successfully.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to update category.');
  }
});

router.post('/superadmin/categories/:id/toggle', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await toggleSuperAdminCategoryStatus({
      categoryId: req.params.id,
      isActive: req.body?.isActive,
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: `Category "${data.category.name}" is now ${data.category.isActive ? 'active' : 'inactive'} (${data.affectedProductsCount} non-deleted product(s) affected).`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to update category status.');
  }
});

router.delete('/superadmin/categories/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await deleteSuperAdminCategory({
      categoryId: req.params.id,
      reassignToCategoryId: req.body?.reassignToCategoryId ?? req.query.reassignToCategoryId,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: data.reassignedTo
        ? `Category "${data.deletedCategoryName}" deleted after safely reassigning ${data.reassignedProductsCount} product(s) and ${data.reassignedBusinessesCount} store(s) to "${data.reassignedTo.name}".`
        : `Category "${data.deletedCategoryName}" deleted cleanly.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCatalogError(res, error, 'Failed to delete category.');
  }
});

// -------------------------------------------------------------
// 1f. SuperAdmin Orders Management & Moderation
// -------------------------------------------------------------

const SUPERADMIN_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const SUPERADMIN_PROTECTED_ORDER_FIELDS = [
  'paymentStatus',
  'orderStatus',
  'totalAmount',
  'subtotal',
  'discount',
  'deliveryFee',
  'taxAmount',
  'customer',
  'business',
  'items',
  'commission',
  'offlinePayment',
  'paymentGateway',
  'refunds',
];

const SUPERADMIN_ALLOWED_STATUS_TRANSITIONS: Record<string, string[]> = {
  Pending: ['Accepted'],
  Accepted: ['Preparing'],
  Preparing: ['Ready'],
  Ready: ['Out for Delivery', 'Completed'],
  'Out for Delivery': ['Completed'],
  Completed: [],
  Cancelled: [],
  Rejected: [],
};

router.get('/superadmin/orders', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminOrders({
      q: req.query.q,
      orderStatus: req.query.orderStatus,
      paymentStatus: req.query.paymentStatus,
      paymentMethod: req.query.paymentMethod,
      fulfilmentMethod: req.query.fulfilmentMethod,
      deliveryType: req.query.deliveryType,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      minAmount: req.query.minAmount,
      maxAmount: req.query.maxAmount,
      businessId: req.query.businessId,
      merchantId: req.query.merchantId,
      escalatedOnly: req.query.escalatedOnly,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminOrderError(res, error, 'Failed to load marketplace orders.');
  }
});

router.get('/superadmin/orders/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminOrderDetail(req.params.id);
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminOrderError(res, error, 'Failed to load order details.');
  }
});

router.post('/superadmin/orders/:id/notes', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await addSuperAdminOrderNote({
      orderId: req.params.id,
      note: req.body?.note,
      actor: {
        _id: String(req.user!._id),
        name: String(req.user!.name || req.user!.email || 'SuperAdmin'),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: 'Internal admin note added.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminOrderError(res, error, 'Failed to add internal admin note.');
  }
});

router.post('/superadmin/orders/:id/escalation', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const action = String(req.body?.action || '').trim().toLowerCase();
    const data = await escalateOrResolveSuperAdminOrder({
      orderId: req.params.id,
      action,
      priority: req.body?.priority,
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message:
        action === 'resolve'
          ? 'Order investigation marked as resolved.'
          : 'Order flagged for platform investigation.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminOrderError(res, error, 'Failed to update order investigation state.');
  }
});

router.post('/superadmin/orders/:id/cancel', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await cancelSuperAdminOrder({
      orderId: req.params.id,
      reason: req.body?.reason,
      actor: {
        _id: String(req.user!._id),
        name: String(req.user!.name || req.user!.email || 'SuperAdmin'),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });
    return res.json({
      success: true,
      message: data.refundRequestCreated
        ? 'Order cancelled and automatic refund request queued.'
        : 'Order cancelled cleanly.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminOrderError(res, error, 'Failed to cancel order.');
  }
});

router.post('/superadmin/orders/:id/cancellation-request/review', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const orderId = String(req.params.id || '').trim();
    if (!SUPERADMIN_ORDER_ID_RE.test(orderId)) {
      return res.status(400).json({ success: false, code: 'INVALID_ORDER_ID', message: 'Invalid order ID.' });
    }
    const { order, idempotentReplay } = await reviewCancellationRequest({
      orderId,
      actorId: String(req.user!._id),
      actorName: String(req.user!.name || req.user!.email || 'SuperAdmin'),
      actorRole: String(req.user!.role),
      action: req.body?.action ?? req.body?.status,
      reason: req.body?.reason,
    });
    const detail = await getSuperAdminOrderDetail(orderId);
    const decisionLabel = order.cancellationRequest?.status === 'Approved' ? 'approved' : 'rejected';
    return res.json({
      success: true,
      idempotentReplay,
      message: `Cancellation request ${decisionLabel}.`,
      data: detail,
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return handleSuperAdminOrderError(res, error, 'Failed to review cancellation request.');
  }
});

router.post('/superadmin/orders/:id/refunds/:refundId/review', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const orderId = String(req.params.id || '').trim();
    if (!SUPERADMIN_ORDER_ID_RE.test(orderId)) {
      return res.status(400).json({ success: false, code: 'INVALID_ORDER_ID', message: 'Invalid order ID.' });
    }
    const { refund, idempotentReplay } = await reviewRefundRequest({
      refundId: req.params.refundId,
      orderId,
      actorId: String(req.user!._id),
      actorRole: String(req.user!.role),
      action: req.body?.action ?? req.body?.status,
      reason: req.body?.reason,
      approvedAmount: req.body?.approvedAmount,
      requireAdminOnly: true,
    });
    const detail = await getSuperAdminOrderDetail(orderId);
    return res.json({
      success: true,
      idempotentReplay,
      message: 'Refund request reviewed successfully.',
      refund: serializeRefundForCaller(refund, 'admin'),
      data: detail,
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return handleSuperAdminOrderError(res, error, 'Failed to review refund request.');
  }
});

router.patch('/superadmin/orders/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const orderId = String(req.params.id || '').trim();
    if (!SUPERADMIN_ORDER_ID_RE.test(orderId)) {
      return res.status(400).json({ success: false, code: 'INVALID_ORDER_ID', message: 'Invalid order ID.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const forbiddenFields = SUPERADMIN_PROTECTED_ORDER_FIELDS.filter((field) =>
      Object.prototype.hasOwnProperty.call(body, field)
    );
    if (forbiddenFields.length > 0) {
      return res.status(403).json({
        success: false,
        code: 'PROTECTED_ORDER_MUTATION',
        message: `Direct mutation of protected order fields (${forbiddenFields.join(', ')}) is prohibited. Use controlled workflow endpoints instead.`,
      });
    }
    const exists = await Order.exists({ _id: orderId });
    if (!exists) {
      return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Order not found.' });
    }
    return res.status(400).json({
      success: false,
      code: 'UNSUPPORTED_DIRECT_PATCH',
      message: 'Use dedicated SuperAdmin endpoints (/notes, /escalation, /cancel, /cancellation-request/review, /refunds/:refundId/review).',
    });
  } catch (error: any) {
    return handleSuperAdminOrderError(res, error, 'Failed to process order update.');
  }
});

router.put('/superadmin/orders/:id/status', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const orderId = String(req.params.id || '').trim();
    if (!SUPERADMIN_ORDER_ID_RE.test(orderId)) {
      return res.status(400).json({ success: false, code: 'INVALID_ORDER_ID', message: 'Invalid order ID.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const protectedOverride = ['paymentStatus', 'totalAmount', 'subtotal', 'discount', 'deliveryFee', 'customer', 'business', 'items'].filter(
      (field) => Object.prototype.hasOwnProperty.call(body, field)
    );
    if (protectedOverride.length > 0) {
      return res.status(403).json({
        success: false,
        code: 'PROTECTED_ORDER_MUTATION',
        message: `Cannot override protected order fields (${protectedOverride.join(', ')}) via status update.`,
      });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Order not found.' });
    }

    const targetStatus = String(body.orderStatus ?? body.status ?? '').trim();
    const validStatuses = ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed', 'Cancelled', 'Rejected'];
    if (!validStatuses.includes(targetStatus)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_ORDER_STATUS',
        message: 'Invalid target order status.',
      });
    }

    if (order.orderStatus === targetStatus) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_STATUS_TRANSITION',
        message: `Order is already in "${order.orderStatus}" status.`,
      });
    }

    if (targetStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        code: 'USE_CANCEL_WORKFLOW',
        message: 'Use POST /api/admin/superadmin/orders/:id/cancel with a mandatory reason to cancel an order.',
      });
    }

    const allowedNext =
      order.orderStatus === 'Ready'
        ? order.deliveryType === 'delivery'
          ? ['Out for Delivery']
          : ['Completed']
        : SUPERADMIN_ALLOWED_STATUS_TRANSITIONS[order.orderStatus] || [];

    if (!allowedNext.includes(targetStatus)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_ORDER_TRANSITION',
        message: `Cannot transition order from "${order.orderStatus}" to "${targetStatus}".`,
      });
    }

    if (targetStatus === 'Completed') {
      const hasPickupEvidence =
        Boolean(order.pickupOtp?.verifiedAt) ||
        Boolean(order.pickupOtp?.usedAt) ||
        Boolean(order.pickedUpAt) ||
        Boolean(order.pickupHandover?.completedAt);
      const hasDeliveryEvidence =
        Boolean(order.deliveredAt) ||
        Boolean(order.deliveryHandover?.completedAt) ||
        Boolean(order.thirdPartyDelivery?.deliveredAt) ||
        order.thirdPartyDelivery?.status === 'delivered';
      const hasVerifiedEvidence = order.deliveryType === 'pickup' ? hasPickupEvidence : hasDeliveryEvidence;

      if (!hasVerifiedEvidence) {
        return res.status(400).json({
          success: false,
          code: 'FULFILMENT_EVIDENCE_REQUIRED',
          message:
            order.deliveryType === 'pickup'
              ? 'Pickup order cannot be marked Completed without verified pickup OTP handover evidence.'
              : 'Delivery order cannot be marked Completed without verified delivery handover evidence.',
        });
      }
    }

    if (targetStatus === 'Ready' || targetStatus === 'Out for Delivery') {
      return res.status(400).json({
        success: false,
        code: 'MERCHANT_FULFILMENT_REQUIRED',
        message:
          targetStatus === 'Ready'
            ? 'Ready stage requires merchant fulfilment so pickup OTP or dispatch initialization executes safely.'
            : 'Out for Delivery stage requires merchant/courier dispatch assignment.',
      });
    }

    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: order.orderStatus },
      {
        $set: {
          orderStatus: targetStatus,
          lastStatusUpdateAt: now,
        },
        $push: {
          statusHistory: {
            previousStatus: order.orderStatus,
            newStatus: targetStatus,
            actor: String(req.user!._id),
            actorRole: String(req.user!.role),
            source: 'superadmin_status_guard',
            reason: reason || `SuperAdmin transitioned order from ${order.orderStatus} to ${targetStatus}.`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      return res.status(409).json({
        success: false,
        code: 'CONCURRENT_STATE_CONFLICT',
        message: 'Order status changed concurrently. Please refresh and retry.',
      });
    }

    await AuditLog.create({
      actor: String(req.user!._id),
      actorRole: String(req.user!.role),
      actorEmail: String(req.user!.email || ''),
      action: 'superadmin.order.status_updated',
      targetType: 'order',
      targetId: String(updated._id),
      details: {
        orderNumber: updated.orderNumber,
        previousStatus: order.orderStatus,
        newStatus: targetStatus,
        reason,
      },
    });

    const detail = await getSuperAdminOrderDetail(String(updated._id));
    return res.json({
      success: true,
      message: `Order status updated to "${targetStatus}".`,
      data: detail,
    });
  } catch (error: any) {
    return handleSuperAdminOrderError(res, error, 'Failed to update order status.');
  }
});

// -------------------------------------------------------------
// 1g. SuperAdmin Payments, Commissions & Settlements Management
// -------------------------------------------------------------

router.get('/superadmin/payments', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminPayments({
      q: req.query.q,
      paymentStatus: req.query.paymentStatus,
      paymentMethod: req.query.paymentMethod,
      businessId: req.query.businessId,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load marketplace payments.');
  }
});

router.get('/superadmin/payments/cod-reconciliation', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listCodAndPayAtStoreReconciliation({
      q: req.query.q,
      paymentMethod: req.query.paymentMethod,
      collectionStatus: req.query.collectionStatus,
      businessId: req.query.businessId,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load COD and pay-at-store reconciliation.');
  }
});

router.get('/superadmin/payments/webhooks', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await listSuperAdminWebhookEvents({
      q: req.query.q,
      processingStatus: req.query.processingStatus,
      signatureVerified: req.query.signatureVerified,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load webhook verification logs.');
  }
});

router.get('/superadmin/payments/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getSuperAdminPaymentDetail(req.params.id);
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load transaction detail.');
  }
});

router.post('/superadmin/payments/:id/reconcile', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const result = await reconcileOrderPaymentStatus({
      orderId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      providerPaymentId:
        typeof req.body?.providerPaymentId === 'string'
          ? req.body.providerPaymentId.trim()
          : undefined,
    });
    const detail = await getSuperAdminPaymentDetail(req.params.id);
    return res.json({
      success: true,
      reconciled: result.reconciled,
      alreadySettled: result.alreadySettled,
      outcome: result.outcome,
      message: result.message,
      data: detail,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to verify payment with gateway.');
  }
});

router.post('/superadmin/payments/:id/resolve', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const action = req.body?.action;
    if (
      action !== 'mark_verification_required' &&
      action !== 'mark_failed_release_stock' &&
      action !== 'acknowledge_refund_reconciliation'
    ) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_DISCREPANCY_ACTION',
        message:
          'Allowed actions: mark_verification_required, mark_failed_release_stock, acknowledge_refund_reconciliation.',
      });
    }
    const updated = await resolveOrderPaymentDiscrepancy({
      orderId: req.params.id,
      adminId: String(req.user!._id),
      adminRole: req.user!.role,
      action,
      reason: req.body?.reason,
    });
    const detail = await getSuperAdminPaymentDetail(String((updated as any)?._id || req.params.id));
    return res.json({
      success: true,
      message: 'Payment discrepancy state updated safely.',
      data: detail,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to resolve payment discrepancy.');
  }
});

router.all(['/superadmin/payments/:id/mark-paid', '/superadmin/payments/:id/confirm-manual'], (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'MANUAL_PAYMENT_FABRICATION_FORBIDDEN',
    message:
      'Payments cannot be manually fabricated or forced to paid without verified gateway/webhook proof or authorized offline collection.',
  });
});

router.patch('/superadmin/payments/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'MANUAL_PAYMENT_FABRICATION_FORBIDDEN',
    message:
      'Direct mutation of payment transaction records is prohibited. Use verified gateway reconciliation or discrepancy resolution.',
  });
});

// SuperAdmin Commission Management Endpoints
router.get('/superadmin/commissions/config', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const overview = await getAdminCommissionConfigOverview();
    return res.json({ success: true, data: overview });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load commission configuration.');
  }
});

router.put('/superadmin/commissions/config', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await updateAdminCommissionConfig(
      {
        defaultCommissionRate: req.body?.defaultCommissionRate,
        commissionEnabled: req.body?.commissionEnabled,
        commissionBasis: req.body?.commissionBasis,
        commissionRoundingMode: req.body?.commissionRoundingMode,
        commissionRefundPolicy: req.body?.commissionRefundPolicy,
        razorpayRouteEnabled: req.body?.razorpayRouteEnabled,
        effectiveFrom: req.body?.effectiveFrom,
        clearScheduled: req.body?.clearScheduled,
        reason: req.body?.reason,
      },
      {
        actorId: String(req.user!._id),
        actorEmail: req.user!.email || '',
        actorRole: req.user!.role,
      }
    );
    return res.json({
      success: true,
      message: updated.config.scheduledCommissionConfig
        ? 'Commission configuration scheduled/updated.'
        : 'Commission configuration updated.',
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to update commission configuration.');
  }
});

router.put('/superadmin/categories/:id/commission', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await updateAdminCategoryCommission(
      req.params.id,
      {
        commissionRate: req.body?.commissionRate,
        reason: req.body?.reason,
      },
      {
        actorId: String(req.user!._id),
        actorEmail: req.user!.email || '',
        actorRole: req.user!.role,
      }
    );
    return res.json({
      success: true,
      message: `Category commission rule updated for "${updated.name}".`,
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to update category commission.');
  }
});

router.put('/superadmin/businesses/:id/financial-config', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return handleBusinessFinancialConfigUpdate(req, res);
});

router.get('/superadmin/commissions/dashboard', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const dashboard = await getAdminCommissionDashboard({
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      businessId: typeof req.query.businessId === 'string' ? req.query.businessId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    return res.json({ success: true, data: dashboard });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load commission dashboard.');
  }
});

// SuperAdmin Settlements Management Endpoints
router.get('/superadmin/settlements/config', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const overview = await getAdminSettlementConfigOverview();
    return res.json({ success: true, data: overview });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load settlement policy configuration.');
  }
});

router.put('/superadmin/settlements/config', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await updateAdminSettlementConfig(req.body || {}, {
      actorId: String(req.user!._id),
      actorEmail: req.user!.email || '',
      actorRole: req.user!.role,
    });
    return res.json({
      success: true,
      message: 'Platform settlement policy updated.',
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to update settlement policy.');
  }
});

router.get('/superadmin/settlements/balances', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const balances = await getAdminMerchantPayableBalances();
    return res.json({ success: true, data: balances });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load merchant payable balances.');
  }
});

router.get('/superadmin/settlements/export', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const { filename, csv } = await exportAdminSettlementsCsv({
      businessId: typeof req.query.businessId === 'string' ? req.query.businessId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csv);
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to export settlement data.');
  }
});

router.get('/superadmin/settlements', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getAdminSettlementsDashboard({
      businessId: typeof req.query.businessId === 'string' ? req.query.businessId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      reconciliationStatus:
        typeof req.query.reconciliationStatus === 'string' ? req.query.reconciliationStatus : undefined,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load settlements dashboard.');
  }
});

router.get('/superadmin/settlements/:id', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const data = await getAdminSettlementDetail(req.params.id);
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to load settlement details.');
  }
});

router.post('/superadmin/settlements', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const idemHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idemHeader === 'string'
        ? idemHeader
        : Array.isArray(idemHeader)
          ? idemHeader[0]
          : req.body?.idempotencyKey;

    const settlement = await createAdminSettlementBatch({
      businessId: req.body?.businessId,
      orderIds: req.body?.orderIds,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      deductions: req.body?.deductions,
      notes: req.body?.notes,
      initialStatus: req.body?.initialStatus,
      idempotencyKey,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
    });
    return res.status(201).json({
      success: true,
      message: 'Settlement batch generated successfully.',
      data: settlement,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to create settlement batch.');
  }
});

router.post('/superadmin/settlements/:id/review', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await reviewAdminSettlement(
      req.params.id,
      { action: req.body?.action, reason: req.body?.reason },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Settlement updated to "${updated.status}".`,
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to review settlement batch.');
  }
});

router.post('/superadmin/settlements/:id/initiate-payout', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const idemHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idemHeader === 'string'
        ? idemHeader
        : Array.isArray(idemHeader)
          ? idemHeader[0]
          : req.body?.idempotencyKey;

    const updated = await initiateAdminSettlementPayout(
      req.params.id,
      {
        idempotencyKey,
        reason: req.body?.reason,
        simulatedOutcome: req.body?.simulatedOutcome,
      },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Payout status: "${updated?.status}".`,
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to initiate settlement payout.');
  }
});

router.post('/superadmin/settlements/:id/sync', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await syncAdminSettlementPayoutStatus(req.params.id, {
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
    });
    return res.json({
      success: true,
      message: `Settlement synchronized ("${updated?.status}").`,
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to sync settlement status.');
  }
});

router.post('/superadmin/settlements/:id/reconcile', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await reconcileAdminSettlement(
      req.params.id,
      {
        providerReference: req.body?.providerReference,
        providerAmount: req.body?.providerAmount,
        providerOutcome: req.body?.providerOutcome,
        note: req.body?.note,
      },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Reconciliation status: "${updated?.reconciliation?.status || 'checked'}".`,
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to reconcile settlement.');
  }
});

router.post('/superadmin/settlements/:id/retry', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const retried = await retryAdminFailedSettlement(
      req.params.id,
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      },
      {
        notes: req.body?.notes,
        initialStatus: req.body?.initialStatus,
      }
    );
    return res.status(201).json({
      success: true,
      message: `Created safe retry settlement ${retried?.settlementNumber}.`,
      data: retried,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to retry failed settlement.');
  }
});

router.post('/superadmin/settlements/:id/mock-settle', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await simulateMockSettlementOutcome(
      req.params.id,
      {
        outcome: req.body?.outcome,
        amount: req.body?.amount,
        reason: req.body?.reason,
      },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Simulated sandbox outcome "${req.body?.outcome}".`,
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to simulate sandbox settlement outcome.');
  }
});

router.put('/superadmin/settlements/:id/status', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const updated = await updateAdminSettlementStatus({
      settlementId: req.params.id,
      targetStatus: req.body?.status,
      confirmed: req.body?.confirmed,
      payoutReference: req.body?.payoutReference,
      reason: req.body?.reason,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
    });
    return res.json({
      success: true,
      message: `Settlement status updated to "${updated.status}".`,
      data: updated,
    });
  } catch (error: any) {
    return handleSuperAdminPaymentError(res, error, 'Failed to update settlement status.');
  }
});

router.patch('/superadmin/settlements/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'PROTECTED_SETTLEMENT_IMMUTABILITY',
    message:
      'Direct mutation of financial totals, order lists, or completed settlement states is prohibited. Use controlled workflow actions.',
  });
});

// -------------------------------------------------------------
// 1h. SuperAdmin Reviews & Disputes Management
// -------------------------------------------------------------
function handleSuperAdminReviewError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SuperAdminReviewError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  console.error(fallbackMessage, error);
  return res.status(500).json({ success: false, message: fallbackMessage });
}

function handleSuperAdminDisputeError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof DisputeError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  console.error(fallbackMessage, error);
  return res.status(500).json({ success: false, message: fallbackMessage });
}

router.get('/superadmin/reviews', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminReviews({
      q: req.query.q,
      rating: req.query.rating,
      businessId: req.query.businessId,
      status: req.query.status,
      reviewType: req.query.reviewType,
      verifiedPurchase: req.query.verifiedPurchase,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReviewError(res, error, 'Failed to load marketplace reviews.');
  }
});

router.get('/superadmin/reviews/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getSuperAdminReviewDetail(String(req.params.id));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReviewError(res, error, 'Failed to load review details.');
  }
});

router.put('/superadmin/reviews/:id/moderate', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await moderateSuperAdminReview({
      reviewId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      status: req.body?.status,
      moderationCategory: req.body?.moderationCategory ?? req.body?.category,
      reason: req.body?.reason,
    });
    return res.json({
      success: true,
      message: `Review moderation status updated to "${data.review?.status}".`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminReviewError(res, error, 'Failed to moderate review.');
  }
});

router.patch('/superadmin/reviews/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'PROTECTED_REVIEW_CONTENT',
    message:
      'Original customer review text, title, ratings, and order linkage cannot be edited by administrators. Use moderation actions instead.',
  });
});

router.delete('/superadmin/reviews/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'PRESERVE_REVIEW_HISTORY',
    message:
      'Permanent deletion of reviews is prohibited to preserve audit history. Use Hidden or Rejected moderation status instead.',
  });
});

router.get('/superadmin/disputes', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminDisputes({
      q: req.query.q,
      status: req.query.status,
      category: req.query.category,
      priority: req.query.priority,
      assignedAdmin: req.query.assignedAdmin,
      businessId: req.query.businessId,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
      viewerId: String(req.user?._id || ''),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to load marketplace disputes.');
  }
});

router.get('/superadmin/disputes/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getDisputeDetailAuthorized({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to load dispute details.');
  }
});

router.get('/superadmin/disputes/:id/attachments/:attachmentId', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const file = await getDisputeAttachmentAuthorized({
      disputeId: String(req.params.id),
      attachmentId: String(req.params.attachmentId),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
    });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(file.buffer);
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to load dispute attachment.');
  }
});

router.post('/superadmin/disputes/:id/assign', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await assignDisputeAdmin({
      disputeId: String(req.params.id),
      assignedAdminId: req.body?.assignedAdminId ?? null,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
    });
    return res.json({
      success: true,
      message: data.assignedAdminName
        ? `Dispute assigned to ${data.assignedAdminName}.`
        : 'Dispute unassigned.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to assign dispute.');
  }
});

// Audited moderation-only read access to a single order conversation (requires SuperAdmin & >=10 char justification)
router.get('/superadmin/order-conversations/order/:orderId', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getAuditedConversationForSuperAdmin({
      orderId: req.params.orderId,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      reason: req.query.reason ?? req.headers['x-moderation-reason'],
      disputeId: req.query.disputeId,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof OrderMessagingError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to retrieve audited order conversation.',
    });
  }
});

function handleSuperAdminSupportTicketError(
  res: Response,
  error: any,
  fallbackMessage: string
) {
  if (error instanceof SupportTicketError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || fallbackMessage,
  });
}

router.get('/superadmin/support-tickets', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminSupportTickets({
      viewerId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      q: req.query.q,
      status: req.query.status,
      category: req.query.category,
      priority: req.query.priority,
      assignedAdmin: req.query.assignedAdmin,
      createdByRole: req.query.createdByRole,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to list support tickets.');
  }
});

router.get('/superadmin/support-tickets/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getSupportTicketDetailAuthorized({
      ticketId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to fetch support ticket details.');
  }
});

router.get('/superadmin/support-tickets/:id/messages', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSupportTicketMessagesAuthorized({
      ticketId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to load support ticket messages.');
  }
});

router.post('/superadmin/support-tickets/:id/assign', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const ticket = await assignSupportTicketAdmin({
      ticketId: req.params.id,
      assignedAdminId: req.body?.assignedAdminId ?? null,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
    });
    return res.json({
      success: true,
      message: ticket.assignedAdminName
        ? `Ticket assigned to ${ticket.assignedAdminName}.`
        : 'Ticket unassigned.',
      data: ticket,
    });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to assign support ticket.');
  }
});

router.patch('/superadmin/support-tickets/:id/priority', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const ticket = await updateSupportTicketPriority({
      ticketId: req.params.id,
      priority: req.body?.priority,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
    });
    return res.json({
      success: true,
      message: `Ticket priority updated to ${ticket.priority}.`,
      data: ticket,
    });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to update ticket priority.');
  }
});

router.patch('/superadmin/support-tickets/:id/status', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const ticket = await updateSuperAdminSupportTicketStatus({
      ticketId: req.params.id,
      targetStatus: req.body?.status,
      reason: req.body?.reason,
      resolutionSummary: req.body?.resolutionSummary,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
    });
    return res.json({
      success: true,
      message: `Ticket status updated to ${ticket.status}.`,
      data: ticket,
    });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to update ticket status.');
  }
});

router.post('/superadmin/support-tickets/:id/reopen', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const ticket = await reopenSupportTicketByAdmin({
      ticketId: req.params.id,
      reason: req.body?.reason,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
    });
    return res.json({
      success: true,
      message: `Ticket ${ticket.ticketRef} reopened.`,
      data: ticket,
    });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to reopen support ticket.');
  }
});

router.post('/superadmin/support-tickets/:id/replies', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const result = await replyToSupportTicket({
      ticketId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorName: req.user?.name,
      actorEmail: req.user?.email,
      content: req.body?.content ?? req.body?.message,
      isInternal: Boolean(req.body?.isInternal),
      nextStatus: req.body?.nextStatus,
      attachments: req.body?.attachments,
    });
    return res.status(201).json({
      success: true,
      message: req.body?.isInternal ? 'Internal note recorded.' : 'Support reply posted.',
      data: result,
    });
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to post support reply.');
  }
});

router.get('/superadmin/support-tickets/:id/attachments/:attachmentId', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const file = await getSupportTicketAttachmentAuthorized({
      ticketId: req.params.id,
      attachmentId: req.params.attachmentId,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(file.buffer);
  } catch (error: any) {
    return handleSuperAdminSupportTicketError(res, error, 'Failed to load ticket attachment.');
  }
});

router.post('/superadmin/disputes/:id/notes', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await addDisputeInternalNote({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      note: req.body?.note,
    });
    return res.json({
      success: true,
      message: 'Private investigation note saved.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to save internal note.');
  }
});

router.post('/superadmin/disputes/:id/findings', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await addDisputeFinding({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      summary: req.body?.summary,
      visibility: req.body?.visibility,
    });
    return res.json({
      success: true,
      message: 'Investigation finding recorded.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to save investigation finding.');
  }
});

router.post('/superadmin/disputes/:id/messages', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await addDisputeParticipantMessage({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorName: req.user?.name,
      actorEmail: req.user?.email,
      body: req.body?.body ?? req.body?.message,
      attachments: req.body?.attachments,
    });
    return res.json({
      success: true,
      message: 'Dispute message sent.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to send dispute message.');
  }
});

router.put('/superadmin/disputes/:id/status', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await transitionDisputeStatus({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      targetStatus: req.body?.status,
      reason: req.body?.reason,
      notes: req.body?.notes,
      priority: req.body?.priority,
      resolutionOutcome: req.body?.resolutionOutcome,
    });
    return res.json({
      success: true,
      message: `Dispute status updated to "${data.status}".`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to update dispute status.');
  }
});

router.post('/superadmin/disputes/:id/refund', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await initiateDisputeRefund({
      disputeId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      mode: req.body?.mode,
      existingRefundId: req.body?.existingRefundId,
      requestedAmount: req.body?.requestedAmount,
      reason: req.body?.reason,
      explanation: req.body?.explanation,
    });
    return res.json({
      success: true,
      message: data.linkedExisting
        ? `Linked existing refund ${data.refund.refundReference} to dispute.`
        : `Refund request ${data.refund.refundReference} queued for verified payout processing.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDisputeError(res, error, 'Failed to initiate dispute refund.');
  }
});

function handleSuperAdminReturnError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof ReturnDisputeError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  console.error(fallbackMessage, error?.message || error);
  return res.status(500).json({ success: false, message: error?.message || fallbackMessage });
}

router.get('/superadmin/returns', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminReturnRequests({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      status: req.query.status,
      reason: req.query.reason,
      priority: req.query.priority,
      disputeOnly: req.query.disputeOnly,
      q: req.query.q,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReturnError(res, error, 'Failed to load returns & disputes.');
  }
});

router.get('/superadmin/returns/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getReturnRequestDetailAuthorized({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReturnError(res, error, 'Failed to load return request details.');
  }
});

router.get(
  '/superadmin/returns/:id/attachments/:attachmentId',
  async (req: AuthRequest, res: Response) => {
    if (!requireSuperAdminOnly(req, res)) return;
    try {
      const file = await getReturnAttachmentAuthorized({
        returnId: req.params.id,
        attachmentId: req.params.attachmentId,
        actorId: String(req.user?._id || ''),
        actorRole: String(req.user?.role || ''),
      });
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.send(file.buffer);
    } catch (error: any) {
      return handleSuperAdminReturnError(res, error, 'Failed to load return evidence attachment.');
    }
  }
);

router.post('/superadmin/returns/:id/intervene', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await superAdminInterveneReturnRequest({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action: req.body?.action,
      priority: req.body?.priority,
      assignedAdminId: req.body?.assignedAdminId,
      note: req.body?.note,
      message: req.body?.message,
      outcome: req.body?.outcome,
      reason: req.body?.reason,
      approvedRefundAmount: req.body?.approvedRefundAmount,
      executeRefund: Boolean(req.body?.executeRefund),
      manualOfflineConfirmed: Boolean(req.body?.manualOfflineConfirmed),
      manualRefundReference: req.body?.manualRefundReference,
      retry: Boolean(req.body?.retry),
      attachments: req.body?.attachments,
    });
    return res.json({
      success: true,
      message: 'Return & dispute intervention saved.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminReturnError(res, error, 'Failed to apply return intervention.');
  }
});

router.post('/superadmin/returns/:id/notes', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await superAdminInterveneReturnRequest({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action: 'add_internal_note',
      note: req.body?.note,
    });
    return res.json({ success: true, message: 'Internal admin note recorded.', data });
  } catch (error: any) {
    return handleSuperAdminReturnError(res, error, 'Failed to add internal note.');
  }
});

router.post('/superadmin/returns/:id/resolve', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await superAdminInterveneReturnRequest({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action: 'resolve',
      outcome: req.body?.outcome,
      reason: req.body?.reason,
      note: req.body?.note,
      approvedRefundAmount: req.body?.approvedRefundAmount,
      executeRefund: Boolean(req.body?.executeRefund),
      manualOfflineConfirmed: Boolean(req.body?.manualOfflineConfirmed),
      manualRefundReference: req.body?.manualRefundReference,
      attachments: req.body?.attachments,
    });
    return res.json({ success: true, message: 'Return dispute resolution recorded.', data });
  } catch (error: any) {
    return handleSuperAdminReturnError(res, error, 'Failed to record return resolution.');
  }
});

router.post('/superadmin/returns/:id/execute-refund', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await superAdminInterveneReturnRequest({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action: 'execute_refund',
      approvedRefundAmount: req.body?.approvedRefundAmount,
      reason: req.body?.reason,
      manualOfflineConfirmed: Boolean(req.body?.manualOfflineConfirmed),
      manualRefundReference: req.body?.manualRefundReference,
      retry: Boolean(req.body?.retry),
    });
    return res.json({ success: true, message: 'Verified refund execution updated.', data });
  } catch (error: any) {
    return handleSuperAdminReturnError(res, error, 'Failed to execute return refund.');
  }
});

router.post('/superadmin/returns/:id/sync-refund', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await superAdminInterveneReturnRequest({
      returnId: req.params.id,
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action: 'sync_refund',
    });
    return res.json({ success: true, message: 'Return refund status synced with provider.', data });
  } catch (error: any) {
    return handleSuperAdminReturnError(res, error, 'Failed to sync return refund status.');
  }
});

router.patch('/superadmin/returns/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'PROTECTED_RETURN_INTEGRITY',
    message:
      'Direct mutation of return status, refund amounts, or payment settlements is prohibited. Use controlled workflow endpoints.',
  });
});

router.delete('/superadmin/returns/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'PRESERVE_RETURN_HISTORY',
    message: 'Return requests cannot be deleted.',
  });
});

// -------------------------------------------------------------
// 1j. SuperAdmin Campaigns & Coupons Management
// -------------------------------------------------------------
function handleSuperAdminCampaignError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof CampaignError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  console.error(fallbackMessage, error?.message || error);
  return res.status(500).json({ success: false, message: error?.message || fallbackMessage });
}

router.get('/superadmin/campaigns', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminCampaigns({
      q: req.query.q,
      status: req.query.status,
      campaignType: req.query.campaignType,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to load campaigns.');
  }
});

router.post('/superadmin/campaigns', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await createSuperAdminCampaign({
      actorId: String(req.user?._id || ''),
      actorName: req.user?.name,
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.status(201).json({
      success: true,
      message: `Campaign "${data.title}" created successfully.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to create campaign.');
  }
});

router.get('/superadmin/campaigns/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getSuperAdminCampaignDetail({ campaignId: String(req.params.id) });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to load campaign details.');
  }
});

router.put('/superadmin/campaigns/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await updateSuperAdminCampaign({
      campaignId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.json({ success: true, message: 'Campaign updated.', data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to update campaign.');
  }
});

router.patch('/superadmin/campaigns/:id/status', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await updateSuperAdminCampaignStatus({
      campaignId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      status: req.body?.status,
      reason: req.body?.reason,
      notifyOptedIn: Boolean(req.body?.notifyOptedIn),
    });
    return res.json({ success: true, message: `Campaign marked ${data.status}.`, data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to update campaign status.');
  }
});

router.post('/superadmin/campaigns/:id/notify', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const campaign = await Campaign.findById(String(req.params.id));
    if (!campaign) {
      return res.status(404).json({ success: false, message: 'Campaign not found.' });
    }
    const trigger =
      req.body?.trigger === 'campaign_ending_soon'
        ? 'campaign_ending_soon'
        : 'campaign_launched';
    const result = await dispatchPromotionalCampaignAlerts({
      campaign,
      trigger,
      actorId: String(req.user?._id || ''),
    });
    if (trigger === 'campaign_ending_soon' && result.notifiedCount > 0) {
      campaign.notifiedEndingSoonAt = new Date();
      await campaign.save();
    } else if (trigger === 'campaign_launched' && result.notifiedCount > 0) {
      campaign.notifiedLaunchAt = new Date();
      await campaign.save();
    }
    return res.json({
      success: true,
      message: `Sent campaign notification to ${result.notifiedCount} opted-in customer(s).`,
      data: result,
    });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to send campaign alerts.');
  }
});

router.get('/superadmin/coupons', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminCoupons({
      q: req.query.q,
      ownershipType: req.query.ownershipType,
      status: req.query.status,
      campaignId: req.query.campaignId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to load coupons.');
  }
});

router.post('/superadmin/coupons/generate-code', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const code = await generateUniqueCouponCode({
      prefix: req.body?.prefix || 'LH',
      ownershipType: req.body?.ownershipType === 'campaign' ? 'campaign' : 'platform',
    });
    return res.json({ success: true, data: { couponCode: code } });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to generate code.');
  }
});

router.post('/superadmin/coupons', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await createOrUpdateSuperAdminCoupon({
      actorId: String(req.user?._id || ''),
      actorName: req.user?.name,
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.status(201).json({
      success: true,
      message: `Coupon ${data.couponCode} created successfully.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to create coupon.');
  }
});

router.put('/superadmin/coupons/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await createOrUpdateSuperAdminCoupon({
      couponId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorName: req.user?.name,
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.json({ success: true, message: 'Coupon updated successfully.', data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to update coupon.');
  }
});

router.patch('/superadmin/coupons/:id/suspend', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const action = ['suspend', 'unsuspend', 'activate', 'pause'].includes(String(req.body?.action))
      ? (req.body.action as 'suspend' | 'unsuspend' | 'activate' | 'pause')
      : 'suspend';
    const data = await suspendOrToggleSuperAdminCoupon({
      couponId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action,
      reason: req.body?.reason,
    });
    return res.json({ success: true, message: `Coupon ${action} applied.`, data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to update coupon moderation state.');
  }
});

router.get('/superadmin/coupons/:id/redemptions', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getSuperAdminCouponRedemptionsAnonymized({
      couponId: String(req.params.id),
      actorRole: String(req.user?.role || ''),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminCampaignError(res, error, 'Failed to load coupon redemptions.');
  }
});

// =========================================================================
// SuperAdmin Loyalty & Referral Program Endpoints (Phase 9 Task 8)
// =========================================================================
function handleSuperAdminLoyaltyError(res: Response, error: any, fallback: string) {
  if (error instanceof LoyaltyError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { data: error.details } : {}),
    });
  }
  return res.status(500).json({ success: false, message: error?.message || fallback });
}

router.get('/superadmin/loyalty/dashboard', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getAdminLoyaltyReferralDashboard(String(req.user?.role || ''));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to load loyalty & referrals dashboard.');
  }
});

router.put('/superadmin/loyalty/config', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await updateSuperAdminLoyaltyConfig({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.json({ success: true, message: 'Loyalty program settings updated.', data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to update loyalty program settings.');
  }
});

router.put('/superadmin/loyalty/referral-config', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await updateSuperAdminReferralConfig({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.json({ success: true, message: 'Referral program settings updated.', data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to update referral settings.');
  }
});

router.get('/superadmin/loyalty/rewards', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listAdminLoyaltyRewards(String(req.user?.role || ''));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to load loyalty rewards.');
  }
});

router.post('/superadmin/loyalty/rewards', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await createOrUpdateSuperAdminLoyaltyReward({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.status(201).json({ success: true, message: `Reward "${data.title}" created.`, data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to create loyalty reward.');
  }
});

router.put('/superadmin/loyalty/rewards/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await createOrUpdateSuperAdminLoyaltyReward({
      rewardId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      payload: req.body || {},
    });
    return res.json({ success: true, message: `Reward "${data.title}" updated.`, data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to update loyalty reward.');
  }
});

router.get('/superadmin/loyalty/customers', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await searchAdminLoyaltyCustomers({
      actorRole: String(req.user?.role || ''),
      q: req.query.q,
      tier: req.query.tier,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to search loyalty customers.');
  }
});

router.get('/superadmin/loyalty/customers/:customerId', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getAdminCustomerLoyaltyDetail({
      actorRole: String(req.user?.role || ''),
      customerId: String(req.params.customerId),
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to load customer loyalty profile.');
  }
});

router.post('/superadmin/loyalty/customers/:customerId/adjust', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const action = req.body?.action === 'debit' ? 'debit' : 'credit';
    const data = await superAdminAdjustCustomerLoyaltyPoints({
      customerId: String(req.params.customerId),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      action,
      points: req.body?.points,
      reason: req.body?.reason,
    });
    return res.json({
      success: true,
      message: `Loyalty balance adjusted (${data.pointsDelta >= 0 ? '+' : ''}${data.pointsDelta} pts).`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to adjust customer loyalty points.');
  }
});

router.get('/superadmin/referrals', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listAdminReferrals({
      actorRole: String(req.user?.role || ''),
      status: req.query.status,
      flaggedOnly: req.query.flaggedOnly,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to list referrals.');
  }
});

router.patch('/superadmin/referrals/:id/review', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const decision = ['clear', 'confirm_abuse', 'reject'].includes(String(req.body?.decision))
      ? (req.body.decision as 'clear' | 'confirm_abuse' | 'reject')
      : 'clear';
    const data = await reviewAdminReferralRecord({
      referralId: String(req.params.id),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || ''),
      actorEmail: req.user?.email,
      decision,
      reason: req.body?.reason,
    });
    return res.json({ success: true, message: 'Referral review saved cleanly.', data });
  } catch (error: any) {
    return handleSuperAdminLoyaltyError(res, error, 'Failed to review referral.');
  }
});

router.patch('/superadmin/disputes/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'PROTECTED_DISPUTE_INTEGRITY',
    message:
      'Direct mutation of dispute order totals, commission, settlements, or bypass status updates is prohibited. Use controlled workflow endpoints.',
  });
});

// -------------------------------------------------------------
// 1i. SuperAdmin Delivery Settings Management
// -------------------------------------------------------------
function handleSuperAdminDeliveryError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SuperAdminDeliveryError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  if (error instanceof DeliveryZoneError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  console.error(fallbackMessage, error);
  return res.status(500).json({ success: false, message: fallbackMessage });
}

router.get('/superadmin/delivery/settings', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getPlatformDeliverySettingsOverview();
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(res, error, 'Failed to load platform delivery settings.');
  }
});

router.put('/superadmin/delivery/settings', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await updateGlobalDeliverySettings({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      body: req.body || {},
    });
    return res.json({
      success: true,
      message: 'Global delivery settings updated cleanly.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(res, error, 'Failed to update platform delivery settings.');
  }
});

router.get('/superadmin/delivery/zones', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminDeliveryZones({
      q: req.query.q,
      scope: req.query.scope,
      businessId: req.query.businessId,
      zoneType: req.query.zoneType,
      status: req.query.status,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(res, error, 'Failed to load delivery zones.');
  }
});

router.post('/superadmin/delivery/zones', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await createSuperAdminDeliveryZone({
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      body: req.body || {},
    });
    return res.status(201).json({
      success: true,
      message: `Delivery zone "${data.name}" created.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(res, error, 'Failed to create delivery zone.');
  }
});

router.put('/superadmin/delivery/zones/:zoneId', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await updateSuperAdminDeliveryZone({
      zoneId: String(req.params.zoneId),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      body: req.body || {},
    });
    return res.json({
      success: true,
      message: `Delivery zone "${data.name}" updated.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(res, error, 'Failed to update delivery zone.');
  }
});

router.patch('/superadmin/delivery/zones/:zoneId/toggle', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await toggleSuperAdminDeliveryZone({
      zoneId: String(req.params.zoneId),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      isActive: req.body?.isActive,
      reason: req.body?.reason,
    });
    return res.json({
      success: true,
      message: `Delivery zone "${data.name}" is now ${data.isActive ? 'active' : 'inactive'}.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(res, error, 'Failed to toggle delivery zone.');
  }
});

router.delete('/superadmin/delivery/zones/:zoneId', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await deleteSuperAdminDeliveryZone({
      zoneId: String(req.params.zoneId),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
    });
    return res.json({
      success: true,
      message: 'Delivery zone deleted.',
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(res, error, 'Failed to delete delivery zone.');
  }
});

router.get('/superadmin/delivery/merchants', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminMerchantDeliveryConfigs({
      q: req.query.q,
      deliveryAvailable: req.query.deliveryAvailable,
      pickupAvailable: req.query.pickupAvailable,
      thirdPartyEnabled: req.query.thirdPartyEnabled,
      status: req.query.status,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(
      res,
      error,
      'Failed to load merchant delivery configurations.'
    );
  }
});

router.put('/superadmin/delivery/merchants/:businessId', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await updateSuperAdminMerchantDeliveryConfig({
      businessId: String(req.params.businessId),
      actorId: String(req.user?._id || ''),
      actorRole: String(req.user?.role || 'superadmin'),
      actorEmail: req.user?.email,
      body: req.body || {},
    });
    return res.json({
      success: true,
      message: `Merchant delivery configuration updated for ${data.name}.`,
      data,
    });
  } catch (error: any) {
    return handleSuperAdminDeliveryError(
      res,
      error,
      'Failed to update merchant delivery configuration.'
    );
  }
});

router.patch('/superadmin/delivery/orders/:orderId', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'PROTECTED_HISTORICAL_ORDER_DELIVERY_SNAPSHOT',
    message:
      'Delivery charges, zones, and fulfilment snapshots on existing orders are immutable and cannot be altered retroactively.',
  });
});

// -------------------------------------------------------------
// 1j. SuperAdmin Reports & Audit Logs
// -------------------------------------------------------------
function handleSuperAdminReportError(res: Response, error: any, fallbackMessage: string) {
  if (error instanceof SuperAdminReportError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  if (error instanceof AuditLogServiceError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  console.error(fallbackMessage, error);
  return res.status(500).json({ success: false, message: fallbackMessage });
}

function buildReportFilterParams(req: AuthRequest) {
  return {
    range: req.query.range,
    startDate: req.query.startDate,
    endDate: req.query.endDate,
    timezone: req.query.timezone,
    businessId: req.query.businessId,
    category: req.query.category,
    productId: req.query.productId,
    orderStatus: req.query.orderStatus,
    paymentStatus: req.query.paymentStatus,
    paymentMethod: req.query.paymentMethod,
    granularity: req.query.granularity,
    sort: req.query.sort,
    page: req.query.page,
    limit: req.query.limit,
    section: req.query.section,
  };
}

router.get('/superadmin/reports/overview', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getSuperAdminReportsOverview(buildReportFilterParams(req));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to generate marketplace overview report.');
  }
});

router.get('/superadmin/reports/sales', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getSalesAndOrdersReport(buildReportFilterParams(req));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to generate sales and orders report.');
  }
});

router.get('/superadmin/reports/financial', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getFinancialReport(buildReportFilterParams(req));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to generate financial report.');
  }
});

router.get('/superadmin/reports/products', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getProductsAndInventoryReport(buildReportFilterParams(req));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to generate product and inventory report.');
  }
});

router.get('/superadmin/reports/merchants', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getMerchantPerformanceReport(buildReportFilterParams(req));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to generate merchant performance report.');
  }
});

router.get('/superadmin/reports/export', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const csv = await exportSuperAdminReportCsv(buildReportFilterParams(req));
    const section = String(req.query.section || 'sales').replace(/[^a-zA-Z0-9_-]/g, '');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="localhub-superadmin-${section}-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(csv);
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to export SuperAdmin report CSV.');
  }
});

router.get('/superadmin/audit-logs', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await listSuperAdminAuditLogs({
      q: req.query.q,
      action: req.query.action,
      targetType: req.query.targetType,
      actorId: req.query.actorId,
      correlationId: req.query.correlationId,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      timezone: req.query.timezone,
      sort: req.query.sort,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to load audit logs.');
  }
});

router.get('/superadmin/audit-logs/export', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const csv = await exportAuditLogsCsv({
      q: req.query.q,
      action: req.query.action,
      targetType: req.query.targetType,
      actorId: req.query.actorId,
      correlationId: req.query.correlationId,
      range: req.query.range,
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      timezone: req.query.timezone,
      sort: req.query.sort,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="localhub-audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).send(csv);
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to export audit logs CSV.');
  }
});

router.get('/superadmin/audit-logs/:id', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const data = await getSuperAdminAuditLogDetail(String(req.params.id));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleSuperAdminReportError(res, error, 'Failed to load audit log event detail.');
  }
});

router.patch('/superadmin/audit-logs/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'IMMUTABLE_AUDIT_LOG',
    message: 'Audit log records are strictly append-only and cannot be modified.',
  });
});

router.put('/superadmin/audit-logs/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'IMMUTABLE_AUDIT_LOG',
    message: 'Audit log records are strictly append-only and cannot be replaced.',
  });
});

router.delete('/superadmin/audit-logs/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'IMMUTABLE_AUDIT_LOG',
    message: 'Audit log records are strictly append-only and cannot be deleted.',
  });
});

// -------------------------------------------------------------
// 2. Manage Businesses
// -------------------------------------------------------------
router.get('/businesses', async (req: AuthRequest, res: Response) => {
  try {
    const { q, category, status } = req.query;

    const [businesses, users, orders] = await Promise.all([
      Business.find().sort({ createdAt: -1 }),
      User.find(),
      Order.find(),
    ]);

    const userMap = new Map(users.map((u: any) => [u._id, u]));

    // Map order counts and gmv per business
    const orderStatsMap = new Map<string, { orderCount: number; gmv: number }>();
    orders.forEach(o => {
      const bId = o.business?.toString();
      if (bId) {
        const current = orderStatsMap.get(bId) || { orderCount: 0, gmv: 0 };
        current.orderCount += 1;
        if (o.orderStatus === 'Completed') {
          current.gmv += Number(o.totalAmount) || 0;
        }
        orderStatsMap.set(bId, current);
      }
    });

    let enriched = businesses
      .filter((b: any) => !b.isDeleted)
      .map((b: any) => {
        const obj = typeof b.toObject === 'function' ? b.toObject() : { ...b };
        const ownerUser = userMap.get(obj.owner);
        const stats = orderStatsMap.get(obj._id) || { orderCount: 0, gmv: 0 };
        return {
          ...obj,
          orderCount: stats.orderCount,
          totalRevenue: Number(stats.gmv.toFixed(2)),
          ownerDetails: ownerUser ? {
            name: ownerUser.name,
            email: ownerUser.email,
            phone: ownerUser.phone,
          } : null,
        };
      });

    // Apply filtering
    if (status && status !== 'all') {
      enriched = enriched.filter(b => b.status === status);
    }

    if (category && category !== 'all') {
      const catLower = String(category).toLowerCase().trim();
      enriched = enriched.filter(b => (b.category || '').toLowerCase().trim() === catLower);
    }

    if (q) {
      const queryStr = String(q).toLowerCase().trim();
      enriched = enriched.filter(b =>
        (b.name || '').toLowerCase().includes(queryStr) ||
        (b.city || '').toLowerCase().includes(queryStr) ||
        (b.category || '').toLowerCase().includes(queryStr) ||
        (b.ownerDetails?.name || '').toLowerCase().includes(queryStr) ||
        (b.ownerDetails?.email || '').toLowerCase().includes(queryStr)
      );
    }

    return res.json({
      success: true,
      data: enriched,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get full single merchant application/business details for admin verification review
router.get('/businesses/:id', async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.id);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const ownerUser = await User.findById(business.owner);
    const obj = typeof (business as any).toObject === 'function' ? (business as any).toObject() : { ...business };

    return res.json({
      success: true,
      data: {
        ...obj,
        ownerDetails: ownerUser
          ? {
            _id: String(ownerUser._id),
            name: ownerUser.name,
            email: ownerUser.email,
            phone: ownerUser.phone,
            role: ownerUser.role,
            status: ownerUser.status || 'active',
          }
          : null,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update business / application status (start review, approve, request changes, reject, suspend, reactivate)
router.put('/businesses/:id/status', async (req: AuthRequest, res: Response) => {
  try {
    const rawStatus = req.body?.status;
    const normalizedStatus = rawStatus === 'approved' ? 'active' : rawStatus;
    const result = await moderateBusinessApplicationStatus({
      businessId: req.params.id,
      targetStatus: normalizedStatus,
      reason: req.body?.reason,
      remarks: req.body?.remarks,
      auditStyle: 'legacy',
      actor: {
        _id: String(req.user!._id),
        email: String(req.user!.email || ''),
        role: String(req.user!.role),
      },
    });

    return res.json({
      success: true,
      message: `Business status updated to ${result.transition.newStatus}.`,
      data: result.business,
      notification: result.notification,
    });
  } catch (error: any) {
    return handleSuperAdminBusinessError(res, error, 'Failed to update business status.');
  }
});

// -------------------------------------------------------------
// 3. Manage Users
// -------------------------------------------------------------
router.get('/users', async (req: AuthRequest, res: Response) => {
  try {
    const { q, role, status } = req.query;
    const filter: Record<string, any> = {};

    if (role && role !== 'all') {
      if (role === 'owner') {
        filter.role = { $in: ['owner', 'business_owner'] };
      } else if (role === 'admin') {
        filter.role = { $in: ['admin', 'superadmin'] };
      } else {
        filter.role = String(role);
      }
    }

    if (status && status !== 'all') {
      const normalized = normalizeManagedAccountStatus(status);
      filter.status = normalized;
    }

    if (q && String(q).trim()) {
      const safeQ = String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: safeQ, $options: 'i' } },
        { email: { $regex: safeQ, $options: 'i' } },
        { phone: { $regex: safeQ, $options: 'i' } },
      ];
    }

    const users = await User.find(filter)
      .select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpiresAt')
      .sort({ createdAt: -1 })
      .lean();

    const sanitized = users.map((u: any) => sanitizeUserAccount(u));

    return res.json({
      success: true,
      data: sanitized,
    });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin creates a user
router.post('/users', async (req: AuthRequest, res: Response) => {
  try {
    const { name, email, phone, role, password } = req.body;

    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ success: false, message: 'Please provide a full name of at least 2 characters.' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || typeof email !== 'string' || !emailRegex.test(email.trim())) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address.' });
    }

    if (!password || typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
    }

    const allowedRoles = ['customer', 'owner', 'business_owner', 'delivery_person', 'admin', 'superadmin'];
    const assignedRole = role ? String(role) : 'customer';
    if (!allowedRoles.includes(assignedRole)) {
      return res.status(400).json({ success: false, message: 'Invalid role specified.' });
    }

    if (isPrivilegedRole(assignedRole) && !isSuperAdminRole(req.user!.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only a SuperAdmin can create admin or superadmin accounts.',
      });
    }

    const cleanAssignedBusiness =
      assignedRole === 'delivery_person' && typeof req.body?.assignedBusiness === 'string'
        ? req.body.assignedBusiness.trim()
        : null;
    if (assignedRole === 'delivery_person' && !cleanAssignedBusiness) {
      return res.status(400).json({
        success: false,
        message: 'A delivery_person account must specify an assignedBusiness ID.',
      });
    }
    if (cleanAssignedBusiness) {
      const targetBiz = await Business.findById(cleanAssignedBusiness);
      if (!targetBiz || targetBiz.isDeleted) {
        return res.status(404).json({ success: false, message: 'Assigned business not found.' });
      }
    }

    const cleanEmail = email.toLowerCase().trim();
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(400).json({ success: false, message: 'An account with this email address already exists.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = await User.create({
      name: name.trim(),
      email: cleanEmail,
      phone: (phone || '').trim(),
      role: assignedRole,
      assignedBusiness: cleanAssignedBusiness,
      password: hashedPassword,
    });

    await recordAuditLog(req, 'user.create', 'user', String(newUser._id), {
      email: newUser.email,
      role: newUser.role,
    });

    return res.status(201).json({
      success: true,
      message: 'User created successfully.',
      data: sanitizeUserAccount(newUser),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin updates a user (role, name, phone, status) with session revocation & privilege guards
router.put('/users/:id', async (req: AuthRequest, res: Response) => {
  try {
    const userToUpdate = await User.findById(req.params.id);
    if (!userToUpdate) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const { role, name, phone, status, reason } = req.body || {};

    if (
      (isPrivilegedRole(userToUpdate.role) || (role && isPrivilegedRole(String(role)))) &&
      !isSuperAdminRole(req.user!.role)
    ) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only a SuperAdmin can modify or assign admin or superadmin roles.',
      });
    }

    const allowedRoles = ['customer', 'owner', 'business_owner', 'delivery_person', 'admin', 'superadmin'];
    if (role !== undefined && !allowedRoles.includes(String(role))) {
      return res.status(400).json({ success: false, message: 'Invalid role specified.' });
    }

    let normalizedStatus = undefined;
    if (status !== undefined) {
      normalizedStatus = normalizeManagedAccountStatus(status);
    }

    await assertSafeAccountPrivilegeOrStatusChange({
      targetUser: userToUpdate,
      actorId: String(req.user!._id),
      nextRole: role !== undefined ? String(role) : undefined,
      nextStatus: normalizedStatus,
    });

    const previousRole = userToUpdate.role;
    const previousStatus = userToUpdate.status || 'active';

    if (role !== undefined && allowedRoles.includes(String(role))) {
      userToUpdate.role = role;
    }
    if (normalizedStatus !== undefined) {
      userToUpdate.status = normalizedStatus;
      userToUpdate.statusReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
      userToUpdate.statusUpdatedAt = new Date();
    }
    if (name && typeof name === 'string' && name.trim().length >= 2) {
      userToUpdate.name = name.trim();
    }
    if (phone !== undefined) {
      userToUpdate.phone = String(phone).trim();
    }

    await userToUpdate.save();

    const shouldRevoke =
      (normalizedStatus !== undefined && normalizedStatus !== 'active') ||
      (role !== undefined && String(role) !== previousRole);

    if (shouldRevoke) {
      await revokeUserSessionsAndTokens(
        String(userToUpdate._id),
        normalizedStatus && normalizedStatus !== 'active'
          ? `Account status changed to ${normalizedStatus}`
          : `Role changed from ${previousRole} to ${userToUpdate.role}`
      );
    }

    await recordAuditLog(req, 'user.update', 'user', String(userToUpdate._id), {
      previousRole,
      newRole: userToUpdate.role,
      previousStatus,
      newStatus: userToUpdate.status || 'active',
      sessionsRevoked: shouldRevoke,
    });

    const freshUser = await User.findById(String(userToUpdate._id))
      .select('-password -tokenVersion -passwordResetTokenHash -passwordResetExpiresAt')
      .lean();

    return res.json({
      success: true,
      message: 'User account updated successfully.',
      data: sanitizeUserAccount(freshUser),
    });
  } catch (error: any) {
    if (error instanceof SuperAdminManagementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin deletes user account with safeguards
router.delete('/users/:id', async (req: AuthRequest, res: Response) => {
  try {
    // Safeguard 1: Admin cannot delete their own account
    if (req.params.id === req.user!._id) {
      return res.status(400).json({
        success: false,
        message: 'You cannot delete your own administrator account while logged in.',
      });
    }

    const targetUser = await User.findById(req.params.id);
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    if (isPrivilegedRole(targetUser.role) && !isSuperAdminRole(req.user!.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only a SuperAdmin can delete admin or superadmin accounts.',
      });
    }

    // Safeguard 2: Cannot delete the last superadmin or last platform administrator
    if (targetUser.role === 'superadmin') {
      const superAdminCount = await User.countDocuments({ role: 'superadmin' });
      if (superAdminCount <= 1) {
        return res.status(400).json({
          success: false,
          message: 'Cannot delete the last remaining superadmin account on the platform.',
        });
      }
    }

    if (targetUser.role === 'admin') {
      const adminCount = await User.countDocuments({ role: { $in: ['admin', 'superadmin'] } });
      if (adminCount <= 1) {
        return res.status(400).json({
          success: false,
          message: 'Cannot delete the last remaining administrator account on the platform.',
        });
      }
    }

    await Promise.all([
      User.findByIdAndDelete(req.params.id),
      RefreshToken.deleteMany({ user: String(req.params.id) }),
    ]);
    await recordAuditLog(req, 'user.delete', 'user', String(req.params.id), {
      deletedEmail: targetUser.email,
      deletedRole: targetUser.role,
    });
    return res.json({ success: true, message: `Account for ${targetUser.name} deleted successfully.` });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// 4. Platform Orders
// -------------------------------------------------------------
router.get('/orders', async (req: AuthRequest, res: Response) => {
  try {
    const {
      q,
      status,
      range,
      startDate: rawStartDate,
      endDate: rawEndDate,
      businessId,
      cancellationStatus,
      refundStatus,
      deliveryIssue,
      deliveryFailureStatus,
      paymentIssue,
      paymentStatus,
      paymentMethod,
      collectionStatus,
    } = req.query;

    let orders = await Order.find().sort({ createdAt: -1 });
    const allBusinesses = await Business.find({ isDeleted: { $ne: true } })
      .select('name')
      .sort({ name: 1 })
      .lean();

    const deriveOfflineCollectionStatus = (o: any): string | null => {
      if (o.paymentMethod !== 'cod' && o.paymentMethod !== 'pay_at_store') return null;
      if (o.offlinePayment?.collectionStatus) return String(o.offlinePayment.collectionStatus);
      if (o.paymentStatus === 'paid') return 'collection_confirmed';
      if (o.paymentStatus === 'refunded') return 'refunded';
      if (o.paymentStatus === 'failed') return 'failed';
      if (o.orderStatus === 'Cancelled' || o.orderStatus === 'Rejected') return 'cancelled';
      return 'pending_collection';
    };

    if (typeof businessId === 'string' && businessId.trim() && businessId !== 'all') {
      orders = orders.filter(o => String(o.business) === businessId.trim());
    }

    if (range && range !== 'all') {
      const now = new Date();
      let startDate: Date | null = null;
      if (range === 'today') {
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      } else if (range === '7d') {
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      } else if (range === '30d') {
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      }
      if (startDate) {
        orders = orders.filter(o => new Date(o.createdAt) >= startDate!);
      }
    }

    if (typeof rawStartDate === 'string' && rawStartDate.trim()) {
      const s = new Date(rawStartDate.trim());
      if (!Number.isNaN(s.getTime())) {
        orders = orders.filter(o => new Date(o.createdAt) >= s);
      }
    }

    if (typeof rawEndDate === 'string' && rawEndDate.trim()) {
      const e = new Date(`${rawEndDate.trim()}T23:59:59.999Z`);
      if (!Number.isNaN(e.getTime())) {
        orders = orders.filter(o => new Date(o.createdAt) <= e);
      }
    }

    // Compute accurate verified offline vs pending collection KPIs over the scoped store/date window
    // Never includes unpaid, failed, or cancelled orders in collected revenue!
    let codOrdersCount = 0;
    let payAtStoreOrdersCount = 0;
    let pendingCodCollectionCount = 0;
    let pendingCodCollectionPaise = 0;
    let pendingPayAtStoreCollectionCount = 0;
    let pendingPayAtStoreCollectionPaise = 0;
    let collectedCodPaise = 0;
    let collectedPayAtStorePaise = 0;
    let failedOrDisputedOfflineCount = 0;

    for (const o of orders) {
      const method = String(o.paymentMethod || '');
      if (method !== 'cod' && method !== 'pay_at_store') continue;
      const amtPaise = Math.round(Number(o.totalAmount || 0) * 100);
      const colStatus = deriveOfflineCollectionStatus(o);
      if (method === 'cod') codOrdersCount += 1;
      else payAtStoreOrdersCount += 1;

      if (o.paymentStatus === 'paid' || o.paymentStatus === 'refunded') {
        const collectedValPaise = Math.round(
          Number(o.offlinePayment?.collectedAmount || o.capturedAmount || o.totalAmount || 0) * 100
        );
        if (method === 'cod') collectedCodPaise += collectedValPaise;
        else collectedPayAtStorePaise += collectedValPaise;
      } else if (
        o.paymentStatus === 'pending' &&
        o.orderStatus !== 'Cancelled' &&
        o.orderStatus !== 'Rejected' &&
        colStatus === 'pending_collection'
      ) {
        if (method === 'cod') {
          pendingCodCollectionCount += 1;
          pendingCodCollectionPaise += amtPaise;
        } else {
          pendingPayAtStoreCollectionCount += 1;
          pendingPayAtStoreCollectionPaise += amtPaise;
        }
      }

      if (o.paymentStatus === 'failed' || Boolean(o.offlinePayment?.issueReported)) {
        failedOrDisputedOfflineCount += 1;
      }
    }

    if (status && status !== 'all') {
      orders = orders.filter(o => o.orderStatus === status);
    }

    if (typeof paymentMethod === 'string' && paymentMethod.trim() && paymentMethod !== 'all') {
      orders = orders.filter(o => String(o.paymentMethod || '') === paymentMethod.trim().toLowerCase());
    }

    if (typeof paymentStatus === 'string' && paymentStatus.trim() && paymentStatus !== 'all') {
      orders = orders.filter(o => o.paymentStatus === paymentStatus.trim());
    }

    if (typeof collectionStatus === 'string' && collectionStatus.trim() && collectionStatus !== 'all') {
      if (collectionStatus.trim() === 'disputed') {
        orders = orders.filter(
          o =>
            (o.paymentMethod === 'cod' || o.paymentMethod === 'pay_at_store') &&
            (o.paymentStatus === 'failed' || Boolean(o.offlinePayment?.issueReported))
        );
      } else {
        orders = orders.filter(o => deriveOfflineCollectionStatus(o) === collectionStatus.trim());
      }
    }

    if (paymentIssue === 'true') {
      orders = orders.filter(
        o =>
          (o.paymentMethod === 'online' &&
            (o.paymentStatus === 'failed' ||
              (o.paymentGateway?.reconciliationState &&
                o.paymentGateway.reconciliationState !== 'none') ||
              [
                'failed',
                'expired',
                'cancelled',
                'authorized',
                'processing',
                'verification_required',
              ].includes(String(o.paymentGateway?.status || '')))) ||
          ((o.paymentMethod === 'cod' || o.paymentMethod === 'pay_at_store') &&
            (o.paymentStatus === 'failed' || Boolean(o.offlinePayment?.issueReported)))
      );
    }

    if (typeof cancellationStatus === 'string' && cancellationStatus.trim() && cancellationStatus !== 'all') {
      orders = orders.filter(o => o.cancellationRequest?.status === cancellationStatus.trim());
    }

    if (typeof refundStatus === 'string' && refundStatus.trim() && refundStatus !== 'all') {
      orders = orders.filter(o => o.refundRequest?.status === refundStatus.trim());
    }

    if (deliveryIssue === 'true' || deliveryIssue === 'active') {
      orders = orders.filter(
        o =>
          o.deliveryFailure?.status &&
          ['delayed', 'temporary_failure', 'retry_scheduled', 'final_failure', 'cancelled'].includes(
            String(o.deliveryFailure.status)
          )
      );
    } else if (
      typeof deliveryFailureStatus === 'string' &&
      deliveryFailureStatus.trim() &&
      deliveryFailureStatus !== 'all'
    ) {
      orders = orders.filter(o => o.deliveryFailure?.status === deliveryFailureStatus.trim());
    }

    if (q) {
      const queryStr = String(q).toLowerCase().trim();
      orders = orders.filter(o =>
        (o.orderNumber || '').toLowerCase().includes(queryStr) ||
        (o.customerName || '').toLowerCase().includes(queryStr) ||
        (o.businessName || '').toLowerCase().includes(queryStr) ||
        (o.paymentReference || '').toLowerCase().includes(queryStr) ||
        (o.offlinePayment?.collectorName || '').toLowerCase().includes(queryStr)
      );
    }

    return res.json({
      success: true,
      summary: {
        codOrdersCount,
        payAtStoreOrdersCount,
        pendingCodCollectionCount,
        pendingCodCollectionAmount: Number((pendingCodCollectionPaise / 100).toFixed(2)),
        pendingPayAtStoreCollectionCount,
        pendingPayAtStoreCollectionAmount: Number((pendingPayAtStoreCollectionPaise / 100).toFixed(2)),
        totalPendingOfflineCollectionAmount: Number(
          ((pendingCodCollectionPaise + pendingPayAtStoreCollectionPaise) / 100).toFixed(2)
        ),
        collectedCodAmount: Number((collectedCodPaise / 100).toFixed(2)),
        collectedPayAtStoreAmount: Number((collectedPayAtStorePaise / 100).toFixed(2)),
        totalCollectedOfflineAmount: Number(
          ((collectedCodPaise + collectedPayAtStorePaise) / 100).toFixed(2)
        ),
        failedOrDisputedOfflineCount,
        businesses: allBusinesses.map((b: any) => ({ _id: String(b._id), name: b.name })),
      },
      data: orders.map(o => sanitizeOrderForCaller(o, 'admin')),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/orders/:id/payment-reconcile', async (req: AuthRequest, res: Response) => {
  try {
    const result = await reconcileOrderPaymentStatus({
      orderId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      providerPaymentId:
        typeof req.body?.providerPaymentId === 'string'
          ? req.body.providerPaymentId.trim()
          : undefined,
    });
    return res.json({
      success: true,
      reconciled: result.reconciled,
      alreadySettled: result.alreadySettled,
      outcome: result.outcome,
      message: result.message,
      data: sanitizeOrderForCaller(result.order, 'admin'),
    });
  } catch (error: any) {
    if (error instanceof PaymentError) {
      return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/orders/:id/payment-resolve', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await resolveOrderPaymentDiscrepancy({
      orderId: req.params.id,
      adminId: String(req.user!._id),
      adminRole: req.user!.role,
      action: req.body?.action,
      reason: req.body?.reason,
    });
    return res.json({
      success: true,
      message: 'Administrative payment resolution applied cleanly.',
      data: sanitizeOrderForCaller(updated, 'admin'),
    });
  } catch (error: any) {
    if (error instanceof PaymentError) {
      return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// 4B. Platform Refund Management (Admin-Only)
// -------------------------------------------------------------
router.get('/refunds', async (req: AuthRequest, res: Response) => {
  try {
    const result = await getAdminRefundsList({
      status: req.query.status,
      paymentMethod: req.query.paymentMethod,
      q: req.query.q,
      range: req.query.range,
    });
    return res.json({
      success: true,
      data: result.items,
      summary: result.summary,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message || 'Failed to query refund requests.' });
  }
});

router.get('/refunds/:refundId', async (req: AuthRequest, res: Response) => {
  try {
    const targetId = String(req.params.refundId || '').trim();
    const list = await getAdminRefundsList({});
    const match = list.items.find((i) => i.refund.refundId === targetId);
    if (!match) {
      return res.status(404).json({ success: false, code: 'REFUND_NOT_FOUND', message: 'Refund request not found.' });
    }
    return res.json({ success: true, data: match });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/refunds/:refundId/review', async (req: AuthRequest, res: Response) => {
  try {
    const { order, refund, idempotentReplay } = await reviewRefundRequest({
      refundId: req.params.refundId,
      orderId: req.body?.orderId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      action: req.body?.action ?? req.body?.status,
      reason: req.body?.reason,
      approvedAmount: req.body?.approvedAmount,
      requireAdminOnly: true,
    });
    return res.json({
      success: true,
      idempotentReplay,
      message: `Refund ${refund.refundReference} updated to ${refund.status}.`,
      data: {
        order: sanitizeOrderForCaller(order, 'admin'),
        refund: serializeRefundForCaller(refund, 'admin'),
      },
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to review refund request.' });
  }
});

router.post('/refunds/:refundId/initiate', async (req: AuthRequest, res: Response) => {
  try {
    const { order, refund, idempotentReplay } = await processVerifiedRefundRequest({
      refundId: req.params.refundId,
      orderId: req.body?.orderId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      reason: req.body?.reason,
      retry: req.body?.retry === true,
      providerConfirmed: req.body?.providerConfirmed,
      providerRefundReference: req.body?.providerRefundReference ?? req.body?.reference,
      requireAdminOnly: true,
    });
    return res.json({
      success: true,
      idempotentReplay,
      message:
        refund?.status === 'Pending'
          ? `Refund ${refund?.refundReference || ''} initiated with payment provider (${refund?.providerRefundReference || ''}); awaiting confirmation.`
          : `Refund ${refund?.refundReference || ''} updated to ${refund?.status || ''}.`,
      data: {
        order: sanitizeOrderForCaller(order, 'admin'),
        refund: serializeRefundForCaller(refund, 'admin'),
      },
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to initiate refund.' });
  }
});

router.post('/refunds/:refundId/sync', async (req: AuthRequest, res: Response) => {
  try {
    const result = await syncAdminRefundStatusFromProvider({
      refundId: req.params.refundId,
      orderId: req.body?.orderId,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
    });
    return res.json({
      success: true,
      synced: result.synced,
      alreadySettled: result.alreadySettled,
      message: result.message,
      data: {
        order: sanitizeOrderForCaller(result.order, 'admin'),
        refund: serializeRefundForCaller(result.refund, 'admin'),
      },
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message || 'Failed to sync refund status.' });
  }
});

router.post('/refunds/:refundId/mock-settle', async (req: AuthRequest, res: Response) => {
  try {
    if (resolveConfiguredPaymentProviderMode() !== 'mock') {
      return res.status(403).json({
        success: false,
        code: 'MOCK_MODE_ONLY',
        message: 'Mock refund settlement simulation is strictly disabled outside mock test mode.',
      });
    }
    const outcome = String(req.body?.outcome || 'processed').trim().toLowerCase();
    if (outcome !== 'processed' && outcome !== 'failed') {
      return res.status(400).json({
        success: false,
        message: 'Mock settlement outcome must be "processed" or "failed".',
      });
    }
    const list = await getAdminRefundsList({});
    const match = list.items.find((i) => i.refund.refundId === String(req.params.refundId || '').trim());
    if (!match) {
      return res.status(404).json({ success: false, code: 'REFUND_NOT_FOUND', message: 'Refund request not found.' });
    }
    if (!match.refund.providerRefundReference) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_PROVIDER_REFUND_REF',
        message: 'Initiate refund with mock provider before simulating webhook settlement.',
      });
    }
    const adapter = getActivePaymentProviderAdapter();
    if (adapter && adapter.isMockAdapter) {
      (adapter as MockPaymentProviderAdapter).setMockRefundOutcome(
        match.refund.providerRefundReference,
        outcome,
        outcome === 'failed'
          ? String(req.body?.reason || 'Simulated mock gateway refund failure.')
          : undefined
      );
    }

    const amountPaise = Math.round(
      Number(match.refund.approvedAmount ?? match.refund.requestedAmount ?? 0) * 100
    );
    const webhookSecret = resolveWebhookSecretEnv();
    const webhookPayload = {
      event: outcome === 'processed' ? 'refund.processed' : 'refund.failed',
      event_id: `evt_mock_${crypto.randomBytes(6).toString('hex')}`,
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        refund: {
          entity: {
            id: match.refund.providerRefundReference,
            entity: 'refund',
            amount: amountPaise,
            currency: 'INR',
            payment_id: match.order.providerPaymentId || match.refund.paymentReference,
            receipt: match.refund.refundReference,
            status: outcome,
            ...(outcome === 'failed'
              ? { error_description: String(req.body?.reason || 'Simulated sandbox bank reversal failure') }
              : {}),
            notes: {
              internalOrderId: match.order._id,
            },
          },
        },
      },
    };
    const rawBody = JSON.stringify(webhookPayload);
    const sigHeader = crypto.createHmac('sha256', webhookSecret).update(rawBody, 'utf8').digest('hex');

    const whResult = await handleOnlinePaymentWebhook({
      rawBody,
      signatureHeader: sigHeader,
      headerEventId: webhookPayload.event_id,
      sourceEndpoint: '/api/admin/refunds/mock-settle',
      enforceRawBody: true,
    });

    const refreshed = await getAdminRefundsList({});
    const updatedMatch = refreshed.items.find(
      (i) => i.refund.refundId === match.refund.refundId
    );
    return res.json({
      success: true,
      message:
        outcome === 'processed'
          ? 'Mock refund.processed webhook verified and settled.'
          : 'Mock refund.failed webhook verified and recorded.',
      data: {
        order: whResult.order ? sanitizeOrderForCaller(whResult.order, 'admin') : null,
        refund: updatedMatch?.refund || match.refund,
      },
    });
  } catch (error: any) {
    if (error instanceof PaymentError || error instanceof CancellationRefundError) {
      return res.status((error as any).statusCode).json({
        success: false,
        code: (error as any).code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// 5. Review Moderation
// -------------------------------------------------------------
router.get('/reviews', async (req: AuthRequest, res: Response) => {
  try {
    const { q, status, rating, reviewType } = req.query;

    const [reviews, businesses, products] = await Promise.all([
      Review.find().sort({ createdAt: -1 }),
      Business.find().select('_id name').lean(),
      Product.find().select('_id name').lean(),
    ]);

    const businessMap = new Map(businesses.map((b: any) => [String(b._id), b.name]));
    const productMap = new Map(products.map((p: any) => [String(p._id), p.name]));

    let enriched = reviews.map((r: any) => {
      const obj = typeof r.toObject === 'function' ? r.toObject() : { ...r };
      return {
        ...obj,
        reviewType: obj.reviewType === 'product' ? 'product' : 'business',
        businessName: businessMap.get(String(obj.business)) || 'Store',
        productName: obj.product ? productMap.get(String(obj.product)) || 'Removed Product' : '',
        ownerResponse:
          typeof obj.ownerResponse === 'object' && obj.ownerResponse !== null
            ? obj.ownerResponse.text || ''
            : obj.ownerResponse || null,
      };
    });

    if (reviewType && reviewType !== 'all') {
      enriched = enriched.filter(r => r.reviewType === String(reviewType));
    }

    if (status && status !== 'all') {
      if (status === 'reported') {
        enriched = enriched.filter(r => (r.reportCount || 0) > 0 || (Array.isArray(r.reports) && r.reports.length > 0));
      } else {
        enriched = enriched.filter(r => (r.status || 'published') === String(status));
      }
    }

    if (rating && rating !== 'all') {
      const star = parseInt(String(rating), 10);
      if (!isNaN(star)) {
        enriched = enriched.filter(r => r.rating === star);
      }
    }

    if (q) {
      const queryStr = String(q).toLowerCase().trim();
      enriched = enriched.filter(
        r =>
          (r.comment || '').toLowerCase().includes(queryStr) ||
          (r.title || '').toLowerCase().includes(queryStr) ||
          (r.customerName || '').toLowerCase().includes(queryStr) ||
          (r.businessName || '').toLowerCase().includes(queryStr) ||
          (r.productName || '').toLowerCase().includes(queryStr) ||
          (r.variantName || '').toLowerCase().includes(queryStr)
      );
    }

    return res.json({
      success: true,
      data: enriched,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Moderate review (publish/approve, pending, flag, reject, hide) with consistent criteria & history
router.put('/reviews/:id/moderate', async (req: AuthRequest, res: Response) => {
  try {
    const { status, reason, category } = req.body || {};
    if (!['published', 'pending', 'flagged', 'rejected', 'hidden'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be published, pending, flagged, rejected, or hidden.',
      });
    }

    const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
    if (['rejected', 'hidden', 'flagged'].includes(status) && cleanReason.length < 5) {
      return res.status(400).json({
        success: false,
        message: 'A moderation reason of at least 5 characters is required when rejecting, hiding, or flagging a review.',
      });
    }

    const cleanCategory =
      typeof category === 'string' && (MODERATION_CATEGORIES as readonly string[]).includes(category)
        ? category
        : status === 'published'
          ? 'policy_compliant'
          : 'other';

    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    const previousStatus = review.status || 'published';
    const moderatorName = req.user?.name || req.user?.email || 'Administrator';
    const history = Array.isArray(review.moderationHistory) ? review.moderationHistory : [];

    history.push({
      previousStatus,
      newStatus: status,
      category: cleanCategory,
      reason: cleanReason || (status === 'published' ? 'Approved / published under platform criteria' : ''),
      moderator: moderatorName,
      moderatorRole: req.user?.role || 'admin',
      timestamp: new Date(),
    });

    review.status = status;
    review.moderationCategory = cleanCategory;
    review.moderationReason = cleanReason;
    review.moderatedBy = moderatorName;
    review.moderatedAt = new Date();
    review.moderationHistory = history;

    await review.save();

    // Recalculate published aggregate rating for the associated product or business
    await recalculateReviewTargetRating(review);
    await recordAuditLog(req, 'review.moderate', 'review', String(review._id), {
      reviewType: review.reviewType || 'business',
      previousStatus,
      newStatus: status,
      category: cleanCategory,
      reason: cleanReason,
    });

    return res.json({
      success: true,
      message: `Review marked as ${status}.`,
      data: review,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete review permanently
router.delete('/reviews/:id', async (req: AuthRequest, res: Response) => {
  try {
    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found.' });
    }

    await Review.findByIdAndDelete(req.params.id);
    await recalculateReviewTargetRating(review);
    await recordAuditLog(req, 'review.delete', 'review', String(req.params.id), {
      reviewType: review.reviewType || 'business',
      businessId: review.business,
      productId: review.product || null,
    });

    return res.json({
      success: true,
      message: 'Review permanently removed and rating summary updated.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// 6. Administrative & SuperAdmin Settings + Audit Logs
// -------------------------------------------------------------
router.get('/settings', async (_req: AuthRequest, res: Response) => {
  try {
    let settings = await PlatformSetting.findOne({ key: 'global' });
    if (!settings) {
      settings = await PlatformSetting.create({ key: 'global' });
    }
    return res.json({ success: true, data: settings });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/settings', async (req: AuthRequest, res: Response) => {
  try {
    if (!isSuperAdminRole(req.user!.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only a SuperAdmin can modify sensitive platform settings.',
      });
    }

    const {
      maintenanceMode,
      allowNewRegistrations,
      allowMerchantOnboarding,
      requireManualBusinessApproval,
      supportEmail,
      defaultCommissionRate,
      commissionEnabled,
      commissionBasis,
      commissionRoundingMode,
      commissionRefundPolicy,
      razorpayRouteEnabled,
      payoutProviderConfigured,
      payoutProviderName,
    } = req.body || {};

    const updates: Record<string, any> = {
      updatedBy: req.user!.email || req.user!._id,
    };

    if (maintenanceMode !== undefined) updates.maintenanceMode = Boolean(maintenanceMode);
    if (allowNewRegistrations !== undefined) updates.allowNewRegistrations = Boolean(allowNewRegistrations);
    if (allowMerchantOnboarding !== undefined) updates.allowMerchantOnboarding = Boolean(allowMerchantOnboarding);
    if (requireManualBusinessApproval !== undefined) {
      updates.requireManualBusinessApproval = Boolean(requireManualBusinessApproval);
    }
    if (supportEmail !== undefined) {
      if (typeof supportEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail.trim())) {
        return res.status(400).json({ success: false, message: 'Please provide a valid support email address.' });
      }
      updates.supportEmail = supportEmail.trim().toLowerCase();
      updates['documentConfig.platformSupportEmail'] = updates.supportEmail;
    }
    if (commissionEnabled !== undefined) {
      updates.commissionEnabled = Boolean(commissionEnabled);
    }
    if (defaultCommissionRate !== undefined) {
      if (defaultCommissionRate === null || defaultCommissionRate === '') {
        updates.defaultCommissionRate = null;
      } else {
        const parsedRate = Number(defaultCommissionRate);
        if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
          return res.status(400).json({ success: false, message: 'defaultCommissionRate must be null or between 0 and 100.' });
        }
        updates.defaultCommissionRate = Number(parsedRate.toFixed(2));
      }
    }
    if (commissionBasis !== undefined) {
      if (!['order_total', 'product_subtotal_after_discount', 'subtotal_minus_discount_plus_tax'].includes(commissionBasis)) {
        return res.status(400).json({ success: false, message: 'Invalid commissionBasis value.' });
      }
      updates.commissionBasis = commissionBasis;
    }
    if (commissionRoundingMode !== undefined) {
      if (!['half_up', 'floor', 'ceil'].includes(commissionRoundingMode)) {
        return res.status(400).json({ success: false, message: 'Invalid commissionRoundingMode value.' });
      }
      updates.commissionRoundingMode = commissionRoundingMode;
    }
    if (commissionRefundPolicy !== undefined) {
      if (!['proportional_reversal', 'full_refund_only', 'no_reversal', 'pending_decision'].includes(commissionRefundPolicy)) {
        return res.status(400).json({ success: false, message: 'Invalid commissionRefundPolicy value.' });
      }
      updates.commissionRefundPolicy = commissionRefundPolicy;
    }
    if (razorpayRouteEnabled !== undefined) {
      updates.razorpayRouteEnabled = Boolean(razorpayRouteEnabled);
    }
    if (payoutProviderConfigured !== undefined) {
      updates.payoutProviderConfigured = Boolean(payoutProviderConfigured);
    }
    if (payoutProviderName !== undefined) {
      updates.payoutProviderName = typeof payoutProviderName === 'string' ? payoutProviderName.trim().slice(0, 80) : '';
    }

    const settings = await PlatformSetting.findOneAndUpdate(
      { key: 'global' },
      {
        $set: {
          ...updates,
          updatedByEmail: req.user!.email || '',
          updatedByRole: req.user!.role,
          lastUpdatedAt: new Date(),
        },
        $inc: { settingsVersion: 1 },
        $setOnInsert: { key: 'global' },
      },
      { upsert: true, returnDocument: 'after' }
    );

    invalidatePlatformSettingsCache();
    await recordAuditLog(req, 'platform_setting.update', 'platform_setting', 'global', updates);

    return res.json({
      success: true,
      message: 'Platform settings updated.',
      data: settings,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// SuperAdmin Comprehensive Platform Settings Endpoints
router.get('/superadmin/settings', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const overview = await getSuperAdminPlatformSettingsOverview();
    return res.json({ success: true, data: overview });
  } catch (error: any) {
    if (error instanceof PlatformSettingsServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to load platform settings.' });
  }
});

router.patch('/superadmin/settings', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(400).json({
    success: false,
    code: 'SECTION_ENDPOINT_REQUIRED',
    message:
      'Bulk unsectioned PATCH updates are blocked to prevent mass assignment. Use PUT /api/admin/superadmin/settings/:section.',
  });
});

router.put('/superadmin/settings/:section', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const overview = await updateSuperAdminPlatformSettingsSection(
      req.params.section as PlatformSettingsSection,
      req.body || {},
      {
        actorId: String(req.user!._id),
        actorEmail: req.user!.email || '',
        actorRole: req.user!.role,
      }
    );
    return res.json({
      success: true,
      message: 'Platform settings section updated cleanly.',
      data: overview,
    });
  } catch (error: any) {
    if (error instanceof PlatformSettingsServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to update platform settings.' });
  }
});

router.post('/superadmin/settings/reset', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const overview = await resetSuperAdminPlatformSettingsSection(
      req.body?.section,
      {
        actorId: String(req.user!._id),
        actorEmail: req.user!.email || '',
        actorRole: req.user!.role,
      },
      typeof req.body?.reason === 'string' ? req.body.reason : ''
    );
    return res.json({
      success: true,
      message: 'Settings section reset to safe defaults.',
      data: overview,
    });
  } catch (error: any) {
    if (error instanceof PlatformSettingsServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to reset platform settings.' });
  }
});

router.post('/superadmin/settings/test-email', async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdminOnly(req, res)) return;
    const result = await sendTestPlatformEmail(req.body?.recipientEmail, {
      actorId: String(req.user!._id),
      actorEmail: req.user!.email || '',
      actorRole: req.user!.role,
    });
    return res.json({
      success: true,
      message: `Test notification email sent to ${result.recipientEmail}.`,
      data: result,
    });
  } catch (error: any) {
    if (error instanceof PlatformSettingsServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to dispatch test email.' });
  }
});

router.get('/audit-logs', async (req: AuthRequest, res: Response) => {
  try {
    if (!isSuperAdminRole(req.user!.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only a SuperAdmin can inspect platform audit logs.',
      });
    }

    const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(100).lean();
    return res.json({
      success: true,
      data: logs.map((l: any) => ({
        ...l,
        details: sanitizeAuditPayload(l.details || {}),
        previousValue: sanitizeAuditPayload(l.previousValue),
        newValue: sanitizeAuditPayload(l.newValue),
      })),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.patch('/audit-logs/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'IMMUTABLE_AUDIT_LOG',
    message: 'Audit log records are strictly append-only and cannot be modified.',
  });
});

router.delete('/audit-logs/:id', (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  return res.status(403).json({
    success: false,
    code: 'IMMUTABLE_AUDIT_LOG',
    message: 'Audit log records are strictly append-only and cannot be deleted.',
  });
});

router.get('/monitoring/summary', async (req: AuthRequest, res: Response) => {
  if (!requireSuperAdminOnly(req, res)) return;
  try {
    const [readiness, summary] = await Promise.all([
      getReadinessReport(),
      Promise.resolve(getMonitoringSummarySnapshot()),
    ]);
    return res.json({
      success: true,
      data: {
        readiness,
        ...summary,
      },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to load monitoring summary.',
    });
  }
});

// Admin Financial Commission & Settlement Governance
async function handleBusinessFinancialConfigUpdate(req: AuthRequest, res: Response) {
  try {
    const business = await Business.findById(req.params.id).select('+settlementConfig.linkedAccountId');
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const { commissionRate, settlementConfig } = req.body || {};
    const updates: Record<string, any> = {};

    if (commissionRate !== undefined) {
      if (commissionRate === null || commissionRate === '') {
        updates.commissionRate = null;
      } else {
        const parsedRate = Number(commissionRate);
        if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100) {
          return res.status(400).json({ success: false, message: 'commissionRate must be null or between 0 and 100.' });
        }
        updates.commissionRate = Number(parsedRate.toFixed(2));
      }
    }

    if (settlementConfig && typeof settlementConfig === 'object') {
      const prev = (business as any).settlementConfig || {};
      const rawMasked =
        typeof settlementConfig.maskedAccountNumber === 'string'
          ? settlementConfig.maskedAccountNumber.trim().replace(/\s+/g, '')
          : '';
      const safeLast4Masked = rawMasked
        ? `XXXX${rawMasked.slice(-4)}`
        : prev.maskedAccountNumber || '';
      const validFreqs = ['inherit', 'manual', 'daily', 'weekly', 'biweekly', 'monthly'];
      const validLinkedStatuses = ['not_configured', 'pending_verification', 'verified', 'rejected'];
      const nextLinkedId =
        typeof settlementConfig.linkedAccountId === 'string'
          ? settlementConfig.linkedAccountId.trim().slice(0, 80)
          : prev.linkedAccountId;
      const nextLinkedStatus = validLinkedStatuses.includes(settlementConfig.linkedAccountStatus)
        ? settlementConfig.linkedAccountStatus
        : prev.linkedAccountStatus || 'not_configured';

      updates.settlementConfig = {
        scheduleLabel: typeof settlementConfig.scheduleLabel === 'string'
          ? settlementConfig.scheduleLabel.trim().slice(0, 80)
          : prev.scheduleLabel || 'Admin Managed Settlement',
        minimumPayoutAmount: settlementConfig.minimumPayoutAmount !== undefined
          ? Math.max(0, Number(settlementConfig.minimumPayoutAmount) || 0)
          : Number(prev.minimumPayoutAmount || 0),
        settlementFrequency: validFreqs.includes(settlementConfig.settlementFrequency)
          ? settlementConfig.settlementFrequency
          : prev.settlementFrequency || 'inherit',
        holdPeriodDays:
          settlementConfig.holdPeriodDays === null || settlementConfig.holdPeriodDays === ''
            ? null
            : settlementConfig.holdPeriodDays !== undefined
              ? Math.max(0, Math.min(365, Math.round(Number(settlementConfig.holdPeriodDays) || 0)))
              : prev.holdPeriodDays ?? null,
        payoutMethodStatus: ['not_configured', 'pending_verification', 'verified'].includes(
          settlementConfig.payoutMethodStatus
        )
          ? settlementConfig.payoutMethodStatus
          : prev.payoutMethodStatus || 'not_configured',
        payoutAccountSummary: typeof settlementConfig.payoutAccountSummary === 'string'
          ? settlementConfig.payoutAccountSummary.trim().slice(0, 120)
          : prev.payoutAccountSummary || '',
        accountHolderName: typeof settlementConfig.accountHolderName === 'string'
          ? settlementConfig.accountHolderName.trim().slice(0, 80)
          : prev.accountHolderName || '',
        maskedAccountNumber: safeLast4Masked,
        bankName: typeof settlementConfig.bankName === 'string'
          ? settlementConfig.bankName.trim().slice(0, 80)
          : prev.bankName || '',
        ...(nextLinkedId !== undefined ? { linkedAccountId: nextLinkedId } : {}),
        linkedAccountStatus: nextLinkedStatus,
        routeEligible:
          settlementConfig.routeEligible !== undefined
            ? Boolean(settlementConfig.routeEligible)
            : Boolean(prev.routeEligible),
      };
    }

    const prevRate = typeof (business as any).commissionRate === 'number' ? (business as any).commissionRate : null;
    const updated = await Business.findByIdAndUpdate(
      business._id,
      { $set: updates },
      { returnDocument: 'after' }
    )
      .select('+settlementConfig.linkedAccountId')
      .lean();

    if (updates.commissionRate !== undefined && prevRate !== updates.commissionRate) {
      await PlatformSetting.findOneAndUpdate(
        { key: 'global' },
        {
          $setOnInsert: { key: 'global' },
          $push: {
            commissionConfigHistory: {
              scope: 'business_override',
              targetId: String(business._id),
              targetName: business.name,
              previousConfig: { commissionRate: prevRate },
              newConfig: { commissionRate: updates.commissionRate },
              effectiveFrom: new Date(),
              changedBy: String(req.user!._id),
              changedByEmail: req.user!.email || '',
              changedByRole: req.user!.role,
              reason: typeof req.body?.reason === 'string' && req.body.reason.trim()
                ? req.body.reason.trim().slice(0, 250)
                : `Merchant override updated for ${business.name}`,
              timestamp: new Date(),
            },
          },
        },
        { upsert: true }
      );
    }

    await recordAuditLog(req, 'business.financial_config_update', 'business', String(business._id), {
      ...(updates.commissionRate !== undefined ? { commissionRate: updates.commissionRate } : {}),
      ...(updates.settlementConfig
        ? { settlementConfig: sanitizeSettlementConfigForViewer(updates.settlementConfig) }
        : {}),
    });

    return res.json({
      success: true,
      message: 'Merchant financial configuration updated.',
      data: updated
        ? {
            ...updated,
            settlementConfig: sanitizeSettlementConfigForViewer((updated as any).settlementConfig),
          }
        : updated,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

router.put('/businesses/:id/financial-config', handleBusinessFinancialConfigUpdate);

router.get('/settlements/config', async (_req: AuthRequest, res: Response) => {
  try {
    const overview = await getAdminSettlementConfigOverview();
    return res.json({ success: true, data: overview });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/settlements/config', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateAdminSettlementConfig(req.body || {}, {
      actorId: String(req.user!._id),
      actorEmail: req.user!.email || '',
      actorRole: req.user!.role,
    });
    return res.json({
      success: true,
      message: 'Platform settlement policy updated.',
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/settlements/balances', async (_req: AuthRequest, res: Response) => {
  try {
    const balances = await getAdminMerchantPayableBalances();
    return res.json({ success: true, data: balances });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/settlements/export', async (req: AuthRequest, res: Response) => {
  try {
    const { filename, csv } = await exportAdminSettlementsCsv({
      businessId: typeof req.query.businessId === 'string' ? req.query.businessId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(csv);
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/settlements', async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAdminSettlementsDashboard({
      businessId: typeof req.query.businessId === 'string' ? req.query.businessId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      reconciliationStatus:
        typeof req.query.reconciliationStatus === 'string' ? req.query.reconciliationStatus : undefined,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 25,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/settlements/:id', async (req: AuthRequest, res: Response) => {
  try {
    const data = await getAdminSettlementDetail(req.params.id);
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/settlements', async (req: AuthRequest, res: Response) => {
  try {
    const idemHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idemHeader === 'string'
        ? idemHeader
        : Array.isArray(idemHeader)
          ? idemHeader[0]
          : req.body?.idempotencyKey;

    const settlement = await createAdminSettlementBatch({
      businessId: req.body?.businessId,
      orderIds: req.body?.orderIds,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      deductions: req.body?.deductions,
      notes: req.body?.notes,
      initialStatus: req.body?.initialStatus,
      idempotencyKey,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
    });
    return res.status(201).json({
      success: true,
      message: 'Settlement batch generated successfully.',
      data: settlement,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/settlements/:id/review', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await reviewAdminSettlement(
      req.params.id,
      { action: req.body?.action, reason: req.body?.reason },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Settlement updated to "${updated.status}".`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/settlements/:id/initiate-payout', async (req: AuthRequest, res: Response) => {
  try {
    const idemHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idemHeader === 'string'
        ? idemHeader
        : Array.isArray(idemHeader)
          ? idemHeader[0]
          : req.body?.idempotencyKey;

    const updated = await initiateAdminSettlementPayout(
      req.params.id,
      {
        idempotencyKey,
        reason: req.body?.reason,
        simulatedOutcome: req.body?.simulatedOutcome,
      },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Payout status: "${updated?.status}".`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/settlements/:id/sync', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await syncAdminSettlementPayoutStatus(req.params.id, {
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
    });
    return res.json({
      success: true,
      message: `Settlement synchronized ("${updated?.status}").`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/settlements/:id/reconcile', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await reconcileAdminSettlement(
      req.params.id,
      {
        providerReference: req.body?.providerReference,
        providerAmount: req.body?.providerAmount,
        providerOutcome: req.body?.providerOutcome,
        note: req.body?.note,
      },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Reconciliation status: "${updated?.reconciliation?.status || 'checked'}".`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/settlements/:id/retry', async (req: AuthRequest, res: Response) => {
  try {
    const retried = await retryAdminFailedSettlement(
      req.params.id,
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      },
      {
        notes: req.body?.notes,
        initialStatus: req.body?.initialStatus,
      }
    );
    return res.status(201).json({
      success: true,
      message: `Created safe retry settlement ${retried?.settlementNumber}.`,
      data: retried,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/settlements/:id/mock-settle', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await simulateMockSettlementOutcome(
      req.params.id,
      {
        outcome: req.body?.outcome,
        amount: req.body?.amount,
        reason: req.body?.reason,
      },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email,
      }
    );
    return res.json({
      success: true,
      message: `Simulated sandbox outcome "${req.body?.outcome}".`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/settlements/:id/status', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateAdminSettlementStatus({
      settlementId: req.params.id,
      targetStatus: req.body?.status,
      confirmed: req.body?.confirmed,
      payoutReference: req.body?.payoutReference,
      reason: req.body?.reason,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorEmail: req.user!.email,
    });
    return res.json({
      success: true,
      message: `Settlement status updated to "${updated.status}".`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ─── Commission Management Configuration & Platform Dashboard ──────────────

router.get('/commissions/config', async (_req: AuthRequest, res: Response) => {
  try {
    const overview = await getAdminCommissionConfigOverview();
    return res.json({ success: true, data: overview });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/commissions/config', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateAdminCommissionConfig(
      {
        defaultCommissionRate: req.body?.defaultCommissionRate,
        commissionEnabled: req.body?.commissionEnabled,
        commissionBasis: req.body?.commissionBasis,
        commissionRoundingMode: req.body?.commissionRoundingMode,
        commissionRefundPolicy: req.body?.commissionRefundPolicy,
        razorpayRouteEnabled: req.body?.razorpayRouteEnabled,
        effectiveFrom: req.body?.effectiveFrom,
        clearScheduled: req.body?.clearScheduled,
        reason: req.body?.reason,
      },
      {
        actorId: String(req.user!._id),
        actorEmail: req.user!.email || '',
        actorRole: req.user!.role,
      }
    );
    return res.json({
      success: true,
      message: updated.config.scheduledCommissionConfig
        ? 'Commission configuration scheduled/updated.'
        : 'Commission configuration updated.',
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/categories/:id/commission', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateAdminCategoryCommission(
      req.params.id,
      {
        commissionRate: req.body?.commissionRate,
        reason: req.body?.reason,
      },
      {
        actorId: String(req.user!._id),
        actorEmail: req.user!.email || '',
        actorRole: req.user!.role,
      }
    );
    return res.json({
      success: true,
      message: `Category commission rule updated for "${updated.name}".`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/commissions/dashboard', async (req: AuthRequest, res: Response) => {
  try {
    const dashboard = await getAdminCommissionDashboard({
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      businessId: typeof req.query.businessId === 'string' ? req.query.businessId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    return res.json({ success: true, data: dashboard });
  } catch (error: any) {
    if (error instanceof EarningsError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/documents', async (req: AuthRequest, res: Response) => {
  try {
    const data = await searchAdminFinancialDocuments({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      documentType: typeof req.query.documentType === 'string' ? req.query.documentType : undefined,
      generationStatus:
        typeof req.query.generationStatus === 'string' ? req.query.generationStatus : undefined,
      paymentStatus: typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : undefined,
      businessId: typeof req.query.businessId === 'string' ? req.query.businessId : undefined,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/documents/config', async (_req: AuthRequest, res: Response) => {
  try {
    const data = await getAdminDocumentConfig();
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/documents/config', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await updateAdminDocumentConfig(
      {
        invoicePrefix: req.body?.invoicePrefix,
        receiptPrefix: req.body?.receiptPrefix,
        refundPrefix: req.body?.refundPrefix,
        creditNotePrefix: req.body?.creditNotePrefix,
        platformBrandName: req.body?.platformBrandName,
        platformSupportEmail: req.body?.platformSupportEmail,
      },
      {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email || '',
      }
    );
    return res.json({
      success: true,
      message: 'Document numbering & branding settings updated.',
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/documents/:docId/pdf', async (req: AuthRequest, res: Response) => {
  try {
    const rendered = await generateAndRecordPdfForDocument({
      documentId: req.params.docId,
      actor: {
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorEmail: req.user!.email || '',
      },
      simulateFailure: req.query.simulateFailure === 'true',
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${rendered.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Document-Number', rendered.document.documentNumber);
    return res.status(200).send(rendered.buffer);
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/documents/:docId/retry', async (req: AuthRequest, res: Response) => {
  try {
    const updated = await retryAdminDocumentGeneration(req.params.docId, {
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorEmail: req.user!.email || '',
    });
    return res.json({
      success: true,
      message: `Document ${updated.documentNumber} regenerated cleanly.`,
      data: updated,
    });
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.all('/documents/:docId', (req: AuthRequest, res: Response) => {
  if (['PUT', 'PATCH', 'DELETE', 'POST'].includes(req.method.toUpperCase())) {
    return res.status(405).json({
      success: false,
      code: 'DOCUMENT_IMMUTABLE',
      message: 'Issued financial documents are immutable and cannot be modified or deleted.',
    });
  }
  return res.status(404).json({ success: false, message: 'Endpoint not found.' });
});

export default router;
