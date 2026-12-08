import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import mongoose from 'mongoose';
import { getBackupConfig, isPlaceholderSecretValue, redactConnectionUri } from '../config/env.js';

const { EJSON } = mongoose.mongo.BSON;

const ARCHIVE_MAGIC = Buffer.from('LHBAK01\0', 'ascii'); // 8 bytes
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEADER_BYTES = ARCHIVE_MAGIC.length + SALT_BYTES + IV_BYTES + AUTH_TAG_BYTES;
const SUPPORTED_FORMAT_VERSION = 1;
const SAFE_DB_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const RESERVED_SYSTEM_DBS = new Set(['admin', 'local', 'config']);

export class BackupRecoveryError extends Error {
  statusCode: number;
  code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'BackupRecoveryError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface BackupCollectionManifest {
  name: string;
  documentCount: number;
  indexCount: number;
  sha256: string;
}

export interface BackupCreateResult {
  archivePath: string;
  archiveFileName: string;
  archiveBytes: number;
  sourceDatabase: string;
  redactedTarget: string;
  createdAt: string;
  collectionCount: number;
  totalDocuments: number;
  collections: BackupCollectionManifest[];
  verified: boolean;
  prunedArchives: string[];
  deploymentInfo: {
    isAtlasUri: boolean;
    isReplicaSet: boolean;
    setName: string | null;
  };
}

export interface BackupVerifyResult {
  valid: boolean;
  archivePath: string;
  archiveBytes: number;
  formatVersion: number;
  createdAt: string;
  sourceDatabase: string;
  collectionCount: number;
  totalDocuments: number;
  collections: BackupCollectionManifest[];
  deploymentInfo: {
    isAtlasUri: boolean;
    isReplicaSet: boolean;
    setName: string | null;
  };
}

export interface BackupRestoreResult {
  restored: boolean;
  archivePath: string;
  sourceDatabase: string;
  targetDatabase: string;
  redactedTarget: string;
  collectionsRestored: number;
  totalDocumentsRestored: number;
  indexesRecreated: number;
  perCollection: Array<{
    name: string;
    expectedCount: number;
    restoredCount: number;
    indexesRecreated: number;
  }>;
  integrityVerified: boolean;
}

interface ArchivePayload {
  formatVersion: number;
  createdAt: string;
  sourceDatabase: string;
  deploymentInfo: {
    isAtlasUri: boolean;
    isReplicaSet: boolean;
    setName: string | null;
  };
  collections: Array<{
    name: string;
    documentCount: number;
    sha256: string;
    indexes: Array<Record<string, any>>;
    documents: any[];
  }>;
}

export function resolveBackupEncryptionKey(explicitKey?: string): string {
  const candidate = (explicitKey ?? process.env.BACKUP_ENCRYPTION_KEY ?? '').trim();
  if (!candidate || candidate.length < 32 || isPlaceholderSecretValue(candidate)) {
    throw new BackupRecoveryError(
      'INVALID_BACKUP_ENCRYPTION_KEY',
      'BACKUP_ENCRYPTION_KEY must be configured with a high-entropy secret of at least 32 characters.'
    );
  }
  return candidate;
}

export function parseDatabaseNameFromUri(uri: string): string {
  try {
    const parsed = new URL(uri);
    const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '').split('/')[0] || '');
    return dbName || 'localhub';
  } catch {
    throw new BackupRecoveryError('INVALID_MONGO_URI', 'Invalid MongoDB connection URI format.');
  }
}

export function buildIsolatedDatabaseUri(baseUri: string, targetDatabase: string): string {
  const cleanDb = targetDatabase.trim();
  if (!SAFE_DB_NAME_RE.test(cleanDb) || RESERVED_SYSTEM_DBS.has(cleanDb.toLowerCase())) {
    throw new BackupRecoveryError(
      'INVALID_TARGET_DATABASE',
      `Invalid target database name "${targetDatabase}". Must match [a-zA-Z0-9_-] and cannot be admin/local/config.`
    );
  }
  try {
    const parsed = new URL(baseUri);
    parsed.pathname = `/${encodeURIComponent(cleanDb)}`;
    return parsed.toString();
  } catch {
    throw new BackupRecoveryError('INVALID_MONGO_URI', 'Invalid target MongoDB connection URI.');
  }
}

function deriveAesKey(keyMaterial: string, salt: Buffer): Buffer {
  return crypto.scryptSync(keyMaterial, salt, 32, { N: 16384, r: 8, p: 1 });
}

function hashCollectionDocuments(docs: any[]): string {
  const canonical = EJSON.stringify(docs, { relaxed: true });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function encryptArchivePayload(payload: ArchivePayload, encryptionKey: string): Buffer {
  const serialized = Buffer.from(EJSON.stringify(payload, { relaxed: true }), 'utf8');
  const compressed = zlib.gzipSync(serialized, { level: zlib.constants.Z_BEST_COMPRESSION });

  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const key = deriveAesKey(encryptionKey, salt);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([ARCHIVE_MAGIC, salt, iv, authTag, encrypted]);
}

function decryptArchiveFile(archivePath: string, encryptionKey: string): {
  payload: ArchivePayload;
  archiveBytes: number;
} {
  const resolved = path.resolve(archivePath);
  if (!fs.existsSync(resolved)) {
    throw new BackupRecoveryError(
      'ARCHIVE_NOT_FOUND',
      `Backup archive does not exist: ${path.basename(resolved)}`,
      404
    );
  }

  const raw = fs.readFileSync(resolved);
  if (raw.length <= HEADER_BYTES) {
    throw new BackupRecoveryError(
      'CORRUPTED_ARCHIVE',
      'Backup archive is truncated or too small to contain valid security headers.'
    );
  }

  const magic = raw.subarray(0, ARCHIVE_MAGIC.length);
  if (!magic.equals(ARCHIVE_MAGIC)) {
    throw new BackupRecoveryError(
      'UNSUPPORTED_ARCHIVE_FORMAT',
      'Unrecognized backup archive header.'
    );
  }

  let offset = ARCHIVE_MAGIC.length;
  const salt = raw.subarray(offset, offset + SALT_BYTES);
  offset += SALT_BYTES;
  const iv = raw.subarray(offset, offset + IV_BYTES);
  offset += IV_BYTES;
  const authTag = raw.subarray(offset, offset + AUTH_TAG_BYTES);
  offset += AUTH_TAG_BYTES;
  const ciphertext = raw.subarray(offset);

  let compressed: Buffer;
  try {
    const key = deriveAesKey(encryptionKey, salt);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new BackupRecoveryError(
      'DECRYPTION_FAILED',
      'Failed to decrypt backup archive. Verify BACKUP_ENCRYPTION_KEY and confirm archive integrity.'
    );
  }

  let payload: ArchivePayload;
  try {
    const decompressed = zlib.gunzipSync(compressed).toString('utf8');
    payload = EJSON.parse(decompressed, { relaxed: true }) as ArchivePayload;
  } catch {
    throw new BackupRecoveryError(
      'CORRUPTED_ARCHIVE_PAYLOAD',
      'Backup payload failed decompression or EJSON integrity parsing.'
    );
  }

  if (
    !payload ||
    payload.formatVersion !== SUPPORTED_FORMAT_VERSION ||
    !Array.isArray(payload.collections)
  ) {
    throw new BackupRecoveryError(
      'INVALID_ARCHIVE_MANIFEST',
      'Backup archive manifest version or collection structure is invalid.'
    );
  }

  for (const col of payload.collections) {
    if (!col || typeof col.name !== 'string' || !Array.isArray(col.documents)) {
      throw new BackupRecoveryError('INVALID_ARCHIVE_MANIFEST', 'Malformed collection section inside archive.');
    }
    if (col.documentCount !== col.documents.length) {
      throw new BackupRecoveryError(
        'CHECKSUM_MISMATCH',
        `Collection "${col.name}" document count mismatch (${col.documents.length} vs ${col.documentCount}).`
      );
    }
    const actualHash = hashCollectionDocuments(col.documents);
    if (actualHash !== col.sha256) {
      throw new BackupRecoveryError(
        'CHECKSUM_MISMATCH',
        `Collection "${col.name}" SHA-256 digest mismatch.`
      );
    }
  }

  return { payload, archiveBytes: raw.length };
}

function sanitizeIndexSpecForCreate(rawIdx: Record<string, any>) {
  if (!rawIdx || !rawIdx.key || rawIdx.name === '_id_') return null;
  const options: Record<string, any> = {};
  const allowedOpts = [
    'name',
    'unique',
    'sparse',
    'expireAfterSeconds',
    'partialFilterExpression',
    'weights',
    'default_language',
    'language_override',
    'collation',
  ];
  for (const optKey of allowedOpts) {
    if (rawIdx[optKey] !== undefined) {
      options[optKey] = rawIdx[optKey];
    }
  }
  return { key: rawIdx.key, options };
}

export function applyBackupRetentionPolicy(params: {
  backupDir: string;
  retentionDays: number;
  retentionMaxCount: number;
  protectArchivePath?: string;
}): string[] {
  const dir = path.resolve(params.backupDir);
  if (!fs.existsSync(dir)) return [];

  const protectResolved = params.protectArchivePath ? path.resolve(params.protectArchivePath) : '';
  const files = fs
    .readdirSync(dir)
    .filter(name => name.endsWith('.lhbak.enc'))
    .map(name => {
      const fullPath = path.join(dir, name);
      const stat = fs.statSync(fullPath);
      return { name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const cutoffMs = Date.now() - params.retentionDays * 24 * 60 * 60 * 1000;
  const removed: string[] = [];

  files.forEach((file, idx) => {
    if (protectResolved && path.resolve(file.fullPath) === protectResolved) {
      return;
    }
    const exceedsCount = idx >= params.retentionMaxCount;
    const isExpired = file.mtimeMs < cutoffMs;
    if (exceedsCount || isExpired) {
      fs.unlinkSync(file.fullPath);
      removed.push(file.name);
    }
  });

  return removed;
}

export async function createEncryptedDatabaseBackup(options?: {
  mongoUri?: string;
  backupDir?: string;
  encryptionKey?: string;
  retentionDays?: number;
  retentionMaxCount?: number;
  archivePrefix?: string;
}): Promise<BackupCreateResult> {
  const cfg = getBackupConfig();
  const encryptionKey = resolveBackupEncryptionKey(options?.encryptionKey);
  const sourceUri = (options?.mongoUri || process.env.MONGO_URI || '').trim();
  if (!sourceUri) {
    throw new BackupRecoveryError('MONGO_URI_MISSING', 'MONGO_URI is required to create a database backup.');
  }

  const targetDir = path.resolve(options?.backupDir || cfg.backupDir);
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });

  const retentionDays = options?.retentionDays ?? cfg.retentionDays;
  const retentionMaxCount = options?.retentionMaxCount ?? cfg.retentionMaxCount;
  const sourceDatabase = parseDatabaseNameFromUri(sourceUri);
  const redactedTarget = redactConnectionUri(sourceUri);

  let conn: mongoose.Connection | null = null;
  let finalArchivePath = '';
  let tempArchivePath = '';

  try {
    conn = await mongoose
      .createConnection(sourceUri, {
        serverSelectionTimeoutMS: 8000,
        socketTimeoutMS: 60000,
        maxPoolSize: 4,
      })
      .asPromise();

    const db = conn.db!;
    const hello = await db.admin().command({ hello: 1 }).catch(() => ({} as any));
    const deploymentInfo = {
      isAtlasUri: sourceUri.includes('mongodb+srv://') || sourceUri.includes('mongodb.net'),
      isReplicaSet: Boolean(hello?.setName),
      setName: hello?.setName ? String(hello.setName) : null,
    };

    const collectionInfos = (await db.listCollections().toArray())
      .filter(c => c.name && !c.name.startsWith('system.') && c.type !== 'view')
      .sort((a, b) => a.name.localeCompare(b.name));

    const collections: ArchivePayload['collections'] = [];
    let totalDocuments = 0;

    for (const info of collectionInfos) {
      const col = db.collection(info.name);
      const [docs, rawIndexes] = await Promise.all([
        col.find({}).toArray(),
        col.listIndexes().toArray(),
      ]);
      const sha256 = hashCollectionDocuments(docs);
      totalDocuments += docs.length;
      collections.push({
        name: info.name,
        documentCount: docs.length,
        sha256,
        indexes: rawIndexes,
        documents: docs,
      });
    }

    const createdAt = new Date().toISOString();
    const payload: ArchivePayload = {
      formatVersion: SUPPORTED_FORMAT_VERSION,
      createdAt,
      sourceDatabase,
      deploymentInfo,
      collections,
    };

    const archiveBuffer = encryptArchivePayload(payload, encryptionKey);
    const stamp = createdAt.replace(/[:.]/g, '-');
    const randSuffix = crypto.randomBytes(3).toString('hex');
    const prefix = (options?.archivePrefix || 'localhub-backup').replace(/[^a-zA-Z0-9_-]/g, '-');
    const fileName = `${prefix}-${stamp}-${randSuffix}.lhbak.enc`;

    finalArchivePath = path.join(targetDir, fileName);
    tempArchivePath = `${finalArchivePath}.tmp`;

    fs.writeFileSync(tempArchivePath, archiveBuffer, { mode: 0o600 });
    fs.renameSync(tempArchivePath, finalArchivePath);
    try {
      fs.chmodSync(finalArchivePath, 0o600);
    } catch {
      // Best-effort POSIX permission hardening
    }

    // Always self-verify encrypted archive before considering backup valid or pruning older archives
    const verifiedResult = verifyBackupArchive({
      archivePath: finalArchivePath,
      encryptionKey,
    });

    const prunedArchives = applyBackupRetentionPolicy({
      backupDir: targetDir,
      retentionDays,
      retentionMaxCount,
      protectArchivePath: finalArchivePath,
    });

    return {
      archivePath: finalArchivePath,
      archiveFileName: fileName,
      archiveBytes: archiveBuffer.length,
      sourceDatabase,
      redactedTarget,
      createdAt,
      collectionCount: collections.length,
      totalDocuments,
      collections: verifiedResult.collections,
      verified: verifiedResult.valid,
      prunedArchives,
      deploymentInfo,
    };
  } finally {
    if (tempArchivePath && fs.existsSync(tempArchivePath)) {
      fs.rmSync(tempArchivePath, { force: true });
    }
    if (conn) {
      await conn.close().catch(() => {});
    }
  }
}

export function verifyBackupArchive(options: {
  archivePath: string;
  encryptionKey?: string;
}): BackupVerifyResult {
  const encryptionKey = resolveBackupEncryptionKey(options.encryptionKey);
  const { payload, archiveBytes } = decryptArchiveFile(options.archivePath, encryptionKey);

  let totalDocuments = 0;
  const collections: BackupCollectionManifest[] = payload.collections.map(col => {
    totalDocuments += col.documentCount;
    return {
      name: col.name,
      documentCount: col.documentCount,
      indexCount: Array.isArray(col.indexes) ? col.indexes.length : 0,
      sha256: col.sha256,
    };
  });

  return {
    valid: true,
    archivePath: path.resolve(options.archivePath),
    archiveBytes,
    formatVersion: payload.formatVersion,
    createdAt: payload.createdAt,
    sourceDatabase: payload.sourceDatabase,
    collectionCount: payload.collections.length,
    totalDocuments,
    collections,
    deploymentInfo: payload.deploymentInfo,
  };
}

export async function restoreEncryptedDatabaseBackup(options: {
  archivePath: string;
  targetDatabase: string;
  targetUri?: string;
  encryptionKey?: string;
  dropTargetCollections?: boolean;
  allowOverwriteSource?: boolean;
  confirmTargetName?: string;
}): Promise<BackupRestoreResult> {
  const encryptionKey = resolveBackupEncryptionKey(options.encryptionKey);
  const cleanTargetDb = String(options.targetDatabase || '').trim();
  if (!SAFE_DB_NAME_RE.test(cleanTargetDb) || RESERVED_SYSTEM_DBS.has(cleanTargetDb.toLowerCase())) {
    throw new BackupRecoveryError(
      'INVALID_TARGET_DATABASE',
      `Invalid target database "${options.targetDatabase}". Restore must specify a valid non-system database name.`
    );
  }

  if (process.env.NODE_ENV === 'production' && !options.allowOverwriteSource) {
    throw new BackupRecoveryError(
      'PRODUCTION_RESTORE_BLOCKED',
      'Refusing automatic restore while NODE_ENV="production". Restore to an isolated staging database first or pass explicit operator approval flags.',
      403
    );
  }

  // Decrypt and verify checksums strictly BEFORE making any database connection or modification
  const { payload } = decryptArchiveFile(options.archivePath, encryptionKey);

  const isSourceMatch = cleanTargetDb.toLowerCase() === String(payload.sourceDatabase || '').toLowerCase();
  const isDefaultProdName = cleanTargetDb.toLowerCase() === 'localhub' || cleanTargetDb.toLowerCase() === 'production';
  if ((isSourceMatch || isDefaultProdName) && (!options.allowOverwriteSource || options.confirmTargetName !== cleanTargetDb)) {
    throw new BackupRecoveryError(
      'UNSAFE_TARGET_DATABASE',
      `Refusing to overwrite database "${cleanTargetDb}" directly. Restore into an isolated verification/staging DB (e.g. "${payload.sourceDatabase}_restore_verify"), or explicitly pass allowOverwriteSource + confirmTargetName="${cleanTargetDb}".`,
      403
    );
  }

  const baseUri = (options.targetUri || process.env.MONGO_URI || '').trim();
  if (!baseUri) {
    throw new BackupRecoveryError('MONGO_URI_MISSING', 'A target MongoDB connection URI is required for restore.');
  }

  const targetUri = buildIsolatedDatabaseUri(baseUri, cleanTargetDb);
  const redactedTarget = redactConnectionUri(targetUri);

  let conn: mongoose.Connection | null = null;
  try {
    conn = await mongoose
      .createConnection(targetUri, {
        serverSelectionTimeoutMS: 8000,
        socketTimeoutMS: 60000,
        maxPoolSize: 4,
      })
      .asPromise();

    const db = conn.db!;
    const existingCols = new Set(
      (await db.listCollections().toArray()).map(c => c.name).filter(Boolean)
    );

    const perCollection: BackupRestoreResult['perCollection'] = [];
    let totalDocumentsRestored = 0;
    let totalIndexesRecreated = 0;

    for (const colData of payload.collections) {
      if (existingCols.has(colData.name) && options.dropTargetCollections) {
        await db.collection(colData.name).drop().catch(() => {});
        existingCols.delete(colData.name);
      }

      const targetCol = db.collection(colData.name);

      if (colData.documents.length > 0) {
        const BATCH_SIZE = 500;
        for (let i = 0; i < colData.documents.length; i += BATCH_SIZE) {
          const chunk = colData.documents.slice(i, i + BATCH_SIZE);
          await targetCol.insertMany(chunk, { ordered: true });
        }
      } else if (!existingCols.has(colData.name)) {
        await db.createCollection(colData.name).catch(() => {});
      }

      let colIndexesCreated = 0;
      for (const rawIdx of colData.indexes || []) {
        const sanitized = sanitizeIndexSpecForCreate(rawIdx);
        if (!sanitized) continue;
        await targetCol.createIndex(sanitized.key, sanitized.options);
        colIndexesCreated += 1;
      }

      const actualCount = await targetCol.countDocuments({});
      if (actualCount < colData.documentCount) {
        throw new BackupRecoveryError(
          'RESTORE_INTEGRITY_FAILED',
          `Restored count mismatch on "${colData.name}": expected >= ${colData.documentCount}, got ${actualCount}.`
        );
      }

      totalDocumentsRestored += actualCount;
      totalIndexesRecreated += colIndexesCreated;
      perCollection.push({
        name: colData.name,
        expectedCount: colData.documentCount,
        restoredCount: actualCount,
        indexesRecreated: colIndexesCreated,
      });
    }

    return {
      restored: true,
      archivePath: path.resolve(options.archivePath),
      sourceDatabase: payload.sourceDatabase,
      targetDatabase: cleanTargetDb,
      redactedTarget,
      collectionsRestored: perCollection.length,
      totalDocumentsRestored,
      indexesRecreated: totalIndexesRecreated,
      perCollection,
      integrityVerified: true,
    };
  } finally {
    if (conn) {
      await conn.close().catch(() => {});
    }
  }
}
