import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import { User, Business, Product, Order, Review, Category, Notification, AuditLog, PlatformSetting } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { isAdminRole, isPrivilegedRole, isSuperAdminRole } from '../middleware/rbac.js';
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

const router = Router();

async function recordAuditLog(
  req: AuthRequest,
  action: string,
  targetType: 'user' | 'business' | 'order' | 'platform_setting' | 'category' | 'review',
  targetId: string,
  details: Record<string, any> = {}
) {
  try {
    await AuditLog.create({
      actor: String(req.user?._id || 'system'),
      actorRole: String(req.user?.role || 'unknown'),
      actorEmail: String(req.user?.email || ''),
      action,
      targetType,
      targetId: String(targetId || ''),
      details,
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

// Middleware: all admin routes require role 'admin'
router.use(authenticateToken, requireRole('admin'));

// -------------------------------------------------------------
// 1. Platform Analytics & Overview
// -------------------------------------------------------------
router.get('/analytics', async (req: AuthRequest, res: Response) => {
  try {
    const range = (req.query.range as string) || 'all';

    const now = new Date();
    let startDate: Date | null = null;
    if (range === 'today') {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (range === '7d') {
      startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (range === '30d') {
      startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    } else if (range === 'this_month') {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    // Fetch baseline collections
    const [allUsers, allBusinesses, allOrders, allReviews] = await Promise.all([
      User.find(),
      Business.find(),
      Order.find(),
      Review.find(),
    ]);

    // Filter orders and reviews if range is specified
    const orders = startDate
      ? allOrders.filter(o => new Date(o.createdAt) >= startDate!)
      : allOrders;

    const completedOrders = orders.filter(o => o.orderStatus === 'Completed');
    const pendingOrders = orders.filter(o => ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery'].includes(o.orderStatus));
    const cancelledOrders = orders.filter(o => ['Cancelled', 'Rejected'].includes(o.orderStatus));

    const totalGmv = completedOrders.reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);
    const averageOrderValue = completedOrders.length > 0 ? Number((totalGmv / completedOrders.length).toFixed(2)) : 0;

    // Business statuses
    const activeBusinesses = allBusinesses.filter(b => b.status === 'active');
    const pendingBusinesses = allBusinesses.filter(b => b.status === 'pending');
    const suspendedBusinesses = allBusinesses.filter(b => b.status === 'suspended');
    const rejectedBusinesses = allBusinesses.filter(b => b.status === 'rejected');

    // User breakdown
    const roleBreakdown = {
      customers: allUsers.filter(u => u.role === 'customer').length,
      owners: allUsers.filter(u => u.role === 'owner' || u.role === 'business_owner').length,
      admins: allUsers.filter(u => isAdminRole(u.role)).length,
    };

    // Category distribution
    const categoryCounts: Record<string, number> = {};
    allBusinesses.forEach(b => {
      if (b.category) {
        categoryCounts[b.category] = (categoryCounts[b.category] || 0) + 1;
      }
    });

    const categoriesChart = Object.entries(categoryCounts).map(([name, value]) => ({
      name,
      value,
    }));

    // Order status breakdown chart data
    const orderStatusCounts: Record<string, number> = {
      Completed: completedOrders.length,
      Pending: orders.filter(o => o.orderStatus === 'Pending').length,
      In_Progress: orders.filter(o => ['Accepted', 'Preparing', 'Ready', 'Out for Delivery'].includes(o.orderStatus)).length,
      Cancelled: cancelledOrders.length,
    };

    const orderStatusChart = Object.entries(orderStatusCounts).map(([status, count]) => ({
      status: status.replace('_', ' '),
      count,
    }));

    // Review counts
    const hiddenReviewsCount = allReviews.filter(r => r.status === 'hidden' || r.status === 'rejected').length;
    const flaggedReviewsCount = allReviews.filter(r => r.status === 'flagged' || (r.reportCount || 0) > 0).length;

    return res.json({
      success: true,
      data: {
        range,
        totalUsers: allUsers.length,
        totalBusinesses: allBusinesses.length,
        activeBusinesses: activeBusinesses.length,
        pendingBusinesses: pendingBusinesses.length,
        suspendedBusinesses: suspendedBusinesses.length,
        rejectedBusinesses: rejectedBusinesses.length,
        totalOrders: orders.length,
        completedOrders: completedOrders.length,
        pendingOrders: pendingOrders.length,
        cancelledOrders: cancelledOrders.length,
        totalGmv: Number(totalGmv.toFixed(2)),
        averageOrderValue,
        totalReviews: allReviews.length,
        hiddenReviews: hiddenReviewsCount,
        flaggedReviews: flaggedReviewsCount,
        roleBreakdown,
        categoriesChart,
        orderStatusChart,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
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
    const reason = req.body?.reason;
    const normalizedStatus = rawStatus === 'approved' ? 'active' : rawStatus;
    const allowedStatuses = [
      'draft',
      'pending',
      'under_review',
      'active',
      'changes_requested',
      'rejected',
      'suspended',
    ];

    if (!allowedStatuses.includes(normalizedStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be draft, pending, under_review, active (approved), changes_requested, rejected, or suspended.',
      });
    }

    // Require reason/feedback for rejection, suspension, or change requests
    if (
      ['suspended', 'rejected', 'changes_requested'].includes(normalizedStatus) &&
      (!reason || typeof reason !== 'string' || reason.trim().length < 3)
    ) {
      const verb =
        normalizedStatus === 'rejected'
          ? 'reject'
          : normalizedStatus === 'changes_requested'
            ? 'request changes on'
            : 'suspend';
      return res.status(400).json({
        success: false,
        message: `Clear feedback or reason (at least 3 characters) is required to ${verb} an application.`,
      });
    }

    const business = await Business.findById(req.params.id);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const cleanReason = (reason || '').trim();
    const adminIdentifier = req.user?.email || req.user?.name || 'Administrator';

    business.status = normalizedStatus;
    business.statusReason = cleanReason;
    business.reviewedBy = adminIdentifier;
    business.reviewedAt = new Date();
    if (!business.statusAudit) {
      business.statusAudit = [];
    }
    business.statusAudit.push({
      status: normalizedStatus,
      reason: cleanReason,
      changedBy: adminIdentifier,
      changedAt: new Date(),
    });

    await business.save();

    // Promote customer applicant -> owner ONLY upon administrator approval
    let promotedOwner = false;
    if (normalizedStatus === 'active') {
      const ownerAccount = await User.findById(business.owner);
      if (ownerAccount && ownerAccount.role === 'customer') {
        ownerAccount.role = 'owner';
        await ownerAccount.save();
        promotedOwner = true;
      }
    }

    await recordAuditLog(req, `business.status.${normalizedStatus}`, 'business', String(business._id), {
      businessName: business.name,
      status: normalizedStatus,
      reason: cleanReason,
      promotedOwner,
    });

    // Send notification to applicant / store owner
    let notificationTitle = 'Merchant Application Status Update';
    let notificationMessage = `Your merchant application for "${business.name}" is now marked as ${normalizedStatus}.`;

    if (normalizedStatus === 'under_review') {
      notificationTitle = 'Application Under Review';
      notificationMessage = `An administrator is reviewing your merchant application for "${business.name}".`;
    } else if (normalizedStatus === 'active') {
      notificationTitle = 'Merchant Application Approved!';
      notificationMessage = `Congratulations! Your storefront "${business.name}" is approved and live on LocalHub.`;
    } else if (normalizedStatus === 'changes_requested') {
      notificationTitle = 'Action Required: Changes Requested';
      notificationMessage = `Changes were requested for "${business.name}": ${cleanReason}`;
    } else if (normalizedStatus === 'rejected') {
      notificationTitle = 'Merchant Application Rejected';
      notificationMessage = `Your merchant application for "${business.name}" was rejected. Reason: ${cleanReason}`;
    } else if (normalizedStatus === 'suspended') {
      notificationTitle = 'Storefront Suspended';
      notificationMessage = `Your store "${business.name}" has been suspended. Reason: ${cleanReason}`;
    }

    await Notification.create({
      user: business.owner,
      title: notificationTitle,
      message: notificationMessage,
      type: 'message',
      relatedId: business._id,
      isRead: false,
    });

    return res.json({
      success: true,
      message: `Business status updated to ${normalizedStatus}.`,
      data: business,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// 3. Manage Users
// -------------------------------------------------------------
router.get('/users', async (req: AuthRequest, res: Response) => {
  try {
    const { q, role } = req.query;
    let users = await User.find().sort({ createdAt: -1 });

    if (role && role !== 'all') {
      if (role === 'owner') {
        users = users.filter(u => u.role === 'owner' || u.role === 'business_owner');
      } else if (role === 'admin') {
        users = users.filter(u => u.role === 'admin' || u.role === 'superadmin');
      } else {
        users = users.filter(u => u.role === role);
      }
    }

    if (q) {
      const queryStr = String(q).toLowerCase().trim();
      users = users.filter(u =>
        (u.name || '').toLowerCase().includes(queryStr) ||
        (u.email || '').toLowerCase().includes(queryStr) ||
        (u.phone || '').toLowerCase().includes(queryStr)
      );
    }

    const sanitized = users.map((u: any) => {
      const obj = typeof u.toObject === 'function' ? u.toObject() : { ...u };
      const { password, ...rest } = obj;
      return rest;
    });

    return res.json({
      success: true,
      data: sanitized,
    });
  } catch (error: any) {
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

    const userObj = newUser.toObject();
    delete userObj.password;

    return res.status(201).json({
      success: true,
      message: 'User created successfully.',
      data: userObj,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin updates a user (role, name, phone)
router.put('/users/:id', async (req: AuthRequest, res: Response) => {
  try {
    const userToUpdate = await User.findById(req.params.id);
    if (!userToUpdate) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const { role, name, phone, status } = req.body;

    if (
      (isPrivilegedRole(userToUpdate.role) || (role && isPrivilegedRole(String(role)))) &&
      !isSuperAdminRole(req.user!.role)
    ) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only a SuperAdmin can modify or assign admin or superadmin roles.',
      });
    }

    if (role !== undefined && !['customer', 'owner', 'business_owner', 'delivery_person', 'admin', 'superadmin'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role specified.' });
    }

    if (status !== undefined && !['active', 'suspended', 'disabled'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid account status specified.' });
    }

    if (status && status !== 'active' && String(req.params.id) === String(req.user!._id)) {
      return res.status(400).json({ success: false, message: 'You cannot suspend or disable your own account.' });
    }

    // Guard: Prevent demoting the last remaining superadmin or platform admin
    if (role && userToUpdate.role === 'superadmin' && role !== 'superadmin') {
      const superAdminCount = await User.countDocuments({ role: 'superadmin' });
      if (superAdminCount <= 1) {
        return res.status(400).json({
          success: false,
          message: 'Cannot revoke superadmin role. Platform requires at least one superadmin.',
        });
      }
    }

    if (role && userToUpdate.role === 'admin' && !isPrivilegedRole(role)) {
      const adminCount = await User.countDocuments({ role: { $in: ['admin', 'superadmin'] } });
      if (adminCount <= 1) {
        return res.status(400).json({
          success: false,
          message: 'Cannot revoke admin role. Platform requires at least one active administrator.',
        });
      }
    }

    if (role && ['customer', 'owner', 'business_owner', 'admin', 'superadmin'].includes(role)) {
      userToUpdate.role = role;
    }
    if (status && ['active', 'suspended', 'disabled'].includes(status)) {
      userToUpdate.status = status;
    }
    if (name && typeof name === 'string' && name.trim().length >= 2) {
      userToUpdate.name = name.trim();
    }
    if (phone !== undefined) {
      userToUpdate.phone = String(phone).trim();
    }

    await userToUpdate.save();

    const sanitized = userToUpdate.toObject();
    delete sanitized.password;

    return res.json({
      success: true,
      message: 'User account updated successfully.',
      data: sanitized,
    });
  } catch (error: any) {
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

    await User.findByIdAndDelete(req.params.id);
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
      updates.supportEmail = supportEmail.trim();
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
      { $set: updates, $setOnInsert: { key: 'global' } },
      { upsert: true, returnDocument: 'after' }
    );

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

router.get('/audit-logs', async (req: AuthRequest, res: Response) => {
  try {
    if (!isSuperAdminRole(req.user!.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only a SuperAdmin can inspect platform audit logs.',
      });
    }

    const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(100);
    return res.json({ success: true, data: logs });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin Financial Commission & Settlement Governance
router.put('/businesses/:id/financial-config', async (req: AuthRequest, res: Response) => {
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
});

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
