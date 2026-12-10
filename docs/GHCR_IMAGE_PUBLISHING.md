# LocalHub GHCR Docker Image Publishing Guide

This runbook documents automated publishing of LocalHub's `frontend` and `backend` container images to **GitHub Container Registry (`ghcr.io`)**, image naming/tagging conventions, least-privilege permissions, pulling/running published images with Docker Compose, and troubleshooting.

---

## 1. Workflow Architecture & Triggers

Publishing is integrated as the final conditional `publish` job in the unified [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (`LocalHub CI/CD`) workflow:

```text
  push (main | develop | v*), pull_request (main | develop), or workflow_dispatch
                 │
                 ├─ secrets + quality ─▶ test ─▶ build ─┬─▶ sonarqube
                 │                                      └─▶ trivy
                 ▼
    publish (needs: [secrets, quality, test, build, sonarqube, trivy])
      ├─ Runs ONLY on main pushes, v* tags, or manual dispatch (never PRs / Dependabot)
      ├─ Login to ghcr.io with GITHUB_TOKEN (`packages: write`)
      ├─ Generate OCI tags & labels (docker/metadata-action)
      ├─ Build & push frontend/backend targets (Buildx + GHA cache)
      └─ Verify manifest in GHCR (docker buildx imagetools inspect)
```

### Publishing Rules
- **`push` to `main`:** Publishes updated `:latest` and `:sha-<short>` images after all CI, SonarQube, and Trivy checks pass.
- **`push` of version tags (`v*`, e.g., `v1.0.0`):** Publishes immutable release images tagged with `:1.0.0`, `:1.0`, `:1`, `:v1.0.0`, and `:sha-<short>`.
- **`workflow_dispatch`:** Allows manual publishing on demand from the GitHub Actions UI.
- **Pull Requests & `develop`:** Quality, test, build, SonarQube, and Trivy checks execute normally on PRs (including Dependabot PRs) and `develop`, while `publish` is skipped cleanly.

> **No Automatic Deployment:** Publishing stops at pushing verified images to GHCR. Production deployment remains a manual or separate controlled step.

---

## 2. Dynamic Image Naming & Tagging

[`ci.yml`](../.github/workflows/ci.yml) avoids hardcoded usernames by lowercasing `${GITHUB_REPOSITORY}` dynamically at runtime (`${GITHUB_REPOSITORY,,}`), because OCI/Docker references require strictly lowercase repository names even when a GitHub username or repository contains uppercase letters:

- **Frontend (`target: frontend`):** `ghcr.io/<owner>/<repository>-frontend`
- **Backend (`target: backend`):** `ghcr.io/<owner>/<repository>-backend`

*(For example, repository `SNirmal5498/LocalHub` publishes to `ghcr.io/snirmal5498/localhub-frontend` and `ghcr.io/snirmal5498/localhub-backend`.)*

### Tags Generated (`docker/metadata-action`)

| Event / Source | Generated Tags |
| --- | --- |
| Push to `main` | `latest`, `sha-<7-char-commit>` |
| Tag `v1.2.3` | `1.2.3`, `1.2`, `1`, `v1.2.3`, `sha-<7-char-commit>` |
| Manual `workflow_dispatch` | `sha-<7-char-commit>` (plus `latest` when dispatched from `main`) |

- **Secrets Safety:** Images contain only compiled runtime artifacts (`dist/` for `frontend`, `dist-server/` + production `node_modules` for `backend`). `.env` files, MongoDB URIs, JWT secrets, keys, Git history, logs, and tests are excluded via [`.dockerignore`](../.dockerignore).

---

## 3. GitHub Permissions & Authentication

- **Least-Privilege Workflow Permissions:**
  - Top-level workflow `permissions:` and upstream CI jobs restrict `GITHUB_TOKEN` to `contents: read` (plus `actions: read` on `sonarqube` and `security-events: write` on `trivy`).
  - Only the `publish` job grants `packages: write` alongside `contents: read`.
  - Authentication uses GitHub's ephemeral `${{ secrets.GITHUB_TOKEN }}` via `docker/login-action@v3` — no Personal Access Token (PAT) or external cloud secret is stored in YAML.
- **Repository Setting Check:** Under **Settings → Actions → General → Workflow permissions**, either *"Read and write permissions"* or *"Read repository contents and packages permissions"* (with workflow job-level `packages: write` enabled) permits `GITHUB_TOKEN` to push packages.

---

## 4. Finding Packages, Access & Visibility in GHCR

1. Open your GitHub profile or organization page → **Packages** tab (or click the package links in the right-hand **Packages** sidebar of the repository page).
2. Both packages appear separately:
   - `<repository>-frontend`
   - `<repository>-backend`
3. **Private by Default:** New GHCR container packages default to **Private** visibility and remain private unless you explicitly change them.
4. **Link Repository & Configure Access:**
   - Inside each package page → **Package settings**:
     - Under **Manage Actions access**, verify this repository has **Write** role so future `ci.yml` publish runs can push new tags cleanly.
     - Keep visibility **Private** for internal/commercial deployments (recommended), or change visibility only intentionally under *Danger Zone → Change visibility*.

---

## 5. Pulling Images & Running with Docker Compose

### Authenticate (Required for Private GHCR Packages)
On your target server or workstation, create a GitHub Classic PAT or fine-grained token with `read:packages` scope and sign in without hardcoding tokens in files:

```bash
echo "$GHCR_READ_TOKEN" | docker login ghcr.io -u <github-username> --password-stdin
```

### Pull Images & Inspect Manifests
```bash
docker pull ghcr.io/<owner>/<repository>-frontend:latest
docker pull ghcr.io/<owner>/<repository>-backend:latest

# Verify multi-arch/OCI manifest metadata and digest
docker buildx imagetools inspect ghcr.io/<owner>/<repository>-frontend:latest
docker buildx imagetools inspect ghcr.io/<owner>/<repository>-backend:latest
```

### Run Published Images with Docker Compose
On a deployment server (no source checkout or local build required), pair your runtime `.env` (pointing `MONGO_URI` to MongoDB Atlas or your managed MongoDB host) with a production Compose file such as `docker-compose.ghcr.yml`:

```yaml
services:
  backend:
    image: ghcr.io/<owner>/<repository>-backend:latest
    init: true
    restart: unless-stopped
    env_file:
      - .env
    environment:
      NODE_ENV: production
      PORT: 3000
      LOG_DIR: /app/logs
      BACKUP_DIR: /app/backups
    expose:
      - "3000"
    volumes:
      - localhub_logs:/app/logs
      - localhub_backups:/app/backups
    networks:
      - localhub_internal
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s

  frontend:
    image: ghcr.io/<owner>/<repository>-frontend:latest
    restart: unless-stopped
    depends_on:
      backend:
        condition: service_healthy
    ports:
      - "${FRONTEND_PORT:-8080}:80"
    networks:
      - localhub_internal

networks:
  localhub_internal:
    driver: bridge

volumes:
  localhub_logs:
  localhub_backups:
```

Deploy or update cleanly on the server:
```bash
docker compose -f docker-compose.ghcr.yml pull
docker compose -f docker-compose.ghcr.yml up -d
```

---

## 6. Troubleshooting Authentication & Permissions

- **`denied: permission_denied: write_package` or `installation not allowed to Create organization package`:**
  - Verify `publish` retains `permissions: packages: write` in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).
  - If packages already exist under your user/org from another repo, open *Package settings → Manage Actions access* and add this repository with **Write** permission.
  - On organizations, ensure Actions has permission to create/write packages under *Organization Settings → Packages*.
- **`invalid reference format: repository name must be lowercase`:**
  - Ensure `IMAGE_NAME` is computed via `${GITHUB_REPOSITORY,,}` (already handled automatically in `docker-publish.yml` and in lowercase `ghcr.io/<owner>/<repo>-*` pull commands).
- **`denied: denied` / `unauthorized` when running `docker pull` locally:**
  - Private GHCR images require `docker login ghcr.io` with a token holding `read:packages`. Expired credentials in `~/.docker/config.json` can be refreshed via `docker logout ghcr.io` followed by `docker login ghcr.io`.
- **`publish` job skipped (`skipped` in Actions graph):**
  - Confirm the run is a non-PR push to `main` or a `v*` tag (not a Pull Request, `develop` push, or Dependabot PR) and that all upstream `secrets`, `quality`, `test`, `build`, `sonarqube`, and `trivy` jobs passed first.
