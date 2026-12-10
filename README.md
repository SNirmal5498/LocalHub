# LocalHub — Local Business Digital Platform

A production-style **MERN Stack digital platform** enabling small and local businesses (bakeries, repair workshops, boutiques, salons, pharmacies, grocery shops, and artisans) to establish their digital storefront, list products and services, manage incoming orders, collect verified customer reviews, and analyze business performance without needing to build or maintain a separate website.

---

## 🌟 Key Features

### 🏬 For Local Businesses & Merchants
- **Ready-Made Digital Storefront**: Branded store URL (`/business/:slug`), photo gallery, business bio, contact information, and weekly operating hours schedule.
- **Product & Inventory Catalog**: Full catalog management with retail prices, discount offers, stock quantity tracking, SKUs, and in-stock toggles.
- **Services & Procedures Menu**: Service booking with durations, estimates, and customer inquiry triggers (e.g. OLED screen repair, diagnostics, tailoring).
- **Promotional Coupons & Offers**: Percentage (%) or fixed (₹) discount codes (e.g. `SWEET20`, `FIXIT10`, `FASHION15`), minimum order thresholds, and active date ranges.
- **Real-Time Order Dashboard**: Visual lifecycle transitions: `Pending` ➔ `Accepted` ➔ `Preparing` ➔ `Ready` ➔ `Completed` / `Cancelled`.
- **Customer Feedback & Direct Owner Responses**: Collect 1–5 star reviews and respond publicly to build community trust.
- **Business Performance Analytics**: Visual Recharts dashboards tracking daily gross revenue trends, order volume, popular products, and customer counts.
- **Customer Inquiry Inbox**: Direct messaging channel for pre-orders, scheduling, and custom requests.

### 🛍️ For Customers & Local Patrons
- **Neighbourhood Store Discovery**: Search by business name, product keywords, service procedures, or category.
- **Interactive OpenStreetMap with Leaflet**: Interactive map pins for local discov
ery with 1-click driving directions.
- **Smart Filters & Sorting**: Filter by category, open now, minimum rating (4.0+, 4.5+), and sort by rating or name.
- **Shopping Bag & Coupon Discounts**: Add products to cart, apply merchant coupon codes with instant backend verification, and choose between In-Store Pickup or Doorstep Local Delivery.
- **Live Order Tracking**: Visual progress bar tracking order status from pending to preparation and ready for pickup.
- **Verified Customer Reviews**: Rate and review businesses with verified purchase tags.
- **Saved Stores**: Bookmark favorite neighbourhood shops for quick re-ordering.

### 🛡️ For SuperAdmin
- **Platform Telemetry**: Global platform GMV, total stores, order volume, and category distribution charts.
- **Merchant Management**: Supervise stores, approve registrations, or suspend non-compliant businesses.
- **User Directory**: View all registered accounts across Customer, Owner, and Admin roles.
- **Review Moderation Queue**: Supervise and remove inappropriate reviews.
- **Category Taxonomy**: Define and update platform business categories.

---

## 🛠️ Technology Stack

- **Frontend**: React 19, TypeScript, React Router 7, Vite, Tailwind CSS, Recharts, Lucide Icons, Leaflet (OpenStreetMap)
- **Backend**: Node.js, Express.js REST APIs, TypeScript (tsx)
- **Security & Auth**: JWT (JSON Web Tokens), bcryptjs password hashing, role-based authorization middleware
- **Data Persistence**: Persistent ACID document database engine with disk storage, Mongoose/MongoDB Atlas compatible

---

## 🚀 Environment Separation & Production Deployment

LocalHub separates configuration across **Development** (`NODE_ENV=development`), **Testing** (`NODE_ENV=test`), and **Production** (`NODE_ENV=production`) via [`server/config/env.ts`](server/config/env.ts).

1. **Setup template**: Copy `.env.example` to `.env` for local development (never commit `.env*` or private key files; `.gitignore` enforces exclusion).
2. **Environment file precedence**:
   - **Development**: loads host env → `.env.development.local` → `.env.local` → `.env.development` → `.env`.
   - **Testing**: loads host env → `.env.test` → `.env` (excludes local dev/prod overrides and disables local DB fallback).
   - **Production**: loads host env / secrets manager → `.env.production` → `.env` fallback only (strictly ignores `.env.local` / `.env.development*`).
3. **Production readiness requirements**:
   - `NODE_ENV=production`, `MONGO_URI` (without localhost fallback on failure), high-entropy `JWT_SECRET` (minimum 32 chars, no placeholder values), `CLIENT_URL` / `APP_BASE_URL` for strict CORS allowlisting & trusted email URLs, and `TRUST_PROXY=1` when deployed behind TLS reverse proxies.
   - `PAYMENT_GATEWAY_MODE=mock` and `DELIVERY_PROVIDER_MODE=mock` are blocked at startup in production.
   - Only `VITE_*` public variables (such as optional `VITE_API_BASE_URL`) are bundled into frontend assets; secrets stay strictly server-side.
4. **CORS & Reverse Proxy Guidelines**:
   - Configure `CORS_ORIGINS` (e.g. `https://app.example.com,https://admin.example.com`), `CLIENT_URL`, and `APP_BASE_URL` for production browser origins. Wildcards (`*`) are blocked cleanly by startup validation.
   - Express manages all `Access-Control-Allow-*` and `Access-Control-Expose-Headers` (`Content-Disposition`, `X-Document-Number`, `X-Correlation-Id`) via [`server/middleware/cors.ts`](server/middleware/cors.ts). When deploying behind Nginx, Cloudflare, or Render, forward `Origin`, `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto`, and **do not** configure duplicate `Access-Control-Allow-*` headers at the proxy layer.
5. **Build & launch (Deployment & HTTPS)**:
   ```bash
   npm run security:secrets
   npm run lint
   npm run typecheck
   npm run build
   NODE_ENV=production npm run start:prod
   ```
   (On Windows PowerShell: `$env:NODE_ENV="production"; npm run start:prod`.)
   - Configure `FORCE_HTTPS="auto"` (or `"true"`), `HSTS_ENABLED="true"`, and `TRUST_PROXY="1"` for reverse-proxy TLS termination. See [`docs/DEPLOYMENT_AND_HTTPS.md`](docs/DEPLOYMENT_AND_HTTPS.md), [`Dockerfile`](Dockerfile), and [`deploy/nginx.conf.example`](deploy/nginx.conf.example).
6. **Monitoring, Structured Logging & Alerting**:
   - Structured JSON logging (`INFO`/`WARN`/`ERROR`/`DEBUG`) with correlation IDs, credential/JWT redaction, liveness/readiness probes (`/api/health`, `/api/health/live`, `/api/health/ready`), protected Prometheus metrics (`/api/metrics`), optional Sentry/webhook alerts, and React `ErrorBoundary` capture are documented in [`docs/MONITORING_AND_LOGGING.md`](docs/MONITORING_AND_LOGGING.md).
7. **Database Backups & Disaster Recovery**:
   - Production deployments should enable **MongoDB Atlas Automated Cloud Backups & Point-in-Time Recovery (PITR)** on `M10+` clusters (`MONGO_URI`), or schedule LocalHub's encrypted logical backup CLI (`npm run backup:create` / `npm run backup:verify` / `npm run backup:restore`) using AES-256-GCM + BSON EJSON (`BACKUP_ENCRYPTION_KEY`) synced off-site.
   - See the complete runbook, RPO/RTO targets, encryption safeguards, and restore playbooks in [`docs/BACKUP_AND_RECOVERY.md`](docs/BACKUP_AND_RECOVERY.md).


