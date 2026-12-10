# LocalHub GitHub Actions CI Pipeline Guide

This document explains LocalHub's Continuous Integration (CI) setup using GitHub Actions, how jobs and dependencies are structured, required repository settings, and how to inspect or troubleshoot workflow runs.

---

## 1. Workflow Architecture

LocalHub splits automation across two complementary, least-privilege workflows under `.github/workflows/`:

1. **[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (`LocalHub CI`)**
   - Runs code quality checks, repository secret pattern scanning, ESLint, TypeScript type checking, Vitest unit/integration tests with coverage, production Vite + TypeScript builds, Docker Compose validation (`docker compose config --quiet`), and multi-stage Docker image build verification (`backend` & `frontend` targets).
   - **Security Boundaries:** Runs with `permissions: contents: read`, uses zero production credentials/secrets, never prints `.env` values, and performs **no** container registry pushes or automated deployments (GHCR publishing is reserved for Task 16).
2. **[`.github/workflows/secret-scan.yml`](../.github/workflows/secret-scan.yml) (`Secret Scanning`)**
   - Existing dedicated Gitleaks (`fetch-depth: 0`) + `npm run security:secrets` workflow that scans full commit history and workspace files on pushes, pull requests, and manual dispatches.

---

## 2. Triggers & Concurrency

[`ci.yml`](../.github/workflows/ci.yml) executes on:
- **`push`** to `main` and `develop`
- **`pull_request`** targeting `main` and `develop`
- **`workflow_dispatch`** for manual on-demand checks from the GitHub Actions UI

**Concurrency Control:**
```yaml
concurrency:
  group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true
```
Outdated workflow runs on the same branch or pull request are canceled automatically whenever new commits are pushed, conserving runner minutes and speeding up feedback.

---

## 3. Jobs & Execution Order

```text
  quality (Code Quality, Secrets & Typechecks)
     │
     ▼
  test (Vitest Unit & Integration Tests w/ MongoDB 8.0 service)
     │
     ▼
  build (Production Build, Artifacts & Docker Image Verification)
```

| Job ID | Needs | Environment | Steps Executed | Artifacts Uploaded |
| --- | --- | --- | --- | --- |
| **`quality`** | — | `ubuntu-latest`, Node.js `22` (npm cache) | `npm ci`, `npm run security:secrets`, `npm run lint`, `npm run typecheck:frontend`, `npm run typecheck:backend` | — |
| **`test`** | `quality` | `ubuntu-latest`, Node.js `22`, ephemeral `mongo:8.0` service on `27017` | `npm ci`, `npm run test:coverage` (isolated test DB `localhub_test_vitest_*` + mocked external gateways/email) | `vitest-coverage-report` (`coverage/`, 7-day retention) |
| **`build`** | `quality`, `test` | `ubuntu-latest`, Node.js `22`, Docker Buildx | `npm ci`, `npm run build` (`dist/` + `dist-server/`), `docker compose config --quiet`, `docker compose build backend frontend` | `production-build-dist` (`dist/` + `dist-server/`, 7-day retention) |

- **No Production Secrets Required:** `tests/setup/backendSetup.ts` and `tests/backend/helpers/testHarness.ts` configure synthetic test secrets and `mock` payment/delivery/email modes strictly when `NODE_ENV=test`.
- **Quiet Docker Validation:** `docker compose config --quiet` validates Compose YAML syntax without echoing loaded environment variables to workflow logs.

---

## 4. Required GitHub Repository Settings

No repository secrets are needed for `LocalHub CI` (`GITHUB_TOKEN` is provided automatically with `contents: read` permissions). To enforce quality gates before merges:

1. **Enable GitHub Actions:** Repository *Settings → Actions → General* → Allow actions (`All actions and reusable workflows` or allowlist `actions/checkout`, `actions/setup-node`, `actions/upload-artifact`, `docker/setup-buildx-action`, and `gitleaks/gitleaks-action`).
2. **Protect `main` and `develop` Branches:** Repository *Settings → Branches → Branch protection rules* (or *Rulesets*):
   - Enable **Require a pull request before merging**.
   - Enable **Require status checks to pass before merging** and mark these checks required:
     - `Code Quality, Secrets & Typechecks`
     - `Vitest Unit & Integration Tests`
     - `Production Build & Docker Verification`
     - `Detect Hardcoded Secrets & Leaked Credentials` (from `secret-scan.yml`)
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
