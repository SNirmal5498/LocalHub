import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { EmailLog, PlatformSetting, User } from '../db/db.js';
import {
  buildMerchantNewOrderEmailContent,
  buildOrderCancellationEmailContent,
  buildOrderConfirmationCustomerEmailContent,
  buildOrderStatusCustomerEmailContent,
  buildPaymentStatusEmailContent,
  buildRegistrationWelcomeEmailContent,
  buildSafePlatformActionUrl,
  buildSuperAdminPlatformEmailAlertContent,
  EmailBrandContext,
  EmailContentOutput,
  escapeHtml,
  OrderEmailLineItem,
  renderResponsiveEmailLayout,
} from './emailTemplates.service.js';

export type {
  EmailBrandContext,
  EmailContentOutput,
  OrderEmailLineItem,
};

export {
  buildMerchantNewOrderEmailContent,
  buildOrderCancellationEmailContent,
  buildOrderConfirmationCustomerEmailContent,
  buildOrderStatusCustomerEmailContent,
  buildPaymentStatusEmailContent,
  buildRegistrationWelcomeEmailContent,
  buildSafePlatformActionUrl,
  buildSuperAdminPlatformEmailAlertContent,
};

export interface EmailSendPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailDeliveryResult {
  sent: boolean;
  configured: boolean;
  provider?: 'smtp' | 'resend' | 'custom' | 'none';
  mode?: 'live' | 'test_transport' | 'development_preview' | 'unconfigured' | 'suppressed';
  duplicate?: boolean;
  suppressed?: boolean;
  attempts?: number;
  providerMessageId?: string;
  error?: string;
}

export type EmailTransportFn = (payload: EmailSendPayload) => Promise<EmailDeliveryResult>;

let customEmailTransport: EmailTransportFn | null = null;

const EMAIL_ADDR_RE = /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/;

export function isValidRecipientEmail(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const clean = raw.trim();
  if (!clean || clean.length > 254) return false;
  if (/[\r\n]/.test(clean)) return false;
  return EMAIL_ADDR_RE.test(clean);
}

export function maskEmailForLog(raw: string): string {
  const clean = String(raw || '').trim().toLowerCase();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0) return '***';
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export function hashEmailForLog(raw: string): string {
  return crypto
    .createHash('sha256')
    .update(String(raw || '').trim().toLowerCase())
    .digest('hex');
}

/**
 * Allows automated tests to inject a deterministic mail transport
 * without mutating production configuration.
 */
export function setEmailTransportForTesting(transport: EmailTransportFn | null) {
  customEmailTransport = transport;
}

/**
 * Resolves the trusted frontend origin solely from server environment config.
 * Never trusts client-supplied headers or request body redirect URLs.
 */
export function getConfiguredFrontendUrl(): string {
  const configured =
    process.env.CLIENT_URL?.trim() ||
    process.env.APP_BASE_URL?.trim() ||
    process.env.FRONTEND_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    (process.env.NODE_ENV === 'production'
      ? ''
      : `http://localhost:${process.env.PORT ? parseInt(process.env.PORT, 10) : 3000}`);

  const clean = configured.replace(/\/+$/, '');
  if (clean) {
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return clean;
      }
    } catch {
      // Malformed URL falls back cleanly in non-production
    }
  }
  return process.env.NODE_ENV === 'production'
    ? ''
    : `http://localhost:${process.env.PORT ? parseInt(process.env.PORT, 10) : 3000}`;
}

function getResendApiKey(): string {
  return (
    process.env.EMAIL_API_KEY?.trim() ||
    process.env.RESEND_API_KEY?.trim() ||
    ''
  );
}

function resolveConfiguredFromHeader(fallbackEmail = 'no-reply@localhub.platform'): string {
  const rawFrom =
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    fallbackEmail;
  const fromName = (process.env.EMAIL_FROM_NAME?.trim() || 'LocalHub').replace(/[\r\n<>"]/g, '');

  if (/[\r\n]/.test(rawFrom)) {
    return `${fromName} <${fallbackEmail}>`;
  }
  if (rawFrom.includes('<') && rawFrom.includes('>')) {
    return rawFrom;
  }
  if (isValidRecipientEmail(rawFrom)) {
    return `${fromName} <${rawFrom}>`;
  }
  return `${fromName} <${fallbackEmail}>`;
}

export function isEmailProviderConfigured(): boolean {
  if (customEmailTransport) return true;
  const providerPref = process.env.EMAIL_PROVIDER?.trim().toLowerCase() || '';
  const hasResendKey = Boolean(getResendApiKey());
  const hasSmtp = Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );

  if (providerPref === 'resend') return hasResendKey;
  if (providerPref === 'smtp') return hasSmtp;
  return hasResendKey || hasSmtp;
}

export async function getVerifiedEmailBrandContext(): Promise<EmailBrandContext> {
  const baseUrl = getConfiguredFrontendUrl();
  try {
    const setting: any = await PlatformSetting.findOne({ key: 'global' })
      .select('generalConfig supportEmail')
      .lean();
    return {
      platformName:
        (typeof setting?.generalConfig?.platformName === 'string' &&
          setting.generalConfig.platformName.trim()) ||
        'LocalHub',
      supportEmail:
        (typeof setting?.supportEmail === 'string' && setting.supportEmail.trim()) ||
        'support@localhub.platform',
      supportPhone:
        typeof setting?.generalConfig?.supportPhone === 'string'
          ? setting.generalConfig.supportPhone.trim()
          : '',
      baseUrl,
    };
  } catch {
    return {
      platformName: 'LocalHub',
      supportEmail: 'support@localhub.platform',
      supportPhone: '',
      baseUrl,
    };
  }
}

export function buildPasswordResetEmailContent(params: {
  recipientName: string;
  resetUrl: string;
  expiresMinutes: number;
  brand?: EmailBrandContext;
}): EmailContentOutput {
  const brand = params.brand || {
    platformName: 'LocalHub',
    supportEmail: 'support@localhub.platform',
    baseUrl: getConfiguredFrontendUrl(),
  };
  const safeName = escapeHtml(params.recipientName || 'there');
  const safeUrl = escapeHtml(params.resetUrl);
  const mins = params.expiresMinutes;
  const brandName = brand.platformName || 'LocalHub';

  const subject = `Reset your ${brandName} password`;

  const text = [
    `Hi ${params.recipientName || 'there'},`,
    '',
    `We received a request to reset the password for your ${brandName} account.`,
    `Use this link to choose a new password (expires in ${mins} minutes):`,
    params.resetUrl,
    '',
    'If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.',
    '',
    `${brandName} Security · Support: ${brand.supportEmail}`,
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171717;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:20px;border:1px solid #e5e5e5;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 20px 32px;background-color:#171717;">
              <span style="display:inline-block;width:30px;height:30px;line-height:30px;text-align:center;border-radius:8px;background-color:#f59e0b;color:#171717;font-weight:900;font-size:16px;margin-right:8px;vertical-align:middle;">L</span>
              <span style="font-size:18px;font-weight:800;color:#ffffff;vertical-align:middle;">${escapeHtml(
                brandName
              )}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 12px 0;font-size:20px;font-weight:800;color:#171717;">
                Password Reset Request
              </h1>
              <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#525252;">
                Hi ${safeName}, we received a request to reset the password for your ${escapeHtml(
                  brandName
                )} account. Click the button below to set a new password:
              </p>
              <p style="margin:24px 0;">
                <a href="${safeUrl}" style="display:inline-block;padding:12px 24px;border-radius:12px;background-color:#f59e0b;color:#171717;font-weight:700;font-size:14px;text-decoration:none;">
                  Reset Password
                </a>
              </p>
              <p style="margin:0 0 12px 0;font-size:12px;line-height:1.6;color:#737373;">
                This link expires in <strong>${mins} minutes</strong> and can only be used once. If the button above does not work, copy and paste this URL into your browser:
              </p>
              <p style="margin:0 0 20px 0;padding:12px;border-radius:10px;background-color:#fafaf9;border:1px solid #e5e5e5;font-size:11px;word-break:break-all;color:#404040;">
                ${safeUrl}
              </p>
              <p style="margin:0;font-size:12px;line-height:1.6;color:#737373;">
                If you did not request this reset, no further action is needed and your current password remains secure.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#fafaf9;border-top:1px solid #f5f5f5;font-size:11px;color:#737373;">
              Sent securely by ${escapeHtml(brandName)} · Support: ${escapeHtml(brand.supportEmail)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

export type BusinessStatusEmailAction =
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'reinstated'
  | 'changes_requested'
  | 'under_review';

export function buildBusinessStatusEmailContent(params: {
  recipientName: string;
  businessName: string;
  action: BusinessStatusEmailAction;
  reason?: string;
  remarks?: string;
  brand?: EmailBrandContext;
}): EmailContentOutput {
  const brand = params.brand || {
    platformName: 'LocalHub',
    supportEmail: 'support@localhub.platform',
    baseUrl: getConfiguredFrontendUrl(),
  };
  const recipient = params.recipientName?.trim() || 'Merchant';
  const businessName = params.businessName?.trim() || `your ${brand.platformName} business`;
  const reason = params.reason?.trim() || '';
  const remarks = params.remarks?.trim() || '';
  const statusUrl = buildSafePlatformActionUrl(
    brand.baseUrl,
    params.action === 'approved' || params.action === 'reinstated' ? '/business' : '/merchant/status'
  );

  const copyMap: Record<
    BusinessStatusEmailAction,
    { subject: string; headline: string; summary: string; ctaLabel: string }
  > = {
    approved: {
      subject: `Your business "${businessName}" is now approved on ${brand.platformName}`,
      headline: 'Business Application Approved',
      summary: `${businessName} has been approved and is now live on the ${brand.platformName} marketplace. You can manage products, storefront hours, and incoming orders from your dashboard.`,
      ctaLabel: 'Open Business Dashboard',
    },
    rejected: {
      subject: `Update on your ${brand.platformName} application for "${businessName}"`,
      headline: 'Business Application Rejected',
      summary: `Your application for ${businessName} was rejected after review. Please inspect the reason below, update your application details, and resubmit when ready.`,
      ctaLabel: 'Review & Resubmit Application',
    },
    suspended: {
      subject: `Important: "${businessName}" has been suspended on ${brand.platformName}`,
      headline: 'Business Storefront Suspended',
      summary: `${businessName} has been temporarily suspended by SuperAdmin moderation. Its public storefront, product listings, and new checkout orders are disabled while historical records remain preserved.`,
      ctaLabel: 'View Suspension Details',
    },
    reinstated: {
      subject: `Good news: "${businessName}" has been reinstated on ${brand.platformName}`,
      headline: 'Business Storefront Reinstated',
      summary: `${businessName} has been reinstated and restored to active status on ${brand.platformName}. Customers can once again browse your storefront and place orders.`,
      ctaLabel: 'Open Business Dashboard',
    },
    changes_requested: {
      subject: `Action required: Changes requested for "${businessName}"`,
      headline: 'Changes Requested for Your Application',
      summary: `Before approving ${businessName}, the review team requested updates to your application. Please review the notes below and submit your updated application.`,
      ctaLabel: 'Update Application',
    },
    under_review: {
      subject: `Your application for "${businessName}" is under review`,
      headline: 'Application Moved Under Review',
      summary: `Your ${brand.platformName} business application for ${businessName} is currently under review by our moderation team.`,
      ctaLabel: 'Track Application Status',
    },
  };

  const copy = copyMap[params.action];
  const noteText = reason || remarks;
  const noteLabel =
    params.action === 'approved' || params.action === 'reinstated'
      ? 'SuperAdmin remarks'
      : 'Moderation reason';

  return renderResponsiveEmailLayout({
    brand,
    subject: copy.subject,
    eyebrow: businessName,
    headline: copy.headline,
    greetingName: recipient,
    bodyParagraphs: [copy.summary],
    calloutTitle: noteText ? noteLabel : undefined,
    calloutText: noteText,
    ctaLabel: copy.ctaLabel,
    ctaUrl: statusUrl,
  });
}

export function buildPickupOtpEmailContent(params: {
  recipientName: string;
  orderNumber: string;
  businessName: string;
  pickupLocation: string;
  pickupInstructions?: string;
  otp: string;
  expiresMinutes: number;
}): EmailContentOutput {
  const safeName = escapeHtml(params.recipientName || 'Customer');
  const safeOrderNumber = escapeHtml(params.orderNumber);
  const safeBusinessName = escapeHtml(params.businessName || 'LocalHub Store');
  const safeLocation = escapeHtml(params.pickupLocation || 'Store counter');
  const safeInstructions = escapeHtml(params.pickupInstructions || '');
  const safeOtp = escapeHtml(params.otp);
  const mins = params.expiresMinutes;

  const subject = `Pickup OTP for Order #${params.orderNumber} (${params.businessName || 'LocalHub'})`;

  const text = [
    `Hi ${params.recipientName || 'Customer'},`,
    '',
    `Your order #${params.orderNumber} from ${params.businessName || 'the store'} is Ready for Pickup.`,
    `Your 6-digit Pickup Verification Code (OTP) is: ${params.otp}`,
    `This code expires in ${mins} minutes and can be used only once at counter handover.`,
    params.pickupLocation ? `Pickup Location: ${params.pickupLocation}` : '',
    params.pickupInstructions ? `Pickup Instructions: ${params.pickupInstructions}` : '',
    '',
    'Only share this OTP directly with the store representative handing over your order.',
  ]
    .filter(Boolean)
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171717;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:20px;border:1px solid #e5e5e5;overflow:hidden;">
          <tr>
            <td style="padding:24px 32px;background-color:#171717;color:#ffffff;font-weight:800;font-size:18px;">
              LocalHub · Order #${safeOrderNumber} Ready for Pickup
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;">
              <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#404040;">
                Hi ${safeName}, your pickup order from <strong>${safeBusinessName}</strong> is ready for collection.
              </p>
              <div style="margin:20px 0;padding:18px;border-radius:14px;background-color:#fffbeb;border:1px solid #fde68a;text-align:center;">
                <span style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#92400e;font-weight:700;">
                  Pickup Verification OTP
                </span>
                <span style="display:inline-block;margin-top:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:28px;font-weight:900;letter-spacing:0.25em;color:#171717;">
                  ${safeOtp}
                </span>
                <span style="display:block;margin-top:8px;font-size:12px;color:#92400e;">
                  Valid for ${mins} minutes · One-time use
                </span>
              </div>
              <p style="margin:0 0 8px 0;font-size:12px;color:#525252;">
                <strong>Pickup Location:</strong> ${safeLocation}
              </p>
              ${
                safeInstructions
                  ? `<p style="margin:0 0 12px 0;font-size:12px;color:#525252;"><strong>Instructions:</strong> ${safeInstructions}</p>`
                  : ''
              }
              <p style="margin:12px 0 0 0;font-size:11px;color:#737373;">
                Do not share this code publicly. Present it only to the store staff when collecting your items.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

async function sendViaResend(payload: EmailSendPayload): Promise<EmailDeliveryResult> {
  const apiKey = getResendApiKey();
  const from = resolveConfiguredFromHeader();

  if (!apiKey) {
    return { sent: false, configured: false, provider: 'none', error: 'Missing EMAIL_API_KEY / RESEND_API_KEY.' };
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from,
        to: [payload.to],
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      return {
        sent: false,
        configured: true,
        provider: 'resend',
        mode: 'live',
        error: `Email API returned status ${response.status}${errorText ? `: ${errorText.slice(0, 120)}` : ''}`,
      };
    }

    const bodyJson = (await response.json().catch(() => null)) as { id?: unknown } | null;
    return {
      sent: true,
      configured: true,
      provider: 'resend',
      mode: 'live',
      providerMessageId: typeof bodyJson?.id === 'string' ? bodyJson.id : undefined,
    };
  } catch (err: any) {
    return {
      sent: false,
      configured: true,
      provider: 'resend',
      mode: 'live',
      error: err?.message || 'Resend delivery failed.',
    };
  }
}

async function readSmtpResponse(socket: net.Socket | tls.TLSSocket): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i];
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: parseInt(line.slice(0, 3), 10), text: buffer.trim() });
          return;
        }
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('SMTP connection closed unexpectedly.'));
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };

    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

async function sendSmtpCommand(
  socket: net.Socket | tls.TLSSocket,
  command: string,
  expectedCodes: number[]
): Promise<void> {
  socket.write(`${command}\r\n`);
  const resp = await readSmtpResponse(socket);
  if (!expectedCodes.includes(resp.code)) {
    throw new Error(`SMTP error (${resp.code}): ${resp.text}`);
  }
}

async function sendViaSmtp(payload: EmailSendPayload): Promise<EmailDeliveryResult> {
  const host = process.env.SMTP_HOST?.trim() || '';
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';
  const from = resolveConfiguredFromHeader(user || 'no-reply@localhub.platform');

  if (!host || !user || !pass) {
    return { sent: false, configured: false, provider: 'none', error: 'SMTP environment variables incomplete.' };
  }

  let socket: net.Socket | tls.TLSSocket | null = null;
  try {
    socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
      const s = secure
        ? tls.connect({ host, port, servername: host }, () => resolve(s))
        : net.connect({ host, port }, () => resolve(s));
      s.setTimeout(10000, () => reject(new Error('SMTP connection timed out.')));
      s.once('error', reject);
    });

    const greeting = await readSmtpResponse(socket);
    if (greeting.code !== 220) {
      throw new Error(`Unexpected SMTP greeting (${greeting.code})`);
    }

    await sendSmtpCommand(socket, 'EHLO localhub.local', [250]);

    if (!secure) {
      await sendSmtpCommand(socket, 'STARTTLS', [220]);
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const upgraded = tls.connect({ socket: socket as net.Socket, servername: host }, () =>
          resolve(upgraded)
        );
        upgraded.once('error', reject);
      });
      await sendSmtpCommand(socket, 'EHLO localhub.local', [250]);
    }

    await sendSmtpCommand(socket, 'AUTH LOGIN', [334]);
    await sendSmtpCommand(socket, Buffer.from(user, 'utf8').toString('base64'), [334]);
    await sendSmtpCommand(socket, Buffer.from(pass, 'utf8').toString('base64'), [235]);

    const fromAddressMatch = from.match(/<([^>]+)>/);
    const envelopeFrom = fromAddressMatch ? fromAddressMatch[1] : from;

    await sendSmtpCommand(socket, `MAIL FROM:<${envelopeFrom}>`, [250]);
    await sendSmtpCommand(socket, `RCPT TO:<${payload.to}>`, [250, 251]);
    await sendSmtpCommand(socket, 'DATA', [354]);

    const boundary = `lh-${Date.now().toString(16)}`;
    const mimeMessage = [
      `From: ${from}`,
      `To: <${payload.to}>`,
      `Subject: ${payload.subject.replace(/[\r\n]+/g, ' ')}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      payload.text,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      payload.html,
      '',
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    await sendSmtpCommand(socket, mimeMessage, [250]);
    await sendSmtpCommand(socket, 'QUIT', [221]).catch(() => {});

    return { sent: true, configured: true, provider: 'smtp', mode: 'live' };
  } catch (err: any) {
    return {
      sent: false,
      configured: true,
      provider: 'smtp',
      mode: 'live',
      error: err?.message || 'SMTP delivery failed.',
    };
  } finally {
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
  }
}

export async function sendEmail(payload: EmailSendPayload): Promise<EmailDeliveryResult> {
  if (!isValidRecipientEmail(payload?.to)) {
    return {
      sent: false,
      configured: isEmailProviderConfigured(),
      provider: 'none',
      error: 'Invalid recipient email address.',
    };
  }

  const normalizedPayload: EmailSendPayload = {
    to: payload.to.trim().toLowerCase(),
    subject: String(payload.subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 240),
    html: String(payload.html || ''),
    text: String(payload.text || ''),
  };

  if (customEmailTransport) {
    const res = await customEmailTransport(normalizedPayload);
    return {
      ...res,
      provider: res.provider || 'custom',
      mode: res.mode || 'test_transport',
    };
  }

  const providerPref = process.env.EMAIL_PROVIDER?.trim().toLowerCase() || '';
  const hasResend = Boolean(getResendApiKey());
  const hasSmtp = Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );

  if (providerPref === 'resend' || (hasResend && providerPref !== 'smtp')) {
    return sendViaResend(normalizedPayload);
  }
  if (hasSmtp) {
    return sendViaSmtp(normalizedPayload);
  }

  const isDev = process.env.NODE_ENV !== 'production';
  if (isDev) {
    console.info(
      `[Email Dev Preview] Provider not configured; skipped external send to ${maskEmailForLog(
        normalizedPayload.to
      )} (subject="${normalizedPayload.subject}").`
    );
  } else {
    console.warn('[Email] Transactional email skipped: no email provider credentials configured in environment.');
  }

  return {
    sent: false,
    configured: false,
    provider: 'none',
    mode: isDev ? 'development_preview' : 'unconfigured',
    error: 'Email provider not configured.',
  };
}

export interface DispatchTransactionalEmailParams {
  eventKey?: string;
  eventType: string;
  recipientRole: 'customer' | 'merchant' | 'superadmin' | 'admin' | 'general';
  recipientUserId?: string;
  recipientEmail?: string;
  recipientNameFallback?: string;
  orderId?: string;
  settingToggleKey?:
    | 'orderStatusEmailsEnabled'
    | 'disputeAlertEmailsEnabled'
    | 'businessApprovalEmailsEnabled';
  bypassEmailToggle?: boolean;
  buildContent: (ctx: { recipientName: string; brand: EmailBrandContext }) => EmailContentOutput;
}

/**
 * Centralized idempotent transactional email pipeline:
 * - Resolves verified email address from database when recipientUserId is supplied
 * - Enforces PlatformSetting email channel controls
 * - Prevents duplicate sends via atomic EmailLog eventKey claims
 * - Retries transient provider errors once safely without blocking/failing committed business ops
 */
export async function dispatchTransactionalEmail(
  params: DispatchTransactionalEmailParams
): Promise<EmailDeliveryResult> {
  const cleanEventKey = params.eventKey ? String(params.eventKey).trim().slice(0, 220) : undefined;
  let claimedLockId: string | null = null;

  try {
    let targetEmail = params.recipientEmail ? params.recipientEmail.trim().toLowerCase() : '';
    let recipientName = params.recipientNameFallback || 'Customer';

    if (params.recipientUserId) {
      const dbUser: any = await User.findById(String(params.recipientUserId))
        .select('email name status')
        .lean()
        .catch(() => null);
      if (!dbUser || dbUser.status === 'suspended') {
        return {
          sent: false,
          configured: isEmailProviderConfigured(),
          provider: 'none',
          error: 'Recipient user account inactive or unavailable.',
        };
      }
      if (dbUser.email) {
        targetEmail = String(dbUser.email).trim().toLowerCase();
      }
      if (dbUser.name) {
        recipientName = String(dbUser.name).trim();
      }
    }

    if (!isValidRecipientEmail(targetEmail)) {
      return {
        sent: false,
        configured: isEmailProviderConfigured(),
        provider: 'none',
        error: 'Valid recipient email address not available.',
      };
    }

    const setting: any = await PlatformSetting.findOne({ key: 'global' })
      .select('generalConfig supportEmail notificationConfig')
      .lean()
      .catch(() => null);

    if (!params.bypassEmailToggle && setting?.notificationConfig) {
      if (setting.notificationConfig.emailEnabled === false) {
        return {
          sent: false,
          configured: isEmailProviderConfigured(),
          provider: 'none',
          mode: 'suppressed',
          suppressed: true,
        };
      }
      if (
        params.settingToggleKey &&
        setting.notificationConfig[params.settingToggleKey] === false
      ) {
        return {
          sent: false,
          configured: isEmailProviderConfigured(),
          provider: 'none',
          mode: 'suppressed',
          suppressed: true,
        };
      }
    }

    const brand: EmailBrandContext = {
      platformName:
        (typeof setting?.generalConfig?.platformName === 'string' &&
          setting.generalConfig.platformName.trim()) ||
        'LocalHub',
      supportEmail:
        (typeof setting?.supportEmail === 'string' && setting.supportEmail.trim()) ||
        'support@localhub.platform',
      supportPhone:
        typeof setting?.generalConfig?.supportPhone === 'string'
          ? setting.generalConfig.supportPhone.trim()
          : '',
      baseUrl: getConfiguredFrontendUrl(),
    };

    const content = params.buildContent({ recipientName, brand });
    const masked = maskEmailForLog(targetEmail);
    const recipientHash = hashEmailForLog(targetEmail);

    if (!isEmailProviderConfigured()) {
      const result = await sendEmail({
        to: targetEmail,
        ...content,
      });
      await EmailLog.create({
        eventType: params.eventType,
        recipientRole: params.recipientRole,
        recipientEmailMasked: masked,
        recipientHash,
        relatedOrder: params.orderId ? String(params.orderId) : '',
        subject: content.subject.slice(0, 240),
        provider: 'none',
        status: 'unconfigured_preview',
        attempts: 1,
        error: result.error || 'Email provider not configured.',
      }).catch(() => {});
      return result;
    }

    if (cleanEventKey) {
      const existingSent = await EmailLog.findOne({ eventKey: cleanEventKey, status: 'sent' })
        .select('_id')
        .lean()
        .catch(() => null);
      if (existingSent) {
        return {
          sent: false,
          configured: true,
          duplicate: true,
        };
      }

      try {
        const claim = await EmailLog.create({
          eventKey: cleanEventKey,
          eventType: params.eventType,
          recipientRole: params.recipientRole,
          recipientEmailMasked: masked,
          recipientHash,
          relatedOrder: params.orderId ? String(params.orderId) : '',
          subject: content.subject.slice(0, 240),
          provider: customEmailTransport ? 'custom' : 'resend',
          status: 'failed',
          attempts: 1,
        });
        claimedLockId = String(claim._id);
      } catch (err: any) {
        if (err?.code === 11000) {
          return {
            sent: false,
            configured: true,
            duplicate: true,
          };
        }
      }
    }

    // Send with 1 safe transient retry if provider fails momentarily
    let attempts = 1;
    let delivery = await sendEmail({ to: targetEmail, ...content });

    if (!delivery.sent && delivery.configured) {
      attempts = 2;
      const backoffMs = process.env.NODE_ENV === 'test' ? 10 : 120;
      await new Promise(resolve => setTimeout(resolve, backoffMs));
      delivery = await sendEmail({ to: targetEmail, ...content });
    }

    const logPayload: Record<string, any> = {
      provider: delivery.provider || 'none',
      status: delivery.sent ? ('sent' as const) : ('failed' as const),
      attempts,
      providerMessageId: delivery.providerMessageId || '',
      error: delivery.sent ? '' : String(delivery.error || 'Email send failed').slice(0, 400),
      sentAt: delivery.sent ? new Date() : null,
    };

    if (claimedLockId) {
      const updateOp: Record<string, any> = { $set: logPayload };
      if (!delivery.sent) {
        updateOp.$unset = { eventKey: 1 };
      }
      await EmailLog.updateOne({ _id: claimedLockId }, updateOp).catch(() => {});
    } else {
      await EmailLog.create({
        eventType: params.eventType,
        recipientRole: params.recipientRole,
        recipientEmailMasked: masked,
        recipientHash,
        relatedOrder: params.orderId ? String(params.orderId) : '',
        subject: content.subject.slice(0, 240),
        ...logPayload,
      }).catch(() => {});
    }

    return {
      ...delivery,
      attempts,
    };
  } catch (err: any) {
    console.warn('[Transactional Email Error]:', err?.message || err);
    return {
      sent: false,
      configured: isEmailProviderConfigured(),
      provider: 'none',
      error: err?.message || 'Unexpected email dispatch error.',
    };
  }
}
