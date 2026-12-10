import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import {
  getAppEnvironment,
  getMonitoringEnvConfig,
} from '../config/env.js';
import {
  redactSensitiveForLog,
  redactSensitiveString,
} from '../middleware/requestSecurity.js';
import { logger } from './logger.service.js';

export interface MonitoringAlertEntry {
  id: string;
  timestamp: string;
  severity: 'WARN' | 'ERROR';
  category: string;
  message: string;
  correlationId?: string;
}

const MAX_DURATION_SAMPLES = 500;
const MAX_RECENT_ALERTS = 25;

const metricsState = {
  httpRequestsTotal: 0,
  status2xx: 0,
  status3xx: 0,
  status4xx: 0,
  status5xx: 0,
  httpSlowRequestsTotal: 0,
  apiErrorsTotal: 0,
  frontendErrorsTotal: 0,
  dbDisconnectsTotal: 0,
  uncaughtExceptionsTotal: 0,
  durationSumMs: 0,
  durationCount: 0,
  durationMaxMs: 0,
  durationSamplesMs: [] as number[],
  recentAlerts: [] as MonitoringAlertEntry[],
  alertCooldownMap: new Map<string, number>(),
};

export function recordHttpRequestMetric(statusCode: number, durationMs: number): void {
  const safeDuration = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
  const cfg = getMonitoringEnvConfig();

  metricsState.httpRequestsTotal += 1;
  if (statusCode >= 500) metricsState.status5xx += 1;
  else if (statusCode >= 400) metricsState.status4xx += 1;
  else if (statusCode >= 300) metricsState.status3xx += 1;
  else metricsState.status2xx += 1;

  if (safeDuration >= cfg.slowRequestThresholdMs) {
    metricsState.httpSlowRequestsTotal += 1;
  }

  metricsState.durationSumMs += safeDuration;
  metricsState.durationCount += 1;
  if (safeDuration > metricsState.durationMaxMs) {
    metricsState.durationMaxMs = safeDuration;
  }
  if (metricsState.durationSamplesMs.length >= MAX_DURATION_SAMPLES) {
    metricsState.durationSamplesMs.shift();
  }
  metricsState.durationSamplesMs.push(safeDuration);
}

export function incrementDbDisconnectMetric(): void {
  metricsState.dbDisconnectsTotal += 1;
}

export function incrementUncaughtExceptionMetric(): void {
  metricsState.uncaughtExceptionsTotal += 1;
}

export function incrementFrontendErrorMetric(): void {
  metricsState.frontendErrorsTotal += 1;
}

export function incrementApiErrorMetric(): void {
  metricsState.apiErrorsTotal += 1;
}

function recordAlertEntry(entry: Omit<MonitoringAlertEntry, 'id' | 'timestamp'>): MonitoringAlertEntry {
  const alert: MonitoringAlertEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    severity: entry.severity,
    category: entry.category,
    message: redactSensitiveString(entry.message).slice(0, 320),
    ...(entry.correlationId ? { correlationId: entry.correlationId } : {}),
  };
  metricsState.recentAlerts.unshift(alert);
  if (metricsState.recentAlerts.length > MAX_RECENT_ALERTS) {
    metricsState.recentAlerts.length = MAX_RECENT_ALERTS;
  }
  return alert;
}

function computeP95Ms(samples: number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor(0.95 * (sorted.length - 1)));
  return Number(sorted[index].toFixed(2));
}

export function normalizeMetricPath(rawPath: string): string {
  return String(rawPath || '/')
    .split('?')[0]
    .replace(/\/[0-9a-fA-F]{24}(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-fA-F-]{36}(?=\/|$)/g, '/:uuid')
    .replace(/\/\d+(?=\/|$)/g, '/:num');
}

function parseSentryDsn(dsn: string): { envelopeUrl: string; sentryKey: string } | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\/+|\/+$/g, '');
    if (!u.username || !projectId) return null;
    const base = `${u.protocol}//${u.host}`;
    return {
      envelopeUrl: `${base}/api/${projectId}/envelope/`,
      sentryKey: u.username,
    };
  } catch {
    return null;
  }
}

async function dispatchSentryEvent(payload: {
  message: string;
  level: 'error' | 'fatal' | 'warning';
  errorName?: string;
  correlationId?: string;
  route?: string;
  platform: 'node' | 'javascript';
}): Promise<void> {
  const cfg = getMonitoringEnvConfig();
  const parsed = parseSentryDsn(cfg.sentryDsn);
  if (!parsed) return;

  const eventId = crypto.randomBytes(16).toString('hex');
  const sentAt = new Date().toISOString();
  const header = JSON.stringify({ event_id: eventId, sent_at: sentAt });
  const itemHeader = JSON.stringify({ type: 'event' });
  const eventBody = JSON.stringify({
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: payload.platform,
    level: payload.level,
    environment: cfg.sentryEnvironment,
    message: { formatted: redactSensitiveString(payload.message).slice(0, 500) },
    tags: {
      service: 'localhub',
      ...(payload.correlationId ? { correlationId: payload.correlationId } : {}),
      ...(payload.route ? { route: payload.route } : {}),
      ...(payload.errorName ? { errorName: payload.errorName } : {}),
    },
  });

  const envelope = `${header}\n${itemHeader}\n${eventBody}`;
  try {
    await fetch(parsed.envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=localhub-monitor/1.0, sentry_key=${parsed.sentryKey}`,
      },
      body: envelope,
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Never recursively throw when external error tracker is unreachable
  }
}

async function dispatchAlertWebhook(alert: MonitoringAlertEntry): Promise<void> {
  const cfg = getMonitoringEnvConfig();
  if (!cfg.alertWebhookUrl) return;

  const now = Date.now();
  const lastSentAt = metricsState.alertCooldownMap.get(alert.category) || 0;
  if (now - lastSentAt < cfg.alertCooldownSeconds * 1000) {
    return;
  }
  metricsState.alertCooldownMap.set(alert.category, now);

  try {
    await fetch(cfg.alertWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service: 'localhub-api',
        environment: getAppEnvironment(),
        severity: alert.severity,
        category: alert.category,
        message: alert.message,
        correlationId: alert.correlationId || '',
        timestamp: alert.timestamp,
      }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Non-blocking alert dispatch
  }
}

/**
 * Records an unexpected error or infrastructure incident, dispatches optional Sentry/Webhook alerts
 * respecting cooldowns, and guarantees no credentials leak in transmitted payloads.
 */
export function captureServerIncident(params: {
  severity: 'WARN' | 'ERROR';
  category: string;
  message: string;
  errorName?: string;
  correlationId?: string;
  route?: string;
  platform?: 'node' | 'javascript';
  notifyExternal?: boolean;
}): void {
  const alert = recordAlertEntry({
    severity: params.severity,
    category: params.category,
    message: params.message,
    correlationId: params.correlationId,
  });

  if (params.notifyExternal !== false && params.severity === 'ERROR') {
    void dispatchSentryEvent({
      message: alert.message,
      level: params.category === 'uncaught_exception' ? 'fatal' : 'error',
      errorName: params.errorName,
      correlationId: params.correlationId,
      route: params.route,
      platform: params.platform || 'node',
    });
    void dispatchAlertWebhook(alert);
  }
}

/**
 * Express middleware capturing request duration, normalized metrics, slow-request warnings,
 * and structured per-request completion logs with correlation IDs.
 */
export function requestMonitoringMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const startedNs = process.hrtime.bigint();
  const cfg = getMonitoringEnvConfig();

  res.on('finish', () => {
    const elapsedMs = Number(process.hrtime.bigint() - startedNs) / 1_000_000;
    const durationMs = Number(elapsedMs.toFixed(2));
    const statusCode = res.statusCode || 200;
    const rawPath = (req.originalUrl || req.path || '/').split('?')[0];
    const cleanPath = normalizeMetricPath(rawPath);
    const correlationId = (req as Request & { correlationId?: string }).correlationId || '';

    recordHttpRequestMetric(statusCode, durationMs);

    // Avoid flooding logs for immutable hashed frontend static assets unless slow/failing
    const isStaticAsset = rawPath.startsWith('/assets/') && statusCode < 400;
    const isSlow = durationMs >= cfg.slowRequestThresholdMs;

    if (isStaticAsset && !isSlow) {
      return;
    }

    const logContext = redactSensitiveForLog({
      correlationId,
      method: req.method,
      path: cleanPath,
      statusCode,
      durationMs,
      userRole: (req as Request & { user?: { role?: string } }).user?.role || undefined,
    }) as Record<string, unknown>;

    if (statusCode >= 500) {
      logger.error('HTTP request completed with server error', logContext);
    } else if (isSlow) {
      logger.warn('Slow HTTP request threshold exceeded', {
        ...logContext,
        thresholdMs: cfg.slowRequestThresholdMs,
      });
      recordAlertEntry({
        severity: 'WARN',
        category: 'slow_request',
        message: `${req.method} ${cleanPath} took ${durationMs}ms (status ${statusCode})`,
        correlationId,
      });
    } else if (statusCode === 403 || statusCode === 429) {
      logger.warn('HTTP access or rate-limit protection triggered', logContext);
    } else if (rawPath.startsWith('/api')) {
      logger.info('API request completed', logContext);
    } else {
      logger.debug('HTTP request completed', logContext);
    }
  });

  next();
}

export async function getReadinessReport(): Promise<{
  status: 'ready' | 'not_ready';
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
  checks: {
    mongodb: 'up' | 'down';
    memory: 'ok' | 'elevated';
  };
  latencyMs?: number;
}> {
  const readyState = mongoose.connection.readyState;
  let mongoUp = false;
  let latencyMs: number | undefined;

  if (readyState === 1 && mongoose.connection.db) {
    const t0 = process.hrtime.bigint();
    try {
      await Promise.race([
        mongoose.connection.db.admin().command({ ping: 1 }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Mongo ping timed out')), 2000)
        ),
      ]);
      mongoUp = true;
      latencyMs = Number((Number(process.hrtime.bigint() - t0) / 1_000_000).toFixed(2));
    } catch {
      mongoUp = false;
    }
  }

  const mem = process.memoryUsage();
  const heapUsedMb = mem.heapUsed / (1024 * 1024);
  const memoryStatus: 'ok' | 'elevated' = heapUsedMb > 900 ? 'elevated' : 'ok';

  return {
    status: mongoUp ? 'ready' : 'not_ready',
    environment: getAppEnvironment(),
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    checks: {
      mongodb: mongoUp ? 'up' : 'down',
      memory: memoryStatus,
    },
    ...(latencyMs !== undefined ? { latencyMs } : {}),
  };
}

export function getMonitoringSummarySnapshot() {
  const cfg = getMonitoringEnvConfig();
  const mem = process.memoryUsage();
  const avgMs =
    metricsState.durationCount > 0
      ? Number((metricsState.durationSumMs / metricsState.durationCount).toFixed(2))
      : 0;

  return {
    environment: getAppEnvironment(),
    uptimeSeconds: Math.floor(process.uptime()),
    database: {
      connected: mongoose.connection.readyState === 1,
      disconnectCount: metricsState.dbDisconnectsTotal,
    },
    requests: {
      total: metricsState.httpRequestsTotal,
      status2xx: metricsState.status2xx,
      status3xx: metricsState.status3xx,
      status4xx: metricsState.status4xx,
      status5xx: metricsState.status5xx,
      slowRequests: metricsState.httpSlowRequestsTotal,
      avgDurationMs: avgMs,
      p95DurationMs: computeP95Ms(metricsState.durationSamplesMs),
      maxDurationMs: Number(metricsState.durationMaxMs.toFixed(2)),
    },
    errors: {
      apiErrorsTotal: metricsState.apiErrorsTotal,
      frontendErrorsTotal: metricsState.frontendErrorsTotal,
      uncaughtExceptionsTotal: metricsState.uncaughtExceptionsTotal,
    },
    process: {
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(2)),
    },
    configuration: {
      logLevel: cfg.logLevel,
      logFormat: cfg.logFormat,
      logToFile: cfg.logToFile,
      slowRequestThresholdMs: cfg.slowRequestThresholdMs,
      sentryConfigured: Boolean(cfg.sentryDsn),
      alertWebhookConfigured: Boolean(cfg.alertWebhookUrl),
      metricsAuthTokenConfigured: cfg.metricsAuthTokenConfigured,
    },
    recentAlerts: [...metricsState.recentAlerts],
  };
}

export function renderPrometheusMetrics(): string {
  const mem = process.memoryUsage();
  const avgMs =
    metricsState.durationCount > 0
      ? Number((metricsState.durationSumMs / metricsState.durationCount).toFixed(2))
      : 0;
  const p95Ms = computeP95Ms(metricsState.durationSamplesMs);
  const mongoReady = mongoose.connection.readyState === 1 ? 1 : 0;

  return [
    '# HELP localhub_up Whether the LocalHub Node.js process is running',
    '# TYPE localhub_up gauge',
    'localhub_up 1',
    '# HELP localhub_process_uptime_seconds Process uptime in seconds',
    '# TYPE localhub_process_uptime_seconds gauge',
    `localhub_process_uptime_seconds ${Math.floor(process.uptime())}`,
    '# HELP localhub_process_resident_memory_bytes Resident set size in bytes',
    '# TYPE localhub_process_resident_memory_bytes gauge',
    `localhub_process_resident_memory_bytes ${mem.rss}`,
    '# HELP localhub_mongodb_ready MongoDB readiness indicator (1=connected, 0=disconnected)',
    '# TYPE localhub_mongodb_ready gauge',
    `localhub_mongodb_ready ${mongoReady}`,
    '# HELP localhub_http_requests_total Total HTTP requests handled',
    '# TYPE localhub_http_requests_total counter',
    `localhub_http_requests_total ${metricsState.httpRequestsTotal}`,
    '# HELP localhub_http_responses_total HTTP responses partitioned by status class',
    '# TYPE localhub_http_responses_total counter',
    `localhub_http_responses_total{status_class="2xx"} ${metricsState.status2xx}`,
    `localhub_http_responses_total{status_class="3xx"} ${metricsState.status3xx}`,
    `localhub_http_responses_total{status_class="4xx"} ${metricsState.status4xx}`,
    `localhub_http_responses_total{status_class="5xx"} ${metricsState.status5xx}`,
    '# HELP localhub_http_slow_requests_total HTTP requests exceeding SLOW_REQUEST_THRESHOLD_MS',
    '# TYPE localhub_http_slow_requests_total counter',
    `localhub_http_slow_requests_total ${metricsState.httpSlowRequestsTotal}`,
    '# HELP localhub_http_request_duration_ms_avg Rolling average request duration in ms',
    '# TYPE localhub_http_request_duration_ms_avg gauge',
    `localhub_http_request_duration_ms_avg ${avgMs}`,
    '# HELP localhub_http_request_duration_ms_p95 Rolling 95th percentile request duration in ms',
    '# TYPE localhub_http_request_duration_ms_p95 gauge',
    `localhub_http_request_duration_ms_p95 ${p95Ms}`,
    '# HELP localhub_http_request_duration_ms_max Peak observed request duration in ms',
    '# TYPE localhub_http_request_duration_ms_max gauge',
    `localhub_http_request_duration_ms_max ${Number(metricsState.durationMaxMs.toFixed(2))}`,
    '# HELP localhub_api_errors_total Total backend API errors logged by final error handler',
    '# TYPE localhub_api_errors_total counter',
    `localhub_api_errors_total ${metricsState.apiErrorsTotal}`,
    '# HELP localhub_frontend_errors_total Total sanitized runtime errors reported by frontend clients',
    '# TYPE localhub_frontend_errors_total counter',
    `localhub_frontend_errors_total ${metricsState.frontendErrorsTotal}`,
    '# HELP localhub_db_disconnects_total Total MongoDB disconnection events observed',
    '# TYPE localhub_db_disconnects_total counter',
    `localhub_db_disconnects_total ${metricsState.dbDisconnectsTotal}`,
    '# HELP localhub_uncaught_exceptions_total Total uncaught exceptions / unhandled rejections trapped',
    '# TYPE localhub_uncaught_exceptions_total counter',
    `localhub_uncaught_exceptions_total ${metricsState.uncaughtExceptionsTotal}`,
    '',
  ].join('\n');
}

export function resetMonitoringStateForTests(): void {
  metricsState.httpRequestsTotal = 0;
  metricsState.status2xx = 0;
  metricsState.status3xx = 0;
  metricsState.status4xx = 0;
  metricsState.status5xx = 0;
  metricsState.httpSlowRequestsTotal = 0;
  metricsState.apiErrorsTotal = 0;
  metricsState.frontendErrorsTotal = 0;
  metricsState.dbDisconnectsTotal = 0;
  metricsState.uncaughtExceptionsTotal = 0;
  metricsState.durationSumMs = 0;
  metricsState.durationCount = 0;
  metricsState.durationMaxMs = 0;
  metricsState.durationSamplesMs = [];
  metricsState.recentAlerts = [];
  metricsState.alertCooldownMap.clear();
}
