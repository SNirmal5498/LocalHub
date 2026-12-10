# LocalHub Monitoring, Structured Logging & Error Tracking

This guide documents LocalHub's structured backend logging, sensitive-data redaction, health/readiness probes, Prometheus metrics, frontend error tracking, alert configuration, log rotation/retention, and troubleshooting procedures.

---

## 1. Logging Architecture

- **Correlation ID Tracing**: [`server.ts`](../server.ts) generates (or validates a safe client `X-Correlation-Id` / `X-Request-Id`) on every incoming request, attaches it to `X-Correlation-Id` response headers, and propagates it automatically via `AsyncLocalStorage` ([`server/utils/auditContext.ts`](../server/utils/auditContext.ts)) across services, database operations, audit logs, and error handlers.
- **Structured Logger** ([`server/services/logger.service.ts`](../server/services/logger.service.ts)):
  - Emits JSON records (`LOG_FORMAT="json"`, default in `production`) containing `timestamp` (ISO-8601), `level`, `service` (`"localhub-api"`), `environment`, optional `correlationId`, redacted `message`, and redacted `context`.
  - Supports `LOG_FORMAT="pretty"` for human-readable local development terminal output.
- **Request Lifecycle Logging** ([`server/services/monitoring.service.ts`](../server/services/monitoring.service.ts)):
  - Records request `method`, normalized `path` (query strings excluded), `statusCode`, `durationMs`, `correlationId`, and `userRole` (never passwords/tokens/bodies).
  - Elevates latency spikes exceeding `SLOW_REQUEST_THRESHOLD_MS` (default `1500` ms) to `WARN` and skips routine static `/assets/*` noise unless failing or slow.
- **Database & Process Lifecycle Logging**:
  - [`server/db/mongo.ts`](../server/db/mongo.ts) logs database connection transitions (`connecting`, `connected`, `reconnected`, `disconnected`, `error`) using redacted MongoDB URIs (`redactConnectionUri`).
  - [`server.ts`](../server.ts) logs startup configuration warnings, listening bind details, graceful `SIGINT`/`SIGTERM` shutdown progress, and global `uncaughtException` / `unhandledRejection` incidents.

---

## 2. Log Levels & Formats

| Level | `LOG_LEVEL` | What is Recorded |
| --- | --- | --- |
| `DEBUG` | `debug` | Detailed diagnostic events and non-API route completions |
| `INFO` | `info` | Default level in `development` & `production`: startup/shutdown, DB connects/reconnects, normal API responses |
| `WARN` | `warn` | Default level in `test`: slow requests (`>= SLOW_REQUEST_THRESHOLD_MS`), MongoDB disconnects, rate-limit/`403` blocks, startup config warnings |
| `ERROR` | `error` | Unhandled API `5xx` errors, DB driver errors, frontend `ErrorBoundary` / unhandled runtime reports, `uncaughtException` & `unhandledRejection` |

---

## 3. Sensitive Data Redaction & Security

Before writing logs or transmitting monitoring alerts, [`server/middleware/requestSecurity.ts`](../server/middleware/requestSecurity.ts) (`redactSensitiveForLog` and `redactSensitiveString`) and [`src/utils/errorMonitoring.ts`](../src/utils/errorMonitoring.ts) enforce strict scrubbing:
- Object keys matching credentials, JWTs, refresh tokens, `cookie` / `set-cookie`, `authorization`, `apiKey`, `secret`, `webhookSecret`, `encryptionKey`, `mongoUri`, `dsn`, `signature`, `cvv`, `cardNumber`, `otp`, `pin`, `privateKey`, and raw base64 payloads (`storageData`, `dataUrl`) are replaced with `"[REDACTED]"`.
- Strings containing `Bearer ...`, `Basic ...`, raw JWT segments, `mongodb(+srv)://user:pass@...` (and other DB credentials), sensitive query string parameters (`?token=`, `&password=`, `&apiKey=`), or `Cookie:` headers are scrubbed automatically.
- Production API `5xx` responses return only a safe generic message and `correlationId`—stack traces stay server-side and are never returned to clients.

---

## 4. Health, Liveness & Readiness Endpoints

| Endpoint | Purpose | Success (`200`) | Failure (`503`) |
| --- | --- | --- | --- |
| `GET /api/health` | Container & PaaS health check | `status: "ok"`, `database: "connected"`, uptime, environment | `status: "degraded"`, `database: "disconnected"` |
| `GET /api/health/live` | Process / event-loop liveness probe | `status: "alive"`, uptime, timestamp | N/A (always `200` while process is responsive) |
| `GET /api/health/ready` | Active dependency readiness probe (`db.admin().command({ ping: 1 })` + heap check) | `status: "ready"`, `checks.mongodb: "up"`, `latencyMs` | `status: "not_ready"`, `checks.mongodb: "down"` |

Health responses expose **no** database URIs, hostnames, environment secrets, or internal infrastructure credentials.

---

## 5. Production Monitoring Integrations (Prometheus, Sentry & Webhooks)

### Prometheus & Grafana (`GET /api/metrics`)
- Protected endpoint requiring either `Authorization: Bearer <METRICS_AUTH_TOKEN>` (validated with `crypto.timingSafeEqual`) OR an authenticated Admin/SuperAdmin JWT.
- Exposes `text/plain; version=0.0.4` gauges and counters:
  - `localhub_up`, `localhub_process_uptime_seconds`, `localhub_process_resident_memory_bytes`, `localhub_mongodb_ready`
  - `localhub_http_requests_total`, `localhub_http_responses_total{status_class="2xx|3xx|4xx|5xx"}`, `localhub_http_slow_requests_total`
  - `localhub_http_request_duration_ms_avg`, `localhub_http_request_duration_ms_p95`, `localhub_http_request_duration_ms_max`
  - `localhub_api_errors_total`, `localhub_frontend_errors_total`, `localhub_db_disconnects_total`, `localhub_uncaught_exceptions_total`

### SuperAdmin Operational Summary
- `GET /api/admin/monitoring/summary` (SuperAdmin-only) returns live readiness, request/error counters, process memory usage, monitoring configuration status, and the last 25 sanitized incidents.

### Error Tracking (Frontend + Optional Sentry)
- **Frontend Capture**: [`ErrorBoundary`](../src/components/common/ErrorBoundary.tsx) wraps `<App />` in [`src/main.tsx`](../src/main.tsx) alongside global `window.error` and `unhandledrejection` handlers. Clients deduplicate and throttle reports (max 5/min) to `POST /api/monitoring/client-error` (rate-limited at 20 req/min/IP).
- **Sentry Integration**: Set `SENTRY_DSN` and `SENTRY_ENVIRONMENT` in your hosting secret manager to forward sanitized `ERROR`/`fatal` backend and frontend incidents via Sentry Envelope HTTP ingestion without leaking credentials.

---

## 6. Alerting Configuration, Log Rotation & Retention

- **Critical Alerts (`ALERT_WEBHOOK_URL`)**: Set to an HTTPS Slack, Discord, PagerDuty, or Opsgenie incoming webhook URL. Alerts are cooldown-gated per category (`ALERT_COOLDOWN_SECONDS`, default `300` seconds) to prevent alert storms on:
  - Unhandled `5xx` API errors (`unhandled_api_error`)
  - MongoDB driver errors (`mongodb_error`)
  - Fatal process errors (`uncaught_exception`, `unhandled_rejection`)
  - Frontend `ErrorBoundary` / unhandled client errors (`frontend_*`)
- **Log Rotation & Bounded Retention**:
  - **Container / PaaS deployments (Recommended)**: Keep `LOG_TO_FILE="false"` so structured JSON goes cleanly to stdout/stderr. Configure your platform log drain (Datadog, CloudWatch Logs, Grafana Loki, Render Log Streams) with a 14–30 day retention policy.
  - **VM / File-backed hosts**: When enabling `LOG_TO_FILE="true"`, [`appendAndRotateLogLine`](../server/services/logger.service.ts) rotates `localhub.log` once it reaches `LOG_MAX_SIZE_MB` (default `10` MB) and retains at most `LOG_MAX_FILES` (default `7`, capped at 90) archives, preventing unbounded disk consumption (`logs/` is excluded in `.gitignore`, `.dockerignore`, and `checkSecrets.ts`).

---

## 7. Environment Variables Summary

Configure monitoring secrets strictly in your hosting secret manager (never commit values):
- `LOG_LEVEL`, `LOG_FORMAT`, `LOG_TO_FILE`, `LOG_DIR`, `LOG_MAX_SIZE_MB`, `LOG_MAX_FILES`
- `SLOW_REQUEST_THRESHOLD_MS`
- `METRICS_AUTH_TOKEN` (>= 16 chars in production; optional if scraping via Admin JWT)
- `SENTRY_DSN`, `SENTRY_ENVIRONMENT`
- `ALERT_WEBHOOK_URL` (`https://` required in production), `ALERT_COOLDOWN_SECONDS`

---

## 8. Troubleshooting Procedures

1. **`GET /api/health/ready` returns `503` (`checks.mongodb: "down"`)**:
   - Inspect structured `ERROR`/`WARN` logs for `[MongoDB Connection Error]`, verify MongoDB Atlas IP access lists / cluster health, and check `localhub_db_disconnects_total` on `/api/metrics`.
2. **Rising `localhub_http_responses_total{status_class="5xx"}` or Sentry alerts**:
   - Extract `correlationId` from the alert/webhook or user error message and filter structured JSON logs (`jq 'select(.correlationId == "...")'`) to inspect the sanitized exception without guessing.
3. **`GET /api/metrics` returns `401` or `403`**:
   - Confirm Prometheus is sending `Authorization: Bearer <METRICS_AUTH_TOKEN>` matching host env configuration (no whitespace/newlines) or use a valid Admin/SuperAdmin Bearer JWT.
4. **Excessive log volume in production**:
   - Ensure `LOG_LEVEL="info"` or `"warn"` and `LOG_FORMAT="json"`; verify static asset requests are excluded unless slow/erroring.
