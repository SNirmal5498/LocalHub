import { formatCurrency } from '../utils/currency.js';

export interface EmailBrandContext {
  platformName: string;
  supportEmail: string;
  supportPhone?: string;
  baseUrl: string;
}

export interface EmailContentOutput {
  subject: string;
  html: string;
  text: string;
}

export interface OrderEmailLineItem {
  name: string;
  quantity: number;
  subtotal: number;
}

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates and builds strictly http(s) LocalHub links rooted at configured APP_BASE_URL/FRONTEND_URL.
 */
export function buildSafePlatformActionUrl(baseUrl: string, relativePath: string): string {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  const cleanRel = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
  const candidate = `${cleanBase}${cleanRel}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function renderResponsiveEmailLayout(params: {
  brand: EmailBrandContext;
  subject: string;
  eyebrow?: string;
  headline: string;
  greetingName?: string;
  bodyParagraphs: string[];
  detailsTableHtml?: string;
  detailsTextLines?: string[];
  calloutTitle?: string;
  calloutText?: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): EmailContentOutput {
  const brandName = params.brand.platformName || 'LocalHub';
  const supportEmail = params.brand.supportEmail || 'support@localhub.platform';
  const supportPhone = params.brand.supportPhone?.trim() || '';
  const initialLetter = brandName.trim().charAt(0).toUpperCase() || 'L';

  const safeBrand = escapeHtml(brandName);
  const safeSupportEmail = escapeHtml(supportEmail);
  const safeSupportPhone = escapeHtml(supportPhone);
  const safeEyebrow = params.eyebrow ? escapeHtml(params.eyebrow) : '';
  const safeHeadline = escapeHtml(params.headline);
  const greetingText = params.greetingName ? `Hi ${params.greetingName},` : 'Hello,';
  const safeGreeting = escapeHtml(greetingText);

  const safeBodyHtml = params.bodyParagraphs
    .filter(Boolean)
    .map(
      p =>
        `<p style="margin:0 0 14px 0;font-size:14px;line-height:1.65;color:#404040;">${escapeHtml(
          p
        )}</p>`
    )
    .join('\n');

  const validatedCtaUrl =
    params.ctaUrl && /^https?:\/\//i.test(params.ctaUrl) ? params.ctaUrl : '';

  const calloutHtml =
    params.calloutText && params.calloutText.trim()
      ? `<div style="margin:18px 0;padding:14px 16px;border-radius:12px;background-color:#fffbeb;border:1px solid #fde68a;">
          ${
            params.calloutTitle
              ? `<p style="margin:0 0 4px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#92400e;">${escapeHtml(
                  params.calloutTitle
                )}</p>`
              : ''
          }
          <p style="margin:0;font-size:13px;line-height:1.5;color:#78350f;">${escapeHtml(
            params.calloutText.trim()
          )}</p>
        </div>`
      : '';

  const ctaHtml =
    validatedCtaUrl && params.ctaLabel
      ? `<p style="margin:24px 0 8px 0;">
          <a href="${escapeHtml(
            validatedCtaUrl
          )}" style="display:inline-block;padding:12px 24px;border-radius:12px;background-color:#f59e0b;color:#171717;font-weight:700;font-size:14px;text-decoration:none;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </p>
        <p style="margin:0;font-size:11px;line-height:1.5;color:#737373;word-break:break-all;">
          Direct link: ${escapeHtml(validatedCtaUrl)}
        </p>`
      : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171717;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#ffffff;border-radius:20px;border:1px solid #e5e5e5;overflow:hidden;">
          <tr>
            <td style="padding:24px 32px;background-color:#171717;">
              <span style="display:inline-block;width:30px;height:30px;line-height:30px;text-align:center;border-radius:8px;background-color:#f59e0b;color:#171717;font-weight:900;font-size:16px;margin-right:8px;vertical-align:middle;">${escapeHtml(
                initialLetter
              )}</span>
              <span style="font-size:18px;font-weight:800;color:#ffffff;vertical-align:middle;">${safeBrand}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:30px 32px;">
              ${
                safeEyebrow
                  ? `<p style="margin:0 0 8px 0;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.08em;color:#b45309;">${safeEyebrow}</p>`
                  : ''
              }
              <h1 style="margin:0 0 14px 0;font-size:20px;font-weight:800;line-height:1.3;color:#171717;">${safeHeadline}</h1>
              <p style="margin:0 0 14px 0;font-size:14px;font-weight:600;color:#171717;">${safeGreeting}</p>
              ${safeBodyHtml}
              ${params.detailsTableHtml || ''}
              ${calloutHtml}
              ${ctaHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#fafaf9;border-top:1px solid #f0f0f0;font-size:11px;line-height:1.6;color:#737373;">
              <strong style="color:#404040;">${safeBrand} Support:</strong> ${safeSupportEmail}${
                safeSupportPhone ? ` · ${safeSupportPhone}` : ''
              }<br />
              Sent securely by ${safeBrand}. Please do not share account passwords, OTPs, or private payment credentials.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines: string[] = [
    brandName.toUpperCase(),
    '',
    greetingText,
    '',
    ...params.bodyParagraphs.filter(Boolean),
  ];
  if (params.detailsTextLines && params.detailsTextLines.length > 0) {
    textLines.push('', ...params.detailsTextLines);
  }
  if (params.calloutText?.trim()) {
    textLines.push(
      '',
      params.calloutTitle ? `${params.calloutTitle}: ${params.calloutText.trim()}` : params.calloutText.trim()
    );
  }
  if (validatedCtaUrl && params.ctaLabel) {
    textLines.push('', `${params.ctaLabel}: ${validatedCtaUrl}`);
  }
  textLines.push(
    '',
    `Support: ${supportEmail}${supportPhone ? ` (${supportPhone})` : ''}`
  );

  return {
    subject: params.subject,
    html,
    text: textLines.join('\n'),
  };
}

function renderOrderSummaryBoxHtml(params: {
  orderNumber: string;
  orderId: string;
  statusLabel: string;
  businessName: string;
  items?: OrderEmailLineItem[];
  totalAmount?: number;
  fulfilmentLabel?: string;
  paymentLabel?: string;
}): { html: string; textLines: string[] } {
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Order ID', value: `#${params.orderNumber} (${params.orderId})` },
    { label: 'Store', value: params.businessName || 'LocalHub Store' },
    { label: 'Order Status', value: params.statusLabel },
  ];
  if (params.fulfilmentLabel) {
    rows.push({ label: 'Fulfilment', value: params.fulfilmentLabel });
  }
  if (params.paymentLabel) {
    rows.push({ label: 'Payment', value: params.paymentLabel });
  }
  if (typeof params.totalAmount === 'number') {
    rows.push({ label: 'Order Total', value: formatCurrency(params.totalAmount) });
  }

  const rowsHtml = rows
    .map(
      r => `<tr>
        <td style="padding:6px 0;font-size:12px;color:#737373;width:36%;vertical-align:top;">${escapeHtml(r.label)}</td>
        <td style="padding:6px 0;font-size:12px;font-weight:700;color:#171717;vertical-align:top;">${escapeHtml(r.value)}</td>
      </tr>`
    )
    .join('');

  const itemsList = Array.isArray(params.items) ? params.items.slice(0, 8) : [];
  const itemsHtml =
    itemsList.length > 0
      ? `<div style="margin-top:10px;padding-top:10px;border-top:1px dashed #e5e5e5;">
          <p style="margin:0 0 6px 0;font-size:11px;font-weight:700;text-transform:uppercase;color:#737373;">Items Summary</p>
          ${itemsList
            .map(
              it =>
                `<p style="margin:0 0 4px 0;font-size:12px;color:#404040;">• ${escapeHtml(
                  it.name
                )} × ${it.quantity} — <strong>${escapeHtml(formatCurrency(it.subtotal))}</strong></p>`
            )
            .join('')}
        </div>`
      : '';

  const html = `<div style="margin:18px 0;padding:16px 18px;border-radius:14px;background-color:#fafaf9;border:1px solid #e5e5e5;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      ${rowsHtml}
    </table>
    ${itemsHtml}
  </div>`;

  const textLines = rows.map(r => `${r.label}: ${r.value}`);
  if (itemsList.length > 0) {
    textLines.push('Items:');
    for (const it of itemsList) {
      textLines.push(`- ${it.name} x ${it.quantity} (${formatCurrency(it.subtotal)})`);
    }
  }

  return { html, textLines };
}

export function buildRegistrationWelcomeEmailContent(params: {
  brand: EmailBrandContext;
  recipientName: string;
  role: 'customer' | 'business_owner';
}): EmailContentOutput {
  const brandName = params.brand.platformName || 'LocalHub';
  const isMerchant = params.role === 'business_owner';
  const actionUrl = buildSafePlatformActionUrl(
    params.brand.baseUrl,
    isMerchant ? '/merchant/apply' : '/businesses'
  );

  return renderResponsiveEmailLayout({
    brand: params.brand,
    subject: isMerchant
      ? `Welcome to ${brandName} — Merchant Account Created`
      : `Welcome to ${brandName} — Account Registration Confirmed`,
    eyebrow: isMerchant ? 'Merchant Onboarding' : 'Welcome',
    headline: isMerchant ? 'Your Merchant Account Is Ready' : `Welcome to ${brandName}!`,
    greetingName: params.recipientName || 'there',
    bodyParagraphs: isMerchant
      ? [
          `Thank you for registering a merchant account on ${brandName}.`,
          'You can now submit your business application, storefront details, and verification documents from your merchant onboarding portal.',
        ]
      : [
          `Thank you for joining ${brandName}! Your customer account is now active.`,
          'Discover approved neighbourhood bakeries, boutiques, workshops, and daily stores with transparent pricing and live order tracking.',
        ],
    calloutTitle: 'Next Step',
    calloutText: isMerchant
      ? 'Complete your business profile so the platform moderation team can review and activate your storefront.'
      : 'Browse verified local businesses near you or manage orders anytime from your account dashboard.',
    ctaLabel: isMerchant ? 'Continue Store Onboarding' : 'Explore Local Stores',
    ctaUrl: actionUrl,
  });
}

export function buildOrderConfirmationCustomerEmailContent(params: {
  brand: EmailBrandContext;
  recipientName: string;
  orderId: string;
  orderNumber: string;
  businessName: string;
  orderStatus: string;
  deliveryType: string;
  paymentMethod: string;
  paymentStatus: string;
  totalAmount: number;
  items: OrderEmailLineItem[];
}): EmailContentOutput {
  const brandName = params.brand.platformName || 'LocalHub';
  const summary = renderOrderSummaryBoxHtml({
    orderNumber: params.orderNumber,
    orderId: params.orderId,
    statusLabel: params.orderStatus,
    businessName: params.businessName,
    items: params.items,
    totalAmount: params.totalAmount,
    fulfilmentLabel: params.deliveryType === 'pickup' ? 'Store Pickup' : 'Delivery',
    paymentLabel: `${params.paymentMethod.toUpperCase()} (${params.paymentStatus})`,
  });

  const orderUrl = buildSafePlatformActionUrl(
    params.brand.baseUrl,
    `/customer/orders/${encodeURIComponent(params.orderId)}`
  );

  return renderResponsiveEmailLayout({
    brand: params.brand,
    subject: `[${brandName}] Order #${params.orderNumber} Confirmed (${params.businessName})`,
    eyebrow: 'Order Confirmation',
    headline: `Order #${params.orderNumber} Placed Successfully`,
    greetingName: params.recipientName || 'Customer',
    bodyParagraphs: [
      `We received your order with ${params.businessName}. We will notify you as the merchant accepts and prepares your items.`,
    ],
    detailsTableHtml: summary.html,
    detailsTextLines: summary.textLines,
    calloutTitle: 'What Happens Next',
    calloutText:
      params.paymentMethod === 'online' && params.paymentStatus !== 'paid'
        ? 'Complete verified online payment on your order page if still pending so the store can confirm fulfillment.'
        : 'Track real-time status changes directly from your LocalHub order details page.',
    ctaLabel: 'View & Track Order',
    ctaUrl: orderUrl,
  });
}

export function buildMerchantNewOrderEmailContent(params: {
  brand: EmailBrandContext;
  merchantName: string;
  customerFirstName: string;
  orderId: string;
  orderNumber: string;
  businessName: string;
  orderStatus: string;
  deliveryType: string;
  paymentMethod: string;
  paymentStatus: string;
  totalAmount: number;
  items: OrderEmailLineItem[];
}): EmailContentOutput {
  const brandName = params.brand.platformName || 'LocalHub';
  const summary = renderOrderSummaryBoxHtml({
    orderNumber: params.orderNumber,
    orderId: params.orderId,
    statusLabel: params.orderStatus,
    businessName: params.businessName,
    items: params.items,
    totalAmount: params.totalAmount,
    fulfilmentLabel: params.deliveryType === 'pickup' ? 'Store Pickup' : 'Delivery',
    paymentLabel: `${params.paymentMethod.toUpperCase()} (${params.paymentStatus})`,
  });

  const merchantUrl = buildSafePlatformActionUrl(
    params.brand.baseUrl,
    `/business/orders?orderId=${encodeURIComponent(params.orderId)}`
  );

  return renderResponsiveEmailLayout({
    brand: params.brand,
    subject: `[${brandName}] New Order #${params.orderNumber} (${formatCurrency(params.totalAmount)})`,
    eyebrow: params.businessName,
    headline: `New Order #${params.orderNumber} Received`,
    greetingName: params.merchantName || 'Merchant',
    bodyParagraphs: [
      `${params.customerFirstName} placed a new ${
        params.deliveryType === 'pickup' ? 'store pickup' : 'delivery'
      } order for ${params.businessName}. Review and accept the order promptly in your Merchant Orders dashboard.`,
    ],
    detailsTableHtml: summary.html,
    detailsTextLines: summary.textLines,
    calloutTitle: 'Fulfilment Action',
    calloutText:
      params.paymentMethod === 'online' && params.paymentStatus !== 'paid'
        ? 'Online payment confirmation is currently pending. Wait for verified payment confirmation before dispatching.'
        : 'Open Merchant Orders to accept or update fulfillment status for the customer.',
    ctaLabel: 'Open Order in Merchant Portal',
    ctaUrl: merchantUrl,
  });
}

export function buildOrderStatusCustomerEmailContent(params: {
  brand: EmailBrandContext;
  recipientName: string;
  orderId: string;
  orderNumber: string;
  businessName: string;
  statusLabel: string;
  summaryText: string;
  nextStepText: string;
  totalAmount?: number;
  items?: OrderEmailLineItem[];
}): EmailContentOutput {
  const brandName = params.brand.platformName || 'LocalHub';
  const summary = renderOrderSummaryBoxHtml({
    orderNumber: params.orderNumber,
    orderId: params.orderId,
    statusLabel: params.statusLabel,
    businessName: params.businessName,
    items: params.items,
    totalAmount: params.totalAmount,
  });

  const orderUrl = buildSafePlatformActionUrl(
    params.brand.baseUrl,
    `/customer/orders/${encodeURIComponent(params.orderId)}`
  );

  return renderResponsiveEmailLayout({
    brand: params.brand,
    subject: `[${brandName}] Order #${params.orderNumber} Update: ${params.statusLabel}`,
    eyebrow: params.businessName,
    headline: `Order Status: ${params.statusLabel}`,
    greetingName: params.recipientName || 'Customer',
    bodyParagraphs: [params.summaryText],
    detailsTableHtml: summary.html,
    detailsTextLines: summary.textLines,
    calloutTitle: 'Next Step',
    calloutText: params.nextStepText,
    ctaLabel: 'View Order Details',
    ctaUrl: orderUrl,
  });
}

export function buildOrderCancellationEmailContent(params: {
  brand: EmailBrandContext;
  recipientName: string;
  recipientRole: 'customer' | 'merchant';
  orderId: string;
  orderNumber: string;
  businessName: string;
  headline: string;
  subject: string;
  summaryText: string;
  reason?: string;
  statusLabel: string;
  totalAmount?: number;
}): EmailContentOutput {
  const summary = renderOrderSummaryBoxHtml({
    orderNumber: params.orderNumber,
    orderId: params.orderId,
    statusLabel: params.statusLabel,
    businessName: params.businessName,
    totalAmount: params.totalAmount,
  });

  const targetUrl = buildSafePlatformActionUrl(
    params.brand.baseUrl,
    params.recipientRole === 'merchant'
      ? `/business/orders?orderId=${encodeURIComponent(params.orderId)}`
      : `/customer/orders/${encodeURIComponent(params.orderId)}`
  );

  return renderResponsiveEmailLayout({
    brand: params.brand,
    subject: params.subject,
    eyebrow: params.businessName,
    headline: params.headline,
    greetingName: params.recipientName || (params.recipientRole === 'merchant' ? 'Merchant' : 'Customer'),
    bodyParagraphs: [params.summaryText],
    detailsTableHtml: summary.html,
    detailsTextLines: summary.textLines,
    calloutTitle: params.reason ? 'Reason / Note' : undefined,
    calloutText: params.reason,
    ctaLabel: params.recipientRole === 'merchant' ? 'Review Order in Dashboard' : 'View Order Status',
    ctaUrl: targetUrl,
  });
}

export function buildPaymentStatusEmailContent(params: {
  brand: EmailBrandContext;
  recipientName: string;
  recipientRole: 'customer' | 'merchant';
  orderId: string;
  orderNumber: string;
  businessName: string;
  paymentStatusLabel: string;
  subject: string;
  headline: string;
  summaryText: string;
  nextStepText?: string;
  amount: number;
}): EmailContentOutput {
  const summary = renderOrderSummaryBoxHtml({
    orderNumber: params.orderNumber,
    orderId: params.orderId,
    statusLabel: params.paymentStatusLabel,
    businessName: params.businessName,
    totalAmount: params.amount,
    paymentLabel: params.paymentStatusLabel,
  });

  const targetUrl = buildSafePlatformActionUrl(
    params.brand.baseUrl,
    params.recipientRole === 'merchant'
      ? `/business/orders?orderId=${encodeURIComponent(params.orderId)}`
      : `/customer/orders/${encodeURIComponent(params.orderId)}`
  );

  return renderResponsiveEmailLayout({
    brand: params.brand,
    subject: params.subject,
    eyebrow: 'Verified Payment Update',
    headline: params.headline,
    greetingName: params.recipientName || (params.recipientRole === 'merchant' ? 'Merchant' : 'Customer'),
    bodyParagraphs: [params.summaryText],
    detailsTableHtml: summary.html,
    detailsTextLines: summary.textLines,
    calloutTitle: params.nextStepText ? 'Next Step' : undefined,
    calloutText: params.nextStepText,
    ctaLabel: params.recipientRole === 'merchant' ? 'Inspect Order Payment' : 'Open Order Page',
    ctaUrl: targetUrl,
  });
}

export function buildSuperAdminPlatformEmailAlertContent(params: {
  brand: EmailBrandContext;
  adminName: string;
  orderId: string;
  orderNumber: string;
  businessName: string;
  subject: string;
  headline: string;
  summaryText: string;
  statusLabel: string;
  totalAmount?: number;
}): EmailContentOutput {
  const summary = renderOrderSummaryBoxHtml({
    orderNumber: params.orderNumber,
    orderId: params.orderId,
    statusLabel: params.statusLabel,
    businessName: params.businessName,
    totalAmount: params.totalAmount,
  });

  const adminUrl = buildSafePlatformActionUrl(
    params.brand.baseUrl,
    `/admin/orders?orderId=${encodeURIComponent(params.orderId)}`
  );

  return renderResponsiveEmailLayout({
    brand: params.brand,
    subject: params.subject,
    eyebrow: 'SuperAdmin Platform Alert',
    headline: params.headline,
    greetingName: params.adminName || 'SuperAdmin',
    bodyParagraphs: [params.summaryText],
    detailsTableHtml: summary.html,
    detailsTextLines: summary.textLines,
    calloutTitle: 'Operational Action',
    calloutText:
      'Review settlement, refund eligibility, or audit history for this order in the SuperAdmin Orders panel.',
    ctaLabel: 'Inspect Order in SuperAdmin Console',
    ctaUrl: adminUrl,
  });
}
