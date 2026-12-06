import net from 'node:net';
import tls from 'node:tls';

export interface EmailSendPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailDeliveryResult {
  sent: boolean;
  configured: boolean;
  provider?: 'smtp' | 'resend' | 'custom';
  error?: string;
}

export type EmailTransportFn = (payload: EmailSendPayload) => Promise<EmailDeliveryResult>;

let customEmailTransport: EmailTransportFn | null = null;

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
    process.env.FRONTEND_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    `http://localhost:${process.env.PORT ? parseInt(process.env.PORT, 10) : 3000}`;

  return configured.replace(/\/+$/, '');
}

export function isEmailProviderConfigured(): boolean {
  if (customEmailTransport) return true;
  if (process.env.RESEND_API_KEY?.trim()) return true;
  if (
    process.env.SMTP_HOST?.trim() &&
    process.env.SMTP_USER?.trim() &&
    process.env.SMTP_PASS?.trim()
  ) {
    return true;
  }
  return false;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPasswordResetEmailContent(params: {
  recipientName: string;
  resetUrl: string;
  expiresMinutes: number;
}): { subject: string; html: string; text: string } {
  const safeName = escapeHtml(params.recipientName || 'there');
  const safeUrl = escapeHtml(params.resetUrl);
  const mins = params.expiresMinutes;

  const subject = 'Reset your LocalHub password';

  const text = [
    `Hi ${params.recipientName || 'there'},`,
    '',
    'We received a request to reset the password for your LocalHub account.',
    `Use this link to choose a new password (expires in ${mins} minutes):`,
    params.resetUrl,
    '',
    'If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.',
    '',
    'LocalHub Security Team',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${subject}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171717;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:20px;border:1px solid #e5e5e5;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 20px 32px;background-color:#171717;">
              <span style="display:inline-block;width:30px;height:30px;line-height:30px;text-align:center;border-radius:8px;background-color:#f59e0b;color:#171717;font-weight:900;font-size:16px;margin-right:8px;vertical-align:middle;">L</span>
              <span style="font-size:18px;font-weight:800;color:#ffffff;vertical-align:middle;">LocalHub</span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 12px 0;font-size:20px;font-weight:800;color:#171717;">
                Password Reset Request
              </h1>
              <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#525252;">
                Hi ${safeName}, we received a request to reset the password for your LocalHub account. Click the button below to set a new password:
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
              Sent securely by LocalHub · Do not reply to this automated message.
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

export function buildPickupOtpEmailContent(params: {
  recipientName: string;
  orderNumber: string;
  businessName: string;
  pickupLocation: string;
  pickupInstructions?: string;
  otp: string;
  expiresMinutes: number;
}): { subject: string; html: string; text: string } {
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
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from =
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    'LocalHub <no-reply@localhub.platform>';

  if (!apiKey) {
    return { sent: false, configured: false, error: 'Missing RESEND_API_KEY.' };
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
        error: `Email API returned status ${response.status}${errorText ? `: ${errorText.slice(0, 120)}` : ''}`,
      };
    }

    return { sent: true, configured: true, provider: 'resend' };
  } catch (err: any) {
    return {
      sent: false,
      configured: true,
      provider: 'resend',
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
      // Multi-line SMTP responses have '-' after code; final line has space after 3-digit code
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
  const from = process.env.SMTP_FROM?.trim() || user;

  if (!host || !user || !pass) {
    return { sent: false, configured: false, error: 'SMTP environment variables incomplete.' };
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
      `Subject: ${payload.subject}`,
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

    return { sent: true, configured: true, provider: 'smtp' };
  } catch (err: any) {
    return {
      sent: false,
      configured: true,
      provider: 'smtp',
      error: err?.message || 'SMTP delivery failed.',
    };
  } finally {
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
  }
}

export async function sendEmail(payload: EmailSendPayload): Promise<EmailDeliveryResult> {
  if (customEmailTransport) {
    return customEmailTransport(payload);
  }

  if (process.env.RESEND_API_KEY?.trim() && (process.env.EMAIL_PROVIDER === 'resend' || !process.env.SMTP_HOST)) {
    return sendViaResend(payload);
  }

  if (process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) {
    return sendViaSmtp(payload);
  }

  console.warn('[Email] Transactional email skipped: no email provider credentials configured in environment.');
  return {
    sent: false,
    configured: false,
    error: 'Email provider not configured.',
  };
}
