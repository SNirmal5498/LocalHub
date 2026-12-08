import {
  AuditLog,
  PlatformSetting,
} from '../db/db.js';
import { IPlatformSetting } from '../models/PlatformSetting.js';
import { createSafeAuditLog } from './auditLog.service.js';
import { validateImageAssetInput } from './secureUpload.service.js';
import { sanitizeAuditPayload } from '../utils/auditContext.js';
import { getPlatformDeliverySettingsOverview } from './superAdminDelivery.service.js';
import {
  getAdminCommissionConfigOverview,
  updateAdminCommissionConfig,
} from './earnings.service.js';
import { isEmailProviderConfigured, sendEmail } from './email.service.js';
import { getSmsProviderStatusSummary, isSmsProviderConfigured } from './messaging/sms.adapter.js';
import {
  getWhatsappProviderStatusSummary,
  isWhatsappProviderConfigured,
} from './messaging/whatsapp.adapter.js';

export class PlatformSettingsServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'PLATFORM_SETTINGS_ERROR') {
    super(message);
    this.name = 'PlatformSettingsServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type PlatformSettingsSection =
  | 'general'
  | 'marketplace'
  | 'commission_financial'
  | 'notifications'
  | 'security';

export interface PlatformSettingsActor {
  actorId: string;
  actorEmail: string;
  actorRole: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+]?[0-9\s\-().]{7,20}$/;
const LANG_RE = /^[a-z]{2}(?:-[A-Z]{2})?$/;

export const DEFAULT_PLATFORM_SETTINGS = {
  maintenanceMode: false,
  allowNewRegistrations: true,
  allowMerchantOnboarding: true,
  requireManualBusinessApproval: true,
  supportEmail: 'support@localhub.platform',
  generalConfig: {
    platformName: 'LocalHub',
    platformDescription:
      'Empowering local bakeries, independent repair workshops, apparel boutiques, and neighbourhood artisans with turnkey digital storefronts.',
    platformLogo: '',
    supportPhone: '',
    publicWebsiteUrl: '',
    defaultLanguage: 'en-IN',
    defaultTimezone: 'Asia/Kolkata',
    defaultCurrency: 'INR' as const,
    dateFormat: 'DD/MM/YYYY' as const,
    timeFormat: '12h' as const,
  },
  marketplaceConfig: {
    allowCustomerRegistrations: true,
    allowMerchantRegistrations: true,
    allowNewBusinessListings: true,
    allowProductReviews: true,
    allowCustomerReviews: true,
    reviewsAutoPublish: true,
    featuredListingEnabled: true,
    returnsEnabled: true,
    defaultReturnWindowDays: 7,
  },
  notificationConfig: {
    inAppEnabled: true,
    emailEnabled: true,
    smsEnabled: false,
    whatsappEnabled: false,
    orderStatusEmailsEnabled: true,
    disputeAlertEmailsEnabled: true,
    businessApprovalEmailsEnabled: true,
  },
  securityConfig: {
    minPasswordLength: 8,
    requireUppercaseInPassword: false,
    requireNumberOrSymbolInPassword: true,
    passwordResetExpiryMinutes: 20,
    sessionTimeoutWarningEnabled: true,
    requireStrongAdminPasswords: true,
  },
};

const SECTION_ALLOWED_FIELDS: Record<PlatformSettingsSection, readonly string[]> = {
  general: [
    'platformName',
    'platformDescription',
    'platformLogo',
    'supportEmail',
    'supportPhone',
    'publicWebsiteUrl',
    'defaultLanguage',
    'defaultTimezone',
    'defaultCurrency',
    'dateFormat',
    'timeFormat',
    'reason',
    'expectedVersion',
  ],
  marketplace: [
    'maintenanceMode',
    'allowNewRegistrations',
    'allowCustomerRegistrations',
    'allowMerchantRegistrations',
    'allowMerchantOnboarding',
    'allowNewBusinessListings',
    'requireManualBusinessApproval',
    'allowProductReviews',
    'allowCustomerReviews',
    'reviewsAutoPublish',
    'featuredListingEnabled',
    'returnsEnabled',
    'defaultReturnWindowDays',
    'reason',
    'expectedVersion',
  ],
  commission_financial: [
    'commissionEnabled',
    'defaultCommissionRate',
    'commissionBasis',
    'commissionRoundingMode',
    'commissionRefundPolicy',
    'commissionCurrency',
    'defaultCurrency',
    'razorpayRouteEnabled',
    'effectiveFrom',
    'clearScheduled',
    'reason',
    'expectedVersion',
  ],
  notifications: [
    'inAppEnabled',
    'emailEnabled',
    'smsEnabled',
    'whatsappEnabled',
    'orderStatusEmailsEnabled',
    'disputeAlertEmailsEnabled',
    'businessApprovalEmailsEnabled',
    'reason',
    'expectedVersion',
  ],
  security: [
    'minPasswordLength',
    'requireUppercaseInPassword',
    'requireNumberOrSymbolInPassword',
    'passwordResetExpiryMinutes',
    'sessionTimeoutWarningEnabled',
    'requireStrongAdminPasswords',
    'reason',
    'expectedVersion',
  ],
};

let lastSettingsInvalidatedAt: number | null = null;

/**
 * Explicit cache invalidation hook invoked whenever PlatformSetting mutates.
 * Effective settings always read directly from MongoDB to stay consistent across workers & tests.
 */
export function invalidatePlatformSettingsCache(): void {
  lastSettingsInvalidatedAt = Date.now();
}

export function getLastPlatformSettingsInvalidationTimestamp(): number | null {
  return lastSettingsInvalidatedAt;
}

function validateAllowedFields(section: PlatformSettingsSection, payload: Record<string, any>) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PlatformSettingsServiceError(400, 'Settings payload must be a JSON object.', 'INVALID_PAYLOAD');
  }
  const allowed = new Set(SECTION_ALLOWED_FIELDS[section]);
  const disallowed = Object.keys(payload).filter(key => !allowed.has(key));
  if (disallowed.length > 0) {
    throw new PlatformSettingsServiceError(
      400,
      `Disallowed or unknown fields for "${section}" settings: ${disallowed.join(', ')}`,
      'MASS_ASSIGNMENT_REJECTED'
    );
  }
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeLogoReference(value: string): boolean {
  if (!value) return true;
  if (value.startsWith('/uploads/') || value.startsWith('/assets/')) {
    const check = validateImageAssetInput(value, { category: 'platform', allowRelativeAsset: true });
    return check.valid;
  }
  const check = validateImageAssetInput(value, { category: 'platform', allowRelativeAsset: true });
  return check.valid && value.length <= 500;
}

function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en-IN', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function assertBooleanField(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new PlatformSettingsServiceError(400, `${field} must be a boolean.`, 'INVALID_BOOLEAN_FIELD');
  }
  return value;
}

export function normalizePlatformSettings(doc: Partial<IPlatformSetting> | null | undefined) {
  const raw: Partial<IPlatformSetting> = doc || {};
  const g = raw.generalConfig || ({} as any);
  const m = raw.marketplaceConfig || ({} as any);
  const n = raw.notificationConfig || ({} as any);
  const s = raw.securityConfig || ({} as any);

  const supportEmail =
    (typeof raw.supportEmail === 'string' && raw.supportEmail.trim()) ||
    DEFAULT_PLATFORM_SETTINGS.supportEmail;

  const platformName =
    (typeof g.platformName === 'string' && g.platformName.trim()) ||
    DEFAULT_PLATFORM_SETTINGS.generalConfig.platformName;

  const allowMerchantOnboarding =
    raw.allowMerchantOnboarding !== undefined ? Boolean(raw.allowMerchantOnboarding) : true;

  return {
    _id: raw._id ? String(raw._id) : 'global',
    key: 'global',
    maintenanceMode: Boolean(raw.maintenanceMode),
    allowNewRegistrations:
      raw.allowNewRegistrations !== undefined ? Boolean(raw.allowNewRegistrations) : true,
    allowMerchantOnboarding,
    requireManualBusinessApproval:
      raw.requireManualBusinessApproval !== undefined
        ? Boolean(raw.requireManualBusinessApproval)
        : true,
    supportEmail,
    generalConfig: {
      platformName,
      platformDescription:
        typeof g.platformDescription === 'string' && g.platformDescription.trim()
          ? g.platformDescription.trim()
          : DEFAULT_PLATFORM_SETTINGS.generalConfig.platformDescription,
      platformLogo: typeof g.platformLogo === 'string' ? g.platformLogo.trim() : '',
      supportEmail,
      supportPhone: typeof g.supportPhone === 'string' ? g.supportPhone.trim() : '',
      publicWebsiteUrl: typeof g.publicWebsiteUrl === 'string' ? g.publicWebsiteUrl.trim() : '',
      defaultLanguage:
        typeof g.defaultLanguage === 'string' && g.defaultLanguage.trim()
          ? g.defaultLanguage.trim()
          : DEFAULT_PLATFORM_SETTINGS.generalConfig.defaultLanguage,
      defaultTimezone:
        typeof g.defaultTimezone === 'string' && g.defaultTimezone.trim()
          ? g.defaultTimezone.trim()
          : DEFAULT_PLATFORM_SETTINGS.generalConfig.defaultTimezone,
      defaultCurrency: 'INR' as const,
      dateFormat: (['DD/MM/YYYY', 'YYYY-MM-DD', 'MMM D, YYYY'].includes(g.dateFormat)
        ? g.dateFormat
        : DEFAULT_PLATFORM_SETTINGS.generalConfig.dateFormat) as
        | 'DD/MM/YYYY'
        | 'YYYY-MM-DD'
        | 'MMM D, YYYY',
      timeFormat: (['12h', '24h'].includes(g.timeFormat)
        ? g.timeFormat
        : DEFAULT_PLATFORM_SETTINGS.generalConfig.timeFormat) as '12h' | '24h',
    },
    marketplaceConfig: {
      allowCustomerRegistrations:
        m.allowCustomerRegistrations !== undefined ? Boolean(m.allowCustomerRegistrations) : true,
      allowMerchantRegistrations:
        m.allowMerchantRegistrations !== undefined ? Boolean(m.allowMerchantRegistrations) : true,
      allowNewBusinessListings:
        m.allowNewBusinessListings !== undefined
          ? Boolean(m.allowNewBusinessListings)
          : allowMerchantOnboarding,
      allowProductReviews:
        m.allowProductReviews !== undefined ? Boolean(m.allowProductReviews) : true,
      allowCustomerReviews:
        m.allowCustomerReviews !== undefined ? Boolean(m.allowCustomerReviews) : true,
      reviewsAutoPublish:
        m.reviewsAutoPublish !== undefined ? Boolean(m.reviewsAutoPublish) : true,
      featuredListingEnabled:
        m.featuredListingEnabled !== undefined ? Boolean(m.featuredListingEnabled) : true,
      returnsEnabled: m.returnsEnabled !== undefined ? Boolean(m.returnsEnabled) : true,
      defaultReturnWindowDays:
        typeof m.defaultReturnWindowDays === 'number' &&
        Number.isInteger(m.defaultReturnWindowDays) &&
        m.defaultReturnWindowDays >= 1 &&
        m.defaultReturnWindowDays <= 90
          ? m.defaultReturnWindowDays
          : DEFAULT_PLATFORM_SETTINGS.marketplaceConfig.defaultReturnWindowDays,
    },
    notificationConfig: {
      inAppEnabled: n.inAppEnabled !== undefined ? Boolean(n.inAppEnabled) : true,
      emailEnabled: n.emailEnabled !== undefined ? Boolean(n.emailEnabled) : true,
      smsEnabled: n.smsEnabled !== undefined ? Boolean(n.smsEnabled) : false,
      whatsappEnabled: n.whatsappEnabled !== undefined ? Boolean(n.whatsappEnabled) : false,
      orderStatusEmailsEnabled:
        n.orderStatusEmailsEnabled !== undefined ? Boolean(n.orderStatusEmailsEnabled) : true,
      disputeAlertEmailsEnabled:
        n.disputeAlertEmailsEnabled !== undefined ? Boolean(n.disputeAlertEmailsEnabled) : true,
      businessApprovalEmailsEnabled:
        n.businessApprovalEmailsEnabled !== undefined
          ? Boolean(n.businessApprovalEmailsEnabled)
          : true,
    },
    securityConfig: {
      minPasswordLength:
        typeof s.minPasswordLength === 'number' && s.minPasswordLength >= 8 && s.minPasswordLength <= 64
          ? Math.floor(s.minPasswordLength)
          : DEFAULT_PLATFORM_SETTINGS.securityConfig.minPasswordLength,
      requireUppercaseInPassword:
        s.requireUppercaseInPassword !== undefined ? Boolean(s.requireUppercaseInPassword) : false,
      requireNumberOrSymbolInPassword:
        s.requireNumberOrSymbolInPassword !== undefined
          ? Boolean(s.requireNumberOrSymbolInPassword)
          : true,
      passwordResetExpiryMinutes:
        typeof s.passwordResetExpiryMinutes === 'number' &&
        s.passwordResetExpiryMinutes >= 5 &&
        s.passwordResetExpiryMinutes <= 120
          ? Math.floor(s.passwordResetExpiryMinutes)
          : DEFAULT_PLATFORM_SETTINGS.securityConfig.passwordResetExpiryMinutes,
      sessionTimeoutWarningEnabled:
        s.sessionTimeoutWarningEnabled !== undefined
          ? Boolean(s.sessionTimeoutWarningEnabled)
          : true,
      requireStrongAdminPasswords:
        s.requireStrongAdminPasswords !== undefined ? Boolean(s.requireStrongAdminPasswords) : true,
    },
    settingsVersion:
      typeof raw.settingsVersion === 'number' && raw.settingsVersion >= 1
        ? Math.floor(raw.settingsVersion)
        : 1,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : '',
    updatedByEmail: typeof (raw as any).updatedByEmail === 'string' ? (raw as any).updatedByEmail : '',
    updatedByRole: typeof (raw as any).updatedByRole === 'string' ? (raw as any).updatedByRole : '',
    lastUpdatedAt: (raw as any).lastUpdatedAt || raw.updatedAt || null,
  };
}

export async function getEffectivePlatformSettings() {
  const existing = await PlatformSetting.findOne({ key: 'global' }).lean();
  return normalizePlatformSettings(existing);
}

/**
 * Strictly sanitized non-sensitive settings safe for unauthenticated storefront/registration/footer UI.
 */
export async function getPublicPlatformSettings() {
  const effective = await getEffectivePlatformSettings();
  return {
    platformName: effective.generalConfig.platformName,
    platformDescription: effective.generalConfig.platformDescription,
    platformLogo: effective.generalConfig.platformLogo,
    supportEmail: effective.generalConfig.supportEmail,
    supportPhone: effective.generalConfig.supportPhone,
    publicWebsiteUrl: effective.generalConfig.publicWebsiteUrl,
    defaultLanguage: effective.generalConfig.defaultLanguage,
    defaultTimezone: effective.generalConfig.defaultTimezone,
    defaultCurrency: 'INR' as const,
    currencySymbol: '₹',
    dateFormat: effective.generalConfig.dateFormat,
    timeFormat: effective.generalConfig.timeFormat,
    maintenanceMode: effective.maintenanceMode,
    allowNewRegistrations: effective.allowNewRegistrations,
    allowCustomerRegistrations:
      effective.allowNewRegistrations && effective.marketplaceConfig.allowCustomerRegistrations,
    allowMerchantRegistrations:
      effective.allowNewRegistrations && effective.marketplaceConfig.allowMerchantRegistrations,
    allowMerchantOnboarding: effective.allowMerchantOnboarding,
    allowNewBusinessListings:
      effective.allowMerchantOnboarding && effective.marketplaceConfig.allowNewBusinessListings,
    requireManualBusinessApproval: effective.requireManualBusinessApproval,
    allowProductReviews: effective.marketplaceConfig.allowProductReviews,
    allowCustomerReviews: effective.marketplaceConfig.allowCustomerReviews,
    featuredListingEnabled: effective.marketplaceConfig.featuredListingEnabled,
    returnsEnabled: effective.marketplaceConfig.returnsEnabled,
    defaultReturnWindowDays: effective.marketplaceConfig.defaultReturnWindowDays,
  };
}

export function getNotificationIntegrationStatuses() {
  const emailConfigured = isEmailProviderConfigured();
  const hasResendKey = Boolean(
    process.env.EMAIL_API_KEY?.trim() || process.env.RESEND_API_KEY?.trim()
  );
  const usingResend = Boolean(
    hasResendKey &&
      (process.env.EMAIL_PROVIDER === 'resend' || !process.env.SMTP_HOST)
  );
  const usingSmtp = Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );

  return {
    inApp: {
      configured: true,
      status: 'active' as const,
      provider: 'mongodb_notifications',
      note: 'In-app notifications are active and stored in MongoDB.',
    },
    email: {
      configured: emailConfigured,
      status: emailConfigured ? ('configured' as const) : ('not_configured' as const),
      provider: usingResend ? 'resend' : usingSmtp ? 'smtp' : emailConfigured ? 'custom_test' : 'none',
      note: emailConfigured
        ? `Transactional email provider is configured (${usingResend ? 'Resend' : usingSmtp ? 'SMTP' : 'Test transport'}).`
        : 'Email provider is not configured in server environment (requires RESEND_API_KEY or SMTP_HOST, SMTP_USER, SMTP_PASS).',
    },
    sms: getSmsProviderStatusSummary(),
    whatsapp: getWhatsappProviderStatusSummary(),
  };
}

export function getReadOnlySecurityPosture() {
  const accessTtl = process.env.ACCESS_TOKEN_EXPIRES_IN || '15m';
  const refreshTtl = process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';
  const webhookSecretConfigured = Boolean(
    process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || process.env.MOCK_PAYMENT_WEBHOOK_SECRET?.trim()
  );
  const paymentGatewayMode =
    process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim()
      ? 'razorpay'
      : 'mock_or_unconfigured';

  return {
    jwtAccessTokenTtl: accessTtl,
    jwtRefreshTokenTtl: refreshTtl,
    jwtSecretConfigured: Boolean(process.env.JWT_SECRET?.trim() || process.env.NODE_ENV !== 'production'),
    refreshSecretConfigured: Boolean(process.env.JWT_REFRESH_SECRET?.trim() || process.env.NODE_ENV !== 'production'),
    paymentGatewayMode,
    webhookSignatureVerificationConfigured: webhookSecretConfigured,
    rbacEnforcedOnBackend: true,
    superAdminRouteIsolation: true,
    immutableAuditLogs: true,
    adminLockoutProtection: 'Authenticated Admin & SuperAdmin APIs remain reachable during maintenance mode.',
    secretsExposureNote:
      'Credentials, JWT signing keys, webhook secrets, SMTP passwords, and payment keys remain isolated in server environment variables and are never returned or persisted in database settings.',
  };
}

export async function getSuperAdminPlatformSettingsOverview() {
  let rawDoc = await PlatformSetting.findOne({ key: 'global' }).lean();
  if (!rawDoc) {
    const created = await PlatformSetting.create({ key: 'global' });
    rawDoc = created.toObject();
  }

  const effective = normalizePlatformSettings(rawDoc);

  const [commissionOverview, deliveryOverview, recentChangeHistory] = await Promise.all([
    getAdminCommissionConfigOverview(),
    getPlatformDeliverySettingsOverview(),
    AuditLog.find({ targetType: 'platform_setting' })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean(),
  ]);

  return {
    settings: {
      ...effective,
      commissionDefaults: {
        commissionEnabled: commissionOverview.config.commissionEnabled,
        defaultCommissionRate: commissionOverview.config.defaultCommissionRate,
        commissionBasis: commissionOverview.config.commissionBasis,
        commissionCurrency: 'INR' as const,
        commissionRoundingMode: commissionOverview.config.commissionRoundingMode,
        commissionRefundPolicy: commissionOverview.config.commissionRefundPolicy,
        commissionEffectiveFrom: commissionOverview.config.commissionEffectiveFrom,
        scheduledCommissionConfig: commissionOverview.config.scheduledCommissionConfig,
        razorpayRouteEnabled: commissionOverview.config.razorpayRouteEnabled,
        categoryOverrideCount: (commissionOverview.categories || []).filter(
          (c: any) => typeof c.commissionRate === 'number'
        ).length,
        businessOverrideCount: (commissionOverview.businesses || []).filter(
          (b: any) => typeof b.commissionRate === 'number'
        ).length,
        taxConfiguration: {
          taxConfigured: false,
          defaultTaxRatePercent: null,
          status: 'not_configured' as const,
          note: 'Checkout currently leaves automated tax disabled (taxConfigured: false). Historical orders retain their checkout pricingSnapshot and commission snapshots.',
        },
      },
      deliveryDefaultsSummary: {
        platformDeliveryEnabled: deliveryOverview.deliveryConfig.platformDeliveryEnabled,
        pickupEnabled: deliveryOverview.deliveryConfig.pickupEnabled,
        merchantDeliveryEnabled: deliveryOverview.deliveryConfig.merchantDeliveryEnabled,
        thirdPartyDeliveryEnabled: deliveryOverview.deliveryConfig.thirdPartyDeliveryEnabled,
        enforceGlobalServiceAreas: deliveryOverview.deliveryConfig.enforceGlobalServiceAreas,
        defaultDeliveryCharge: deliveryOverview.deliveryConfig.defaultDeliveryCharge,
        minOrderAmountForDelivery: deliveryOverview.deliveryConfig.minOrderAmountForDelivery,
        freeDeliveryThreshold: deliveryOverview.deliveryConfig.freeDeliveryThreshold,
        defaultEstimatedTimeMin: deliveryOverview.deliveryConfig.defaultEstimatedTimeMin,
        defaultEstimatedTimeMax: deliveryOverview.deliveryConfig.defaultEstimatedTimeMax,
        maxDeliveryDistanceKm: deliveryOverview.deliveryConfig.maxDeliveryDistanceKm,
        currency: 'INR' as const,
        activePlatformZones: deliveryOverview.summary.activePlatformZones,
        totalPlatformZones: deliveryOverview.summary.totalPlatformZones,
        thirdPartyProviderConfigured: deliveryOverview.thirdPartyProvider.configured,
        manageEndpoint: '/admin/delivery-settings',
      },
    },
    integrations: {
      notifications: getNotificationIntegrationStatuses(),
      securityPosture: getReadOnlySecurityPosture(),
    },
    recentChangeHistory: recentChangeHistory.map((log: any) => ({
      _id: String(log._id),
      eventId: log.eventId || String(log._id),
      actorName: log.actorName || log.actorEmail || 'SuperAdmin',
      actorEmail: log.actorEmail || '',
      actorRole: log.actorRole || '',
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      reason: log.reason || '',
      previousValue: sanitizeAuditPayload(log.previousValue),
      newValue: sanitizeAuditPayload(log.newValue),
      details: sanitizeAuditPayload(log.details || {}),
      correlationId: log.correlationId || '',
      createdAt: log.createdAt,
    })),
  };
}

export async function updateSuperAdminPlatformSettingsSection(
  section: PlatformSettingsSection,
  payload: Record<string, any>,
  actor: PlatformSettingsActor
) {
  if (!Object.prototype.hasOwnProperty.call(SECTION_ALLOWED_FIELDS, section)) {
    throw new PlatformSettingsServiceError(
      400,
      section === ('delivery' as any)
        ? 'Delivery settings are managed centrally under Delivery Settings (/api/admin/superadmin/delivery/settings).'
        : `Invalid settings section "${section}".`,
      section === ('delivery' as any) ? 'USE_DELIVERY_SETTINGS_MODULE' : 'INVALID_SETTINGS_SECTION'
    );
  }

  validateAllowedFields(section, payload);

  let currentDoc = await PlatformSetting.findOne({ key: 'global' });
  if (!currentDoc) {
    currentDoc = await PlatformSetting.create({ key: 'global' });
  }
  const currentNormalized = normalizePlatformSettings(currentDoc.toObject());

  const expectedVersionRaw = payload.expectedVersion;
  if (expectedVersionRaw !== undefined && expectedVersionRaw !== null && expectedVersionRaw !== '') {
    const expectedVersion = Number(expectedVersionRaw);
    if (!Number.isInteger(expectedVersion) || expectedVersion !== currentNormalized.settingsVersion) {
      throw new PlatformSettingsServiceError(
        409,
        `Settings conflict: expected version ${expectedVersionRaw}, current version is ${currentNormalized.settingsVersion}. Reload and retry.`,
        'SETTINGS_VERSION_CONFLICT'
      );
    }
  }

  const reason =
    typeof payload.reason === 'string' ? payload.reason.trim().slice(0, 400) : '';

  if (section === 'commission_financial') {
    const requestedCurrency = payload.commissionCurrency ?? payload.defaultCurrency;
    if (requestedCurrency !== undefined && String(requestedCurrency).trim().toUpperCase() !== 'INR') {
      throw new PlatformSettingsServiceError(
        400,
        'Platform currency is locked to INR (₹) to preserve historical order, payment, and commission snapshots.',
        'CURRENCY_LOCKED'
      );
    }

    const previousSnapshot = sanitizeAuditPayload({
      commissionEnabled: currentDoc.commissionEnabled,
      defaultCommissionRate: currentDoc.defaultCommissionRate,
      commissionBasis: currentDoc.commissionBasis,
      commissionRoundingMode: currentDoc.commissionRoundingMode,
      commissionRefundPolicy: currentDoc.commissionRefundPolicy,
      razorpayRouteEnabled: currentDoc.razorpayRouteEnabled,
    });

    await updateAdminCommissionConfig(
      {
        defaultCommissionRate: payload.defaultCommissionRate,
        commissionEnabled: payload.commissionEnabled,
        commissionBasis: payload.commissionBasis,
        commissionRoundingMode: payload.commissionRoundingMode,
        commissionRefundPolicy: payload.commissionRefundPolicy,
        razorpayRouteEnabled: payload.razorpayRouteEnabled,
        effectiveFrom: payload.effectiveFrom,
        clearScheduled: payload.clearScheduled,
        reason: reason || 'Updated via SuperAdmin Platform Settings',
      },
      actor
    );

    const filter: Record<string, any> = { key: 'global' };
    if (expectedVersionRaw !== undefined && expectedVersionRaw !== null && expectedVersionRaw !== '') {
      filter.settingsVersion = currentNormalized.settingsVersion;
    }

    const now = new Date();
    const updatedDoc = await PlatformSetting.findOneAndUpdate(
      filter,
      {
        $set: {
          updatedBy: actor.actorId,
          updatedByEmail: actor.actorEmail,
          updatedByRole: actor.actorRole,
          lastUpdatedAt: now,
        },
        $inc: { settingsVersion: 1 },
      },
      { returnDocument: 'after' }
    ).lean();

    if (!updatedDoc) {
      throw new PlatformSettingsServiceError(
        409,
        'Concurrent modification detected while saving financial defaults.',
        'SETTINGS_VERSION_CONFLICT'
      );
    }

    invalidatePlatformSettingsCache();

    await createSafeAuditLog({
      actor: actor.actorId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole,
      action: 'platform_setting.section_updated',
      targetType: 'platform_setting',
      targetId: 'global',
      reason: reason || 'Updated commission & financial defaults',
      previousValue: previousSnapshot,
      newValue: sanitizeAuditPayload({
        commissionEnabled: updatedDoc.commissionEnabled,
        defaultCommissionRate: updatedDoc.defaultCommissionRate,
        commissionBasis: updatedDoc.commissionBasis,
        commissionRoundingMode: updatedDoc.commissionRoundingMode,
        commissionRefundPolicy: updatedDoc.commissionRefundPolicy,
        razorpayRouteEnabled: updatedDoc.razorpayRouteEnabled,
      }),
      details: {
        section: 'commission_financial',
        settingsVersion: updatedDoc.settingsVersion,
      },
    });

    return getSuperAdminPlatformSettingsOverview();
  }

  const updates: Record<string, any> = {};
  let previousSectionSnapshot: Record<string, any> = {};
  let nextSectionSnapshot: Record<string, any> = {};

  if (section === 'general') {
    if (payload.defaultCurrency !== undefined && String(payload.defaultCurrency).trim().toUpperCase() !== 'INR') {
      throw new PlatformSettingsServiceError(
        400,
        'Platform currency is locked to INR (₹) and cannot be changed cleanly without multi-currency conversion.',
        'CURRENCY_LOCKED'
      );
    }

    const nextGeneral = { ...currentNormalized.generalConfig };
    let nextSupportEmail = currentNormalized.supportEmail;

    if (payload.platformName !== undefined) {
      if (typeof payload.platformName !== 'string' || payload.platformName.trim().length < 2 || payload.platformName.trim().length > 80) {
        throw new PlatformSettingsServiceError(400, 'Platform name must be between 2 and 80 characters.', 'INVALID_PLATFORM_NAME');
      }
      nextGeneral.platformName = payload.platformName.trim();
      updates['documentConfig.platformBrandName'] = nextGeneral.platformName;
    }

    if (payload.platformDescription !== undefined) {
      if (typeof payload.platformDescription !== 'string' || payload.platformDescription.trim().length > 500) {
        throw new PlatformSettingsServiceError(400, 'Platform description must be a string up to 500 characters.', 'INVALID_DESCRIPTION');
      }
      nextGeneral.platformDescription = payload.platformDescription.trim();
    }

    if (payload.platformLogo !== undefined) {
      if (typeof payload.platformLogo !== 'string' || !isSafeLogoReference(payload.platformLogo.trim())) {
        throw new PlatformSettingsServiceError(400, 'Platform logo must be an empty string, /uploads path, or valid http(s) URL.', 'INVALID_LOGO_URL');
      }
      nextGeneral.platformLogo = payload.platformLogo.trim();
    }

    if (payload.supportEmail !== undefined) {
      if (typeof payload.supportEmail !== 'string' || !EMAIL_RE.test(payload.supportEmail.trim().toLowerCase())) {
        throw new PlatformSettingsServiceError(400, 'Support email must be a valid email address.', 'INVALID_SUPPORT_EMAIL');
      }
      nextSupportEmail = payload.supportEmail.trim().toLowerCase();
      updates.supportEmail = nextSupportEmail;
      updates['documentConfig.platformSupportEmail'] = nextSupportEmail;
    }

    if (payload.supportPhone !== undefined) {
      if (typeof payload.supportPhone !== 'string') {
        throw new PlatformSettingsServiceError(400, 'Support phone must be a string.', 'INVALID_SUPPORT_PHONE');
      }
      const trimmedPhone = payload.supportPhone.trim();
      if (trimmedPhone && !PHONE_RE.test(trimmedPhone)) {
        throw new PlatformSettingsServiceError(400, 'Support phone format is invalid.', 'INVALID_SUPPORT_PHONE');
      }
      nextGeneral.supportPhone = trimmedPhone;
    }

    if (payload.publicWebsiteUrl !== undefined) {
      if (typeof payload.publicWebsiteUrl !== 'string') {
        throw new PlatformSettingsServiceError(400, 'Public website URL must be a string.', 'INVALID_WEBSITE_URL');
      }
      const trimmedUrl = payload.publicWebsiteUrl.trim();
      if (trimmedUrl && !isValidHttpUrl(trimmedUrl)) {
        throw new PlatformSettingsServiceError(400, 'Public website URL must start with http:// or https://.', 'INVALID_WEBSITE_URL');
      }
      nextGeneral.publicWebsiteUrl = trimmedUrl;
    }

    if (payload.defaultLanguage !== undefined) {
      if (typeof payload.defaultLanguage !== 'string' || !LANG_RE.test(payload.defaultLanguage.trim())) {
        throw new PlatformSettingsServiceError(400, 'Default language must be a valid language tag (e.g. en-IN, en-US, hi-IN).', 'INVALID_LANGUAGE');
      }
      nextGeneral.defaultLanguage = payload.defaultLanguage.trim();
    }

    if (payload.defaultTimezone !== undefined) {
      if (typeof payload.defaultTimezone !== 'string' || !isValidTimeZone(payload.defaultTimezone.trim())) {
        throw new PlatformSettingsServiceError(400, 'Invalid IANA timezone identifier (e.g. Asia/Kolkata).', 'INVALID_TIMEZONE');
      }
      nextGeneral.defaultTimezone = payload.defaultTimezone.trim();
    }

    if (payload.dateFormat !== undefined) {
      if (!['DD/MM/YYYY', 'YYYY-MM-DD', 'MMM D, YYYY'].includes(payload.dateFormat)) {
        throw new PlatformSettingsServiceError(400, 'Invalid dateFormat preference.', 'INVALID_DATE_FORMAT');
      }
      nextGeneral.dateFormat = payload.dateFormat;
    }

    if (payload.timeFormat !== undefined) {
      if (!['12h', '24h'].includes(payload.timeFormat)) {
        throw new PlatformSettingsServiceError(400, 'timeFormat must be "12h" or "24h".', 'INVALID_TIME_FORMAT');
      }
      nextGeneral.timeFormat = payload.timeFormat;
    }

    updates.generalConfig = nextGeneral;
    previousSectionSnapshot = {
      ...currentNormalized.generalConfig,
      supportEmail: currentNormalized.supportEmail,
    };
    nextSectionSnapshot = {
      ...nextGeneral,
      supportEmail: nextSupportEmail,
    };
  }

  if (section === 'marketplace') {
    const nextMarketplace = { ...currentNormalized.marketplaceConfig };
    let nextMaintenanceMode = currentNormalized.maintenanceMode;
    let nextAllowNewReg = currentNormalized.allowNewRegistrations;
    let nextAllowOnboarding = currentNormalized.allowMerchantOnboarding;
    let nextRequireApproval = currentNormalized.requireManualBusinessApproval;

    if (payload.maintenanceMode !== undefined) {
      nextMaintenanceMode = assertBooleanField(payload.maintenanceMode, 'maintenanceMode');
      updates.maintenanceMode = nextMaintenanceMode;
    }
    if (payload.allowNewRegistrations !== undefined) {
      nextAllowNewReg = assertBooleanField(payload.allowNewRegistrations, 'allowNewRegistrations');
      updates.allowNewRegistrations = nextAllowNewReg;
    }
    if (payload.allowCustomerRegistrations !== undefined) {
      nextMarketplace.allowCustomerRegistrations = assertBooleanField(
        payload.allowCustomerRegistrations,
        'allowCustomerRegistrations'
      );
    }
    if (payload.allowMerchantRegistrations !== undefined) {
      nextMarketplace.allowMerchantRegistrations = assertBooleanField(
        payload.allowMerchantRegistrations,
        'allowMerchantRegistrations'
      );
    }
    if (payload.allowMerchantOnboarding !== undefined) {
      nextAllowOnboarding = assertBooleanField(
        payload.allowMerchantOnboarding,
        'allowMerchantOnboarding'
      );
      updates.allowMerchantOnboarding = nextAllowOnboarding;
      if (payload.allowNewBusinessListings === undefined) {
        nextMarketplace.allowNewBusinessListings = nextAllowOnboarding;
      }
    }
    if (payload.allowNewBusinessListings !== undefined) {
      nextMarketplace.allowNewBusinessListings = assertBooleanField(
        payload.allowNewBusinessListings,
        'allowNewBusinessListings'
      );
      if (payload.allowMerchantOnboarding === undefined) {
        nextAllowOnboarding = nextMarketplace.allowNewBusinessListings;
        updates.allowMerchantOnboarding = nextAllowOnboarding;
      }
    }
    if (payload.requireManualBusinessApproval !== undefined) {
      nextRequireApproval = assertBooleanField(
        payload.requireManualBusinessApproval,
        'requireManualBusinessApproval'
      );
      updates.requireManualBusinessApproval = nextRequireApproval;
    }
    if (payload.allowProductReviews !== undefined) {
      nextMarketplace.allowProductReviews = assertBooleanField(
        payload.allowProductReviews,
        'allowProductReviews'
      );
    }
    if (payload.allowCustomerReviews !== undefined) {
      nextMarketplace.allowCustomerReviews = assertBooleanField(
        payload.allowCustomerReviews,
        'allowCustomerReviews'
      );
    }
    if (payload.reviewsAutoPublish !== undefined) {
      nextMarketplace.reviewsAutoPublish = assertBooleanField(
        payload.reviewsAutoPublish,
        'reviewsAutoPublish'
      );
    }
    if (payload.featuredListingEnabled !== undefined) {
      nextMarketplace.featuredListingEnabled = assertBooleanField(
        payload.featuredListingEnabled,
        'featuredListingEnabled'
      );
    }
    if (payload.returnsEnabled !== undefined) {
      nextMarketplace.returnsEnabled = assertBooleanField(
        payload.returnsEnabled,
        'returnsEnabled'
      );
    }
    if (payload.defaultReturnWindowDays !== undefined) {
      const parsedDays = Number(payload.defaultReturnWindowDays);
      if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 90) {
        throw new PlatformSettingsServiceError(
          400,
          'defaultReturnWindowDays must be an integer between 1 and 90.',
          'INVALID_RETURN_WINDOW_DAYS'
        );
      }
      nextMarketplace.defaultReturnWindowDays = parsedDays;
    }

    updates.marketplaceConfig = nextMarketplace;
    previousSectionSnapshot = {
      maintenanceMode: currentNormalized.maintenanceMode,
      allowNewRegistrations: currentNormalized.allowNewRegistrations,
      allowMerchantOnboarding: currentNormalized.allowMerchantOnboarding,
      requireManualBusinessApproval: currentNormalized.requireManualBusinessApproval,
      ...currentNormalized.marketplaceConfig,
    };
    nextSectionSnapshot = {
      maintenanceMode: nextMaintenanceMode,
      allowNewRegistrations: nextAllowNewReg,
      allowMerchantOnboarding: nextAllowOnboarding,
      requireManualBusinessApproval: nextRequireApproval,
      ...nextMarketplace,
    };
  }

  if (section === 'notifications') {
    const nextNotification = { ...currentNormalized.notificationConfig };

    if (payload.smsEnabled === true && !isSmsProviderConfigured()) {
      throw new PlatformSettingsServiceError(
        400,
        'Cannot enable live SMS notifications because no SMS provider is configured in server environment.',
        'PROVIDER_NOT_CONFIGURED'
      );
    }
    if (payload.whatsappEnabled === true && !isWhatsappProviderConfigured()) {
      throw new PlatformSettingsServiceError(
        400,
        'Cannot enable live WhatsApp notifications because no WhatsApp Business integration is configured.',
        'PROVIDER_NOT_CONFIGURED'
      );
    }

    if (payload.inAppEnabled !== undefined) {
      nextNotification.inAppEnabled = assertBooleanField(payload.inAppEnabled, 'inAppEnabled');
    }
    if (payload.emailEnabled !== undefined) {
      nextNotification.emailEnabled = assertBooleanField(payload.emailEnabled, 'emailEnabled');
    }
    if (payload.smsEnabled !== undefined) {
      nextNotification.smsEnabled = assertBooleanField(payload.smsEnabled, 'smsEnabled');
    }
    if (payload.whatsappEnabled !== undefined) {
      nextNotification.whatsappEnabled = assertBooleanField(
        payload.whatsappEnabled,
        'whatsappEnabled'
      );
    }
    if (payload.orderStatusEmailsEnabled !== undefined) {
      nextNotification.orderStatusEmailsEnabled = assertBooleanField(
        payload.orderStatusEmailsEnabled,
        'orderStatusEmailsEnabled'
      );
    }
    if (payload.disputeAlertEmailsEnabled !== undefined) {
      nextNotification.disputeAlertEmailsEnabled = assertBooleanField(
        payload.disputeAlertEmailsEnabled,
        'disputeAlertEmailsEnabled'
      );
    }
    if (payload.businessApprovalEmailsEnabled !== undefined) {
      nextNotification.businessApprovalEmailsEnabled = assertBooleanField(
        payload.businessApprovalEmailsEnabled,
        'businessApprovalEmailsEnabled'
      );
    }

    updates.notificationConfig = nextNotification;
    previousSectionSnapshot = currentNormalized.notificationConfig;
    nextSectionSnapshot = nextNotification;
  }

  if (section === 'security') {
    const nextSecurity = { ...currentNormalized.securityConfig };

    if (payload.minPasswordLength !== undefined) {
      const len = Number(payload.minPasswordLength);
      if (!Number.isInteger(len) || len < 8 || len > 64) {
        throw new PlatformSettingsServiceError(
          400,
          'minPasswordLength must be an integer between 8 and 64.',
          'INVALID_PASSWORD_LENGTH'
        );
      }
      nextSecurity.minPasswordLength = len;
    }
    if (payload.requireUppercaseInPassword !== undefined) {
      nextSecurity.requireUppercaseInPassword = assertBooleanField(
        payload.requireUppercaseInPassword,
        'requireUppercaseInPassword'
      );
    }
    if (payload.requireNumberOrSymbolInPassword !== undefined) {
      nextSecurity.requireNumberOrSymbolInPassword = assertBooleanField(
        payload.requireNumberOrSymbolInPassword,
        'requireNumberOrSymbolInPassword'
      );
    }
    if (payload.passwordResetExpiryMinutes !== undefined) {
      const mins = Number(payload.passwordResetExpiryMinutes);
      if (!Number.isInteger(mins) || mins < 5 || mins > 120) {
        throw new PlatformSettingsServiceError(
          400,
          'passwordResetExpiryMinutes must be an integer between 5 and 120.',
          'INVALID_RESET_EXPIRY'
        );
      }
      nextSecurity.passwordResetExpiryMinutes = mins;
    }
    if (payload.sessionTimeoutWarningEnabled !== undefined) {
      nextSecurity.sessionTimeoutWarningEnabled = assertBooleanField(
        payload.sessionTimeoutWarningEnabled,
        'sessionTimeoutWarningEnabled'
      );
    }
    if (payload.requireStrongAdminPasswords !== undefined) {
      nextSecurity.requireStrongAdminPasswords = assertBooleanField(
        payload.requireStrongAdminPasswords,
        'requireStrongAdminPasswords'
      );
    }

    updates.securityConfig = nextSecurity;
    previousSectionSnapshot = currentNormalized.securityConfig;
    nextSectionSnapshot = nextSecurity;
  }

  const now = new Date();
  updates.updatedBy = actor.actorId;
  updates.updatedByEmail = actor.actorEmail;
  updates.updatedByRole = actor.actorRole;
  updates.lastUpdatedAt = now;

  const filter: Record<string, any> = { key: 'global' };
  if (expectedVersionRaw !== undefined && expectedVersionRaw !== null && expectedVersionRaw !== '') {
    filter.settingsVersion = currentNormalized.settingsVersion;
  }

  const updatedDoc = await PlatformSetting.findOneAndUpdate(
    filter,
    {
      $set: updates,
      $inc: { settingsVersion: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updatedDoc) {
    throw new PlatformSettingsServiceError(
      409,
      'Concurrent settings update conflict detected. Reload and try again.',
      'SETTINGS_VERSION_CONFLICT'
    );
  }

  invalidatePlatformSettingsCache();

  await createSafeAuditLog({
    actor: actor.actorId,
    actorEmail: actor.actorEmail,
    actorRole: actor.actorRole,
    action: 'platform_setting.section_updated',
    targetType: 'platform_setting',
    targetId: 'global',
    reason: reason || `Updated ${section} platform settings`,
    previousValue: sanitizeAuditPayload(previousSectionSnapshot),
    newValue: sanitizeAuditPayload(nextSectionSnapshot),
    details: {
      section,
      settingsVersion: updatedDoc.settingsVersion,
    },
  });

  return getSuperAdminPlatformSettingsOverview();
}

export async function resetSuperAdminPlatformSettingsSection(
  section: Exclude<PlatformSettingsSection, 'commission_financial'>,
  actor: PlatformSettingsActor,
  reason = ''
) {
  if (!['general', 'marketplace', 'notifications', 'security'].includes(section)) {
    throw new PlatformSettingsServiceError(
      400,
      `Section "${section}" cannot be auto-reset here to avoid invalidating commercial commission configuration.`,
      'UNSUPPORTED_RESET_SECTION'
    );
  }

  let currentDoc = await PlatformSetting.findOne({ key: 'global' });
  if (!currentDoc) {
    currentDoc = await PlatformSetting.create({ key: 'global' });
  }
  const prevNormalized = normalizePlatformSettings(currentDoc.toObject());

  const updates: Record<string, any> = {
    updatedBy: actor.actorId,
    updatedByEmail: actor.actorEmail,
    updatedByRole: actor.actorRole,
    lastUpdatedAt: new Date(),
  };

  let previousSnapshot: Record<string, any> = {};
  let newSnapshot: Record<string, any> = {};

  if (section === 'general') {
    updates.supportEmail = DEFAULT_PLATFORM_SETTINGS.supportEmail;
    updates.generalConfig = { ...DEFAULT_PLATFORM_SETTINGS.generalConfig };
    updates['documentConfig.platformSupportEmail'] = DEFAULT_PLATFORM_SETTINGS.supportEmail;
    updates['documentConfig.platformBrandName'] = DEFAULT_PLATFORM_SETTINGS.generalConfig.platformName;
    previousSnapshot = { ...prevNormalized.generalConfig, supportEmail: prevNormalized.supportEmail };
    newSnapshot = {
      ...DEFAULT_PLATFORM_SETTINGS.generalConfig,
      supportEmail: DEFAULT_PLATFORM_SETTINGS.supportEmail,
    };
  } else if (section === 'marketplace') {
    updates.maintenanceMode = DEFAULT_PLATFORM_SETTINGS.maintenanceMode;
    updates.allowNewRegistrations = DEFAULT_PLATFORM_SETTINGS.allowNewRegistrations;
    updates.allowMerchantOnboarding = DEFAULT_PLATFORM_SETTINGS.allowMerchantOnboarding;
    updates.requireManualBusinessApproval = DEFAULT_PLATFORM_SETTINGS.requireManualBusinessApproval;
    updates.marketplaceConfig = { ...DEFAULT_PLATFORM_SETTINGS.marketplaceConfig };
    previousSnapshot = {
      maintenanceMode: prevNormalized.maintenanceMode,
      allowNewRegistrations: prevNormalized.allowNewRegistrations,
      allowMerchantOnboarding: prevNormalized.allowMerchantOnboarding,
      requireManualBusinessApproval: prevNormalized.requireManualBusinessApproval,
      ...prevNormalized.marketplaceConfig,
    };
    newSnapshot = {
      maintenanceMode: DEFAULT_PLATFORM_SETTINGS.maintenanceMode,
      allowNewRegistrations: DEFAULT_PLATFORM_SETTINGS.allowNewRegistrations,
      allowMerchantOnboarding: DEFAULT_PLATFORM_SETTINGS.allowMerchantOnboarding,
      requireManualBusinessApproval: DEFAULT_PLATFORM_SETTINGS.requireManualBusinessApproval,
      ...DEFAULT_PLATFORM_SETTINGS.marketplaceConfig,
    };
  } else if (section === 'notifications') {
    updates.notificationConfig = { ...DEFAULT_PLATFORM_SETTINGS.notificationConfig };
    previousSnapshot = prevNormalized.notificationConfig;
    newSnapshot = { ...DEFAULT_PLATFORM_SETTINGS.notificationConfig };
  } else if (section === 'security') {
    updates.securityConfig = { ...DEFAULT_PLATFORM_SETTINGS.securityConfig };
    previousSnapshot = prevNormalized.securityConfig;
    newSnapshot = { ...DEFAULT_PLATFORM_SETTINGS.securityConfig };
  }

  const updatedDoc = await PlatformSetting.findOneAndUpdate(
    { key: 'global' },
    { $set: updates, $inc: { settingsVersion: 1 } },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  invalidatePlatformSettingsCache();

  await createSafeAuditLog({
    actor: actor.actorId,
    actorEmail: actor.actorEmail,
    actorRole: actor.actorRole,
    action: 'platform_setting.reset_to_defaults',
    targetType: 'platform_setting',
    targetId: 'global',
    reason: reason.trim() || `Reset ${section} settings to safe platform defaults`,
    previousValue: sanitizeAuditPayload(previousSnapshot),
    newValue: sanitizeAuditPayload(newSnapshot),
    details: {
      section,
      settingsVersion: updatedDoc?.settingsVersion || 1,
    },
  });

  return getSuperAdminPlatformSettingsOverview();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendTestPlatformEmail(
  recipientEmail: unknown,
  actor: PlatformSettingsActor
) {
  const effective = await getEffectivePlatformSettings();
  if (!effective.notificationConfig.emailEnabled) {
    throw new PlatformSettingsServiceError(
      400,
      'Email notifications are currently disabled in Platform Notification Settings. Enable Email notifications first to send a test email.',
      'EMAIL_CHANNEL_DISABLED'
    );
  }

  if (!isEmailProviderConfigured()) {
    throw new PlatformSettingsServiceError(
      400,
      'No email transport provider (Resend or SMTP) is configured in server environment variables.',
      'EMAIL_PROVIDER_NOT_CONFIGURED'
    );
  }

  const rawTarget =
    typeof recipientEmail === 'string' && recipientEmail.trim()
      ? recipientEmail.trim().toLowerCase()
      : actor.actorEmail;

  if (!rawTarget || !EMAIL_RE.test(rawTarget)) {
    throw new PlatformSettingsServiceError(400, 'A valid recipient email address is required.', 'INVALID_EMAIL');
  }

  const brandName = effective.generalConfig.platformName || 'LocalHub';
  const result = await sendEmail({
    to: rawTarget,
    subject: `[${brandName}] SuperAdmin Test Notification`,
    text: `This is a configuration verification email from ${brandName} Platform Settings (triggered by ${actor.actorEmail}).`,
    html: `<p>This is a configuration verification email from <strong>${escapeHtml(brandName)}</strong> Platform Settings.</p><p>Triggered by: ${escapeHtml(actor.actorEmail)}</p><p>Support Email: ${escapeHtml(effective.generalConfig.supportEmail)}</p>`,
  });

  if (!result.sent) {
    throw new PlatformSettingsServiceError(
      502,
      result.error || 'Email delivery failed using configured transport.',
      'EMAIL_SEND_FAILED'
    );
  }

  await createSafeAuditLog({
    actor: actor.actorId,
    actorEmail: actor.actorEmail,
    actorRole: actor.actorRole,
    action: 'platform_setting.test_email_sent',
    targetType: 'platform_setting',
    targetId: 'global',
    reason: `Sent test notification email to ${rawTarget}`,
    details: {
      recipientEmail: rawTarget,
      provider: result.provider || 'unknown',
    },
  });

  return {
    sent: true,
    recipientEmail: rawTarget,
    provider: result.provider || 'configured',
  };
}
