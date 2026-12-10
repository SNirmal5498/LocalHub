# Multi-stage production Dockerfile for LocalHub (React + Vite SPA + Node/Express API)
# Targets:
#   - `backend`  : Node.js + Express API service (used by docker-compose.yml backend service)
#   - `frontend` : Nginx serving compiled Vite SPA + proxying `/api/*` to `backend:3000`
#   - `runner`   : Default monolithic single-container image (`dist/` + `dist-server/`)

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.app.json tsconfig.server.json vite.config.ts index.html ./
COPY src ./src
COPY server.ts ./
COPY server ./server

# Optional split-origin frontend build configuration (empty defaults to same-origin "/api")
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm run build

FROM node:22-alpine AS backend
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN apk upgrade --no-cache \
  && npm ci --omit=dev \
  && npm cache clean --force \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
            /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
            /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn* /root/.npm

COPY --chown=node:node --from=builder /app/dist-server ./dist-server

# Create writable runtime directories for optional file logging and encrypted backup archives
RUN mkdir -p /app/logs /app/backups && chown node:node /app /app/logs /app/backups

# Run under the unprivileged Node user
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/server.js"]

FROM nginx:1.30-alpine-slim AS frontend
RUN apk upgrade --no-cache
COPY deploy/nginx.docker.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:80/healthz >/dev/null 2>&1 || exit 1

FROM backend AS runner
COPY --chown=node:node --from=builder /app/dist ./dist
