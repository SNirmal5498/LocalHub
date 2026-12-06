import { MockDeliveryPartnerAdapter } from './adapters/mock.adapter.js';
import {
  DeliveryProviderAdapter,
  DeliveryProviderConfigStatus,
  DeliveryProviderMode,
} from './types.js';

let adapterOverrideForTesting: DeliveryProviderAdapter | null = null;
let cachedMockInstance: { key: string; adapter: MockDeliveryPartnerAdapter } | null = null;

/**
 * Allows automated tests to inject an isolated adapter without mutating global env configuration.
 */
export function setDeliveryProviderAdapterForTesting(adapter: DeliveryProviderAdapter | null) {
  adapterOverrideForTesting = adapter;
}

export function resolveConfiguredProviderMode(): DeliveryProviderMode {
  const raw = String(process.env.DELIVERY_PROVIDER_MODE || 'disabled')
    .trim()
    .toLowerCase();
  if (raw === 'mock') return 'mock';
  if (raw === 'external') return 'external';
  return 'disabled';
}

export function getDeliveryProviderConfigStatus(): DeliveryProviderConfigStatus {
  if (adapterOverrideForTesting) {
    return adapterOverrideForTesting.getConfigStatus();
  }

  const mode = resolveConfiguredProviderMode();
  const envName = String(process.env.DELIVERY_PROVIDER_ENV || 'sandbox')
    .trim()
    .toLowerCase();
  const environment = envName === 'production' ? 'production' : 'sandbox';

  if (mode === 'disabled') {
    return {
      configured: false,
      mode: 'disabled',
      environment: 'unconfigured',
      providerKey: null,
      providerLabel: 'Not Configured',
      isMockAdapter: false,
      missingEnvVars: ['DELIVERY_PROVIDER_MODE'],
      message:
        'Third-party delivery integration is currently disabled. Configure DELIVERY_PROVIDER_MODE in the server environment to enable a partner.',
    };
  }

  if (mode === 'mock') {
    const providerKey = String(process.env.DELIVERY_PROVIDER_NAME || 'mock_courier')
      .trim()
      .toLowerCase();
    const providerLabel = String(
      process.env.DELIVERY_PROVIDER_LABEL || 'Mock Courier Sandbox Partner'
    ).trim();
    const missingEnvVars: string[] = [];
    if (!String(process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET || '').trim()) {
      missingEnvVars.push('DELIVERY_PROVIDER_WEBHOOK_SECRET');
    }
    return {
      configured: true,
      mode: 'mock',
      environment: 'sandbox',
      providerKey,
      providerLabel,
      isMockAdapter: true,
      missingEnvVars,
      message: `${providerLabel} sandbox/test adapter is active.`,
    };
  }

  // External HTTP provider requires full credentials & endpoint configuration (never hardcoded)
  const requiredVars = [
    'DELIVERY_PROVIDER_NAME',
    'DELIVERY_PROVIDER_BASE_URL',
    'DELIVERY_PROVIDER_API_KEY',
    'DELIVERY_PROVIDER_WEBHOOK_SECRET',
  ];
  const missingEnvVars = requiredVars.filter(
    key => !String(process.env[key] || '').trim()
  );

  if (missingEnvVars.length > 0) {
    return {
      configured: false,
      mode: 'external',
      environment,
      providerKey: process.env.DELIVERY_PROVIDER_NAME?.trim().toLowerCase() || null,
      providerLabel: process.env.DELIVERY_PROVIDER_LABEL?.trim() || 'External Partner',
      isMockAdapter: false,
      missingEnvVars,
      message: `External delivery provider credentials incomplete (missing: ${missingEnvVars.join(', ')}).`,
    };
  }

  return {
    configured: false,
    mode: 'external',
    environment,
    providerKey: process.env.DELIVERY_PROVIDER_NAME!.trim().toLowerCase(),
    providerLabel:
      process.env.DELIVERY_PROVIDER_LABEL?.trim() ||
      process.env.DELIVERY_PROVIDER_NAME!.trim(),
    isMockAdapter: false,
    missingEnvVars: [],
    message:
      'No live HTTP adapter implementation is registered for DELIVERY_PROVIDER_NAME yet. Implement DeliveryProviderAdapter and register it in registry.ts once API docs are supplied.',
  };
}

/**
 * Resolves the active delivery provider adapter cleanly from environment configuration
 * without embedding provider credentials in application logic.
 */
export function getActiveDeliveryProviderAdapter(): DeliveryProviderAdapter | null {
  if (adapterOverrideForTesting) {
    return adapterOverrideForTesting;
  }

  const status = getDeliveryProviderConfigStatus();
  if (!status.configured) {
    return null;
  }

  if (status.mode === 'mock') {
    const cacheKey = [
      process.env.DELIVERY_PROVIDER_NAME || '',
      process.env.DELIVERY_PROVIDER_LABEL || '',
      process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET || '',
    ].join('|');

    if (!cachedMockInstance || cachedMockInstance.key !== cacheKey) {
      cachedMockInstance = {
        key: cacheKey,
        adapter: new MockDeliveryPartnerAdapter({
          providerKey: process.env.DELIVERY_PROVIDER_NAME,
          providerLabel: process.env.DELIVERY_PROVIDER_LABEL,
          webhookSecret: process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET,
        }),
      };
    }
    return cachedMockInstance.adapter;
  }

  // Register concrete external DeliveryProviderAdapter subclasses here by providerKey.
  return null;
}
