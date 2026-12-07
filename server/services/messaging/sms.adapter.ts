import { normalizeAndValidateE164Phone } from './phoneUtils.js';

export type SmsProviderType = 'twilio' | 'msg91' | 'custom' | 'none';

export interface SmsSendPayload {
  to: string;
  message: string;
  notificationType: string;
  eventKey?: string;
}

export interface SmsAdapterResult {
  accepted: boolean;
  configured: boolean;
  provider: SmsProviderType;
  status: 'queued' | 'sent' | 'failed';
  providerMessageId?: string;
  isPermanentFailure?: boolean;
  retryAfterMs?: number;
  errorCode?: string;
  errorMessage?: string;
}

export type SmsTransportFn = (payload: SmsSendPayload) => Promise<SmsAdapterResult>;

let customSmsTransport: SmsTransportFn | null = null;

export function setSmsTransportForTesting(transport: SmsTransportFn | null) {
  customSmsTransport = transport;
}

function resolveSmsProviderConfig() {
  const providerPref = process.env.SMS_PROVIDER?.trim().toLowerCase() || '';
  const apiKey = process.env.SMS_API_KEY?.trim() || '';
  const accountSid = process.env.SMS_ACCOUNT_SID?.trim() || '';
  const authToken = process.env.SMS_AUTH_TOKEN?.trim() || apiKey;
  const senderId = process.env.SMS_SENDER_ID?.trim() || '';

  return {
    providerPref,
    apiKey,
    accountSid,
    authToken,
    senderId,
  };
}

export function isSmsProviderConfigured(): boolean {
  if (customSmsTransport) return true;
  const cfg = resolveSmsProviderConfig();
  if (cfg.providerPref === 'twilio') {
    return Boolean(cfg.accountSid && cfg.authToken && cfg.senderId);
  }
  if (cfg.providerPref === 'msg91') {
    return Boolean(cfg.apiKey && cfg.senderId);
  }
  return Boolean(
    (cfg.accountSid && cfg.authToken && cfg.senderId) || (cfg.apiKey && cfg.senderId && cfg.providerPref)
  );
}

export function getSmsProviderStatusSummary() {
  if (customSmsTransport) {
    return {
      configured: true,
      status: 'configured' as const,
      provider: 'custom_test',
      note: 'SMS test transport injected cleanly.',
    };
  }
  const cfg = resolveSmsProviderConfig();
  const configured = isSmsProviderConfigured();
  const activeProvider =
    cfg.providerPref === 'twilio'
      ? 'twilio'
      : cfg.providerPref === 'msg91'
        ? 'msg91'
        : configured
          ? cfg.providerPref || 'twilio'
          : 'none';

  return {
    configured,
    status: configured ? ('configured' as const) : ('not_configured' as const),
    provider: activeProvider,
    note: configured
      ? `Transactional SMS provider (${activeProvider}) configured cleanly via environment credentials.`
      : 'SMS provider is not configured (set SMS_PROVIDER, SMS_API_KEY/SMS_ACCOUNT_SID, SMS_SENDER_ID).',
  };
}

async function sendViaTwilio(payload: SmsSendPayload): Promise<SmsAdapterResult> {
  const cfg = resolveSmsProviderConfig();
  if (!cfg.accountSid || !cfg.authToken || !cfg.senderId) {
    return {
      accepted: false,
      configured: false,
      provider: 'none',
      status: 'failed',
      isPermanentFailure: true,
      errorCode: 'MISSING_SMS_CONFIG',
      errorMessage: 'Incomplete Twilio SMS configuration.',
    };
  }

  try {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      cfg.accountSid
    )}/Messages.json`;
    const authHeader = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString('base64');
    const form = new URLSearchParams({
      To: payload.to,
      From: cfg.senderId,
      Body: payload.message.slice(0, 640),
    });

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    const json: any = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = String(json?.code || response.status);
      const isPermanent =
        response.status >= 400 && response.status < 500 && response.status !== 429;
      const retryAfterSec = Number(response.headers.get('retry-after') || 0);
      return {
        accepted: false,
        configured: true,
        provider: 'twilio',
        status: 'failed',
        isPermanentFailure: isPermanent,
        retryAfterMs: retryAfterSec > 0 ? retryAfterSec * 1000 : undefined,
        errorCode: code,
        errorMessage: String(json?.message || `Twilio API returned HTTP ${response.status}`).slice(
          0,
          240
        ),
      };
    }

    const twilioStatus = String(json?.status || '').toLowerCase();
    return {
      accepted: true,
      configured: true,
      provider: 'twilio',
      status: twilioStatus === 'sent' ? 'sent' : 'queued',
      providerMessageId: typeof json?.sid === 'string' ? json.sid : undefined,
    };
  } catch (err: any) {
    return {
      accepted: false,
      configured: true,
      provider: 'twilio',
      status: 'failed',
      isPermanentFailure: false,
      errorCode: 'SMS_NETWORK_ERROR',
      errorMessage: err?.message || 'Twilio network error.',
    };
  }
}

async function sendViaMsg91(payload: SmsSendPayload): Promise<SmsAdapterResult> {
  const cfg = resolveSmsProviderConfig();
  if (!cfg.apiKey || !cfg.senderId) {
    return {
      accepted: false,
      configured: false,
      provider: 'none',
      status: 'failed',
      isPermanentFailure: true,
      errorCode: 'MISSING_SMS_CONFIG',
      errorMessage: 'Incomplete MSG91 SMS configuration.',
    };
  }

  try {
    const mobileNoPlus = payload.to.replace(/^\+/, '');
    const dltTemplateId = process.env.SMS_DLT_TEMPLATE_ID?.trim() || '';
    const response = await fetch('https://control.msg91.com/api/v5/flow/', {
      method: 'POST',
      headers: {
        authkey: cfg.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: cfg.senderId,
        short_url: '0',
        ...(dltTemplateId ? { template_id: dltTemplateId } : {}),
        recipients: [
          {
            mobiles: mobileNoPlus,
            message: payload.message.slice(0, 640),
          },
        ],
      }),
    });

    const json: any = await response.json().catch(() => ({}));
    if (!response.ok || json?.type === 'error') {
      const isPermanent =
        response.status >= 400 && response.status < 500 && response.status !== 429;
      return {
        accepted: false,
        configured: true,
        provider: 'msg91',
        status: 'failed',
        isPermanentFailure: isPermanent,
        errorCode: String(json?.code || response.status),
        errorMessage: String(json?.message || `MSG91 returned HTTP ${response.status}`).slice(0, 240),
      };
    }

    return {
      accepted: true,
      configured: true,
      provider: 'msg91',
      status: 'queued',
      providerMessageId: typeof json?.request_id === 'string' ? json.request_id : undefined,
    };
  } catch (err: any) {
    return {
      accepted: false,
      configured: true,
      provider: 'msg91',
      status: 'failed',
      isPermanentFailure: false,
      errorCode: 'SMS_NETWORK_ERROR',
      errorMessage: err?.message || 'MSG91 network error.',
    };
  }
}

export async function sendSmsViaAdapter(payload: SmsSendPayload): Promise<SmsAdapterResult> {
  const checkedPhone = normalizeAndValidateE164Phone(payload.to);
  if (!checkedPhone.valid) {
    return {
      accepted: false,
      configured: isSmsProviderConfigured(),
      provider: 'none',
      status: 'failed',
      isPermanentFailure: true,
      errorCode: 'INVALID_PHONE_NUMBER',
      errorMessage: checkedPhone.error,
    };
  }

  const normalizedPayload: SmsSendPayload = {
    ...payload,
    to: checkedPhone.e164,
    message: String(payload.message || '').trim().slice(0, 640),
  };

  if (customSmsTransport) {
    return customSmsTransport(normalizedPayload);
  }

  if (!isSmsProviderConfigured()) {
    return {
      accepted: false,
      configured: false,
      provider: 'none',
      status: 'failed',
      errorCode: 'SMS_PROVIDER_NOT_CONFIGURED',
      errorMessage: 'SMS provider is not configured.',
    };
  }

  const pref = resolveSmsProviderConfig().providerPref || 'twilio';
  if (pref === 'msg91') {
    return sendViaMsg91(normalizedPayload);
  }
  return sendViaTwilio(normalizedPayload);
}
