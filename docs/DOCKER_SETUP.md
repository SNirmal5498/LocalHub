# LocalHub Docker Containerization & Compose Guide

This runbook documents the containerized architecture, prerequisites, environment setup, build/startup lifecycle, health checks, MongoDB Atlas migration path, and troubleshooting for LocalHub.

---

## 1. Prerequisites

- **Docker Engine** (`>= 24`) and **Docker Compose v2+** (`docker compose version`), provided by:
  - **Windows / macOS:** Docker Desktop (with WSL 2 backend on Windows).
  - **Linux:** Docker Engine + `docker-compose-plugin`.
- **External MongoDB Instance:** LocalHub intentionally runs **without** a MongoDB container. Provide either:
  - **Production / Staging:** A managed **MongoDB Atlas** cluster (`mongodb+srv://...`), or
  - **Local Verification:** An external MongoDB instance installed on the host machine (or remote VM).

---

## 2. Container Architecture

LocalHub uses a multi-stage [`Dockerfile`](../Dockerfile) and [`docker-compose.yml`](../docker-compose.yml):

| Service / Stage | Base Image | Responsibility | Network Exposure |
| --- | --- | --- | --- |
| **`frontend`** (`target: frontend`) | `nginx:1.30-alpine-slim` | Serves compiled React + TypeScript + Vite static SPA (`dist/`), SPA route fallback (`try_files`), SSE stream proxy, and reverse proxy for `/api/*` to `http://backend:3000`. | Exposes host port `${FRONTEND_PORT:-8080}:80` |
| **`backend`** (`target: backend`) | `node:22-alpine` | Runs compiled Express + TypeScript production server (`node dist-server/server.js`) as unprivileged `node` user (`npm ci --omit=dev`; removes build-time `npm`/`corepack`/`yarn` CLIs). | **Internal only** (`expose: ["3000"]` on `localhub_internal` bridge network) |
| **`runner`** *(default standalone target)* | `node:22-alpine` | Monolithic single-container image serving both `dist/` and `dist-server/` for single-service PaaS hosts (`docker build .`). | `EXPOSE 3000` |

### Key Design Properties
- **No MongoDB Container / Volume:** All database persistence stays external via `MONGO_URI`.
- **Minimal Production Context:** [`.dockerignore`](../.dockerignore) excludes `.env`, `.env.*` (except `.env.example`), `.git`, `.githooks`, `.github`, keys/certificates, `node_modules`, `backups`, `logs`, `tests`, `server/tests`, `docs`, and test artifacts.
- **Persistent Volumes Only Where Needed:** `localhub_logs` (`/app/logs`) and `localhub_backups` (`/app/backups`) retain optional rotating application logs (`LOG_TO_FILE=true`) and encrypted `.lhbak.enc` logical backup archives across container rebuilds.
- **Graceful Shutdown & Restart Policy:** Both services use `restart: unless-stopped`, and `backend` runs with `init: true` and Node.js directly at PID 1 so `SIGTERM` triggers HTTP draining and `disconnectMongo()`.

---

## 3. Environment Configuration (Secrets Kept Outside Images)

Secrets are **never** baked into Docker images or committed to Git. Configure runtime variables outside source control via `.env` (for production/staging) or an optional untracked `.env.docker` override file (for host-local Docker overrides while leaving `.env` untouched for host `npm run dev`).

### Option A: Production / MongoDB Atlas (`.env`)
Copy [`.env.example`](../.env.example) to `.env` and populate production secrets:
- `MONGO_URI` — MongoDB Atlas SRV connection string (`mongodb+srv://<username>:<password>@<cluster>.example.invalid/localhub?retryWrites=true&w=majority`)
- `JWT_SECRET` — high-entropy random secret (`>= 32` characters, never a placeholder)
- `APP_BASE_URL`, `CLIENT_URL`, `CORS_ORIGINS` — explicit `https://` custom domain origins (wildcards rejected in production)
- `TRUST_PROXY=1` (or match your edge TLS proxy hop count)
- Optional integrations (`PAYMENT_*`, `CLOUDINARY_*`, `EMAIL_*`, `SENTRY_DSN`, `ALERT_WEBHOOK_URL`, `BACKUP_ENCRYPTION_KEY`)

### Option B: Local Docker Against Host MongoDB (`.env.docker`)
Because `127.0.0.1` inside a container points to the container itself rather than the host OS, set `MONGO_URI` in `.env.docker` (excluded from Git and Docker images) to use Docker's host gateway:
- `MONGO_URI=mongodb://host.docker.internal:27017/localhub`
- `CLIENT_URL=http://localhost:8080`
- `APP_BASE_URL=http://localhost:8080`
- `CORS_ORIGINS=http://localhost:8080,http://127.0.0.1:8080`
- `JWT_SECRET=<32-plus-char-local-secret>`

> Ensure `CORS_ORIGINS`, `CLIENT_URL`, and `APP_BASE_URL` include the exact browser origin (`http://localhost:8080` locally, or `https://your-domain` in production behind a TLS proxy).

---

## 4. Build, Startup, Inspection & Shutdown Commands

You can run standard Docker Compose commands directly or use the convenience scripts in [`package.json`](../package.json):

```bash
# Validate Compose file syntax quietly without printing loaded env_file values to stdout
docker compose config --quiet

# Build production multi-stage images (frontend Nginx + backend Node)
npm run docker:build
# or: docker compose build

# Build and start containers in detached mode
npm run docker:up
# or: docker compose up -d --build

# Inspect container status and health checks (`healthy`)
npm run docker:ps
# or: docker compose ps

# Stream container logs (do not log secrets; LocalHub redacts URIs and credentials automatically)
npm run docker:logs
# or: docker compose logs -f

# Verify application & database connectivity through the Nginx edge port (8080 by default)
curl http://localhost:8080/api/health
curl http://localhost:8080/api/health/ready

# Gracefully stop and remove containers/network (preserves localhub_logs & localhub_backups volumes)
npm run docker:down
# or: docker compose down
```

*(If running on Windows where Docker Desktop was installed per-user outside the active shell `PATH`, invoke `C:\Users\<user>\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe` or add that `bin` directory to `PATH`.)*

---

## 5. Switching to MongoDB Atlas (Zero Code Changes)

To move a containerized LocalHub deployment from host-local or staging MongoDB to **MongoDB Atlas**:

1. Ensure the Atlas cluster network access list permits egress IPs of your Docker host/cloud platform and uses a least-privilege database user.
2. Replace `MONGO_URI` in `.env` (or your cloud platform's secret manager) with your Atlas SRV URI (`mongodb+srv://...`). Remove any local override in `.env.docker`.
3. Recreate only the backend container so the new environment variable takes effect:
   ```bash
   docker compose up -d --force-recreate backend
   ```
4. Confirm `/api/health` returns `200 OK` with `"database": "connected"`.

No edits to [`server.ts`](../server.ts), [`server/db/mongo.ts`](../server/db/mongo.ts), [`Dockerfile`](../Dockerfile), or [`docker-compose.yml`](../docker-compose.yml) are required.

---

## 6. Troubleshooting

- **`backend` unhealthy or exits with `[Environment Error] MONGO_URI is required.`:** Confirm `.env` or `.env.docker` exists in the project root with a valid `MONGO_URI`.
- **`ECONNREFUSED 127.0.0.1:27017` inside `backend`:** Change `127.0.0.1` to `host.docker.internal` in `MONGO_URI` when targeting host-local MongoDB on Windows/macOS, or enable Docker host-gateway access (`bindIp: 127.0.0.1,172.17.0.1` on Linux hosts).
- **`[Environment Error] JWT_SECRET must be at least 32 characters in production mode`:** Production containers always enforce `>= 32` character random secrets. Update `JWT_SECRET` in `.env`/`.env.docker`.
- **Browser receives HTTP `403 CORS_ORIGIN_FORBIDDEN`:** Add your exact browser origin (for example `http://localhost:8080` or `https://app.example.com`) to `CORS_ORIGINS` / `CLIENT_URL` and recreate `backend`.
- **Frontend SPA loads stale API URL:** `VITE_API_BASE_URL` is evaluated at image build time; leave it empty (`""`) for standard Nginx same-origin `/api` proxying, or rebuild with `docker compose build --no-cache frontend` after changing build args.
