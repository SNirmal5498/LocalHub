import { Order } from '../db/db.js';
import {
  CreateOrderInput,
  createOrderWithConfirmationResult,
  OrderCreationOutcome,
} from './order.service.js';
import {
  createOrResumeOnlinePaymentSession,
  PaymentError,
} from './payment.service.js';
import { sanitizeOrderForCaller } from './pickupOtp.service.js';

export interface CheckoutExecutionResult {
  order: any;
  idempotentReplay: boolean;
  updatedCart: Record<string, any> | null;
  paymentSession: Record<string, any> | null;
  paymentSessionError: string | null;
}

/**
 * Orchestrates complete checkout workflow:
 * 1. Validates cart/items, merchant ownership, stock, fulfillment, and backend pricing atomically.
 * 2. Creates pending Order + deducts/reserves inventory (with idempotency key deduplication).
 * 3. For online payment orders, creates/resumes the initial gateway payment order/session atomically.
 */
export async function executeUnifiedCheckout(
  input: CreateOrderInput
): Promise<CheckoutExecutionResult> {
  const outcome: OrderCreationOutcome = await createOrderWithConfirmationResult(input);
  let order = outcome.order;

  if (order.paymentMethod !== 'online') {
    return {
      order: sanitizeOrderForCaller(order, 'customer'),
      idempotentReplay: outcome.idempotentReplay,
      updatedCart: outcome.updatedCart,
      paymentSession: null,
      paymentSessionError: null,
    };
  }

  if (
    order.paymentStatus === 'paid' ||
    order.paymentStatus === 'refunded' ||
    ['Cancelled', 'Rejected', 'Completed'].includes(order.orderStatus)
  ) {
    return {
      order: sanitizeOrderForCaller(order, 'customer'),
      idempotentReplay: outcome.idempotentReplay,
      updatedCart: outcome.updatedCart,
      paymentSession: null,
      paymentSessionError: null,
    };
  }

  let paymentSession: Record<string, any> | null = null;
  let paymentSessionError: string | null = null;

  try {
    const cleanKey =
      typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
        ? `checkout-${input.idempotencyKey.trim()}`.slice(0, 128)
        : undefined;
    paymentSession = await createOrResumeOnlinePaymentSession({
      orderId: String(order._id),
      customerId: String(input.userId),
      idempotencyKey: cleanKey,
    });
    const refreshed = await Order.findById(String(order._id));
    if (refreshed) {
      order = refreshed;
    }
  } catch (err: any) {
    if (err instanceof PaymentError) {
      paymentSessionError = err.message;
    } else {
      paymentSessionError =
        err?.message ||
        'Online payment gateway could not initialize the session right now. You can safely retry payment.';
    }
    const updatedOnErr = await Order.findOneAndUpdate(
      { _id: String(order._id), paymentStatus: 'pending' },
      {
        $set: {
          'paymentGateway.status': 'failed',
          'paymentGateway.lastError': paymentSessionError,
        },
      },
      { returnDocument: 'after' }
    );
    if (updatedOnErr) {
      order = updatedOnErr;
    }
  }

  return {
    order: sanitizeOrderForCaller(order, 'customer'),
    idempotentReplay: outcome.idempotentReplay,
    updatedCart: outcome.updatedCart,
    paymentSession,
    paymentSessionError,
  };
}
