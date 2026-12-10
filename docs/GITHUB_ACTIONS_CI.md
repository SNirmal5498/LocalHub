# LocalHub GitHub Actions CI Pipeline Guide

This document explains LocalHub's Continuous Integration (CI) setup using GitHub Actions, how jobs and dependencies are structured, required repository settings, and how to inspect or troubleshoot workflow runs.

---

## 1. Workflow Architecture

LocalHub uses a single unified GitHub Actions workflow alongside Dependabot under `.github/`:

- **[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (`LocalHub CI/CD`)**
  - Runs 7 integrated stages: `secrets` (Gitleaks + `npm run security:secrets`), `quality` (ESLint + TypeScript typechecks), `test` (Vitest + V8 `lcov` coverage), `build` (Vite/TS production build + Docker Compose validation + container build), `sonarqube` (SonarQube Cloud analysis), `trivy` (filesystem, dependency & container image SARIF scans), and conditional `publish` (GHCR multi-stage image push on approved `main` / `v*` tag / manual dispatch runs).
  - **Security Boundaries:** Runs with workflow-level `permissions: contents: read`; elevates `security-events: write` only on `trivy`, `actions: read` only on `sonarqube`, and `packages: write` only on `publish`. Performs **no** automatic deployments.
- **[`.github/dependabot.yml`](../.github/dependabot.yml):** Weekly grouped `npm` and `github-actions` PRs (no auto-merge, major upgrades ignored).

---

## 2. Triggers & Concurrency

[`ci.yml`](../.github/workflows/ci.yml) executes on:
- **`push`** to `main`, `develop`, and version tags (`v*`)
- **`pull_request`** targeting `main` and `develop` (including Dependabot PRs)
- **`workflow_dispatch`** for manual on-demand checks from the GitHub Actions UI

**Concurrency Control:**
```yaml
concurrency:
  group: ci-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' || github.ref == 'refs/heads/develop' }}
```
Outdated PR and `develop` runs are canceled automatically, while active `main` or `v*` release publishing runs are never interrupted mid-push.

---

## 3. Jobs & Execution Order

```text
  secrets (Gitleaks + security:secrets)   quality (ESLint + frontend/backend tsc)
               \                                       /
                ▼                                     ▼
                test (Vitest + LCOV + MongoDB 8.0 service)
                                  │
                                  ▼
                build (dist/, dist-server/, Compose & Docker check)
                      /                         \
                     ▼                           ▼
         sonarqube (SonarCloud)      trivy (FS + Backend/Frontend Images + SARIF)
                      \                         /
                       ▼                       ▼
              publish (GHCR only on main, v* tags, or dispatch)
```

| Job ID | Needs | Permissions | Steps Executed | Artifacts Uploaded |
| --- | --- | --- | --- | --- |
| **`secrets`** | — | `contents: read` | Full-depth checkout, Gitleaks scan, `npm ci`, `npm run security:secrets` | — |
| **`quality`** | — | `contents: read` | `npm ci`, `npm run lint`, `npm run typecheck:frontend`, `npm run typecheck:backend` | — |
| **`test`** | `secrets`, `quality` | `contents: read` | `npm ci`, `npm run test:coverage` (ephemeral `mongo:8.0` service on `27017`) | `vitest-coverage-report` (`coverage/`, 7-day retention) |
| **`build`** | `secrets`, `quality`, `test` | `contents: read` | `npm ci`, `npm run build`, `docker compose config --quiet`, `docker compose build backend frontend`, exports image tar | `production-build-dist` (`dist/` + `dist-server/`, 7d) & `localhub-docker-images` (1d) |
| **`sonarqube`** | `test`, `build` | `contents: read`, `actions: read` | Downloads `vitest-coverage-report`, runs SonarQube Cloud scan if `SONAR_TOKEN` exists | — |
| **`trivy`** | `secrets`, `quality`, `build` | `contents: read`, `security-events: write` | `npm audit --omit=dev --audit-level=high`, loads `build` images, runs pinned `ghcr.io/aquasecurity/trivy:0.70.0` container FS & image scans, uploads SARIF | `trivy-sarif-reports` (`trivy-*.sarif`, 7-day retention) |
| **`publish`** | `secrets`, `quality`, `test`, `build`, `sonarqube`, `trivy` | `contents: read`, `packages: write` | Builds & pushes `frontend`/`backend` images to GHCR (`main`, `v*`, `workflow_dispatch`; never PRs/Dependabot) | — |

- **No Production Secrets Required:** `tests/setup/backendSetup.ts` and `tests/backend/helpers/testHarness.ts` configure synthetic test secrets and `mock` payment/delivery/email modes strictly when `NODE_ENV=test`.
- **Quiet Docker Validation:** `docker compose config --quiet` validates Compose YAML syntax without echoing loaded environment variables to workflow logs.

---

## 4. Required GitHub Repository Settings

No repository secrets are needed for `LocalHub CI` (`GITHUB_TOKEN` is provided automatically with `contents: read` permissions). To enforce quality gates before merges:

1. **Enable GitHub Actions:** Repository *Settings → Actions → General* → Allow actions (`All actions and reusable workflows` or allowlist `actions/checkout`, `actions/setup-node`, `actions/upload-artifact`, `docker/setup-buildx-action`, and `gitleaks/gitleaks-action`).
2. **Protect `main` and `develop` Branches:** Repository *Settings → Branches → Branch protection rules* (or *Rulesets*):
   - Enable **Require a pull request before merging**.
   - Enable **Require status checks to pass before merging** and mark the unified [`ci.yml`](../.github/workflows/ci.yml) checks required:
     - `Secret Scanning`
     - `Code Quality, Lint & Typechecks`
     - `Vitest Unit & Integration Tests`
     - `Production Build & Docker Validation`
     - `Trivy Filesystem & Container Scans`
3. **Security Alerts:** Keep **GitHub Secret Scanning** and **Push Protection** enabled under *Settings → Code security and analysis*.

---

## 5. Viewing Workflow Runs & Inspecting Failures

1. Open your repository on GitHub and click the **Actions** tab (or click **Details** beside any check in a Pull Request).
2. Select the **LocalHub CI** workflow run.
3. Click the failed job (`quality`, `test`, or `build`) in the dependency graph to expand the failing step's log output.
4. For `test` or `build` runs, download `vitest-coverage-report` or `production-build-dist` from the **Artifacts** section at the bottom of the run summary page.

---

## 6. Troubleshooting Common Failures

- **Secret Scan Failed (`npm run security:secrets`):**
  - Cause: A tracked or workspace file matched a credential pattern (`MONGO_URI`, `JWT_SECRET`, API key, private key, or untracked `.env.*` pattern).
  - Fix: Move real credentials to `.env` (gitignored), use `.env.example` or explicitly synthetic test placeholders, and re-run `npm run security:secrets` locally.
- **ESLint or TypeScript Check Failed (`lint`, `typecheck:frontend`, `typecheck:backend`):**
  - Fix: Reproduce locally with `npm run lint`, `npm run typecheck:frontend`, and `npm run typecheck:backend` before pushing.
- **Vitest Backend Failure on `127.0.0.1:27017`:**
  - In CI: Confirm the `mongodb` service container healthcheck succeeded in the `Initialize containers` step logs of the `test` job.
  - Locally: Ensure your local MongoDB instance is running on `127.0.0.1:27017`; Vitest uses isolated `localhub_test_vitest_*` databases and mocks email/payment providers.
- **Docker Compose Validation or Image Build Failed:**
  - Run `docker compose config --quiet` and `docker compose build backend frontend` locally to inspect syntax, `.dockerignore` exclusions, or multi-stage `Dockerfile` errors before pushing.
