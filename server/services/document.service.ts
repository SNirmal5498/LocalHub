import {
  AuditLog,
  Business,
  DocumentSequence,
  FinancialDocument,
  Order,
  PlatformSetting,
} from '../db/db.js';
import { IFinancialDocument, FinancialDocumentType } from '../models/FinancialDocument.js';
import { isAdminRole } from '../middleware/rbac.js';
import { fromPaise, toPaise } from '../utils/currency.js';
import { PdfGenerationError, renderFinancialDocumentPdfBuffer } from './pdfDocument.service.js';

export class DocumentServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'DOCUMENT_ERROR') {
    super(message);
    this.name = 'DocumentServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface DocumentActor {
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}

function maskPhone(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/\D/g, '') : '';
  if (s.length >= 4) {
    return `******${s.slice(-4)}`;
  }
  return '';
}

function formatBillingAddressText(order: any): string {
  if (order?.deliveryType === 'pickup') {
    const pick = order.pickupSnapshot || {};
    const parts = [pick.businessName || order.businessName, pick.address, pick.city, pick.postalCode]
      .map(v => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean);
    return parts.length > 0 ? `Pickup: ${parts.join(', ')}` : 'In-Store Pickup';
  }
  const addr = order?.deliveryAddress;
  if (!addr || typeof addr !== 'object') return '';
  return [
    addr.houseNumber,
    addr.street,
    addr.area,
    addr.landmark ? `Near ${addr.landmark}` : '',
    addr.city,
    addr.state,
    addr.postalCode,
    addr.country,
  ]
    .map(v => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .join(', ');
}

async function resolveDocumentPlatformConfig() {
  const settings: any = await PlatformSetting.findOne({ key: 'global' }).lean();
  const dc = settings?.documentConfig || {};
  return {
    invoicePrefix: String(dc.invoicePrefix || 'LH-INV').trim() || 'LH-INV',
    receiptPrefix: String(dc.receiptPrefix || 'LH-RCT').trim() || 'LH-RCT',
    refundPrefix: String(dc.refundPrefix || 'LH-RFN').trim() || 'LH-RFN',
    creditNotePrefix: String(dc.creditNotePrefix || 'LH-CN').trim() || 'LH-CN',
    platformBrandName: String(dc.platformBrandName || 'LocalHub Marketplace').trim() || 'LocalHub Marketplace',
    platformSupportEmail:
      String(dc.platformSupportEmail || settings?.supportEmail || 'support@localhub.platform').trim(),
  };
}

/**
 * Concurrency-safe monotonic numbering sequence. Numbers are permanently reserved even if rendering fails.
 */
async function allocateUniqueDocumentNumber(docType: FinancialDocumentType): Promise<string> {
  const cfg = await resolveDocumentPlatformConfig();
  const prefixMap: Record<FinancialDocumentType, string> = {
    invoice: cfg.invoicePrefix,
    payment_receipt: cfg.receiptPrefix,
    refund_receipt: cfg.refundPrefix,
    credit_note: cfg.creditNotePrefix,
  };
  const prefix = prefixMap[docType];
  const year = new Date().getFullYear();
  const seqKey = `${docType}:${year}`;

  const counter: any = await DocumentSequence.findOneAndUpdate(
    { _id: seqKey },
    {
      $inc: { seq: 1 },
      $setOnInsert: { prefix, year },
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  const seqNum = Number(counter?.seq || 1);
  return `${prefix}-${year}-${String(seqNum).padStart(6, '0')}`;
}

function buildSellerAndCompliance(business: any, order: any) {
  const legalAddress = String(business?.address || order?.pickupSnapshot?.address || '').trim();
  const city = String(business?.city || '').trim();
  const state = String(business?.state || '').trim();
  const postalCode = String(business?.postalCode || '').trim();
  const country = String(business?.country || 'India').trim();
  const taxId = String(business?.registrationDetails?.taxId || '').trim();
  const licenseType = String(business?.registrationDetails?.licenseType || '').trim();
  const registrationNumber = String(business?.registrationDetails?.registrationNumber || '').trim();

  const sellerAddressPresent = Boolean(legalAddress && city);
  const sellerTaxIdPresent = Boolean(taxId.length >= 5);
  const taxConfigured = Boolean(
    order?.pricingSnapshot?.taxConfigured === true ||
      (typeof order?.taxAmount === 'number' && order.taxAmount > 0)
  );

  const missingFields: string[] = [];
  if (!sellerTaxIdPresent) {
    missingFields.push('Seller Tax ID / GSTIN is not registered or verified');
  }
  if (!sellerAddressPresent) {
    missingFields.push('Complete seller registered address is missing');
  }
  if (!taxConfigured) {
    missingFields.push('Tax rules are not configured for this order');
  }

  const isTaxInvoice = Boolean(sellerTaxIdPresent && sellerAddressPresent && taxConfigured);

  return {
    isTaxInvoice,
    complianceFlags: {
      sellerAddressPresent,
      sellerTaxIdPresent,
      taxConfigured,
      missingFields,
    },
    sellerSnapshot: {
      businessName: String(business?.name || order?.businessName || 'LocalHub Merchant'),
      legalAddress,
      city,
      state,
      postalCode,
      country,
      phone: String(business?.phone || order?.pickupSnapshot?.phone || '').trim(),
      email: String(business?.email || '').trim(),
      taxId,
      licenseType,
      registrationNumber,
    },
  };
}

function buildLineItemsSnapshot(order: any) {
  const rawItems: any[] = Array.isArray(order?.items) ? order.items : [];
  return rawItems.map(item => {
    const qty = Math.max(1, Number(item.quantity || 1));
    const unitPrice = Number(item.price || 0);
    const lineTotal =
      typeof item.lineSubtotal === 'number' && Number.isFinite(item.lineSubtotal)
        ? Number(item.lineSubtotal)
        : fromPaise(toPaise(unitPrice) * qty);
    return {
      name: String(item.name || 'Item'),
      description: String(item.description || ''),
      variantName: String(item.variantName || ''),
      sku: String(item.variantSku || item.sku || ''),
      quantity: qty,
      unitPrice,
      lineTotal,
    };
  });
}

export interface SettledRefundEntryInfo {
  refundKey: string;
  refundId: string;
  refundReference: string;
  providerRefundReference: string;
  refundAmount: number;
  refundReason: string;
  refundType: 'partial' | 'full';
  verifiedAt: Date;
}

export function extractVerifiedSettledRefunds(order: any): SettledRefundEntryInfo[] {
  const results: SettledRefundEntryInfo[] = [];
  const seenRefs = new Set<string>();
  const orderTotalPaise = Math.max(1, toPaise(Number(order?.totalAmount || 0)));

  const structuredRefunds: any[] = Array.isArray(order?.refunds) ? order.refunds : [];
  for (const r of structuredRefunds) {
    const st = String(r?.status || '');
    if (st !== 'Successful' && st !== 'Processed') continue;
    const amt = Number(r?.refundedAmount ?? r?.approvedAmount ?? r?.requestedAmount ?? 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const provRef = String(r.providerRefundReference || '').trim();
    const internalRef = String(r.refundReference || '').trim();
    const idStr = String(r.refundId || '').trim();
    const key = idStr || internalRef || provRef;
    if (!key) continue;
    if (provRef) seenRefs.add(provRef);
    if (internalRef) seenRefs.add(internalRef);

    results.push({
      refundKey: key,
      refundId: idStr || key,
      refundReference: internalRef || provRef || key,
      providerRefundReference: provRef,
      refundAmount: amt,
      refundReason: String(r.reason || 'Verified refund settled'),
      refundType: toPaise(amt) >= orderTotalPaise ? 'full' : 'partial',
      verifiedAt: new Date(r.processedAt || r.updatedAt || r.requestedAt || order.updatedAt || Date.now()),
    });
  }

  // Also check offline verified refunds recorded in paymentHistory
  const history: any[] = Array.isArray(order?.paymentHistory) ? order.paymentHistory : [];
  let offlineIdx = 0;
  for (const h of history) {
    if (String(h?.newStatus || '') !== 'refunded') continue;
    const ref = String(h?.reference || '').trim();
    if (ref && seenRefs.has(ref)) continue;
    const amt = Number(h?.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    offlineIdx += 1;
    // Skip if already represented by structured refund entries matching exact amount when count already satisfies refundedAmount
    const structuredSumPaise = results.reduce((s, x) => s + toPaise(x.refundAmount), 0);
    const totalOrderRefundedPaise = toPaise(Number(order?.refundedAmount || 0));
    if (results.length > 0 && structuredSumPaise >= totalOrderRefundedPaise) continue;

    const key = ref || `offline_${offlineIdx}_${toPaise(amt)}`;
    results.push({
      refundKey: key,
      refundId: key,
      refundReference: ref || `OFFLINE-REF-${offlineIdx}`,
      providerRefundReference: '',
      refundAmount: amt,
      refundReason: String(h?.reason || 'Verified offline refund'),
      refundType: toPaise(amt) >= orderTotalPaise ? 'full' : 'partial',
      verifiedAt: new Date(h?.timestamp || order?.updatedAt || Date.now()),
    });
  }

  return results;
}

export async function authorizeOrderDocumentAccess(orderId: string, actor: DocumentActor) {
  const order: any = await Order.findById(orderId).lean();
  if (!order) {
    throw new DocumentServiceError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const business: any = await Business.findById(order.business).lean();
  const isAdmin = isAdminRole(actor.actorRole);
  const isCustomer = String(order.customer) === String(actor.actorId);
  const isOwningMerchant = Boolean(
    business && String(business.owner) === String(actor.actorId)
  );

  if (!isAdmin && !isCustomer && !isOwningMerchant) {
    throw new DocumentServiceError(
      403,
      'Forbidden. You do not have permission to access financial documents for this order.',
      'FORBIDDEN_DOCUMENT_ACCESS'
    );
  }

  return { order, business, isAdmin, isCustomer, isOwningMerchant };
}

async function createImmutableDocumentOnce(params: {
  docType: FinancialDocumentType;
  idempotencyKey: string;
  order: any;
  business: any;
  actor: DocumentActor;
  parentDoc?: IFinancialDocument | null;
  refundInfo?: SettledRefundEntryInfo | null;
}): Promise<IFinancialDocument> {
  const existing: any = await FinancialDocument.findOne({ idempotencyKey: params.idempotencyKey }).lean();
  if (existing) {
    return existing as IFinancialDocument;
  }

  const { order, business } = params;
  const documentNumber = await allocateUniqueDocumentNumber(params.docType);
  const sellerComp = buildSellerAndCompliance(business, order);
  const lineItems = buildLineItemsSnapshot(order);

  const subtotal = Number(order.subtotal || 0);
  const discount = Number(order.discount || 0);
  const deliveryCharge = Number(order.deliveryFee || 0);
  const taxAmount = Number(order.taxAmount ?? order.pricingSnapshot?.taxAmount ?? 0);
  const taxRatePercent =
    order.pricingSnapshot?.taxRatePercent !== undefined ? order.pricingSnapshot.taxRatePercent : null;
  const totalAmount = Number(order.totalAmount || 0);
  const paidAmount =
    order.paymentStatus === 'paid' || order.paymentStatus === 'refunded'
      ? Number(order.capturedAmount ?? totalAmount)
      : 0;
  const refundedTotal = Number(order.refundedAmount || 0);
  const adjAmt = params.refundInfo ? params.refundInfo.refundAmount : 0;
  const netEffectivePaid = Math.max(0, fromPaise(toPaise(paidAmount) - toPaise(refundedTotal)));

  const titleMap: Record<FinancialDocumentType, string> = {
    invoice: sellerComp.isTaxInvoice ? 'Tax Invoice' : 'Order Invoice (Non-Tax)',
    payment_receipt: 'Payment Receipt',
    refund_receipt: 'Refund Confirmation Receipt',
    credit_note: sellerComp.isTaxInvoice ? 'Tax Credit Note' : 'Refund Credit / Adjustment Note',
  };

  const payload = {
    documentNumber,
    documentType: params.docType,
    documentTitle: titleMap[params.docType],
    idempotencyKey: params.idempotencyKey,
    orderId: String(order._id),
    orderNumber: String(order.orderNumber || order._id),
    businessId: String(order.business),
    customerId: String(order.customer),
    parentDocumentId: params.parentDoc ? String(params.parentDoc._id) : null,
    parentDocumentNumber: params.parentDoc ? params.parentDoc.documentNumber : '',
    refundId: params.refundInfo ? params.refundInfo.refundId : '',
    refundReference: params.refundInfo
      ? params.refundInfo.providerRefundReference || params.refundInfo.refundReference
      : '',
    issueDate:
      params.docType === 'payment_receipt'
        ? new Date(order.paymentConfirmedAt || order.createdAt || Date.now())
        : params.refundInfo
          ? params.refundInfo.verifiedAt
          : new Date(order.createdAt || Date.now()),
    currency: 'INR' as const,
    isTaxInvoice: sellerComp.isTaxInvoice,
    complianceFlags: sellerComp.complianceFlags,
    sellerSnapshot: sellerComp.sellerSnapshot,
    customerSnapshot: {
      customerName: String(order.customerName || 'Customer'),
      billingAddressText: formatBillingAddressText(order),
      phoneMasked: maskPhone(order.phone),
      deliveryType: order.deliveryType === 'delivery' ? ('delivery' as const) : ('pickup' as const),
    },
    lineItems,
    financialSummary: {
      itemSubtotal: subtotal,
      discountAmount: discount,
      couponCode: String(order.couponCode || ''),
      deliveryCharge,
      taxAmount,
      taxRatePercent,
      totalAmount,
      paidAmount,
      refundedAmount: refundedTotal,
      adjustmentAmount: adjAmt,
      netPaidAfterRefunds: netEffectivePaid,
    },
    paymentSummary: {
      paymentMethod: String(order.paymentMethod || 'cod'),
      paymentStatus: String(order.paymentStatus || 'pending'),
      paymentReference: String(
        order.paymentReference || order.paymentGateway?.providerPaymentId || ''
      ),
      providerOrderId: String(order.paymentGateway?.providerOrderId || ''),
      verifiedAt: order.paymentConfirmedAt ? new Date(order.paymentConfirmedAt) : null,
      isCashOrOffline: order.paymentMethod === 'cod' || order.paymentMethod === 'pay_at_store',
    },
    refundSummary: params.refundInfo
      ? {
          refundReference: params.refundInfo.providerRefundReference || params.refundInfo.refundReference,
          refundType: params.refundInfo.refundType,
          refundReason: params.refundInfo.refundReason,
          refundAmount: params.refundInfo.refundAmount,
          verifiedAt: params.refundInfo.verifiedAt,
        }
      : null,
    generationStatus: 'ready' as const,
    lastGenerationError: '',
    downloadCount: 0,
    pdfMetadata: {
      mimeType: 'application/pdf',
      byteLength: 0,
      sha256: '',
      generatedAt: null,
      templateVersion: '1.0',
    },
    createdBy: params.actor.actorId || 'system',
    createdByRole: params.actor.actorRole || 'system',
  };

  try {
    const created: any = await FinancialDocument.create(payload);
    await AuditLog.create({
      actor: params.actor.actorId || 'system',
      actorRole: params.actor.actorRole || 'system',
      actorEmail: params.actor.actorEmail || '',
      action: `document.${params.docType}_created`,
      targetType: 'order',
      targetId: String(order._id),
      details: {
        documentId: String(created._id),
        documentNumber: created.documentNumber,
        documentType: params.docType,
        orderNumber: order.orderNumber,
        isTaxInvoice: sellerComp.isTaxInvoice,
      },
    });
    return created.toObject ? (created.toObject() as IFinancialDocument) : created;
  } catch (err: any) {
    if (err?.code === 11000) {
      const winner: any = await FinancialDocument.findOne({ idempotencyKey: params.idempotencyKey }).lean();
      if (winner) return winner as IFinancialDocument;
    }
    throw err;
  }
}

export async function ensureOrderInvoiceDocument(
  orderOrId: any,
  actor: DocumentActor = { actorId: 'system', actorRole: 'system' }
): Promise<IFinancialDocument> {
  const order: any =
    typeof orderOrId === 'object' && orderOrId?._id ? orderOrId : await Order.findById(orderOrId).lean();
  if (!order) {
    throw new DocumentServiceError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }
  const business: any = await Business.findById(order.business).lean();
  return createImmutableDocumentOnce({
    docType: 'invoice',
    idempotencyKey: `inv:${String(order._id)}`,
    order,
    business,
    actor,
  });
}

export async function ensureOrderPaymentReceiptDocument(
  orderOrId: any,
  actor: DocumentActor = { actorId: 'system', actorRole: 'system' }
): Promise<IFinancialDocument> {
  const order: any =
    typeof orderOrId === 'object' && orderOrId?._id ? orderOrId : await Order.findById(orderOrId).lean();
  if (!order) {
    throw new DocumentServiceError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'refunded') {
    throw new DocumentServiceError(
      400,
      `Payment receipt cannot be issued while payment status is "${order.paymentStatus}". Receipts require verified payment confirmation.`,
      'RECEIPT_PAYMENT_UNVERIFIED'
    );
  }

  const business: any = await Business.findById(order.business).lean();
  return createImmutableDocumentOnce({
    docType: 'payment_receipt',
    idempotencyKey: `rct:${String(order._id)}`,
    order,
    business,
    actor,
  });
}

export async function ensureOrderRefundDocuments(
  orderOrId: any,
  refundRefOrId?: string,
  actor: DocumentActor = { actorId: 'system', actorRole: 'system' }
): Promise<{ refundReceipt: IFinancialDocument; creditNote: IFinancialDocument }[]> {
  const order: any =
    typeof orderOrId === 'object' && orderOrId?._id ? orderOrId : await Order.findById(orderOrId).lean();
  if (!order) {
    throw new DocumentServiceError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const settledRefunds = extractVerifiedSettledRefunds(order);
  const matching = refundRefOrId
    ? settledRefunds.filter(
        r =>
          r.refundId === refundRefOrId ||
          r.refundReference === refundRefOrId ||
          r.providerRefundReference === refundRefOrId ||
          r.refundKey === refundRefOrId
      )
    : settledRefunds;

  if (matching.length === 0) {
    throw new DocumentServiceError(
      400,
      'Refund confirmation and credit adjustment documents can only be generated for verified completed refunds.',
      'REFUND_NOT_SETTLED'
    );
  }

  const business: any = await Business.findById(order.business).lean();
  const parentInvoice = await createImmutableDocumentOnce({
    docType: 'invoice',
    idempotencyKey: `inv:${String(order._id)}`,
    order,
    business,
    actor,
  });

  const outputs: { refundReceipt: IFinancialDocument; creditNote: IFinancialDocument }[] = [];
  for (const refEntry of matching) {
    const [refundReceipt, creditNote] = await Promise.all([
      createImmutableDocumentOnce({
        docType: 'refund_receipt',
        idempotencyKey: `rfn:${String(order._id)}:${refEntry.refundKey}`,
        order,
        business,
        actor,
        parentDoc: parentInvoice,
        refundInfo: refEntry,
      }),
      createImmutableDocumentOnce({
        docType: 'credit_note',
        idempotencyKey: `cn:${String(order._id)}:${refEntry.refundKey}`,
        order,
        business,
        actor,
        parentDoc: parentInvoice,
        refundInfo: refEntry,
      }),
    ]);
    outputs.push({ refundReceipt, creditNote });
  }

  return outputs;
}

export async function listDocumentsForOrderAuthorized(orderId: string, actor: DocumentActor) {
  const { order, isAdmin } = await authorizeOrderDocumentAccess(orderId, actor);

  // Materialize eligible docs deterministically & safely
  await ensureOrderInvoiceDocument(order, actor);

  const isPaidOrRefunded = order.paymentStatus === 'paid' || order.paymentStatus === 'refunded';
  if (isPaidOrRefunded) {
    await ensureOrderPaymentReceiptDocument(order, actor);
  }

  const settledRefunds = extractVerifiedSettledRefunds(order);
  if (settledRefunds.length > 0) {
    await ensureOrderRefundDocuments(order, undefined, actor);
  }

  const docs: any[] = await FinancialDocument.find({ orderId: String(order._id) })
    .sort({ issueDate: 1, createdAt: 1 })
    .lean();

  const hasPendingRefund =
    (Array.isArray(order.refunds) &&
      order.refunds.some((r: any) =>
        ['Pending', 'Under Review', 'Approved', 'Processing', 'Initiated'].includes(String(r?.status || ''))
      )) ||
    ['Pending', 'Under Review', 'Approved', 'Processing', 'Initiated'].includes(
      String(order.refundRequest?.status || '')
    );

  return {
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    eligibility: {
      invoiceAvailable: true,
      receiptAvailable: isPaidOrRefunded,
      receiptUnavailableReason: isPaidOrRefunded
        ? null
        : order.paymentStatus === 'failed'
          ? 'Payment failed — payment receipts are issued only after verified payment success.'
          : 'Payment is still pending verification — payment receipt will unlock after payment confirmation.',
      settledRefundCount: settledRefunds.length,
      hasPendingUnsettledRefund: hasPendingRefund,
    },
    documents: docs.map(d => ({
      _id: String(d._id),
      documentNumber: d.documentNumber,
      documentType: d.documentType,
      documentTitle: d.documentTitle,
      orderId: d.orderId,
      orderNumber: d.orderNumber,
      parentDocumentId: d.parentDocumentId || null,
      parentDocumentNumber: d.parentDocumentNumber || '',
      refundId: d.refundId || '',
      refundReference: d.refundReference || '',
      issueDate: d.issueDate,
      currency: d.currency,
      isTaxInvoice: Boolean(d.isTaxInvoice),
      complianceFlags: d.complianceFlags,
      sellerSnapshot: d.sellerSnapshot
        ? {
            businessName: d.sellerSnapshot.businessName || '',
            taxId: d.sellerSnapshot.taxId || '',
          }
        : undefined,
      financialSummary: d.financialSummary,
      paymentSummary: d.paymentSummary,
      refundSummary: d.refundSummary || null,
      generationStatus: d.generationStatus,
      ...(isAdmin && d.lastGenerationError ? { lastGenerationError: d.lastGenerationError } : {}),
      downloadCount: d.downloadCount || 0,
      createdAt: d.createdAt,
    })),
  };
}

export async function generateAndRecordPdfForDocument(params: {
  documentId?: string;
  orderId?: string;
  expectedOrderId?: string;
  docType?: FinancialDocumentType;
  refundRef?: string;
  actor: DocumentActor;
  simulateFailure?: boolean;
}) {
  let doc: any = null;

  if (params.documentId) {
    doc = await FinancialDocument.findById(params.documentId).lean();
    if (!doc) {
      throw new DocumentServiceError(404, 'Financial document not found.', 'DOCUMENT_NOT_FOUND');
    }
    if (params.expectedOrderId && String(doc.orderId) !== String(params.expectedOrderId)) {
      throw new DocumentServiceError(
        404,
        'Financial document does not belong to the requested order.',
        'DOCUMENT_NOT_FOUND'
      );
    }
    await authorizeOrderDocumentAccess(doc.orderId, params.actor);
  } else if (params.orderId && params.docType) {
    const { order } = await authorizeOrderDocumentAccess(params.orderId, params.actor);
    if (params.docType === 'invoice') {
      doc = await ensureOrderInvoiceDocument(order, params.actor);
    } else if (params.docType === 'payment_receipt') {
      doc = await ensureOrderPaymentReceiptDocument(order, params.actor);
    } else if (params.docType === 'refund_receipt' || params.docType === 'credit_note') {
      const pair = await ensureOrderRefundDocuments(order, params.refundRef, params.actor);
      doc = params.docType === 'credit_note' ? pair[0].creditNote : pair[0].refundReceipt;
    }
  } else {
    throw new DocumentServiceError(400, 'Missing document identifier.', 'INVALID_DOCUMENT_QUERY');
  }

  const platformCfg = await resolveDocumentPlatformConfig();
  try {
    const rendered = await renderFinancialDocumentPdfBuffer(doc, {
      platformBrandName: platformCfg.platformBrandName,
      platformSupportEmail: platformCfg.platformSupportEmail,
      simulateFailure: Boolean(params.simulateFailure && isAdminRole(params.actor.actorRole)),
    });

    await FinancialDocument.updateOne(
      { _id: doc._id },
      {
        $set: {
          generationStatus: 'ready',
          lastGenerationError: '',
          pdfMetadata: {
            mimeType: 'application/pdf',
            byteLength: rendered.byteLength,
            sha256: rendered.sha256,
            generatedAt: new Date(),
            templateVersion: '1.0',
          },
        },
        $inc: { downloadCount: 1 },
      }
    );

    await AuditLog.create({
      actor: params.actor.actorId,
      actorRole: params.actor.actorRole,
      actorEmail: params.actor.actorEmail || '',
      action: 'document.downloaded',
      targetType: 'order',
      targetId: String(doc.orderId),
      details: {
        documentId: String(doc._id),
        documentNumber: doc.documentNumber,
        documentType: doc.documentType,
        byteLength: rendered.byteLength,
      },
    });

    return {
      buffer: rendered.buffer,
      filename: `${doc.documentNumber}.pdf`,
      document: doc as IFinancialDocument,
    };
  } catch (err: any) {
    const safeMsg =
      err instanceof PdfGenerationError
        ? err.message
        : 'Unable to render PDF document at this time.';
    // Preserve allocated documentNumber permanently and record failure for admin troubleshooting
    await FinancialDocument.updateOne(
      { _id: doc._id },
      {
        $set: {
          generationStatus: 'failed',
          lastGenerationError: safeMsg.slice(0, 300),
        },
      }
    );
    await AuditLog.create({
      actor: params.actor.actorId,
      actorRole: params.actor.actorRole,
      actorEmail: params.actor.actorEmail || '',
      action: 'document.generation_failed',
      targetType: 'order',
      targetId: String(doc.orderId),
      details: {
        documentId: String(doc._id),
        documentNumber: doc.documentNumber,
        documentType: doc.documentType,
        error: safeMsg.slice(0, 200),
      },
    });
    throw new DocumentServiceError(500, safeMsg, 'PDF_GENERATION_FAILED');
  }
}

export async function searchAdminFinancialDocuments(filters: {
  q?: string;
  documentType?: string;
  generationStatus?: string;
  paymentStatus?: string;
  businessId?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}) {
  const query: Record<string, any> = {};
  if (filters.businessId) query.businessId = filters.businessId;
  if (
    filters.documentType &&
    ['invoice', 'payment_receipt', 'refund_receipt', 'credit_note'].includes(filters.documentType)
  ) {
    query.documentType = filters.documentType;
  }
  if (filters.generationStatus && ['ready', 'failed'].includes(filters.generationStatus)) {
    query.generationStatus = filters.generationStatus;
  }
  if (filters.paymentStatus && filters.paymentStatus !== 'all') {
    query['paymentSummary.paymentStatus'] = filters.paymentStatus;
  }
  if (filters.startDate || filters.endDate) {
    query.issueDate = {};
    if (filters.startDate) query.issueDate.$gte = new Date(filters.startDate);
    if (filters.endDate) query.issueDate.$lte = new Date(filters.endDate);
  }
  if (filters.q && filters.q.trim()) {
    const clean = filters.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { documentNumber: { $regex: clean, $options: 'i' } },
      { orderNumber: { $regex: clean, $options: 'i' } },
      { 'sellerSnapshot.businessName': { $regex: clean, $options: 'i' } },
      { 'customerSnapshot.customerName': { $regex: clean, $options: 'i' } },
      { refundReference: { $regex: clean, $options: 'i' } },
      { 'paymentSummary.paymentReference': { $regex: clean, $options: 'i' } },
    ];
  }

  const page = Math.max(1, Number(filters.page || 1) || 1);
  const limit = Math.min(100, Math.max(1, Number(filters.limit || 25) || 25));

  const [allMatching, totalInvoices, totalReceipts, totalRefundNotes, totalFailures, businesses] =
    await Promise.all([
      FinancialDocument.find(query).sort({ issueDate: -1, createdAt: -1 }).lean(),
      FinancialDocument.countDocuments({ documentType: 'invoice' }),
      FinancialDocument.countDocuments({ documentType: 'payment_receipt' }),
      FinancialDocument.countDocuments({
        documentType: { $in: ['refund_receipt', 'credit_note'] },
      }),
      FinancialDocument.countDocuments({ generationStatus: 'failed' }),
      Business.find({ isDeleted: { $ne: true } }).select('name').sort({ name: 1 }).lean(),
    ]);

  const total = allMatching.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const items = allMatching.slice((safePage - 1) * limit, safePage * limit);

  return {
    summary: {
      totalInvoices,
      totalReceipts,
      totalRefundAndCreditNotes: totalRefundNotes,
      failedGenerationCount: totalFailures,
    },
    businesses: businesses.map((b: any) => ({ _id: String(b._id), name: b.name })),
    items,
    pagination: {
      total,
      page: safePage,
      limit,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPrevPage: safePage > 1,
    },
  };
}

function validateDocPrefix(raw: unknown, fallback: string, label: string): string {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const cleaned = String(raw).trim().toUpperCase();
  if (!/^[A-Z0-9-]{2,16}$/.test(cleaned)) {
    throw new DocumentServiceError(
      400,
      `${label} must be 2–16 uppercase alphanumeric characters or hyphens (e.g. LH-INV).`,
      'INVALID_DOCUMENT_PREFIX'
    );
  }
  return cleaned;
}

export async function getAdminDocumentConfig() {
  return await resolveDocumentPlatformConfig();
}

export async function updateAdminDocumentConfig(
  input: {
    invoicePrefix?: unknown;
    receiptPrefix?: unknown;
    refundPrefix?: unknown;
    creditNotePrefix?: unknown;
    platformBrandName?: unknown;
    platformSupportEmail?: unknown;
  },
  actor: DocumentActor
) {
  if (!isAdminRole(actor.actorRole)) {
    throw new DocumentServiceError(403, 'Administrator privileges required.', 'ADMIN_REQUIRED');
  }

  const current = await resolveDocumentPlatformConfig();
  const nextConfig = {
    invoicePrefix: validateDocPrefix(input.invoicePrefix, current.invoicePrefix, 'Invoice prefix'),
    receiptPrefix: validateDocPrefix(input.receiptPrefix, current.receiptPrefix, 'Payment receipt prefix'),
    refundPrefix: validateDocPrefix(input.refundPrefix, current.refundPrefix, 'Refund confirmation prefix'),
    creditNotePrefix: validateDocPrefix(
      input.creditNotePrefix,
      current.creditNotePrefix,
      'Credit note prefix'
    ),
    platformBrandName:
      typeof input.platformBrandName === 'string' && input.platformBrandName.trim().length >= 2
        ? input.platformBrandName.trim().slice(0, 80)
        : current.platformBrandName,
    platformSupportEmail:
      typeof input.platformSupportEmail === 'string' && input.platformSupportEmail.trim()
        ? (() => {
            const em = input.platformSupportEmail.trim().slice(0, 120);
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
              throw new DocumentServiceError(400, 'Invalid platform support email.', 'INVALID_EMAIL');
            }
            return em;
          })()
        : current.platformSupportEmail,
  };

  await PlatformSetting.findOneAndUpdate(
    { key: 'global' },
    {
      $set: {
        documentConfig: nextConfig,
        updatedBy: actor.actorId,
      },
      $setOnInsert: { key: 'global' },
    },
    { upsert: true, returnDocument: 'after' }
  );

  await AuditLog.create({
    actor: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail || '',
    action: 'admin.document_config_updated',
    targetType: 'platform_setting',
    targetId: 'global',
    details: { documentConfig: nextConfig },
  });

  return nextConfig;
}

export async function retryAdminDocumentGeneration(documentId: string, actor: DocumentActor) {
  if (!isAdminRole(actor.actorRole)) {
    throw new DocumentServiceError(403, 'Administrator privileges required.', 'ADMIN_REQUIRED');
  }
  const rendered = await generateAndRecordPdfForDocument({
    documentId,
    actor,
    simulateFailure: false,
  });

  await AuditLog.create({
    actor: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail || '',
    action: 'document.generation_retried',
    targetType: 'order',
    targetId: String(rendered.document.orderId),
    details: {
      documentId: String(rendered.document._id),
      documentNumber: rendered.document.documentNumber,
      byteLength: rendered.buffer.length,
    },
  });

  const refreshed: any = await FinancialDocument.findById(rendered.document._id).lean();
  return refreshed || rendered.document;
}
