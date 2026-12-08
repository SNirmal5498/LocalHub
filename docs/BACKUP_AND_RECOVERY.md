# LocalHub – Database Backups & Disaster Recovery Runbook

## 1. Current Infrastructure Reality & Scope

- **Application Database Engine:** MongoDB accessed via Mongoose (`server/db/mongo.ts`).
- **Observed Development Workspace Environment:** Standalone MongoDB `8.2.5` (`isReplicaSet: false`, 43 collections, `mongodb://127.0.0.1:27017/localhub`). Because a standalone server has no oplog and MongoDB Database Tools (`mongodump` / `mongorestore`) are not installed on the local PATH, continuous PITR cannot run against standalone local MongoDB without enabling a replica set.
- **Target Production Environment:** MongoDB Atlas (`mongodb+srv://...`, TLS encrypted in transit) configured via `MONGO_URI`.
- **Backup Dual-Layer Architecture:**
  1. **Production Primary (Cloud-Managed):** MongoDB Atlas Automated Cloud Backups + Point-in-Time Recovery (configured manually in Atlas Control Plane).
  2. **Portable Encrypted Logical Backups (Codebase-Integrated & Verified):** Node.js AES-256-GCM + gzip + BSON Extended JSON (`EJSON`) backup, integrity-verification, retention pruning, and isolated restore CLI scripts (`server/services/backupRecovery.service.ts`).

---

## 2. Backup Methods & Configuration

### A. Production Primary: MongoDB Atlas Cloud Backups & PITR
For production deployments on **MongoDB Atlas (`M10+` Dedicated Tier)**:
1. Enable **Cloud Backup** in MongoDB Atlas Console → *Cluster → Backup*.
2. Enable **Continuous Cloud Backup (Point-in-Time Restore / PITR)** so oplog changes are captured continuously alongside scheduled snapshots.
3. Recommended Atlas Snapshot Schedule & Retention:
   - **Hourly Snapshots:** Every 6 hours, retained for 48 hours.
   - **Daily Snapshots:** Daily, retained for 30 days.
   - **Weekly Snapshots:** Weekly, retained for 12 weeks.
   - **PITR Oplog Window:** Last 24–72 hours (per plan entitlement).
4. **Tier Limitation Warning:** Atlas `M0` Free Tier clusters do **not** support Atlas Cloud Backups or PITR. Atlas Flex / Shared tiers offer limited snapshot schedules without continuous PITR. Where Atlas Cloud Backups are unavailable, run the Portable Encrypted Logical Backup workflow on a scheduled worker/cron and ship `.lhbak.enc` archives to off-site encrypted object storage.

> **Important:** Live MongoDB Atlas backups are **not** enabled automatically by application code. An authorized Atlas Project Owner must enable, schedule, and test Cloud Backup + PITR in the MongoDB Atlas Console before production launch.

---

### B. Portable Encrypted Logical Backups (`npm run backup:*`)
Implemented directly in [`server/services/backupRecovery.service.ts`](../server/services/backupRecovery.service.ts) without requiring external `mongodump` / `openssl` binaries:

- **Format & Fidelity:** Exports all non-system collections and index specifications serialized via official MongoDB driver `BSON.EJSON` (`relaxed: false`), preserving `Date`, `ObjectId`, `Decimal128`, `Long`, nested objects, and arrays losslessly.
- **Compression & Authenticated Encryption:** Compresses payloads via `zlib.gzip` and encrypts with **AES-256-GCM** using a per-archive 16-byte random salt, `scrypt` key derivation (`N=16384, r=8, p=1`), 12-byte random IV, and 16-byte GCM authentication tag inside binary header `LHBAK01\0`.
- **Self-Verification & Tamper Detection:** Every archive embeds per-collection SHA-256 digests inside the encrypted payload and is automatically decrypted and verified immediately after creation. Any altered byte or wrong key fails closed before writing target databases.
- **Retention & Rotation Policy:**
  - `BACKUP_DIR="./backups"` (excluded from Git via `.gitignore`)
  - `BACKUP_RETENTION_DAYS=30` (prunes verified-older backups past 30 days)
  - `BACKUP_RETENTION_MAX_COUNT=14` (retains up to 14 newest archives; never deletes the newly verified archive)
- **Commands:**
  ```bash
  # Create, encrypt, self-verify, and prune according to retention env vars
  npm run backup:create

  # Decrypt & check GCM authTag + SHA-256 digests without modifying any database
  npm run backup:verify -- --archive ./backups/<file>.lhbak.enc

  # Restore safely into an isolated verification or staging database (never live prod directly)
  npm run backup:restore -- --archive ./backups/<file>.lhbak.enc --target-db localhub_restore_verify --drop-target
  ```

*(Optional VPS `mongodump`/`mongorestore` note: If hosting self-managed MongoDB replica sets on Linux/Cloud VMs with MongoDB Database Tools installed, `mongodump --uri="$MONGO_URI" --oplog --gzip --archive=...` may be paired with KMS-encrypted object storage alongside `npm run backup:create`.)*

---

## 3. Security, Encryption & Access Controls

1. **Encryption Key Management:**
   - `BACKUP_ENCRYPTION_KEY` must be a high-entropy random secret (>= 32 characters; e.g., `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
   - Store `BACKUP_ENCRYPTION_KEY` strictly in the hosting provider's secrets manager **plus an offline/team vault escrow** (if lost, `.lhbak.enc` archives cannot be decrypted). Never commit `.env` files, keys, or archives (`.gitignore` excludes `.env*`, `backups/`, `*.lhbak.enc`, `*.archive.gz`).
2. **File Permissions:** Archive directories are created with `0700` permissions and backup files with `0600` on POSIX hosts.
3. **Zero PII / Credential Logging:** Backup archives encrypt all database metadata, collection names, and records; CLI logs output only redacted URI hosts (`redactConnectionUri`), collection counts, and SHA-256 hashes—never database passwords, tokens, keys, or customer PII.
4. **Least-Privilege Access Control:**
   - Separate MongoDB Atlas **Project Backup Admin** permissions from CI/CD deploy roles and runtime application DB users (runtime user should not hold `clusterManager` snapshot-deletion permissions).
5. **Off-Site Replication (Manual Infrastructure Step):**
   - Host-local `./backups` files do not survive full server/disk loss. Sync `.lhbak.enc` files automatically to an encrypted cloud bucket (AWS S3 SSE-KMS, GCS, or Azure Blob) with **Object Lock / Bucket Versioning** enabled and public access blocked.

---

## 4. Proposed Recovery Objectives (Requires Operational Confirmation)

> **Status:** These RPO/RTO targets are **proposed production SLO targets** pending confirmation from engineering leadership, hosting budget approval, and Atlas tier selection.

| Deployment Mode | Proposed RPO (Max Data Loss) | Proposed RTO (Target Recovery Time) | Notes |
| --- | --- | --- | --- |
| **MongoDB Atlas `M10+` w/ Continuous Cloud Backup + PITR** *(Recommended Production)* | **<= 5 minutes** | **<= 30–60 minutes** | Continuous oplog capture allows second-level point-in-time recovery. |
| **Daily Automated Portable Encrypted Backups (`backup:create` + Off-Site S3/GCS)** *(M0/Flex/Self-Hosted)* | **<= 24 hours** | **<= 60–120 minutes** | Bounded by cron interval (can tighten to 4–6h cron if needed). |

---

## 5. Restoration & Incident Playbooks

### Golden Safety Rules Before Any Restore
1. **NEVER restore directly over the live production database first.** Always restore into an **isolated verification/staging database** (`--target-db localhub_restore_<incident_id>`) first.
2. Validate document counts, sample financial ledger totals (`Order`, `Settlement`, `CommissionRecord`, `AuditLog`), and index health on the isolated restored DB before promoting or patching data.
3. `backupRecovery.service.ts` blocks restoring while `NODE_ENV=production` or targeting `sourceDatabase` / `localhub` / `production` unless both `--allow-overwrite-target` and exact `--confirm-target=<db>` are supplied intentionally.

---

### Scenario A: Isolated Backup Verification Drill (Scheduled Weekly/Monthly Check)
1. Download or locate the latest `.lhbak.enc` archive.
2. Verify cryptographic integrity and per-collection hashes:
   ```bash
   npm run backup:verify -- --archive ./backups/<archive>.lhbak.enc
   ```
3. Restore into an isolated staging/test database:
   ```bash
   npm run backup:restore -- --archive ./backups/<archive>.lhbak.enc --target-db localhub_restore_verify --drop-target
   ```
4. Inspect collection counts, sample orders/users/products/audit logs, and confirm clean application startup against the verification DB in read-only/staging mode.
5. Drop the temporary verification DB (`localhub_restore_verify`) after recording verification evidence.

---

### Scenario B: Accidental Data Deletion (e.g., Accidental Drop or Bulk Delete)
- **If Atlas PITR is active (`M10+`):**
  1. Note exact UTC timestamp immediately prior to the accidental deletion (`AuditLog` / deployment logs).
  2. In Atlas Console → Backup → **Point in Time Restore**, restore to a **temporary staging cluster** (not overwriting production live traffic blindly).
  3. Inspect deleted records in staging, verify no unintended gaps, and either promote the restored cluster or export/re-import the missing documents cleanly into production.
- **If restoring from `.lhbak.enc` archive:**
  1. Put affected write features into maintenance mode via Admin Platform Settings if ongoing mutations risk conflicts.
  2. Restore the most recent verified backup into `localhub_recovery_inspect` via `npm run backup:restore`.
  3. Extract missing records surgically or perform a controlled cutover after validating downstream invariants.

---

### Scenario C: Database Corruption or Cluster Loss
1. Stop API writers cleanly (`SIGTERM` triggers graceful shutdown in `server.ts`) to halt partial writes.
2. Provision a fresh clean MongoDB Atlas cluster or clean database instance (`MONGO_URI_RECOVERY`).
3. Verify the latest off-site `.lhbak.enc` archive (`npm run backup:verify`).
4. Restore to a clean target database name (`npm run backup:restore -- --archive ... --target-uri <new_cluster_uri> --target-db localhub --allow-overwrite-target --confirm-target=localhub`).
5. Run integrity checks (document counts, orders vs payments, indexes recreated cleanly) and update `MONGO_URI` in secret manager, then start API instances cleanly.

---

### Scenario D: Failed Deployment or Destructive Migration Rollback
1. **Pre-Deploy Gate:** Always capture a manual pre-deployment snapshot (`npm run backup:create` / Atlas *Take Snapshot Now*) before running any database migration or major release.
2. Roll back the application container/release to the previous known-good Git commit.
3. If data schema/values were corrupted by the failed release:
   - Restore the pre-deploy snapshot to an isolated recovery DB (`--target-db localhub_rollback_stage`) or via Atlas PITR timestamp pre-deploy.
   - Audit transactions created between pre-deploy snapshot and incident time (`Order`, `Settlement`, `AuditLog`) to decide whether to reconcile delta orders or promote the snapshot cleanly.
   - Switch `MONGO_URI` / database target once verified and lift maintenance mode.

---

## 6. Known Limitations & Pending Operational Tasks

1. **Atlas Console Setup Is Manual:** Atlas automated snapshots, PITR, encryption KMS CMK, and IAM backup alert policies cannot be provisioned from Express app code and require manual setup + verification in MongoDB Atlas before production go-live.
2. **Off-Site Storage Sync:** Host-local `./backups` archives require a hosting cron / sidecar upload step (`aws s3 cp` / `gsutil` with server-side encryption) for off-site durability.
3. **Standalone Local Oplog Absence:** Local single-node MongoDB (`isReplicaSet: false`) only supports scheduled snapshot backups, not oplog PITR.
4. **Logical Export Memory Bound:** `createEncryptedDatabaseBackup` exports collections via full BSON EJSON bundles in memory; for multi-GB production databases, prefer MongoDB Atlas native block-level volume snapshots (`M10+`) or `mongodump --gzip` streaming.
