import { Router, Response, Request } from 'express';
import { Order, Business, Notification } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { isAdminRole, isMerchantRole as checkMerchantRole } from '../middleware/rbac.js';
import { createOrderWithInventory, OrderError } from '../services/order.service.js';
import { restockOrderInventoryOnce } from '../services/inventory.service.js';
import { escapeRegex } from '../utils/offerHelpers.js';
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

    const {
      businessId,
      items,
      deliveryType,
      deliveryAddressId,
      deliveryAddress,
      phone,
      notes,
      paymentMethod,
      couponCode,
    } = req.body;

    const order = await createOrderWithInventory({
      userId: req.user!._id,
      userName: req.user!.name,
      businessId,
      items,
      deliveryType,
      deliveryAddressId,
      deliveryAddress,
      phone,
      notes,
      paymentMethod,
      couponCode,
      fromCart: Boolean(req.body?.fromCart),
      rawBody: req.body,
    });

    return res.status(201).json({
      success: true,
      message: 'Order placed successfully!',
      data: order,
    });
  } catch (error: any) {
    if (error instanceof OrderError) {
      return res.status(error.statusCode).json({
        success: false,
        ...(error.code ? { code: error.code } : {}),
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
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

function parsePositiveInt(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return Math.min(parsed, max);
}

function serializeDashboardOrderSummary(order: any) {
  const obj = typeof order.toObject === 'function' ? order.toObject() : order;
  const items = Array.isArray(obj.items) ? obj.items : [];
  const itemCount = items.reduce((sum: number, item: any) => sum + (Number(item?.quantity) || 1), 0);
  return {
    _id: String(obj._id),
    orderNumber: obj.orderNumber,
    customerName: obj.customerName,
    business: obj.business,
    businessName: obj.businessName,
    itemCount,
    items: items.map((item: any) => ({
      product: item.product,
      variantId: item.variantId || null,
      variantName: item.variantName || '',
      variantSku: item.variantSku || '',
      sku: item.sku || '',
      image: item.image || '',
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    })),
    subtotal: obj.subtotal,
    discount: obj.discount,
    deliveryFee: Number(obj.deliveryFee || 0),
    deliveryZoneId: obj.deliveryZoneId || null,
    deliveryZoneName: obj.deliveryZoneName || '',
    deliverySnapshot: obj.deliverySnapshot || null,
    totalAmount: obj.totalAmount,
    deliveryType: obj.deliveryType,
    paymentMethod: obj.paymentMethod,
    paymentStatus: obj.paymentStatus,
    orderStatus: obj.orderStatus,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

const VALID_PAYMENT_FILTERS = new Set(['pending', 'paid', 'failed', 'refunded']);
const VALID_DELIVERY_FILTERS = new Set(['pickup', 'delivery']);
const EMPTY_ORDER_SUMMARY_COUNTS = {
  totalOrders: 0,
  newOrders: 0,
  processingOrders: 0,
  readyForPickupOrders: 0,
  readyForDeliveryOrders: 0,
  outForDeliveryOrders: 0,
  completedOrders: 0,
  cancelledOrders: 0,
  rejectedOrders: 0,
};

function parseDateBound(raw: unknown, bound: 'start' | 'end'): Date | null | 'invalid' {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  if (typeof raw !== 'string') return 'invalid';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T${bound === 'start' ? '00:00:00.000Z' : '23:59:59.999Z'}`);
    return Number.isNaN(d.getTime()) ? 'invalid' : d;
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? 'invalid' : d;
}

async function computeOrderSummaryCounts(baseScope: Record<string, any>) {
  const rows = await Order.aggregate([
    { $match: baseScope },
    {
      $group: {
        _id: { status: '$orderStatus', deliveryType: '$deliveryType' },
        count: { $sum: 1 },
      },
    },
  ]);

  const counts = { ...EMPTY_ORDER_SUMMARY_COUNTS };
  for (const row of rows) {
    const count = Number(row?.count || 0);
    const status = String(row?._id?.status || '');
    const deliveryType = String(row?._id?.deliveryType || '');
    counts.totalOrders += count;
    if (status === 'Pending') counts.newOrders += count;
    else if (status === 'Accepted' || status === 'Preparing') counts.processingOrders += count;
    else if (status === 'Ready') {
      if (deliveryType === 'delivery') counts.readyForDeliveryOrders += count;
      else counts.readyForPickupOrders += count;
    } else if (status === 'Out for Delivery') counts.outForDeliveryOrders += count;
    else if (status === 'Completed') counts.completedOrders += count;
    else if (status === 'Cancelled') counts.cancelledOrders += count;
    else if (status === 'Rejected') counts.rejectedOrders += count;
  }
  return counts;
}

async function queryScopedMerchantOrders(params: {
  baseScope: Record<string, any>;
  query: Request['query'];
}) {
  const { baseScope, query } = params;
  const {
    status,
    paymentStatus,
    deliveryType,
    fulfillment,
    q,
    search,
    dateFrom,
    dateTo,
    sort: rawSort,
    page: rawPage,
    limit: rawLimit,
    summary,
  } = query;

  const hasPagination = rawPage !== undefined || rawLimit !== undefined;
  const page = parsePositiveInt(rawPage, 1, 10000);
  const limit = parsePositiveInt(rawLimit, hasPagination ? 10 : 1000, 100);
  if (page === null || limit === null) {
    return { status: 400 as const, message: 'Invalid page or limit pagination parameter.' };
  }

  const filter: Record<string, any> = { ...baseScope };

  if (typeof status === 'string' && status.trim() && status !== 'all') {
    const s = status.trim();
    if (s === 'Processing') {
      filter.orderStatus = { $in: ['Accepted', 'Preparing'] };
    } else if (s === 'Ready for Pickup') {
      filter.orderStatus = 'Ready';
      filter.deliveryType = 'pickup';
    } else if (VALID_ORDER_STATUSES.includes(s)) {
      filter.orderStatus = s;
    } else {
      return { status: 400 as const, message: `Invalid order status filter "${s}".` };
    }
  }

  if (typeof paymentStatus === 'string' && paymentStatus.trim() && paymentStatus !== 'all') {
    const ps = paymentStatus.trim().toLowerCase();
    if (!VALID_PAYMENT_FILTERS.has(ps)) {
      return { status: 400 as const, message: `Invalid paymentStatus filter "${paymentStatus}".` };
    }
    filter.paymentStatus = ps;
  }

  const rawFulfillment =
    typeof deliveryType === 'string' && deliveryType.trim()
      ? deliveryType.trim()
      : typeof fulfillment === 'string' && fulfillment.trim()
        ? fulfillment.trim()
        : '';
  if (rawFulfillment && rawFulfillment !== 'all') {
    if (!VALID_DELIVERY_FILTERS.has(rawFulfillment)) {
      return { status: 400 as const, message: `Invalid fulfillment filter "${rawFulfillment}".` };
    }
    filter.deliveryType = rawFulfillment;
  }

  const parsedFrom = parseDateBound(dateFrom, 'start');
  if (parsedFrom === 'invalid') {
    return { status: 400 as const, message: 'Invalid dateFrom filter.' };
  }
  const parsedTo = parseDateBound(dateTo, 'end');
  if (parsedTo === 'invalid') {
    return { status: 400 as const, message: 'Invalid dateTo filter.' };
  }
  if (parsedFrom && parsedTo && parsedFrom > parsedTo) {
    return { status: 400 as const, message: 'Start date cannot be later than end date.' };
  }
  if (parsedFrom || parsedTo) {
    filter.createdAt = {
      ...(parsedFrom ? { $gte: parsedFrom } : {}),
      ...(parsedTo ? { $lte: parsedTo } : {}),
    };
  }

  const searchRaw =
    typeof q === 'string' && q.trim()
      ? q.trim()
      : typeof search === 'string' && search.trim()
        ? search.trim()
        : '';
  if (searchRaw) {
    const cleanQ = searchRaw.slice(0, 80);
    const rx = new RegExp(escapeRegex(cleanQ), 'i');
    filter.$or = [
      { orderNumber: rx },
      { _id: cleanQ },
      { customerName: rx },
      { phone: rx },
      { 'items.name': rx },
      { 'items.sku': rx },
      { 'items.variantSku': rx },
    ];
  }

  let sortSpec: Record<string, 1 | -1> = { createdAt: -1 };
  if (typeof rawSort === 'string' && rawSort.trim()) {
    switch (rawSort.trim()) {
      case 'newest':
        sortSpec = { createdAt: -1 };
        break;
      case 'oldest':
        sortSpec = { createdAt: 1 };
        break;
      case 'amount_desc':
      case 'value_desc':
        sortSpec = { totalAmount: -1, createdAt: -1 };
        break;
      case 'amount_asc':
      case 'value_asc':
        sortSpec = { totalAmount: 1, createdAt: -1 };
        break;
      default:
        return { status: 400 as const, message: `Invalid sort option "${rawSort}".` };
    }
  }

  const [total, orders, summaryCounts] = await Promise.all([
    Order.countDocuments(filter),
    hasPagination
      ? Order.find(filter).sort(sortSpec).skip((page - 1) * limit).limit(limit)
      : Order.find(filter).sort(sortSpec),
    computeOrderSummaryCounts(baseScope),
  ]);

  const data = summary === 'true' ? orders.map(serializeDashboardOrderSummary) : orders;

  return {
    status: 200 as const,
    body: {
      success: true,
      data,
      summaryCounts,
      pagination: {
        total,
        page,
        limit: hasPagination ? limit : total || 1,
        totalPages: hasPagination ? Math.max(1, Math.ceil(total / limit)) : 1,
        hasNextPage: hasPagination ? page * limit < total : false,
        hasPrevPage: hasPagination ? page > 1 : false,
      },
    },
  };
}

// Get orders across all businesses owned by the authenticated merchant (or all for Admin)
router.get('/merchant', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { businessId } = req.query;
    const baseScope: Record<string, any> = {};

    if (isAdminRole(req.user!.role)) {
      if (typeof businessId === 'string' && businessId.trim()) {
        baseScope.business = businessId.trim();
      }
      const result = await queryScopedMerchantOrders({ baseScope, query: req.query });
      if (result.status !== 200) {
        return res.status(result.status).json({ success: false, message: result.message });
      }
      return res.json(result.body);
    }

    const ownedBusinesses = await Business.find({
      owner: String(req.user!._id),
      isDeleted: { $ne: true },
    }).select('_id status');
    const activeOwnedBusinessIds = ownedBusinesses
      .filter(b => b.status === 'active')
      .map(b => String(b._id));
    const allOwnedBusinessIds = ownedBusinesses.map(b => String(b._id));

    if (typeof businessId === 'string' && businessId.trim()) {
      const requestedBusinessId = businessId.trim();
      if (!allOwnedBusinessIds.includes(requestedBusinessId)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. You do not own this business.',
        });
      }
      if (!activeOwnedBusinessIds.includes(requestedBusinessId)) {
        return res.status(403).json({
          success: false,
          message: 'Storefront must be approved and active to access merchant orders.',
        });
      }
      baseScope.business = requestedBusinessId;
    } else {
      if (activeOwnedBusinessIds.length === 0) {
        const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
        const limit = parsePositiveInt(req.query.limit, hasPagination ? 10 : 1000, 100) || 1;
        return res.json({
          success: true,
          data: [],
          summaryCounts: EMPTY_ORDER_SUMMARY_COUNTS,
          pagination: { total: 0, page: 1, limit: hasPagination ? limit : 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
        });
      }
      baseScope.business = { $in: activeOwnedBusinessIds };
    }

    const result = await queryScopedMerchantOrders({ baseScope, query: req.query });
    if (result.status !== 200) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.json(result.body);
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get orders for a business (Owning Merchant with active store, or Admin)
router.get('/business/:businessId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const isAdmin = isAdminRole(req.user!.role);
    if (!isAdmin && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
    }
    if (!isAdmin && business.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Storefront must be approved and active to access merchant orders.',
      });
    }

    const result = await queryScopedMerchantOrders({
      baseScope: { business: String(business._id) },
      query: req.query,
    });
    if (result.status !== 200) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.json(result.body);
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
      const restocked = await restockOrderInventoryOnce({
        orderId: String(cancelled._id),
        movementType: 'order_cancellation',
        reason: cleanReason,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email,
        actorRole: req.user!.role,
      });
      if (restocked) {
        cancelled.inventoryRestored = true;
      }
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

// Shared atomic status transition handler for /status, /accept, and /reject
async function executeOrderStatusTransition(params: {
  orderId: string;
  req: AuthRequest;
  res: Response;
  targetStatus: unknown;
  reason?: unknown;
  adminOverrideInput?: unknown;
  requireReasonForReject?: boolean;
}) {
  const { orderId, req, res, targetStatus, reason, adminOverrideInput, requireReasonForReject = true } = params;

  for (const field of [...PROTECTED_PAYMENT_BODY_FIELDS, 'paymentMethod'] as const) {
    if (req.body?.[field] !== undefined) {
      return res.status(400).json({
        success: false,
        message: `Payment status cannot be modified through the order status endpoint (protected field: "${field}").`,
      });
    }
  }

  const isAdmin = isAdminRole(req.user!.role);
  const isAdminOverride = adminOverrideInput === true;

  if (adminOverrideInput !== undefined && !isAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden. Only platform administrators can perform a status override.',
    });
  }

  if (typeof targetStatus !== 'string' || !VALID_ORDER_STATUSES.includes(targetStatus)) {
    return res.status(400).json({
      success: false,
      message: `Invalid status. Must be one of: ${VALID_ORDER_STATUSES.join(', ')}`,
    });
  }

  const cleanReason =
    typeof reason === 'string' ? reason.trim().slice(0, 300) : '';

  if (isAdminOverride && cleanReason.length < 5) {
    return res.status(400).json({
      success: false,
      message: 'An administrative status override requires a reason of at least 5 characters.',
    });
  }

  if (
    requireReasonForReject &&
    targetStatus === 'Rejected' &&
    !isAdminOverride &&
    cleanReason.length < 3
  ) {
    return res.status(400).json({
      success: false,
      message: 'A clear rejection reason (at least 3 characters) is required when rejecting an order.',
    });
  }

  const order = await Order.findById(orderId);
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

  if (targetStatus === order.orderStatus) {
    return res.status(400).json({
      success: false,
      message: `Order is already in "${order.orderStatus}" status.`,
    });
  }

  if (!isAdminOverride) {
    const allowedNext = getAllowedNextStatuses(order.orderStatus, order.deliveryType);
    if (!allowedNext.includes(targetStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status transition from "${order.orderStatus}" to "${targetStatus}" for ${order.deliveryType} order.`,
      });
    }
  }

  if (targetStatus === 'Out for Delivery' && order.deliveryType !== 'delivery') {
    return res.status(400).json({
      success: false,
      message: 'Pickup orders cannot transition to "Out for Delivery".',
    });
  }

  const historyReason = isAdminOverride
    ? `[Admin Override] ${cleanReason}`
    : cleanReason || (targetStatus === 'Accepted' ? 'Accepted by merchant' : '');

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, orderStatus: order.orderStatus },
    {
      $set: { orderStatus: targetStatus },
      $push: {
        statusHistory: {
          previousStatus: order.orderStatus,
          newStatus: targetStatus,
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
    order.orderStatus !== 'Completed' &&
    order.orderStatus !== 'Cancelled' &&
    order.orderStatus !== 'Rejected';
  if (wasNonTerminalInventoryHeld && (targetStatus === 'Cancelled' || targetStatus === 'Rejected')) {
    try {
      const restocked = await restockOrderInventoryOnce({
        orderId: String(updated._id),
        movementType: 'order_cancellation',
        reason: historyReason || `Order marked ${targetStatus}`,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email,
        actorRole: req.user!.role,
      });
      if (restocked) {
        updated.inventoryRestored = true;
      }
    } catch (restoreErr) {
      console.error(`[Order Status Stock Restore Error] Order ${updated._id}:`, restoreErr);
    }
  }

  try {
    const statusLabel =
      targetStatus === 'Ready' && order.deliveryType === 'pickup'
        ? 'Ready for Pickup'
        : targetStatus;
    const notifMessage =
      targetStatus === 'Rejected' && cleanReason
        ? `${business?.name || 'Store'} could not fulfill order #${order.orderNumber}: ${cleanReason}`
        : `${business?.name || 'Store'} has updated your order status to "${statusLabel}".`;

    await Notification.create({
      user: order.customer,
      title: `Order #${order.orderNumber} Status: ${statusLabel}`,
      message: notifMessage,
      type: 'order',
      relatedId: order._id,
      isRead: false,
    });
  } catch (notifyErr) {
    console.warn('[Order Status Notification Warning]:', notifyErr);
  }

  return res.json({
    success: true,
    message: `Order status updated to ${targetStatus}.`,
    data: updated,
  });
}

// Accept an incoming pending order (Owning Merchant or Admin; preserves existing checkout stock deduction)
router.post('/:id/accept', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    return await executeOrderStatusTransition({
      orderId: req.params.id,
      req,
      res,
      targetStatus: 'Accepted',
      reason: req.body?.reason,
      requireReasonForReject: true,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Reject a pending order with mandatory reason & idempotent stock restoration
router.post('/:id/reject', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    return await executeOrderStatusTransition({
      orderId: req.params.id,
      req,
      res,
      targetStatus: 'Rejected',
      reason: req.body?.reason,
      requireReasonForReject: true,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Record an active fulfillment/delivery progress note in statusHistory without altering state
router.post('/:id/progress', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    for (const field of [...PROTECTED_PAYMENT_BODY_FIELDS, 'paymentMethod'] as const) {
      if (req.body?.[field] !== undefined) {
        return res.status(400).json({
          success: false,
          message: `Payment fields cannot be modified through fulfillment progress endpoint (protected field: "${field}").`,
        });
      }
    }

    const cleanNote = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
    if (cleanNote.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'A fulfillment progress note of at least 3 characters is required.',
      });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const isAdmin = isAdminRole(req.user!.role);
    const business = await Business.findById(order.business);
    const isOwningMerchant = Boolean(business && String(business.owner) === String(req.user!._id));
    if (!isAdmin && !isOwningMerchant) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not own the business associated with this order.',
      });
    }

    if (['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot record progress updates on a ${order.orderStatus.toLowerCase()} order.`,
      });
    }

    const updated = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] } },
      {
        $push: {
          statusHistory: {
            previousStatus: order.orderStatus,
            newStatus: order.orderStatus,
            actor: String(req.user!._id),
            actorRole: req.user!.role,
            reason: cleanNote,
            timestamp: new Date(),
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: 'Order was concurrently updated. Please refresh and try again.',
      });
    }

    if (req.body?.notifyCustomer !== false) {
      try {
        await Notification.create({
          user: order.customer,
          title: `Order #${order.orderNumber} Update`,
          message: `${business?.name || 'Store'}: ${cleanNote}`,
          type: 'order',
          relatedId: order._id,
          isRead: false,
        });
      } catch (notifyErr) {
        console.warn('[Order Progress Notification Warning]:', notifyErr);
      }
    }

    return res.json({
      success: true,
      message: 'Fulfillment progress note recorded.',
      data: updated,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update order status (Owning Merchant or Admin only; keeps paymentStatus strictly separate)
router.put('/:id/status', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    return await executeOrderStatusTransition({
      orderId: req.params.id,
      req,
      res,
      targetStatus: req.body?.status,
      reason: req.body?.reason,
      adminOverrideInput: req.body?.adminOverride,
      requireReasonForReject: true,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Separate authorized payment confirmation & outcome endpoint (Owning Merchant or Admin only)
router.put('/:id/payment', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { paymentStatus, confirmed, reference, reason, refundAmount } = req.body || {};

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
        refundAmount,
      });

      const isPartialRefund =
        paymentStatus === 'refunded' && updated.paymentStatus === 'paid';

      return res.json({
        success: true,
        message: isPartialRefund
          ? `Partial refund recorded (₹${Number(updated.refundedAmount || 0).toFixed(2)} refunded).`
          : `Payment status updated to ${paymentStatus}.`,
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
