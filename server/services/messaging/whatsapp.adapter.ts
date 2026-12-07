import { normalizeAndValidateE164Phone } from './phoneUtils.js';

export type WhatsappProviderType = 'meta_cloud' | 'custom' | 'none';

export type ApprovedWhatsappTemplateKey =
  | 'order_confirmation'
  | 'order_status'
  | 'order_cancellation'
  | 'payment_update'
  | 'merchant_new_order'
  | 'merchant_cancellation_request'
  | 'platform_order_alert';

export const APPROVED_WHATSAPP_TEMPLATES: Record<
  ApprovedWhatsappTemplateKey,
  { templateName: string; requiredParamsCount: number }
> = {
  order_confirmation: {
    templateName: 'localhub_order_confirmation',
    requiredParamsCount: 4, // [customerName, orderNumber, businessName, totalFormatted]
  },
  order_status: {
    templateName: 'localhub_order_status_update',
    requiredParamsCount: 4, // [customerName, orderNumber, businessName, statusLabel]
  },
  order_cancellation: {
    templateName: 'localhub_order_cancellation',
    requiredParamsCount: 3, // [recipientName, orderNumber, summary]
  },
  payment_update: {
    templateName: 'localhub_payment_update',
    requiredParamsCount: 4, // [recipientName, orderNumber, paymentStatusLabel, amountFormatted]
  },
  merchant_new_order: {
    templateName: 'localhub_merchant_new_order',
    requiredParamsCount: 4, // [merchantName, orderNumber, totalFormatted, deliveryMode]
  },
  merchant_cancellation_request: {
    templateName: 'localhub_merchant_cancellation_request',
    requiredParamsCount: 3, // [merchantName, orderNumber, reason]
  },
  platform_order_alert: {
    templateName: 'localhub_platform_order_alert',
    requiredParamsCount: 3, // [orderNumber, alertLabel, summary]
  },
};

export interface WhatsappTemplateSendPayload {
  to: string;
  templateKey: ApprovedWhatsappTemplateKey;
  templateParams: string[];
  notificationType: string;
  eventKey?: string;
}

export interface WhatsappAdapterResult {
  accepted: boolean;
  configured: boolean;
  provider: WhatsappProviderType;
  status: 'queued' | 'sent' | 'failed';
  templateName: string;
  providerMessageId?: string;
  isPermanentFailure?: boolean;
  retryAfterMs?: number;
  errorCode?: string;
  errorMessage?: string;
}

export type WhatsappTransportFn = (
  payload: WhatsappTemplateSendPayload & { templateName: string; languageCode: string }
) => Promise<WhatsappAdapterResult>;

let customWhatsappTransport: WhatsappTransportFn | null = null;

export function setWhatsappTransportForTesting(transport: WhatsappTransportFn | null) {
  customWhatsappTransport = transport;
}

function resolveWhatsappConfig() {
  const providerPref = process.env.WHATSAPP_PROVIDER?.trim().toLowerCase() || '';
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  const businessAccountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() || '';
  const languageCode = process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || 'en';
  const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION?.trim() || 'v20.0';

  return {
    providerPref,
    accessToken,
    phoneNumberId,
    businessAccountId,
    languageCode,
    apiVersion,
  };
}

export function isWhatsappProviderConfigured(): boolean {
  if (customWhatsappTransport) return true;
  const cfg = resolveWhatsappConfig();
  if (cfg.providerPref && cfg.providerPref !== 'meta_cloud') {
    return false;
  }
  return Boolean(cfg.accessToken && cfg.phoneNumberId);
}

export function getWhatsappProviderStatusSummary() {
  if (customWhatsappTransport) {
    return {
      configured: true,
      status: 'configured' as const,
      provider: 'custom_test',
      note: 'WhatsApp Business test transport injected cleanly.',
    };
  }
  const cfg = resolveWhatsappConfig();
  const configured = isWhatsappProviderConfigured();
  return {
    configured,
    status: configured ? ('configured' as const) : ('not_configured' as const),
    provider: configured ? 'meta_cloud' : 'none',
    note: configured
      ? 'Official Meta WhatsApp Business Cloud API configured using approved templates.'
      : 'WhatsApp Business Cloud API is not configured (set WHATSAPP_PROVIDER=meta_cloud, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID).',
  };
}

export function resolveApprovedWhatsappTemplateName(
  templateKey: ApprovedWhatsappTemplateKey
): string | null {
  const entry = APPROVED_WHATSAPP_TEMPLATES[templateKey];
  if (!entry) return null;

  // Allow deployment-specific approved Meta template alias overrides ONLY for known official event keys
  const envOverrideKey = `WHATSAPP_TEMPLATE_${templateKey.toUpperCase()}`;
  const rawOverride = process.env[envOverrideKey]?.trim();
  if (rawOverride) {
    if (!/^[a-z0-9_]{2,128}$/.test(rawOverride)) return null;
    return rawOverride;
  }
  return entry.templateName;
}

const META_PERMANENT_ERROR_CODES = new Set([
  132000, // Template param mismatch
  132001, // Template does not exist / unapproved in this WABA
  132005, // Template text too long
  132007, // Template format policy violated
  132012, // Template param format invalid
  131026, // Message undeliverable / invalid WhatsApp number
  131030, // Recipient phone number not in allowed list
  190, // Access token expired or invalid
]);

export async function sendWhatsappTemplateViaAdapter(
  payload: WhatsappTemplateSendPayload
): Promise<WhatsappAdapterResult> {
  const templateName = resolveApprovedWhatsappTemplateName(payload.templateKey) || '';
  if (!templateName) {
    return {
      accepted: false,
      configured: isWhatsappProviderConfigured(),
      provider: 'none',
      status: 'failed',
      templateName: '',
      isPermanentFailure: true,
      errorCode: 'TEMPLATE_NOT_APPROVED',
      errorMessage: 'WhatsApp message requires an approved official template.',
    };
  }

  const checkedPhone = normalizeAndValidateE164Phone(payload.to);
  if (!checkedPhone.valid) {
    return {
      accepted: false,
      configured: isWhatsappProviderConfigured(),
      provider: 'none',
      status: 'failed',
      templateName,
      isPermanentFailure: true,
      errorCode: 'INVALID_PHONE_NUMBER',
      errorMessage: checkedPhone.error,
    };
  }

  const cleanParams = (payload.templateParams || []).map(v =>
    String(v ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 200) || '-'
  );

  const cfg = resolveWhatsappConfig();
  const normalizedPayload = {
    ...payload,
    to: checkedPhone.e164,
    templateParams: cleanParams,
    templateName,
    languageCode: cfg.languageCode,
  };

  if (customWhatsappTransport) {
    return customWhatsappTransport(normalizedPayload);
  }

  if (!isWhatsappProviderConfigured()) {
    return {
      accepted: false,
      configured: false,
      provider: 'none',
      status: 'failed',
      templateName,
      errorCode: 'WHATSAPP_PROVIDER_NOT_CONFIGURED',
      errorMessage: 'WhatsApp Business Cloud API is not configured.',
    };
  }

  try {
    const endpoint = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(
      cfg.phoneNumberId
    )}/messages`;
    const recipientNoPlus = checkedPhone.e164.replace(/^\+/, '');

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientNoPlus,
        type: 'template',
        template: {
          name: templateName,
          language: { code: cfg.languageCode },
          components: [
            {
              type: 'body',
              parameters: cleanParams.map(text => ({ type: 'text', text })),
            },
          ],
        },
      }),
    });

    const json: any = await response.json().catch(() => ({}));
    if (!response.ok) {
      const metaCode = Number(json?.error?.code || response.status);
      const isPermanent =
        META_PERMANENT_ERROR_CODES.has(metaCode) ||
        (response.status >= 400 && response.status < 500 && response.status !== 429);
      return {
        accepted: false,
        configured: true,
        provider: 'meta_cloud',
        status: 'failed',
        templateName,
        isPermanentFailure: isPermanent,
        errorCode: String(json?.error?.code || response.status),
        errorMessage: String(
          json?.error?.message || `WhatsApp Cloud API returned HTTP ${response.status}`
        ).slice(0, 240),
      };
    }

    const msgId = Array.isArray(json?.messages) ? json.messages[0]?.id : undefined;
    return {
      accepted: true,
      configured: true,
      provider: 'meta_cloud',
      status: 'sent',
      templateName,
      providerMessageId: typeof msgId === 'string' ? msgId : undefined,
    };
  } catch (err: any) {
    return {
      accepted: false,
      configured: true,
      provider: 'meta_cloud',
      status: 'failed',
      templateName,
      isPermanentFailure: false,
      errorCode: 'WHATSAPP_NETWORK_ERROR',
      errorMessage: err?.message || 'WhatsApp network error.',
    };
  }
}
