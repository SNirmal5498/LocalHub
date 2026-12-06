import { IOrderPaymentGateway, IRefundRequest } from '../../models/Order.js';

/**
 * Returns non-sensitive payment gateway metadata tailored for the viewer role.
 * Never exposes gateway secrets, private keys, card digits, or raw webhook payloads.
 */
export function serializePaymentGatewayForCaller(
  pg: IOrderPaymentGateway | any,
  viewer: 'customer' | 'merchant' | 'admin'
) {
  if (!pg || typeof pg !== 'object') return null;

  const base = {
    providerKey: pg.providerKey || '',
    providerLabel: pg.providerLabel || '',
    isMockAdapter: Boolean(pg.isMockAdapter),
    status: pg.status || 'pending',
    providerMethod: pg.providerMethod || '',
    amount: Number(pg.amount || 0),
    currency: pg.currency || 'INR',
    verifiedAt: pg.verifiedAt || null,
    attemptCount: Number(pg.attemptCount || 0),
    maxAttempts: Number(pg.maxAttempts || 5),
    reconciliationState: pg.reconciliationState || 'none',
    reconciliationNote: pg.reconciliationNote || '',
    reconciliationUpdatedAt: pg.reconciliationUpdatedAt || null,
    lastError: pg.lastError || '',
  };

  if (viewer === 'merchant') {
    // Merchants see status, method, and verification timing cleanly—no sensitive transaction keys
    return {
      ...base,
      providerPaymentId: pg.providerPaymentId || null,
      activeReceiptReference: pg.activeReceiptReference || null,
    };
  }

  if (viewer === 'customer') {
    return {
      ...base,
      activeProviderOrderId: pg.activeProviderOrderId || null,
      activeReceiptReference: pg.activeReceiptReference || null,
      activeSessionExpiresAt: pg.activeSessionExpiresAt || null,
      providerOrderId: pg.providerOrderId || null,
      providerPaymentId: pg.providerPaymentId || null,
      attempts: Array.isArray(pg.attempts)
        ? pg.attempts.slice(-5).map((a: any) => ({
            attemptNumber: Number(a.attemptNumber || 1),
            receiptReference: a.receiptReference,
            amount: Number(a.amount || 0),
            currency: a.currency || 'INR',
            status: a.status,
            providerMethod: a.providerMethod || '',
            failureReason: a.failureReason || '',
            initiatedAt: a.initiatedAt,
            expiresAt: a.expiresAt || null,
            completedAt: a.completedAt || null,
          }))
        : [],
    };
  }

  // Admin: full auditability of references and attempts (still zero secrets or raw card data)
  return {
    ...base,
    amountPaise: Number(pg.amountPaise || 0),
    activeProviderOrderId: pg.activeProviderOrderId || null,
    activeReceiptReference: pg.activeReceiptReference || null,
    activeSessionExpiresAt: pg.activeSessionExpiresAt || null,
    providerOrderId: pg.providerOrderId || null,
    providerPaymentId: pg.providerPaymentId || null,
    verifiedSource: pg.verifiedSource || null,
    attempts: Array.isArray(pg.attempts) ? pg.attempts : [],
  };
}

function redactSensitiveText(raw: string): string {
  return raw
    .replace(/rzp_(?:test|live)_[a-zA-Z0-9]+/gi, '[REDACTED_KEY]')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[REDACTED_NUMBER]');
}

/**
 * Returns non-sensitive refund metadata tailored to caller role.
 * Customers and merchants never receive raw webhook/provider internals or secrets.
 */
export function serializeRefundForCaller(
  refund: IRefundRequest | any,
  viewer: 'customer' | 'merchant' | 'admin'
) {
  if (!refund || typeof refund !== 'object') return null;

  const history = Array.isArray(refund.history)
    ? refund.history.map((entry: any) => ({
        previousStatus: entry.previousStatus || null,
        newStatus: entry.newStatus,
        actorRole: entry.actorRole || 'system',
        ...(viewer === 'admin' ? { actor: entry.actor || '' } : {}),
        ...(entry.amount !== undefined && entry.amount !== null
          ? { amount: Number(entry.amount) }
          : {}),
        reason: entry.reason ? redactSensitiveText(String(entry.reason)) : '',
        reference: entry.reference || '',
        timestamp: entry.timestamp,
      }))
    : [];

  const base = {
    refundId: refund.refundId || null,
    refundReference: refund.refundReference || '',
    orderReference: refund.orderReference || '',
    paymentReference: refund.paymentReference || null,
    status: refund.status,
    reason: refund.reason || '',
    explanation: refund.explanation || '',
    merchantNote: refund.merchantNote || '',
    merchantNoteAt: refund.merchantNoteAt || null,
    requestedAmount: Number(refund.requestedAmount || 0),
    approvedAmount:
      refund.approvedAmount !== undefined && refund.approvedAmount !== null
        ? Number(refund.approvedAmount)
        : null,
    refundedAmount: Number(refund.refundedAmount || 0),
    currency: refund.currency || 'INR',
    refundType: refund.refundType || 'full',
    isMockAdapter: Boolean(refund.isMockAdapter),
    providerKey: refund.providerKey || null,
    requestedAt: refund.requestedAt,
    underReviewAt: refund.underReviewAt || null,
    reviewedByRole: refund.reviewedByRole || null,
    reviewedAt: refund.reviewedAt || null,
    reviewNotes: refund.reviewNotes ? redactSensitiveText(String(refund.reviewNotes)) : '',
    rejectionReason: refund.rejectionReason ? redactSensitiveText(String(refund.rejectionReason)) : '',
    initiatedAt: refund.initiatedAt || null,
    processedBy:
      refund.processedBy === 'gateway_webhook'
        ? 'gateway_webhook'
        : viewer === 'admin'
          ? refund.processedBy || null
          : null,
    processedAt: refund.processedAt || null,
    failedAt: refund.failedAt || null,
    failureReason: refund.failureReason ? redactSensitiveText(String(refund.failureReason)) : '',
    cancelledAt: refund.cancelledAt || null,
    cancellationReason: refund.cancellationReason || '',
    providerRefundReference: refund.providerRefundReference || null,
    providerRefundStatus: refund.providerRefundStatus || null,
    history,
  };

  if (viewer === 'admin') {
    const rawTx = refund.providerTransactionDetails;
    const safeTx =
      rawTx && typeof rawTx === 'object'
        ? {
            source: rawTx.source || null,
            providerKey: rawTx.providerKey || null,
            refundId: rawTx.refundId || null,
            eventId: rawTx.eventId || null,
            method: rawTx.method || null,
            reference: rawTx.reference || null,
            amount: rawTx.amount ?? null,
            currency: rawTx.currency || 'INR',
            status: rawTx.status || null,
          }
        : null;
    return {
      ...base,
      requestedBy: refund.requestedBy,
      underReviewBy: refund.underReviewBy || null,
      reviewedBy: refund.reviewedBy || null,
      initiatedBy: refund.initiatedBy || null,
      processedBy: refund.processedBy || null,
      cancelledBy: refund.cancelledBy || null,
      merchantNoteBy: refund.merchantNoteBy || null,
      providerTransactionDetails: safeTx,
    };
  }

  return base;
}
