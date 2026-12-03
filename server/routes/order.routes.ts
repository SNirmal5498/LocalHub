import { Router, Response, Request } from 'express';
import { Order, Business, Notification } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { isAdminRole, isMerchantRole as checkMerchantRole } from '../middleware/rbac.js';
import { createOrderWithInventory, OrderError, restoreOrderInventory } from '../services/order.service.js';
import {
  confirmOfflinePayment,
  handleOnlinePaymentWebhook,
  PaymentError,
  updatePaymentOutcome,
} from '../services/payment.service.js';

const router = Router();

const PROTECTED_PAYMENT_BODY_FIELDS = [
  'paymentStatus',
  'paymentReference',
  'paymentConfirmedBy',
  'paymentConfirmedAt',
  'paymentHistory',
] as const;

// Place order (Customer)
router.post('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    for (const field of PROTECTED_PAYMENT_BODY_FIELDS) {
      if (req.body?.[field] !== undefined) {
        return res.status(400).json({
          success: false,
          message: `Protected payment field "${field}" cannot be supplied during order creation.`,
        });
      }
    }

    const { businessId, items, deliveryType, deliveryAddress, phone, notes, paymentMethod, couponCode } = req.body;

    const order = await createOrderWithInventory({
      userId: req.user!._id,
      userName: req.user!.name,
      businessId,
      items,
      deliveryType,
      deliveryAddress,
      phone,
      notes,
      paymentMethod,
      couponCode,
    });

    return res.status(201).json({
      success: true,
      message: 'Order placed successfully!',
      data: order,
    });
  } catch (error: any) {
    if (error instanceof OrderError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error('Order creation error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error placing order.' });
  }
});

// Online payment gateway webhook endpoint (disabled with 503 when no gateway is configured)
router.post('/webhook/payment', async (req: Request, res: Response) => {
  try {
    const signatureHeader = String(
      req.headers['x-payment-signature'] || req.headers['stripe-signature'] || req.headers['x-razorpay-signature'] || ''
    );
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
    const result = await handleOnlinePaymentWebhook({
      rawBody,
      signatureHeader,
      event: typeof req.body === 'object' ? req.body : undefined,
    });
    return res.json({ success: true, data: result });
  } catch (error: any) {
    if (error instanceof PaymentError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message || 'Webhook processing error.' });
  }
});

// Get customer orders
router.get('/my-orders', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const orders = await Order.find({ customer: req.user!._id }).sort({ createdAt: -1 });
    return res.json({
      success: true,
      data: orders,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get orders across all businesses owned by the authenticated merchant (or all for Admin)
router.get('/merchant', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { status, businessId } = req.query;
    const filter: Record<string, any> = {};

    if (typeof status === 'string' && status.trim() && status !== 'all') {
      filter.orderStatus = status.trim();
    }

    if (isAdminRole(req.user!.role)) {
      if (typeof businessId === 'string' && businessId.trim()) {
        filter.business = businessId.trim();
      }
      const orders = await Order.find(filter).sort({ createdAt: -1 });
      return res.json({
        success: true,
        data: orders,
      });
    }

    const ownedBusinesses = await Business.find({ owner: String(req.user!._id) }).select('_id');
    const ownedBusinessIds = ownedBusinesses.map(b => String(b._id));

    if (typeof businessId === 'string' && businessId.trim()) {
      const requestedBusinessId = businessId.trim();
      if (!ownedBusinessIds.includes(requestedBusinessId)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. You do not own this business.',
        });
      }
      filter.business = requestedBusinessId;
    } else {
      if (ownedBusinessIds.length === 0) {
        return res.json({ success: true, data: [] });
      }
      filter.business = { $in: ownedBusinessIds };
    }

    const orders = await Order.find(filter).sort({ createdAt: -1 });
    return res.json({
      success: true,
      data: orders,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get orders for a business (Owning Merchant or Admin)
router.get('/business/:businessId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const isAdmin = isAdminRole(req.user!.role);
    if (!isAdmin && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
    }

    const { status } = req.query;
    const filter: Record<string, any> = { business: String(business._id) };
    if (typeof status === 'string' && status.trim() && status !== 'all') {
      filter.orderStatus = status.trim();
    }

    const orders = await Order.find(filter).sort({ createdAt: -1 });
    return res.json({
      success: true,
      data: orders,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

const ORDER_STATUS_TRANSITIONS: Record<string, string[]> = {
  Pending: ['Accepted', 'Rejected', 'Cancelled'],
  Accepted: ['Preparing', 'Cancelled'],
  Preparing: ['Ready', 'Cancelled'],
  Ready: ['Out for Delivery', 'Completed', 'Cancelled'],
  'Out for Delivery': ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
  Rejected: [],
};

const VALID_ORDER_STATUSES = Object.keys(ORDER_STATUS_TRANSITIONS);

function getAllowedNextStatuses(currentStatus: string, deliveryType: string): string[] {
  if (currentStatus === 'Ready') {
    return deliveryType === 'delivery'
      ? ['Out for Delivery', 'Cancelled']
      : ['Completed', 'Cancelled'];
  }
  return ORDER_STATUS_TRANSITIONS[currentStatus] || [];
}

// Get single order (Order customer, owning merchant, or Admin)
router.get('/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const isCustomer = String(order.customer) === String(req.user!._id);
    const isAdmin = isAdminRole(req.user!.role);
    const isMerchantRole = checkMerchantRole(req.user!.role);

    let isOwningMerchant = false;
    if (isMerchantRole) {
      const business = await Business.findById(order.business);
      isOwningMerchant = Boolean(business && String(business.owner) === String(req.user!._id));
    }

    if (!isCustomer && !isOwningMerchant && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Unauthorized to view this order.' });
    }

    return res.json({
      success: true,
      data: order,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Customer-only pending order cancellation workflow
router.post('/:id/cancel', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    if (String(order.customer) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You can only cancel your own orders.' });
    }

    if (order.orderStatus !== 'Pending') {
      return res.status(400).json({
        success: false,
        message: 'This order has already been processed and cannot be cancelled.',
      });
    }

    const cleanReason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 300)
        : 'Cancelled by customer';

    const cancelled = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: 'Pending' },
      {
        $set: { orderStatus: 'Cancelled' },
        $push: {
          statusHistory: {
            previousStatus: 'Pending',
            newStatus: 'Cancelled',
            actor: String(req.user!._id),
            actorRole: req.user!.role,
            reason: cleanReason,
            timestamp: new Date(),
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!cancelled) {
      return res.status(409).json({
        success: false,
        message: 'This order has already been processed and cannot be cancelled.',
      });
    }

    try {
      await restoreOrderInventory(cancelled.items || []);
    } catch (restoreErr) {
      console.error(`[Order Cancel Stock Restore Error] Order ${cancelled._id}:`, restoreErr);
    }

    const business = await Business.findById(order.business);
    try {
      await Notification.create({
        user: order.customer,
        title: `Order #${order.orderNumber} Status: Cancelled`,
        message: `You cancelled your order with ${business?.name || 'the store'}.`,
        type: 'order',
        relatedId: order._id,
        isRead: false,
      });

      if (business) {
        await Notification.create({
          user: business.owner,
          title: `Order #${order.orderNumber} Cancelled by Customer`,
          message: `${order.customerName} cancelled their order.`,
          type: 'order',
          relatedId: order._id,
          isRead: false,
        });
      }
    } catch (notifyErr) {
      console.warn('[Order Cancel Notification Warning]:', notifyErr);
    }

    return res.json({
      success: true,
      message: 'Order cancelled successfully.',
      data: cancelled,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update order status (Owning Merchant or Admin only; keeps paymentStatus strictly separate)
router.put('/:id/status', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    for (const field of [...PROTECTED_PAYMENT_BODY_FIELDS, 'paymentMethod'] as const) {
      if (req.body?.[field] !== undefined) {
        return res.status(400).json({
          success: false,
          message: `Payment status cannot be modified through the order status endpoint (protected field: "${field}").`,
        });
      }
    }

    const isAdmin = isAdminRole(req.user!.role);
    const isAdminOverride = req.body?.adminOverride === true;

    if (req.body?.adminOverride !== undefined && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Only platform administrators can perform a status override.',
      });
    }

    const { status } = req.body;
    if (typeof status !== 'string' || !VALID_ORDER_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${VALID_ORDER_STATUSES.join(', ')}`,
      });
    }

    const cleanReason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';

    if (isAdminOverride && cleanReason.length < 5) {
      return res.status(400).json({
        success: false,
        message: 'An administrative status override requires a reason of at least 5 characters.',
      });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    // Verify ownership strictly from database records (never trust body businessId/merchantId)
    const business = await Business.findById(order.business);
    const isOwningMerchant = Boolean(business && String(business.owner) === String(req.user!._id));

    if (!isAdmin && !isOwningMerchant) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not own the business associated with this order.',
      });
    }

    if (status === order.orderStatus) {
      return res.status(400).json({
        success: false,
        message: `Order is already in "${order.orderStatus}" status.`,
      });
    }

    if (!isAdminOverride) {
      const allowedNext = getAllowedNextStatuses(order.orderStatus, order.deliveryType);
      if (!allowedNext.includes(status)) {
        return res.status(400).json({
          success: false,
          message: `Invalid status transition from "${order.orderStatus}" to "${status}" for ${order.deliveryType} order.`,
        });
      }
    }

    if (status === 'Out for Delivery' && order.deliveryType !== 'delivery') {
      return res.status(400).json({
        success: false,
        message: 'Pickup orders cannot transition to "Out for Delivery".',
      });
    }

    const historyReason = isAdminOverride ? `[Admin Override] ${cleanReason}` : cleanReason;

    const updated = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: order.orderStatus },
      {
        $set: { orderStatus: status },
        $push: {
          statusHistory: {
            previousStatus: order.orderStatus,
            newStatus: status,
            actor: String(req.user!._id),
            actorRole: req.user!.role,
            reason: historyReason,
            timestamp: new Date(),
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: 'Order status was concurrently modified. Please refresh and try again.',
      });
    }

    const wasNonTerminalInventoryHeld =
      order.orderStatus !== 'Cancelled' && order.orderStatus !== 'Rejected';
    if (wasNonTerminalInventoryHeld && (status === 'Cancelled' || status === 'Rejected')) {
      try {
        await restoreOrderInventory(updated.items || []);
      } catch (restoreErr) {
        console.error(`[Order Status Stock Restore Error] Order ${updated._id}:`, restoreErr);
      }
    }

    try {
      await Notification.create({
        user: order.customer,
        title: `Order #${order.orderNumber} Status: ${status}`,
        message: `${business?.name || 'Store'} has updated your order status to "${status}".`,
        type: 'order',
        relatedId: order._id,
        isRead: false,
      });
    } catch (notifyErr) {
      console.warn('[Order Status Notification Warning]:', notifyErr);
    }

    return res.json({
      success: true,
      message: `Order status updated to ${status}.`,
      data: updated,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Separate authorized payment confirmation & outcome endpoint (Owning Merchant or Admin only)
router.put('/:id/payment', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { paymentStatus, confirmed, reference, reason } = req.body || {};

    if (paymentStatus === 'paid') {
      if (confirmed !== true) {
        return res.status(400).json({
          success: false,
          message: 'Explicit payment confirmation (paymentStatus: "paid", confirmed: true) is required.',
        });
      }

      const updated = await confirmOfflinePayment({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        reference,
        reason,
      });

      return res.json({
        success: true,
        message: 'Payment confirmed successfully.',
        data: updated,
      });
    }

    if (paymentStatus === 'failed' || paymentStatus === 'refunded') {
      const updated = await updatePaymentOutcome({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        targetStatus: paymentStatus,
        reference,
        reason,
      });

      return res.json({
        success: true,
        message: `Payment status updated to ${paymentStatus}.`,
        data: updated,
      });
    }

    return res.status(400).json({
      success: false,
      message: 'Invalid paymentStatus update. Allowed targets: "paid" (with confirmed: true), "failed", or "refunded".',
    });
  } catch (error: any) {
    if (error instanceof PaymentError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
