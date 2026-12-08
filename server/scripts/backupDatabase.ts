import { loadEnvironmentFiles } from '../config/env.js';
loadEnvironmentFiles();

import path from 'node:path';
import {
  BackupRecoveryError,
  createEncryptedDatabaseBackup,
  verifyBackupArchive,
} from '../services/backupRecovery.service.js';

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefixed = process.argv.find(a => a.startsWith(`${flag}=`));
  return prefixed ? prefixed.slice(flag.length + 1) : undefined;
}

async function runCli() {
  const verifyOnly = process.argv.includes('--verify-only');
  const archiveArg = getArgValue('--archive');

  if (verifyOnly) {
    if (!archiveArg) {
      throw new BackupRecoveryError(
        'ARCHIVE_REQUIRED',
        'Pass --archive <path-to-backup.lhbak.enc> with --verify-only.'
      );
    }
    const verified = verifyBackupArchive({ archivePath: archiveArg });
    console.log(
      JSON.stringify(
        {
          action: 'backup_verify',
          valid: verified.valid,
          archiveFile: path.basename(verified.archivePath),
          archiveBytes: verified.archiveBytes,
          formatVersion: verified.formatVersion,
          createdAt: verified.createdAt,
          sourceDatabase: verified.sourceDatabase,
          collectionCount: verified.collectionCount,
          totalDocuments: verified.totalDocuments,
          deploymentInfo: verified.deploymentInfo,
        },
        null,
        2
      )
    );
    return;
  }

  const backupDir = getArgValue('--dir');
  const result = await createEncryptedDatabaseBackup({
    backupDir,
  });
  console.log(
    JSON.stringify(
      {
        action: 'backup_create',
        verified: result.verified,
        archivePath: result.archivePath,
        archiveBytes: result.archiveBytes,
        sourceDatabase: result.sourceDatabase,
        redactedTarget: result.redactedTarget,
        createdAt: result.createdAt,
        collectionCount: result.collectionCount,
        totalDocuments: result.totalDocuments,
        prunedArchives: result.prunedArchives,
        deploymentInfo: result.deploymentInfo,
      },
      null,
      2
    )
  );
}

runCli().catch(err => {
  console.error('[Backup CLI Error]', err?.code || 'BACKUP_ERROR', err?.message || err);
  process.exit(1);
});
