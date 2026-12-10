# LocalHub Production Deployment & HTTPS Runbook

This runbook documents production build, hosting topologies, HTTPS/TLS configuration, DNS setup, required environment variables, health checks, and troubleshooting for LocalHub.

---

## 1. Hosting Architecture Options

LocalHub compiles into a static React SPA (`dist/`) and an Express API server (`dist-server/server.js`) that binds `0.0.0.0:${PORT}` using your hosting provider's assigned `PORT`.

### Option A: Monolithic Same-Origin Deployment (Recommended Default)
- **How it works**: A single Node.js service (Render, Railway, Fly.io, DigitalOcean App Platform, Docker/VPS + Nginx) serves both `/api/*` endpoints and the compiled SPA (`dist/`).
- **Frontend build variable**: Leave `VITE_API_BASE_URL=""` empty so requests go to same-origin `/api`.
- **SPA Routing**: [`server.ts`](../server.ts) serves static assets from `dist/` (`immutable` cache for hashed `dist/assets/*`, `no-store` for `dist/index.html`) and falls back non-API `GET *` routes (e.g., `/businesses/:slug`, `/orders/:id`, `/admin`) to `dist/index.html`, while unknown `/api/*` routes return JSON `404`.

### Option B: Split Origin Deployment (Static CDN + Separate Node API)
- **Frontend (`dist/`)**: Deploy static output (`npm run build:frontend`) to Vercel, Netlify, Cloudflare Pages, or S3+CloudFront with SPA rewrite (`/* -> /index.html`).
  - Set `VITE_API_BASE_URL="https://api.example.com/api"` during build (`npm run build:frontend`).
  - Never expose server secrets in `VITE_*` variables (`vite.config.ts` disables production source maps and loads only `VITE_`-prefixed build vars).
- **Backend (`dist-server/server.js`)**: Deploy backend build (`npm run build:backend`) with `npm run start:prod`.
  - If `dist/index.html` is absent on the backend host, LocalHub logs `[Startup Warning]` and serves API-only mode cleanly.
  - Configure `CORS_ORIGINS="https://app.example.com"` and `CLIENT_URL="https://app.example.com"`.

---

## 2. Production Build & Startup Commands

```bash
# Install dependencies cleanly
npm ci

# Lint, type-check, and scan for accidental hardcoded secrets
npm run security:secrets
npm run lint
npm run typecheck

# Compile React SPA (`dist/`) + Node/Express server (`dist-server/`)
npm run build

# Start compiled production server (reads host environment variables)
NODE_ENV=production npm run start:prod
```

- **Docker container deployment**: See [`Dockerfile`](../Dockerfile) and [`.dockerignore`](../.dockerignore). Runs as non-root `node` user and probes `/api/health` via `HEALTHCHECK`.
- **Graceful shutdown**: [`server.ts`](../server.ts) traps `SIGINT` and `SIGTERM`, drains open HTTP connections via `httpServer.close()`, closes the Mongoose connection pool cleanly (`disconnectMongo()`), and enforces a 10-second force-exit watchdog timer.

---

## 3. HTTPS, Reverse Proxy & Security Configuration

### TLS Termination & Proxy Trust
- Most cloud platforms (Render, Railway, Fly.io, Cloudflare, AWS ALB) and Nginx reverse proxies terminate TLS at the edge and forward HTTP traffic to Node over internal loopback/VPC with `X-Forwarded-Proto: https`.
- Set `TRUST_PROXY="1"` (the default when `NODE_ENV=production`) or match your reverse proxy hop count (for example, Cloudflare + Nginx = `"2"`).
- [`server/config/env.ts`](../server/config/env.ts) (`isRequestHttps`) trusts `X-Forwarded-Proto` **only** when `trust proxy` is enabled, preventing header spoofing on direct connections.
- A sample Nginx reverse-proxy configuration with TLS 1.2/1.3, HTTP→HTTPS 301 redirect, forwarded headers, and SSE stream unbuffering (`proxy_buffering off` for `/api/order-messages/stream`) is provided in [`deploy/nginx.conf.example`](../deploy/nginx.conf.example).

### Automatic HTTPS Enforcement & Security Headers
- **`FORCE_HTTPS`** (`"auto"` | `"true"` | `"false"`, default `"auto"`):
  - `"auto"`: Issues `301` (`GET`/`HEAD`) or `308` redirects to `https://` when running in `production` behind a proxy forwarding `X-Forwarded-Proto: http` on non-loopback hosts. `/api/health` is always exempt so internal platform liveness probes succeed.
  - `"true"`: Always redirects non-HTTPS production requests (except `/api/health`) to `https://`.
  - `"false"`: Disables application-level redirect (use only if edge proxy strictly handles all redirects).
- **Security Headers** emitted by [`server.ts`](../server.ts):
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (on HTTPS production responses unless `HSTS_ENABLED="false"`).
  - `Content-Security-Policy: upgrade-insecure-requests` (on HTTPS production responses to prevent mixed-content asset blocking while keeping Leaflet, Google Fonts, Cloudinary, and Razorpay working).
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`.
- **Authentication & Cookies**:
  - LocalHub authenticates API requests with short-lived Bearer JWTs (`Authorization: Bearer ...`) and refresh tokens rather than auth cookies.
  - If reverse proxies or future extensions emit HTTP cookies, [`getSecureCookieOptions`](../server/config/env.ts) enforces `httpOnly: true`, `sameSite: 'lax'` (or `'none'` with `secure: true`), and `secure: true` in production/HTTPS.
- **Mixed-Content Protection**:
  - External links in `index.html` and UI assets use `https://`. [`server/services/secureUpload.service.ts`](../server/services/secureUpload.service.ts) rejects non-HTTPS external product/business URLs in production.

---

## 4. Custom Domain, DNS & Certificate Checklist

Complete these steps manually in your DNS provider and hosting dashboard (not automated in code):

1. **Choose target hostname(s)**:
   - Monolithic: `app.example.com` (or apex `example.com` + `www` redirect).
   - Split: `app.example.com` (static SPA host) and `api.example.com` (Node API host).
2. **Configure DNS records**:
   - Subdomain (`app` / `api`): Add `CNAME` pointing to your hosting provider's target hostname (or `A` / `AAAA` records to your VPS/Load Balancer static IP).
   - Apex (`example.com`): Use DNS `ALIAS` / `ANAME` / Cloudflare CNAME flattening, or `A`/`AAAA` records per your host's docs.
   - Wait for DNS propagation (check with `dig +short app.example.com` or `nslookup app.example.com`).
3. **Provision TLS / HTTPS Certificates**:
   - **Managed PaaS (Render / Railway / Vercel / Fly / Cloudflare)**: Add the custom domain in the platform dashboard; enable automatic Let's Encrypt / Edge TLS + "Always Use HTTPS".
   - **Self-managed VM / Nginx**: Point DNS first, open ports `80` and `443`, and run Certbot (`certbot --nginx -d app.example.com`) with auto-renewal enabled (`certbot renew --dry-run`).
4. **Sync URL Environment Variables**:
   - Set `APP_BASE_URL`, `CLIENT_URL`, and `CORS_ORIGINS` using `https://` custom domain origins (never `http://localhost`, never `*`), then redeploy/rebuild `VITE_API_BASE_URL` if split-hosted.

---

## 5. Required & Optional Production Environment Variables

Configure these via your hosting platform's secret manager (never commit `.env.production`):

| Category | Variables | Notes |
| --- | --- | --- |
| **Core Runtime** | `NODE_ENV=production`, `PORT` | Assigned by host (default fallback `3000`); listens on `0.0.0.0`. |
| **Proxy & HTTPS** | `TRUST_PROXY`, `FORCE_HTTPS`, `HSTS_ENABLED` | Defaults in prod: `TRUST_PROXY=1`, `FORCE_HTTPS=auto`, `HSTS_ENABLED=true`. |
| **URLs & CORS** | `APP_BASE_URL`, `CLIENT_URL`, `CORS_ORIGINS`, `CORS_ALLOW_CREDENTIALS`, `CORS_MAX_AGE_SECONDS` | Explicit `https://` origins; wildcards (`*`) rejected at boot. |
| **Frontend Build** | `VITE_API_BASE_URL` | Blank `""` for monolithic; `https://api.example.com/api` for split origin. |
| **Database** | `MONGO_URI`, `MONGO_MAX_POOL_SIZE`, `MONGO_MIN_POOL_SIZE`, `MONGO_SERVER_SELECTION_TIMEOUT_MS`, `MONGO_AUTO_INDEX` | Atlas SRV URI recommended; missing URI fails boot with no localhost fallback. |
| **Auth** | `JWT_SECRET`, `JWT_EXPIRY`, `REFRESH_TOKEN_EXPIRES_IN` | `JWT_SECRET` >= 32 random chars (placeholders rejected). |
| **Uploads** | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | All three required together if Cloudinary uploads are enabled. |
| **Payments** | `PAYMENT_GATEWAY_MODE`, `PAYMENT_GATEWAY_KEY`, `PAYMENT_GATEWAY_SECRET`, `PAYMENT_WEBHOOK_SECRET` | `"mock"` is rejected in production; use `"razorpay"` + live webhook signing. |
| **Email / SMS / WA** | `EMAIL_PROVIDER`, `EMAIL_API_KEY` / `SMTP_*`, `EMAIL_FROM`, `SMS_PROVIDER`, `WHATSAPP_PROVIDER` | Optional notifications; SMTP/Resend/Twilio/MSG91/Meta validated if enabled. |
| **Rate Limits & Backups** | `RATE_LIMIT_ENABLED`, `RATE_LIMIT_STORE`, `BACKUP_DIR`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_RETENTION_DAYS` | `RATE_LIMIT_ENABLED=false` rejected in prod; prefer `auto` or `mongo` store. |

See [`.env.example`](../.env.example) for safe placeholder templates and [`docs/BACKUP_AND_RECOVERY.md`](./BACKUP_AND_RECOVERY.md) for backup configuration.

---

## 6. Health Checks & Troubleshooting

### Health Check Endpoint
- **URL**: `GET /api/health`
- **Expected Response (`200 OK`)**:
  ```json
  {
    "status": "ok",
    "environment": "production",
    "database": "connected"
  }
  ```
- **Degraded Response (`503 Service Unavailable`)**: Returned when MongoDB is disconnected (`database: "disconnected"`).

### Common Troubleshooting
1. **Boot exits with `[Environment Error]`**: Missing required variable (`MONGO_URI`, 32+ char `JWT_SECRET`, `CLIENT_URL`/`APP_BASE_URL`/`CORS_ORIGINS`), placeholder credentials, invalid port, or `mock` payment/delivery mode in `production`. Fix host env vars cleanly.
2. **Browser shows CORS 403 (`CORS_ORIGIN_FORBIDDEN`)**: Ensure exact `https://` origin (scheme + host + optional port, no trailing slash) is present in `CORS_ORIGINS` / `CLIENT_URL`, and that no reverse proxy injects duplicate `Access-Control-Allow-Origin` headers.
3. **Infinite redirect loop behind Cloudflare / Proxy**: Verify edge SSL mode is **Full (strict)** (never Flexible), and `TRUST_PROXY` matches proxy hops so `X-Forwarded-Proto: https` reaches Express.
4. **Refresh on nested route (`/businesses/...`) returns 404**: For monolithic hosting, confirm `dist/index.html` was built (`npm run build`). For split CDN hosting, add an SPA catch-all rewrite to `/index.html`.
5. **Orders SSE chat stream stalls behind Nginx**: Ensure `proxy_buffering off;` and `proxy_read_timeout 3600s;` are configured on `/api/order-messages/stream` (see [`deploy/nginx.conf.example`](../deploy/nginx.conf.example)).
