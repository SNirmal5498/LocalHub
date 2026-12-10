import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

export type AppEnvironment = 'development' | 'test' | 'production';

const KNOWN_PLACEHOLDER_SECRETS = new Set([
  'your_jwt_secret_here',
  'your_secret_here',
  'changeme',
  'secret',
  'localhub_secret',
  'dev_secret',
  'test_secret',
  'default_secret',
]);

const PLACEHOLDER_SECRET_RE =
  /(replace_with|changeme|example|placeholder|default_secret|your_|test_only_insecure)/i;

export function isPlaceholderSecretValue(value: string): boolean {
  const clean = value.trim();
  if (!clean) return false;
  return KNOWN_PLACEHOLDER_SECRETS.has(clean.toLowerCase()) || PLACEHOLDER_SECRET_RE.test(clean);
}

const JWT_EXPIRY_RE = /^(\d+)([smhd])?$/i;

let envLoadedOnce = false;

/**
 * Resolves the active runtime environment strictly without allowing test/dev fallbacks
 * to impersonate production unexpectedly.
 */
export function getAppEnvironment(env: NodeJS.ProcessEnv = process.env): AppEnvironment {
  if (process.argv.includes('--production') && !env.NODE_ENV) {
    return 'production';
  }
  const raw = String(env.NODE_ENV || '').trim().toLowerCase();
  if (raw === 'production') return 'production';
  if (raw === 'test') return 'test';
  return 'development';
}

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAppEnvironment(env) === 'production';
}

export function isTestEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAppEnvironment(env) === 'test';
}

/**
 * Resolves environment-specific dotenv files while preserving host-injected variables.
 * Never loads `.env.local` or `.env.development*` in production, and never loads `.env.production*` in dev/test.
 */
export function getOrderedEnvFilesForMode(mode: AppEnvironment): string[] {
  if (mode === 'production') {
    return ['.env.production', '.env'];
  }
  if (mode === 'test') {
    return ['.env.test', '.env'];
  }
  return ['.env.development.local', '.env.local', '.env.development', '.env'];
}

export function loadEnvironmentFiles(options?: { cwd?: string; force?: boolean }): AppEnvironment {
  const mode = getAppEnvironment();
  if (envLoadedOnce && !options?.force) {
    return mode;
  }

  const rootDir = options?.cwd || process.cwd();
  const candidates = getOrderedEnvFilesForMode(mode);

  for (const rel of candidates) {
    const fullPath = path.resolve(rootDir, rel);
    if (fs.existsSync(fullPath)) {
      dotenv.config({ path: fullPath, override: false, quiet: true });
    }
  }

  envLoadedOnce = true;
  return getAppEnvironment();
}

export function redactConnectionUri(rawUri: string): string {
  const clean = String(rawUri || '').trim();
  if (!clean) return '';
  return clean.replace(/(mongodb(?:\+srv)?:\/\/)([^/@\s]+@)/gi, '$1***:***@');
}

export function parseConfiguredPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT?.trim();
  if (!raw) return 3000;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error('[Environment Error] PORT must be an integer between 1 and 65535.');
  }
  return parsed;
}

export function getAccessTokenExpiry(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.ACCESS_TOKEN_EXPIRES_IN?.trim() ||
    env.JWT_EXPIRY?.trim() ||
    '15m'
  );
}

export function getRefreshTokenExpiry(env: NodeJS.ProcessEnv = process.env): string {
  return env.REFRESH_TOKEN_EXPIRES_IN?.trim() || '7d';
}

export function getTrustProxySetting(env: NodeJS.ProcessEnv = process.env): boolean | number | string {
  const explicit = env.TRUST_PROXY?.trim();
  if (explicit !== undefined && explicit !== '') {
    if (explicit === 'true') return true;
    if (explicit === 'false') return false;
    const asNum = Number(explicit);
    if (!Number.isNaN(asNum) && Number.isFinite(asNum)) {
      if (Number.isInteger(asNum) && asNum >= 0) return asNum;
      throw new Error(
        `[Environment Error] Invalid TRUST_PROXY="${env.TRUST_PROXY}". Numeric hop count must be a non-negative integer.`
      );
    }
    return explicit;
  }
  return isProductionEnv(env) ? 1 : false;
}

export type ForceHttpsMode = 'auto' | 'true' | 'false';

export function getForceHttpsMode(env: NodeJS.ProcessEnv = process.env): ForceHttpsMode {
  const raw = env.FORCE_HTTPS?.trim().toLowerCase();
  if (!raw || raw === 'auto') return 'auto';
  if (raw === 'true' || raw === '1' || raw === 'yes') return 'true';
  if (raw === 'false' || raw === '0' || raw === 'no') return 'false';
  throw new Error(
    `[Environment Error] Invalid FORCE_HTTPS="${env.FORCE_HTTPS}". Must be "auto", "true", or "false".`
  );
}

export function isHstsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.HSTS_ENABLED?.trim().toLowerCase();
  if (!raw) return isProductionEnv(env);
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(
    `[Environment Error] Invalid HSTS_ENABLED="${env.HSTS_ENABLED}". Must be "true" or "false".`
  );
}

export interface ProxyAwareRequestLike {
  secure?: boolean;
  headers?: Record<string, string | string[] | undefined>;
}

/**
 * Extracts the client-facing X-Forwarded-Proto scheme (first hop only) safely.
 */
export function getForwardedProtocol(
  req: ProxyAwareRequestLike,
  trustProxyEnabled: boolean
): string | null {
  if (!trustProxyEnabled || !req.headers) return null;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const raw = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  return raw.split(',')[0].trim().toLowerCase();
}

/**
 * Determines whether the client-facing connection used HTTPS.
 * Ignores X-Forwarded-Proto unless Express `trust proxy` is enabled so direct HTTP clients cannot spoof it.
 */
export function isRequestHttps(req: ProxyAwareRequestLike, trustProxyEnabled: boolean): boolean {
  if (req.secure) return true;
  return getForwardedProtocol(req, trustProxyEnabled) === 'https';
}

export interface SecureCookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax' | 'strict' | 'none';
  path: string;
  maxAge?: number;
}

/**
 * Builds secure cookie defaults if cookies are set on HTTPS/production deployments.
 * LocalHub auth currently transmits Bearer JWTs rather than session cookies.
 */
export function getSecureCookieOptions(
  req: ProxyAwareRequestLike,
  trustProxyEnabled: boolean,
  overrides: { sameSite?: 'lax' | 'strict' | 'none'; maxAge?: number; httpOnly?: boolean; path?: string } = {},
  env: NodeJS.ProcessEnv = process.env
): SecureCookieOptions {
  const prod = isProductionEnv(env);
  const https = isRequestHttps(req, trustProxyEnabled);
  const sameSite = overrides.sameSite ?? 'lax';
  const secure = prod || https || sameSite === 'none';
  return {
    httpOnly: overrides.httpOnly ?? true,
    secure,
    sameSite,
    path: overrides.path ?? '/',
    ...(overrides.maxAge !== undefined ? { maxAge: overrides.maxAge } : {}),
  };
}

function normalizeUrlOrigin(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function getConfiguredClientUrls(env: NodeJS.ProcessEnv = process.env): string[] {
  const splitCsv = (raw?: string) => (raw ? raw.split(',') : []);
  const rawList = [
    env.CLIENT_URL,
    env.APP_BASE_URL,
    env.FRONTEND_URL,
    env.APP_URL,
    ...splitCsv(env.CORS_ORIGINS),
    ...splitCsv(env.CORS_ALLOWED_ORIGINS),
  ];
  const origins = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const origin = normalizeUrlOrigin(item);
    if (origin) origins.add(origin);
  }
  return Array.from(origins);
}

export function getAllowedCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = getConfiguredClientUrls(env);
  if (isProductionEnv(env)) {
    return configured;
  }
  const port = env.PORT?.trim() || '3000';
  const devDefaults = [
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
    'http://127.0.0.1:4173',
  ];
  const hostTunnels: string[] = [];
  if (typeof env.VITE_ALLOWED_HOSTS === 'string' && env.VITE_ALLOWED_HOSTS.trim()) {
    for (const rawHost of env.VITE_ALLOWED_HOSTS.split(',')) {
      const host = rawHost.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      if (host && /^[a-z0-9.-]+(:\d+)?$/i.test(host)) {
        hostTunnels.push(`https://${host}`, `http://${host}`);
      }
    }
  }
  return Array.from(new Set([...configured, ...devDefaults, ...hostTunnels]));
}

export function getCorsAllowCredentials(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.CORS_ALLOW_CREDENTIALS?.trim().toLowerCase();
  if (raw === 'false' || raw === '0') return false;
  return true;
}

export function getCorsMaxAgeSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.CORS_MAX_AGE_SECONDS?.trim();
  if (!raw) return 600;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 86400) {
    throw new Error('[Environment Error] CORS_MAX_AGE_SECONDS must be an integer between 0 and 86400.');
  }
  return parsed;
}

export type RateLimitStoreMode = 'auto' | 'memory' | 'mongo';

export function getRateLimitStoreMode(env: NodeJS.ProcessEnv = process.env): RateLimitStoreMode {
  const raw = env.RATE_LIMIT_STORE?.trim().toLowerCase() || 'auto';
  if (raw === 'auto' || raw === 'memory' || raw === 'mongo') {
    return raw;
  }
  throw new Error(
    `[Environment Error] Invalid RATE_LIMIT_STORE="${raw}". Must be one of: "auto", "memory", "mongo".`
  );
}

export function isRateLimitEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.RATE_LIMIT_ENABLED?.trim().toLowerCase();
  if (raw === 'false' || raw === '0') return false;
  return true;
}

export function parseOptionalPositiveIntEnv(
  raw: string | undefined,
  varName: string,
  fallback: number,
  max = 100_000
): number {
  const clean = raw?.trim();
  if (!clean) return fallback;
  const parsed = Number(clean);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(
      `[Environment Error] ${varName} must be an integer between 1 and ${max}.`
    );
  }
  return parsed;
}

export function isMongoAutoIndexEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const mode = getAppEnvironment(env);
  const raw = env.MONGO_AUTO_INDEX?.trim().toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return mode !== 'production';
}

export function getMongoPoolConfig(env: NodeJS.ProcessEnv = process.env): {
  maxPoolSize: number;
  minPoolSize: number;
  maxIdleTimeMS: number;
  connectTimeoutMS: number;
  serverSelectionTimeoutMS: number;
  socketTimeoutMS: number;
  heartbeatFrequencyMS: number;
  autoIndex: boolean;
} {
  const isProd = isProductionEnv(env);
  const maxPoolSize = parseOptionalPositiveIntEnv(
    env.MONGO_MAX_POOL_SIZE,
    'MONGO_MAX_POOL_SIZE',
    isProd ? 25 : 10,
    200
  );
  const rawMin = env.MONGO_MIN_POOL_SIZE?.trim();
  let minPoolSize = isProd ? 2 : 0;
  if (rawMin) {
    const parsedMin = Number(rawMin);
    if (!Number.isInteger(parsedMin) || parsedMin < 0 || parsedMin > maxPoolSize) {
      throw new Error(
        `[Environment Error] MONGO_MIN_POOL_SIZE must be an integer between 0 and MONGO_MAX_POOL_SIZE (${maxPoolSize}).`
      );
    }
    minPoolSize = parsedMin;
  }
  return {
    maxPoolSize,
    minPoolSize,
    maxIdleTimeMS: 60000,
    connectTimeoutMS: isProd ? 10000 : 5000,
    serverSelectionTimeoutMS: isProd ? 10000 : 5000,
    socketTimeoutMS: 45000,
    heartbeatFrequencyMS: 10000,
    autoIndex: isMongoAutoIndexEnabled(env),
  };
}

export function getBackupConfig(env: NodeJS.ProcessEnv = process.env): {
  backupDir: string;
  retentionDays: number;
  retentionMaxCount: number;
  encryptionKeyConfigured: boolean;
} {
  const backupDir = env.BACKUP_DIR?.trim() || './backups';
  const retentionDays = parseOptionalPositiveIntEnv(
    env.BACKUP_RETENTION_DAYS,
    'BACKUP_RETENTION_DAYS',
    30,
    3650
  );
  const retentionMaxCount = parseOptionalPositiveIntEnv(
    env.BACKUP_RETENTION_MAX_COUNT,
    'BACKUP_RETENTION_MAX_COUNT',
    14,
    1000
  );
  const rawKey = env.BACKUP_ENCRYPTION_KEY?.trim() || '';
  if (rawKey) {
    if (rawKey.length < 32 || isPlaceholderSecretValue(rawKey)) {
      throw new Error(
        '[Environment Error] BACKUP_ENCRYPTION_KEY must be at least 32 characters and not a placeholder value.'
      );
    }
  }
  return {
    backupDir,
    retentionDays,
    retentionMaxCount,
    encryptionKeyConfigured: Boolean(rawKey),
  };
}

export type ConfiguredLogLevel = 'debug' | 'info' | 'warn' | 'error';
export type ConfiguredLogFormat = 'json' | 'pretty';

export interface MonitoringEnvConfig {
  logLevel: ConfiguredLogLevel;
  logFormat: ConfiguredLogFormat;
  logToFile: boolean;
  logDir: string;
  logMaxSizeMb: number;
  logMaxFiles: number;
  slowRequestThresholdMs: number;
  sentryDsn: string;
  sentryEnvironment: string;
  alertWebhookUrl: string;
  alertCooldownSeconds: number;
  metricsAuthTokenConfigured: boolean;
}

export function getMonitoringEnvConfig(env: NodeJS.ProcessEnv = process.env): MonitoringEnvConfig {
  const mode = getAppEnvironment(env);

  const rawLevel = env.LOG_LEVEL?.trim().toLowerCase();
  let logLevel: ConfiguredLogLevel = mode === 'test' ? 'warn' : 'info';
  if (rawLevel) {
    if (rawLevel === 'debug' || rawLevel === 'info' || rawLevel === 'warn' || rawLevel === 'error') {
      logLevel = rawLevel;
    } else {
      throw new Error(
        `[Environment Error] Invalid LOG_LEVEL="${env.LOG_LEVEL}". Must be one of: "debug", "info", "warn", "error".`
      );
    }
  }

  const rawFormat = env.LOG_FORMAT?.trim().toLowerCase();
  let logFormat: ConfiguredLogFormat = mode === 'production' ? 'json' : 'pretty';
  if (rawFormat) {
    if (rawFormat === 'json' || rawFormat === 'pretty') {
      logFormat = rawFormat;
    } else {
      throw new Error(
        `[Environment Error] Invalid LOG_FORMAT="${env.LOG_FORMAT}". Must be "json" or "pretty".`
      );
    }
  }

  const rawToFile = env.LOG_TO_FILE?.trim().toLowerCase();
  let logToFile = false;
  if (rawToFile === 'true' || rawToFile === '1') logToFile = true;
  else if (rawToFile && rawToFile !== 'false' && rawToFile !== '0') {
    throw new Error('[Environment Error] LOG_TO_FILE must be "true" or "false".');
  }

  const logDir = env.LOG_DIR?.trim() || './logs';
  const logMaxSizeMb = parseOptionalPositiveIntEnv(env.LOG_MAX_SIZE_MB, 'LOG_MAX_SIZE_MB', 10, 500);
  const logMaxFiles = parseOptionalPositiveIntEnv(env.LOG_MAX_FILES, 'LOG_MAX_FILES', 7, 90);
  const slowRequestThresholdMs = parseOptionalPositiveIntEnv(
    env.SLOW_REQUEST_THRESHOLD_MS,
    'SLOW_REQUEST_THRESHOLD_MS',
    1500,
    60_000
  );
  const alertCooldownSeconds = parseOptionalPositiveIntEnv(
    env.ALERT_COOLDOWN_SECONDS,
    'ALERT_COOLDOWN_SECONDS',
    300,
    86_400
  );

  const sentryDsn = env.SENTRY_DSN?.trim() || '';
  if (sentryDsn && !isPlaceholderSecretValue(sentryDsn)) {
    try {
      const parsed = new URL(sentryDsn);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid scheme');
      }
      const projectSegment = parsed.pathname.replace(/^\/+|\/+$/g, '');
      if (!parsed.username || !projectSegment) {
        throw new Error('Missing key or project');
      }
    } catch {
      throw new Error(
        '[Environment Error] Invalid SENTRY_DSN format. Expected https://<public_key>@<host>/<project_id>.'
      );
    }
  } else if (mode === 'production' && sentryDsn && isPlaceholderSecretValue(sentryDsn)) {
    throw new Error('[Environment Error] SENTRY_DSN contains placeholder values in production.');
  }

  const alertWebhookUrl = env.ALERT_WEBHOOK_URL?.trim() || '';
  if (alertWebhookUrl && !isPlaceholderSecretValue(alertWebhookUrl)) {
    try {
      const parsed = new URL(alertWebhookUrl);
      if (mode === 'production' && parsed.protocol !== 'https:') {
        throw new Error('HTTPS required');
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      throw new Error(
        '[Environment Error] Invalid ALERT_WEBHOOK_URL. Expected a valid URL (https:// required in production).'
      );
    }
  } else if (mode === 'production' && alertWebhookUrl && isPlaceholderSecretValue(alertWebhookUrl)) {
    throw new Error('[Environment Error] ALERT_WEBHOOK_URL contains placeholder values in production.');
  }

  const metricsToken = env.METRICS_AUTH_TOKEN?.trim() || '';
  if (mode === 'production' && metricsToken) {
    if (metricsToken.length < 16 || isPlaceholderSecretValue(metricsToken)) {
      throw new Error(
        '[Environment Error] METRICS_AUTH_TOKEN must be at least 16 characters and not a placeholder value.'
      );
    }
  }

  return {
    logLevel,
    logFormat,
    logToFile,
    logDir,
    logMaxSizeMb,
    logMaxFiles,
    slowRequestThresholdMs,
    sentryDsn: isPlaceholderSecretValue(sentryDsn) ? '' : sentryDsn,
    sentryEnvironment: env.SENTRY_ENVIRONMENT?.trim() || mode,
    alertWebhookUrl: isPlaceholderSecretValue(alertWebhookUrl) ? '' : alertWebhookUrl,
    alertCooldownSeconds,
    metricsAuthTokenConfigured: Boolean(metricsToken),
  };
}

export interface RuntimeEnvValidationResult {
  mode: AppEnvironment;
  port: number;
  warnings: string[];
  configuredModules: {
    database: boolean;
    auth: boolean;
    cloudinary: boolean;
    emailProvider: string;
    smsProvider: string;
    whatsappProvider: string;
    paymentGatewayMode: string;
    deliveryProviderMode: string;
    rateLimitStore: RateLimitStoreMode;
  };
}

/**
 * Validates required configuration without printing or echoing secret values.
 * Throws descriptive startup errors for missing or malformed settings.
 */
export function validateRuntimeEnvironment(
  env: NodeJS.ProcessEnv = process.env
): RuntimeEnvValidationResult {
  const mode = getAppEnvironment(env);
  const warnings: string[] = [];

  const port = parseConfiguredPort(env);

  // 1. Database URI validation
  const mongoUri = env.MONGO_URI?.trim() || '';
  if (!mongoUri) {
    throw new Error('[Environment Error] MONGO_URI is required.');
  }
  if (!/^mongodb(\+srv)?:\/\//i.test(mongoUri)) {
    throw new Error(
      '[Environment Error] MONGO_URI must be a valid mongodb:// or mongodb+srv:// connection string.'
    );
  }
  if (mode === 'production' && /<[^>]+>|your_password|changeme/i.test(mongoUri)) {
    throw new Error(
      '[Environment Error] MONGO_URI contains unreplaced placeholder credentials in production.'
    );
  }

  // 2. Authentication JWT secret & expiry validation
  const jwtSecret = env.JWT_SECRET?.trim() || '';
  const minJwtLen = mode === 'production' ? 32 : 16;
  if (!jwtSecret) {
    throw new Error('[Environment Error] JWT_SECRET is required.');
  }
  if (jwtSecret.length < minJwtLen) {
    throw new Error(
      `[Environment Error] JWT_SECRET must be at least ${minJwtLen} characters in ${mode} mode.`
    );
  }
  if (
    mode === 'production' &&
    KNOWN_PLACEHOLDER_SECRETS.has(jwtSecret.toLowerCase())
  ) {
    throw new Error(
      '[Environment Error] JWT_SECRET cannot use a sample/placeholder value in production.'
    );
  }

  const explicitRefreshSecret = env.JWT_REFRESH_SECRET?.trim();
  if (explicitRefreshSecret && explicitRefreshSecret.length < minJwtLen) {
    throw new Error(
      `[Environment Error] JWT_REFRESH_SECRET must be at least ${minJwtLen} characters in ${mode} mode.`
    );
  }

  const accessExp = getAccessTokenExpiry(env);
  const refreshExp = getRefreshTokenExpiry(env);
  if (!JWT_EXPIRY_RE.test(accessExp)) {
    throw new Error(
      '[Environment Error] JWT_EXPIRY / ACCESS_TOKEN_EXPIRES_IN must match e.g. "15m", "1h", or seconds.'
    );
  }
  if (!JWT_EXPIRY_RE.test(refreshExp)) {
    throw new Error(
      '[Environment Error] REFRESH_TOKEN_EXPIRES_IN must match e.g. "7d", "24h", or seconds.'
    );
  }

  // 3. Application base URLs & CORS origins (mandatory in production)
  const rawUrlsToValidate = [
    ['CLIENT_URL', env.CLIENT_URL],
    ['APP_BASE_URL', env.APP_BASE_URL],
    ['FRONTEND_URL', env.FRONTEND_URL],
  ] as const;

  for (const [label, val] of rawUrlsToValidate) {
    if (typeof val === 'string' && val.trim()) {
      if (!normalizeUrlOrigin(val)) {
        throw new Error(
          `[Environment Error] ${label} must be a valid http:// or https:// URL.`
        );
      }
    }
  }

  for (const [label, csvVal] of [
    ['CORS_ORIGINS', env.CORS_ORIGINS],
    ['CORS_ALLOWED_ORIGINS', env.CORS_ALLOWED_ORIGINS],
  ] as const) {
    if (typeof csvVal !== 'string' || !csvVal.trim()) continue;
    for (const entry of csvVal.split(',')) {
      const cleanEntry = entry.trim();
      if (!cleanEntry) continue;
      if (cleanEntry === '*' || cleanEntry.includes('*')) {
        throw new Error(
          `[Environment Error] Wildcard origin "${cleanEntry}" is prohibited in ${label}. Specify explicit origins instead.`
        );
      }
      if (!normalizeUrlOrigin(cleanEntry)) {
        throw new Error(
          `[Environment Error] Invalid origin "${cleanEntry}" in ${label}. Expected valid http:// or https:// origin.`
        );
      }
    }
  }

  // Validate numeric CORS_MAX_AGE_SECONDS cleanly
  getCorsMaxAgeSeconds(env);

  const allowedOrigins = getConfiguredClientUrls(env);
  if (mode === 'production') {
    if (allowedOrigins.length === 0) {
      throw new Error(
        '[Environment Error] Production mode requires CORS_ORIGINS, CLIENT_URL, or APP_BASE_URL to be configured cleanly.'
      );
    }
    const nonHttpsUrls = allowedOrigins.filter((u) => !u.startsWith('https://'));
    if (nonHttpsUrls.length > 0) {
      warnings.push(
        'Production CORS origin uses non-HTTPS scheme; terminate TLS cleanly in production.'
      );
    }
  }

  // 4. Upload (Cloudinary) consistency check
  const cloudParts = [
    ['CLOUDINARY_CLOUD_NAME', env.CLOUDINARY_CLOUD_NAME?.trim() || ''],
    ['CLOUDINARY_API_KEY', env.CLOUDINARY_API_KEY?.trim() || ''],
    ['CLOUDINARY_API_SECRET', env.CLOUDINARY_API_SECRET?.trim() || ''],
  ] as const;
  const populatedCloud = cloudParts.filter(([, v]) => v.length > 0);
  if (populatedCloud.length > 0 && populatedCloud.length < cloudParts.length) {
    const missingNames = cloudParts.filter(([, v]) => !v).map(([k]) => k);
    throw new Error(
      `[Environment Error] Partial Cloudinary configuration detected. Missing: ${missingNames.join(', ')}.`
    );
  }
  const cloudinaryConfigured = populatedCloud.length === cloudParts.length;

  // 5. Email configuration validation
  const emailProvider = env.EMAIL_PROVIDER?.trim().toLowerCase() || '';
  const hasResendKey = Boolean(env.EMAIL_API_KEY?.trim() || env.RESEND_API_KEY?.trim());
  const hasSmtp = Boolean(
    env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS?.trim()
  );

  if (emailProvider === 'smtp' && !hasSmtp) {
    throw new Error(
      '[Environment Error] EMAIL_PROVIDER="smtp" requires SMTP_HOST, SMTP_USER, and SMTP_PASS.'
    );
  }
  if (mode === 'production' && emailProvider === 'resend' && !hasResendKey) {
    throw new Error(
      '[Environment Error] EMAIL_PROVIDER="resend" requires EMAIL_API_KEY (or RESEND_API_KEY) in production.'
    );
  }
  if (mode === 'production' && !emailProvider && !hasResendKey && !hasSmtp) {
    warnings.push(
      'Email provider credentials are not set; outbound transactional emails are skipped safely.'
    );
  }

  // 6. Payment Gateway production guard
  const payMode = String(env.PAYMENT_GATEWAY_MODE || '').trim().toLowerCase() ||
    (env.PAYMENT_GATEWAY_KEY?.trim() && env.PAYMENT_GATEWAY_SECRET?.trim()
      ? 'razorpay'
      : 'disabled');

  if (mode === 'production' && payMode === 'mock') {
    throw new Error(
      '[Environment Error] PAYMENT_GATEWAY_MODE="mock" is prohibited in production.'
    );
  }
  if (payMode === 'razorpay') {
    const missingPay: string[] = [];
    if (!env.PAYMENT_GATEWAY_KEY?.trim()) missingPay.push('PAYMENT_GATEWAY_KEY');
    if (!env.PAYMENT_GATEWAY_SECRET?.trim()) missingPay.push('PAYMENT_GATEWAY_SECRET');
    if (!env.PAYMENT_WEBHOOK_SECRET?.trim() && !env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
      missingPay.push('PAYMENT_WEBHOOK_SECRET');
    }
    if (missingPay.length > 0) {
      throw new Error(
        `[Environment Error] Razorpay gateway enabled but missing: ${missingPay.join(', ')}.`
      );
    }
  }

  // 7. Third-Party Delivery Partner production guard
  const delivMode = String(env.DELIVERY_PROVIDER_MODE || 'disabled').trim().toLowerCase();
  if (mode === 'production' && delivMode === 'mock') {
    throw new Error(
      '[Environment Error] DELIVERY_PROVIDER_MODE="mock" is prohibited in production.'
    );
  }
  if (delivMode === 'external') {
    const missingDeliv: string[] = [];
    if (!env.DELIVERY_PROVIDER_NAME?.trim()) missingDeliv.push('DELIVERY_PROVIDER_NAME');
    if (!env.DELIVERY_PROVIDER_BASE_URL?.trim()) missingDeliv.push('DELIVERY_PROVIDER_BASE_URL');
    if (!env.DELIVERY_PROVIDER_API_KEY?.trim()) missingDeliv.push('DELIVERY_PROVIDER_API_KEY');
    if (!env.DELIVERY_PROVIDER_WEBHOOK_SECRET?.trim()) {
      missingDeliv.push('DELIVERY_PROVIDER_WEBHOOK_SECRET');
    }
    if (missingDeliv.length > 0) {
      throw new Error(
        `[Environment Error] External delivery mode enabled but missing: ${missingDeliv.join(', ')}.`
      );
    }
  }

  // 8. SMS / WhatsApp partial config checks when explicitly enabled
  const smsProvider = env.SMS_PROVIDER?.trim().toLowerCase() || '';
  if (smsProvider === 'twilio') {
    if (!env.SMS_ACCOUNT_SID?.trim() || (!env.SMS_API_KEY?.trim() && !env.SMS_AUTH_TOKEN?.trim()) || !env.SMS_SENDER_ID?.trim()) {
      throw new Error(
        '[Environment Error] SMS_PROVIDER="twilio" requires SMS_ACCOUNT_SID, SMS_API_KEY (or SMS_AUTH_TOKEN), and SMS_SENDER_ID.'
      );
    }
  } else if (smsProvider === 'msg91') {
    if (!env.SMS_API_KEY?.trim() || !env.SMS_SENDER_ID?.trim()) {
      throw new Error(
        '[Environment Error] SMS_PROVIDER="msg91" requires SMS_API_KEY and SMS_SENDER_ID.'
      );
    }
  }

  const whatsappProvider = env.WHATSAPP_PROVIDER?.trim().toLowerCase() || '';
  if (whatsappProvider === 'meta_cloud') {
    if (!env.WHATSAPP_ACCESS_TOKEN?.trim() || !env.WHATSAPP_PHONE_NUMBER_ID?.trim()) {
      throw new Error(
        '[Environment Error] WHATSAPP_PROVIDER="meta_cloud" requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.'
      );
    }
  }

  // 9. Database pooling, backups, HTTPS/proxy & rate-limiting configuration checks
  getTrustProxySetting(env);
  getForceHttpsMode(env);
  isHstsEnabled(env);
  getMongoPoolConfig(env);
  getBackupConfig(env);
  getMonitoringEnvConfig(env);
  const rateLimitStore = getRateLimitStoreMode(env);
  const rateLimitEnabled = isRateLimitEnabled(env);
  if (mode === 'production' && !rateLimitEnabled) {
    throw new Error('[Environment Error] RATE_LIMIT_ENABLED="false" is prohibited in production.');
  }
  if (mode === 'production' && rateLimitStore === 'memory') {
    warnings.push(
      'RATE_LIMIT_STORE="memory" in production only limits per process instance; prefer "auto" or "mongo" for multi-instance deployments.'
    );
  }

  return {
    mode,
    port,
    warnings,
    configuredModules: {
      database: Boolean(mongoUri),
      auth: Boolean(jwtSecret),
      cloudinary: cloudinaryConfigured,
      emailProvider: hasSmtp ? 'smtp' : hasResendKey ? 'resend' : 'disabled',
      smsProvider: smsProvider || 'disabled',
      whatsappProvider: whatsappProvider || 'disabled',
      paymentGatewayMode: payMode,
      deliveryProviderMode: delivMode,
      rateLimitStore,
    },
  };
}
