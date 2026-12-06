import { MockPaymentProviderAdapter, MockPayoutProviderAdapter } from './adapters/mock.adapter.js';
import {
  RazorpayPaymentProviderAdapter,
  RazorpayRoutePayoutAdapter,
} from './adapters/razorpay.adapter.js';
import {
  PaymentProviderAdapter,
  PaymentProviderConfigStatus,
  PaymentProviderMode,
  PayoutProviderAdapter,
} from './types.js';

let cachedAdapterKey = '';
let cachedAdapter: PaymentProviderAdapter | null = null;

export function resolveWebhookSecretEnv(): string {
  return (
    process.env.PAYMENT_WEBHOOK_SECRET?.trim() ||
    process.env.RAZORPAY_WEBHOOK_SECRET?.trim() ||
    ''
  );
}

export function resolveConfiguredPaymentProviderMode(): PaymentProviderMode {
  const raw = String(process.env.PAYMENT_GATEWAY_MODE || '').trim().toLowerCase();
  if (raw === 'mock') return 'mock';
  if (raw === 'razorpay') return 'razorpay';
  if (
    raw === '' &&
    process.env.PAYMENT_GATEWAY_KEY?.trim() &&
    process.env.PAYMENT_GATEWAY_SECRET?.trim() &&
    resolveWebhookSecretEnv()
  ) {
    return 'razorpay';
  }
  return 'disabled';
}

export function getPaymentProviderConfigStatus(): PaymentProviderConfigStatus {
  const mode = resolveConfiguredPaymentProviderMode();

  if (mode === 'disabled') {
    return {
      configured: false,
      mode: 'disabled',
      environment: 'unconfigured',
      providerKey: null,
      providerLabel: 'No Payment Gateway Configured',
      isMockAdapter: false,
      missingEnvVars: [
        'PAYMENT_GATEWAY_MODE',
        'PAYMENT_GATEWAY_KEY',
        'PAYMENT_GATEWAY_SECRET',
        'PAYMENT_WEBHOOK_SECRET',
      ],
      message: 'Online payment gateway is not configured on this server. Offline methods remain active.',
    };
  }

  if (mode === 'mock') {
    const adapter = getActivePaymentProviderAdapter();
    return adapter!.getConfigStatus();
  }

  const keyId = process.env.PAYMENT_GATEWAY_KEY?.trim() || '';
  const keySecret = process.env.PAYMENT_GATEWAY_SECRET?.trim() || '';
  const webhookSecret = resolveWebhookSecretEnv();
  const rzp = new RazorpayPaymentProviderAdapter({ keyId, keySecret, webhookSecret });
  return rzp.getConfigStatus();
}

export function getActivePaymentProviderAdapter(): PaymentProviderAdapter | null {
  const mode = resolveConfiguredPaymentProviderMode();
  if (mode === 'disabled') {
    cachedAdapter = null;
    cachedAdapterKey = 'disabled';
    return null;
  }

  if (mode === 'mock') {
    const cacheSig = `mock|${process.env.PAYMENT_GATEWAY_SECRET || ''}|${resolveWebhookSecretEnv()}|${process.env.PAYMENT_GATEWAY_KEY || ''}`;
    if (!cachedAdapter || cachedAdapterKey !== cacheSig) {
      cachedAdapter = new MockPaymentProviderAdapter();
      cachedAdapterKey = cacheSig;
    }
    return cachedAdapter;
  }

  const keyId = process.env.PAYMENT_GATEWAY_KEY?.trim() || '';
  const keySecret = process.env.PAYMENT_GATEWAY_SECRET?.trim() || '';
  const webhookSecret = resolveWebhookSecretEnv();
  if (!keyId || !keySecret || !webhookSecret) {
    return null;
  }

  const cacheSig = `razorpay|${keyId}|${keySecret}|${webhookSecret}`;
  if (!cachedAdapter || cachedAdapterKey !== cacheSig) {
    cachedAdapter = new RazorpayPaymentProviderAdapter({ keyId, keySecret, webhookSecret });
    cachedAdapterKey = cacheSig;
  }
  return cachedAdapter;
}

export function clearPaymentProviderCacheForTesting() {
  cachedAdapter = null;
  cachedAdapterKey = '';
  cachedPayoutAdapter = null;
  cachedPayoutKey = '';
}

let cachedPayoutKey = '';
let cachedPayoutAdapter: PayoutProviderAdapter | null = null;

export function getMockPayoutAdapterSingleton(): MockPayoutProviderAdapter {
  if (cachedPayoutAdapter && cachedPayoutAdapter instanceof MockPayoutProviderAdapter) {
    return cachedPayoutAdapter;
  }
  const inst = new MockPayoutProviderAdapter();
  cachedPayoutAdapter = inst;
  cachedPayoutKey = 'mock_payout';
  return inst;
}

export function getPayoutProviderConfigStatus(policy?: {
  settlementProviderMode?: 'disabled' | 'mock' | 'razorpay_route';
  razorpayRouteApproved?: boolean;
}) {
  const mode = policy?.settlementProviderMode || 'disabled';
  const keyId = process.env.PAYMENT_GATEWAY_KEY?.trim() || '';
  const keySecret = process.env.PAYMENT_GATEWAY_SECRET?.trim() || '';
  const webhookSecret = resolveWebhookSecretEnv();
  const hasRazorpayCreds = Boolean(keyId && keySecret && webhookSecret);
  const routeApproved = Boolean(policy?.razorpayRouteApproved);

  if (mode === 'razorpay_route') {
    if (!hasRazorpayCreds || !routeApproved) {
      return {
        configured: false,
        mode: 'razorpay_route' as const,
        isMockAdapter: false,
        hasRazorpayCreds,
        routeApproved,
        message: !hasRazorpayCreds
          ? 'Razorpay Route requires PAYMENT_GATEWAY_KEY, PAYMENT_GATEWAY_SECRET, and PAYMENT_WEBHOOK_SECRET in server environment.'
          : 'Razorpay Route marketplace approval has not been confirmed yet.',
      };
    }
    return {
      configured: true,
      mode: 'razorpay_route' as const,
      isMockAdapter: false,
      hasRazorpayCreds: true,
      routeApproved: true,
      message: 'Razorpay Route marketplace transfer adapter configured cleanly (linked accounts required per store).',
    };
  }

  if (mode === 'mock') {
    return {
      configured: true,
      mode: 'mock' as const,
      isMockAdapter: true,
      hasRazorpayCreds,
      routeApproved: false,
      message: 'Sandbox Mock Payout Adapter active — real bank transfers are NOT executed.',
    };
  }

  return {
    configured: false,
    mode: 'disabled' as const,
    isMockAdapter: false,
    hasRazorpayCreds,
    routeApproved: false,
    message:
      'Electronic payout provider is not configured. Settlements track LocalHub internal ledger payables only.',
  };
}

export function getActivePayoutProviderAdapter(policy?: {
  settlementProviderMode?: 'disabled' | 'mock' | 'razorpay_route';
  razorpayRouteApproved?: boolean;
}): PayoutProviderAdapter | null {
  const status = getPayoutProviderConfigStatus(policy);
  if (!status.configured) {
    return null;
  }
  if (status.mode === 'mock') {
    return getMockPayoutAdapterSingleton();
  }
  const keyId = process.env.PAYMENT_GATEWAY_KEY?.trim() || '';
  const keySecret = process.env.PAYMENT_GATEWAY_SECRET?.trim() || '';
  const sig = `rzp_route|${keyId}|${keySecret}`;
  if (!cachedPayoutAdapter || cachedPayoutKey !== sig) {
    cachedPayoutAdapter = new RazorpayRoutePayoutAdapter({ keyId, keySecret });
    cachedPayoutKey = sig;
  }
  return cachedPayoutAdapter;
}
