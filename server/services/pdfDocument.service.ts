import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { IFinancialDocument } from '../models/FinancialDocument.js';

export class PdfGenerationError extends Error {
  code: string;

  constructor(message: string, code = 'PDF_RENDER_ERROR') {
    super(message);
    this.name = 'PdfGenerationError';
    this.code = code;
  }
}

const FONT_DIR = path.resolve(process.cwd(), 'node_modules/dejavu-fonts-ttf/ttf');
const FONT_REGULAR = path.join(FONT_DIR, 'DejaVuSans.ttf');
const FONT_BOLD = path.join(FONT_DIR, 'DejaVuSans-Bold.ttf');
const FONT_MONO = path.join(FONT_DIR, 'DejaVuSansMono.ttf');

export function formatInrPdf(amount: number): string {
  const num = Number(amount || 0);
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

function formatDatePdf(value?: Date | string | null): string {
  if (!value) return 'N/A';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatPaymentMethodPdf(method: string): string {
  const m = String(method || '').toLowerCase();
  if (m === 'pay_at_store') return 'Pay at Store';
  if (m === 'cod') return 'Cash on Delivery (COD)';
  if (m === 'online') return 'Online Payment';
  return method || 'N/A';
}

export async function renderFinancialDocumentPdfBuffer(
  docData: IFinancialDocument,
  options?: {
    platformBrandName?: string;
    platformSupportEmail?: string;
    simulateFailure?: boolean;
  }
): Promise<{ buffer: Buffer; byteLength: number; sha256: string }> {
  if (options?.simulateFailure) {
    throw new PdfGenerationError(
      'Simulated PDF rendering failure triggered for fault-handling verification.',
      'SIMULATED_PDF_FAILURE'
    );
  }

  if (!docData?.documentNumber || !docData?.orderNumber) {
    throw new PdfGenerationError(
      'Cannot render PDF: required document or order references are missing.',
      'INVALID_DOCUMENT_PAYLOAD'
    );
  }

  const hasRegularFont = fs.existsSync(FONT_REGULAR);
  const hasBoldFont = fs.existsSync(FONT_BOLD);
  const hasMonoFont = fs.existsSync(FONT_MONO);
  if (!hasRegularFont || !hasBoldFont) {
    throw new PdfGenerationError(
      'Required Unicode PDF typography asset (DejaVuSans) is unavailable on the server.',
      'PDF_FONT_MISSING'
    );
  }

  const brandName = options?.platformBrandName || 'LocalHub Marketplace';
  const supportEmail = options?.platformSupportEmail || 'support@localhub.platform';

  return await new Promise((resolve, reject) => {
    try {
      const pdf = new PDFDocument({
        size: 'A4',
        margin: 40,
        bufferPages: true,
        info: {
          Title: `${docData.documentTitle} - ${docData.documentNumber}`,
          Author: brandName,
          Subject: `Order #${docData.orderNumber}`,
        },
      });

      const chunks: Buffer[] = [];
      pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
      pdf.on('error', err => {
        reject(new PdfGenerationError(err?.message || 'PDF stream failure', 'PDF_STREAM_ERROR'));
      });
      pdf.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        resolve({
          buffer,
          byteLength: buffer.length,
          sha256,
        });
      });

      pdf.registerFont('LH-Regular', FONT_REGULAR);
      pdf.registerFont('LH-Bold', FONT_BOLD);
      if (hasMonoFont) {
        pdf.registerFont('LH-Mono', FONT_MONO);
      }

      const pageLeft = 40;
      const pageWidth = pdf.page.width - 80; // 515.28 pt
      const pageBottomLimit = pdf.page.height - 68;

      const drawHeaderBanner = () => {
        pdf.save();
        pdf.rect(pageLeft, 36, pageWidth, 68).fill('#0F172A');
        pdf.rect(pageLeft, 100, pageWidth, 4).fill('#F59E0B');

        pdf.fillColor('#F59E0B').font('LH-Bold').fontSize(15).text(brandName, pageLeft + 16, 48);
        pdf
          .fillColor('#CBD5E1')
          .font('LH-Regular')
          .fontSize(8.5)
          .text(`Hyperlocal Multi-Vendor Marketplace · ${supportEmail}`, pageLeft + 16, 68);

        pdf
          .fillColor('#FFFFFF')
          .font('LH-Bold')
          .fontSize(13)
          .text(docData.documentTitle.toUpperCase(), pageLeft + 16, 48, {
            width: pageWidth - 32,
            align: 'right',
          });
        pdf
          .fillColor('#FDE68A')
          .font(hasMonoFont ? 'LH-Mono' : 'LH-Bold')
          .fontSize(9.5)
          .text(`Doc #: ${docData.documentNumber}`, pageLeft + 16, 67, {
            width: pageWidth - 32,
            align: 'right',
          });
        pdf
          .fillColor('#CBD5E1')
          .font('LH-Regular')
          .fontSize(8)
          .text(`Issued: ${formatDatePdf(docData.issueDate)}`, pageLeft + 16, 82, {
            width: pageWidth - 32,
            align: 'right',
          });
        pdf.restore();
        pdf.y = 116;
      };

      drawHeaderBanner();

      // Tax Compliance / Non-Tax Notice Box
      if (docData.documentType === 'invoice' || docData.documentType === 'credit_note') {
        const isTax = Boolean(docData.isTaxInvoice);
        const noticeText = isTax
          ? `Verified Tax Document · Seller Tax/GST ID: ${docData.sellerSnapshot.taxId}${
              docData.financialSummary.taxRatePercent !== null
                ? ` · Tax Rate: ${docData.financialSummary.taxRatePercent}%`
                : ''
            }`
          : `Non-Tax Order Document: ${
              docData.complianceFlags?.missingFields?.length
                ? docData.complianceFlags.missingFields.join('; ')
                : 'Seller GSTIN / platform tax configuration not verified on record'
            }. Not issued as a GST Tax Invoice.`;

        const noticeH = pdf.font('LH-Regular').fontSize(8).heightOfString(noticeText, {
          width: pageWidth - 20,
        }) + 12;

        pdf.save();
        pdf
          .roundedRect(pageLeft, pdf.y, pageWidth, noticeH, 4)
          .fillAndStroke(isTax ? '#ECFDF5' : '#FFFBEB', isTax ? '#A7F3D0' : '#FDE68A');
        pdf
          .fillColor(isTax ? '#065F46' : '#92400E')
          .font(isTax ? 'LH-Bold' : 'LH-Regular')
          .fontSize(8)
          .text(noticeText, pageLeft + 10, pdf.y + 6, { width: pageWidth - 20 });
        pdf.restore();
        pdf.y += noticeH + 10;
      }

      // Seller & Customer / Order Metadata Two-Column Block
      const colGap = 14;
      const colWidth = (pageWidth - colGap) / 2;
      const rightX = pageLeft + colWidth + colGap;

      const sSnap = docData.sellerSnapshot;
      const sellerLines = [
        sSnap.businessName,
        sSnap.legalAddress
          ? `${sSnap.legalAddress}${sSnap.city ? `, ${sSnap.city}` : ''}${sSnap.state ? `, ${sSnap.state}` : ''} ${sSnap.postalCode || ''}`.trim()
          : 'Seller address not verified on record',
        sSnap.phone ? `Phone: ${sSnap.phone}` : null,
        sSnap.email ? `Email: ${sSnap.email}` : null,
        sSnap.taxId ? `Tax/GST ID: ${sSnap.taxId}` : 'Tax/GST ID: Not Registered / Unverified',
        sSnap.registrationNumber
          ? `${sSnap.licenseType || 'Reg #'}: ${sSnap.registrationNumber}`
          : null,
      ]
        .filter(Boolean)
        .join('\n');

      const cSnap = docData.customerSnapshot;
      const pSnap = docData.paymentSummary;
      const metaLines = [
        `Customer: ${cSnap.customerName}`,
        `Fulfilment: ${cSnap.deliveryType === 'pickup' ? 'In-Store Pickup' : 'Delivery'}`,
        cSnap.billingAddressText ? `Address: ${cSnap.billingAddressText}` : null,
        cSnap.phoneMasked ? `Contact: ${cSnap.phoneMasked}` : null,
        `Order Ref: #${docData.orderNumber}`,
        `Payment Method: ${formatPaymentMethodPdf(pSnap.paymentMethod)} (${String(pSnap.paymentStatus).toUpperCase()})`,
        pSnap.paymentReference ? `Payment Ref: ${pSnap.paymentReference}` : null,
        docData.parentDocumentNumber ? `Linked Invoice: ${docData.parentDocumentNumber}` : null,
        docData.refundReference ? `Refund Ref: ${docData.refundReference}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      const leftTextH = pdf
        .font('LH-Regular')
        .fontSize(8.5)
        .heightOfString(sellerLines, { width: colWidth - 20 });
      const rightTextH = pdf
        .font('LH-Regular')
        .fontSize(8.5)
        .heightOfString(metaLines, { width: colWidth - 20 });
      const boxH = Math.max(leftTextH, rightTextH) + 32;
      const boxTop = pdf.y;

      pdf.save();
      pdf.roundedRect(pageLeft, boxTop, colWidth, boxH, 5).fillAndStroke('#F8FAFC', '#E2E8F0');
      pdf.roundedRect(rightX, boxTop, colWidth, boxH, 5).fillAndStroke('#F8FAFC', '#E2E8F0');

      pdf
        .fillColor('#64748B')
        .font('LH-Bold')
        .fontSize(7.5)
        .text('MERCHANT / SELLER DETAILS', pageLeft + 10, boxTop + 8);
      pdf
        .fillColor('#0F172A')
        .font('LH-Regular')
        .fontSize(8.5)
        .text(sellerLines, pageLeft + 10, boxTop + 21, { width: colWidth - 20, lineGap: 2 });

      pdf
        .fillColor('#64748B')
        .font('LH-Bold')
        .fontSize(7.5)
        .text('CUSTOMER & TRANSACTION DETAILS', rightX + 10, boxTop + 8);
      pdf
        .fillColor('#0F172A')
        .font('LH-Regular')
        .fontSize(8.5)
        .text(metaLines, rightX + 10, boxTop + 21, { width: colWidth - 20, lineGap: 2 });
      pdf.restore();

      pdf.y = boxTop + boxH + 14;

      // Refund Details Banner (for Refund Confirmation / Credit Note)
      if (
        (docData.documentType === 'refund_receipt' || docData.documentType === 'credit_note') &&
        docData.refundSummary
      ) {
        const refSummary = docData.refundSummary;
        const refText = `Verified Refund (${String(refSummary.refundType).toUpperCase()}): ${formatInrPdf(
          refSummary.refundAmount
        )} · Reference: ${refSummary.refundReference} · Confirmed At: ${formatDatePdf(
          refSummary.verifiedAt
        )}${refSummary.refundReason ? ` · Reason: ${refSummary.refundReason}` : ''}`;
        const refH =
          pdf.font('LH-Regular').fontSize(8.5).heightOfString(refText, {
            width: pageWidth - 20,
          }) + 16;

        pdf.save();
        pdf.roundedRect(pageLeft, pdf.y, pageWidth, refH, 5).fillAndStroke('#F0FDF4', '#86EFAC');
        pdf
          .fillColor('#166534')
          .font('LH-Bold')
          .fontSize(8.5)
          .text(refText, pageLeft + 10, pdf.y + 8, { width: pageWidth - 20 });
        pdf.restore();
        pdf.y += refH + 12;
      }

      // Itemized Products Table (with pagination + overlap protection)
      const colDescW = 240;
      const colSkuW = 75;
      const colQtyW = 40;
      const colUnitW = 78;
      const colTotW = pageWidth - colDescW - colSkuW - colQtyW - colUnitW; // ~82pt

      const drawTableHeader = (yPos: number) => {
        pdf.save();
        pdf.rect(pageLeft, yPos, pageWidth, 22).fill('#1E293B');
        pdf.fillColor('#FFFFFF').font('LH-Bold').fontSize(8);
        pdf.text('Item / Description', pageLeft + 8, yPos + 7, { width: colDescW - 10 });
        pdf.text('Variant / SKU', pageLeft + colDescW, yPos + 7, { width: colSkuW - 6 });
        pdf.text('Qty', pageLeft + colDescW + colSkuW, yPos + 7, {
          width: colQtyW - 4,
          align: 'right',
        });
        pdf.text('Unit Price', pageLeft + colDescW + colSkuW + colQtyW, yPos + 7, {
          width: colUnitW - 6,
          align: 'right',
        });
        pdf.text('Total', pageLeft + colDescW + colSkuW + colQtyW + colUnitW, yPos + 7, {
          width: colTotW - 8,
          align: 'right',
        });
        pdf.restore();
        return yPos + 22;
      };

      pdf.y = drawTableHeader(pdf.y);

      const items = Array.isArray(docData.lineItems) ? docData.lineItems : [];
      items.forEach((item, index) => {
        const descText = item.description ? `${item.name}\n${item.description}` : item.name;
        const skuText = [item.variantName, item.sku].filter(Boolean).join('\n') || '—';

        const descH = pdf.font('LH-Regular').fontSize(8.5).heightOfString(descText, {
          width: colDescW - 12,
        });
        const skuH = pdf.font('LH-Regular').fontSize(7.5).heightOfString(skuText, {
          width: colSkuW - 8,
        });
        const rowH = Math.max(24, Math.max(descH, skuH) + 12);

        if (pdf.y + rowH > pageBottomLimit) {
          pdf.addPage();
          drawHeaderBanner();
          pdf.y = drawTableHeader(pdf.y);
        }

        const rowY = pdf.y;
        pdf.save();
        if (index % 2 === 1) {
          pdf.rect(pageLeft, rowY, pageWidth, rowH).fill('#F8FAFC');
        }
        pdf
          .moveTo(pageLeft, rowY + rowH)
          .lineTo(pageLeft + pageWidth, rowY + rowH)
          .lineWidth(0.5)
          .stroke('#E2E8F0');

        pdf
          .fillColor('#0F172A')
          .font('LH-Bold')
          .fontSize(8.5)
          .text(item.name, pageLeft + 8, rowY + 6, { width: colDescW - 12 });

        if (item.description) {
          const nameH = pdf.heightOfString(item.name, { width: colDescW - 12 });
          pdf
            .fillColor('#475569')
            .font('LH-Regular')
            .fontSize(7.5)
            .text(item.description, pageLeft + 8, rowY + 6 + nameH + 2, {
              width: colDescW - 12,
            });
        }

        pdf
          .fillColor('#475569')
          .font('LH-Regular')
          .fontSize(7.5)
          .text(skuText, pageLeft + colDescW, rowY + 6, { width: colSkuW - 8 });

        pdf
          .fillColor('#0F172A')
          .font('LH-Regular')
          .fontSize(8.5)
          .text(String(item.quantity), pageLeft + colDescW + colSkuW, rowY + 6, {
            width: colQtyW - 4,
            align: 'right',
          });
        pdf.text(formatInrPdf(item.unitPrice), pageLeft + colDescW + colSkuW + colQtyW, rowY + 6, {
          width: colUnitW - 6,
          align: 'right',
        });
        pdf
          .font('LH-Bold')
          .text(
            formatInrPdf(item.lineTotal),
            pageLeft + colDescW + colSkuW + colQtyW + colUnitW,
            rowY + 6,
            {
              width: colTotW - 8,
              align: 'right',
            }
          );
        pdf.restore();
        pdf.y = rowY + rowH;
      });

      // Totals Summary Box
      const fsumm = docData.financialSummary;
      const summaryRows: Array<{ label: string; value: string; bold?: boolean; highlight?: string }> =
        [
          { label: 'Item Subtotal', value: formatInrPdf(fsumm.itemSubtotal) },
        ];
      if (fsumm.discountAmount > 0) {
        summaryRows.push({
          label: `Discount${fsumm.couponCode ? ` (${fsumm.couponCode})` : ''}`,
          value: `-${formatInrPdf(fsumm.discountAmount)}`,
          highlight: '#059669',
        });
      }
      summaryRows.push({
        label: 'Delivery / Fulfilment Charge',
        value: fsumm.deliveryCharge > 0 ? formatInrPdf(fsumm.deliveryCharge) : '₹0.00 (Free)',
      });
      summaryRows.push({
        label: docData.complianceFlags.taxConfigured
          ? `Applicable Tax${fsumm.taxRatePercent !== null ? ` (${fsumm.taxRatePercent}%)` : ''}`
          : 'Taxes (Not Configured)',
        value: formatInrPdf(fsumm.taxAmount),
      });
      summaryRows.push({
        label:
          docData.documentType === 'payment_receipt'
            ? 'Total Verified Paid'
            : 'Total Order Amount',
        value: formatInrPdf(
          docData.documentType === 'payment_receipt' ? fsumm.paidAmount : fsumm.totalAmount
        ),
        bold: true,
      });

      if (docData.documentType === 'refund_receipt' || docData.documentType === 'credit_note') {
        summaryRows.push({
          label: 'Verified Refund / Credit Adjustment',
          value: `-${formatInrPdf(docData.refundSummary?.refundAmount || fsumm.adjustmentAmount)}`,
          bold: true,
          highlight: '#DC2626',
        });
        summaryRows.push({
          label: 'Net Effective Paid After Refunds',
          value: formatInrPdf(fsumm.netPaidAfterRefunds),
        });
      } else if (fsumm.refundedAmount > 0) {
        summaryRows.push({
          label: 'Cumulative Verified Refunded',
          value: formatInrPdf(fsumm.refundedAmount),
          highlight: '#059669',
        });
      }

      const totalsBoxH = summaryRows.length * 18 + 22;
      if (pdf.y + totalsBoxH + 50 > pageBottomLimit) {
        pdf.addPage();
        drawHeaderBanner();
      }

      const totBoxX = pageLeft + pageWidth - 265;
      const totBoxW = 265;
      const totBoxTop = pdf.y + 12;

      pdf.save();
      pdf.roundedRect(totBoxX, totBoxTop, totBoxW, totalsBoxH, 5).fillAndStroke('#F8FAFC', '#CBD5E1');
      let curY = totBoxTop + 10;
      for (const row of summaryRows) {
        pdf
          .fillColor(row.highlight || (row.bold ? '#0F172A' : '#334155'))
          .font(row.bold ? 'LH-Bold' : 'LH-Regular')
          .fontSize(row.bold ? 9.5 : 8.5)
          .text(row.label, totBoxX + 10, curY, { width: 155 });
        pdf.text(row.value, totBoxX + 165, curY, { width: 90, align: 'right' });
        curY += 18;
      }
      pdf.restore();
      pdf.y = totBoxTop + totalsBoxH + 14;

      // Immutability / Payment Verification Note
      const footerNote =
        docData.documentType === 'payment_receipt'
          ? `Payment Verification Note: Issued solely upon verified confirmation of ${formatPaymentMethodPdf(
              pSnap.paymentMethod
            )} payment.`
          : docData.documentType === 'credit_note' || docData.documentType === 'refund_receipt'
            ? `Adjustment Record: Issued for verified refund ${docData.refundReference || ''}. Original invoice ${
                docData.parentDocumentNumber || ''
              } remains preserved unmodified.`
            : pSnap.paymentStatus === 'paid' || pSnap.paymentStatus === 'refunded'
              ? 'Order Invoice Record: Reflects verified order values at placement.'
              : `Order Invoice Record: Current payment status is "${String(pSnap.paymentStatus).toUpperCase()}". Pending or failed orders are not valid payment receipts.`;

      pdf
        .fillColor('#64748B')
        .font('LH-Regular')
        .fontSize(7.5)
        .text(footerNote, pageLeft, pdf.y, { width: pageWidth - 280 > 180 ? pageWidth : pageWidth });

      // Page Numbering on Every Page
      const range = pdf.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        pdf.switchToPage(i);
        pdf.save();
        pdf
          .moveTo(pageLeft, pdf.page.height - 46)
          .lineTo(pageLeft + pageWidth, pdf.page.height - 46)
          .lineWidth(0.5)
          .stroke('#CBD5E1');
        pdf
          .fillColor('#64748B')
          .font('LH-Regular')
          .fontSize(7.5)
          .text(
            `${brandName} · Document Ref: ${docData.documentNumber} · Immutable Record`,
            pageLeft,
            pdf.page.height - 38,
            { width: 340 }
          );
        pdf.text(
          `Page ${i - range.start + 1} of ${range.count}`,
          pageLeft + pageWidth - 110,
          pdf.page.height - 38,
          { width: 110, align: 'right' }
        );
        pdf.restore();
      }

      pdf.end();
    } catch (err: any) {
      reject(new PdfGenerationError(err?.message || 'PDF generation failed', 'PDF_BUILD_ERROR'));
    }
  });
}
