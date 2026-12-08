import { loadEnvironmentFiles } from '../config/env.js';
loadEnvironmentFiles();

import {
  BackupRecoveryError,
  restoreEncryptedDatabaseBackup,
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
  const archivePath = getArgValue('--archive');
  const targetDatabase = getArgValue('--target-db');
  const targetUri = getArgValue('--target-uri');
  const dropTargetCollections = process.argv.includes('--drop-target');
  const allowOverwriteSource = process.argv.includes('--allow-overwrite-target');
  const confirmTargetName = getArgValue('--confirm-target');

  if (!archivePath || !targetDatabase) {
    throw new BackupRecoveryError(
      'RESTORE_ARGS_REQUIRED',
      'Usage: npm run backup:restore -- --archive <file.lhbak.enc> --target-db <isolated_db_name> [--drop-target]'
    );
  }

  const result = await restoreEncryptedDatabaseBackup({
    archivePath,
    targetDatabase,
    targetUri,
    dropTargetCollections,
    allowOverwriteSource,
    confirmTargetName,
  });

  console.log(
    JSON.stringify(
      {
        action: 'backup_restore',
        restored: result.restored,
        integrityVerified: result.integrityVerified,
        sourceDatabase: result.sourceDatabase,
        targetDatabase: result.targetDatabase,
        redactedTarget: result.redactedTarget,
        collectionsRestored: result.collectionsRestored,
        totalDocumentsRestored: result.totalDocumentsRestored,
        indexesRecreated: result.indexesRecreated,
      },
      null,
      2
    )
  );
}

runCli().catch(err => {
  console.error('[Restore CLI Error]', err?.code || 'RESTORE_ERROR', err?.message || err);
  process.exit(1);
});
