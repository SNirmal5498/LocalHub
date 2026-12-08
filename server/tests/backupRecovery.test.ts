import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const SRC_DB_NAME = 'localhub_test_backup_src';
const RESTORE_DB_NAME = 'localhub_test_backup_restore';
const SRC_DB_URI = `mongodb://127.0.0.1:27017/${SRC_DB_NAME}`;
const RESTORE_DB_URI = `mongodb://127.0.0.1:27017/${RESTORE_DB_NAME}`;
const STRONG_BACKUP_KEY = 'a9c4e7f1b82d60543a19c7e2f4b801d5e6a3b9c2d7f0418a2b5c8d1e4f7093ac';

process.env.NODE_ENV = 'test';
process.env.MONGO_URI = SRC_DB_URI;
process.env.JWT_SECRET = 'test_jwt_secret_backup_recovery_123456';
process.env.BACKUP_ENCRYPTION_KEY = STRONG_BACKUP_KEY;

import {
  AuditLog,
  Business,
  Category,
  LoyaltyAccount,
  LoyaltyTransaction,
  Offer,
  Order,
  Product,
  SupportTicket,
  User,
} from '../db/db.js';
import { getBackupConfig } from '../config/env.js';
import {
  BackupRecoveryError,
  applyBackupRetentionPolicy,
  buildIsolatedDatabaseUri,
  createEncryptedDatabaseBackup,
  parseDatabaseNameFromUri,
  restoreEncryptedDatabaseBackup,
  verifyBackupArchive,
} from '../services/backupRecovery.service.js';

async function runBackupRecoveryTests() {
  const tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localhub-bak-test-'));
  let srcConn: mongoose.Connection | null = null;
  let restoreCheckConn: mongoose.Connection | null = null;

  try {
    // -------------------------------------------------------------------------
    // 1. Config, Key Validation & URI Database Isolation Guards
    // -------------------------------------------------------------------------
    assert.throws(
      () => getBackupConfig({ BACKUP_ENCRYPTION_KEY: 'too-short-key' }),
      /BACKUP_ENCRYPTION_KEY/
    );
    assert.throws(
      () =>
        getBackupConfig({
          BACKUP_ENCRYPTION_KEY: 'replace_with_placeholder_backup_encryption_key_32chars',
        }),
      /BACKUP_ENCRYPTION_KEY/
    );
    assert.throws(
      () => getBackupConfig({ BACKUP_RETENTION_DAYS: '0' }),
      /BACKUP_RETENTION_DAYS/
    );

    const validCfg = getBackupConfig({
      BACKUP_DIR: './backups',
      BACKUP_RETENTION_DAYS: '14',
      BACKUP_RETENTION_MAX_COUNT: '7',
      BACKUP_ENCRYPTION_KEY: STRONG_BACKUP_KEY,
    });
    assert.equal(validCfg.retentionDays, 14);
    assert.equal(validCfg.retentionMaxCount, 7);
    assert.equal(validCfg.encryptionKeyConfigured, true);

    assert.equal(parseDatabaseNameFromUri('mongodb+srv://u:p@cluster.example.net/prod_db?retryWrites=true'), 'prod_db');
    assert.equal(
      buildIsolatedDatabaseUri('mongodb://127.0.0.1:27017/localhub?authSource=admin', RESTORE_DB_NAME),
      `mongodb://127.0.0.1:27017/${RESTORE_DB_NAME}?authSource=admin`
    );
    assert.throws(
      () => buildIsolatedDatabaseUri(SRC_DB_URI, 'admin'),
      (err: any) => err instanceof BackupRecoveryError && err.code === 'INVALID_TARGET_DATABASE'
    );
    console.log('PASS [1]: Backup encryption key validation, retention validation & isolated URI helpers verified');

    // -------------------------------------------------------------------------
    // 2. Seed Representative Multi-Collection Source DB (Isolated Test DB)
    // -------------------------------------------------------------------------
    await mongoose.connect(SRC_DB_URI);
    srcConn = mongoose.connection;
    await srcConn.dropDatabase();

    // Ensure clean target DB does not exist beforehand
    restoreCheckConn = await mongoose.createConnection(RESTORE_DB_URI).asPromise();
    await restoreCheckConn.dropDatabase();
    await restoreCheckConn.close();
    restoreCheckConn = null;

    await Promise.all([
      User.syncIndexes(),
      Business.syncIndexes(),
      Category.syncIndexes(),
      Product.syncIndexes(),
      Order.syncIndexes(),
      Offer.syncIndexes(),
      SupportTicket.syncIndexes(),
      LoyaltyAccount.syncIndexes(),
      LoyaltyTransaction.syncIndexes(),
      AuditLog.syncIndexes(),
    ]);

    const pwHash = await bcrypt.hash('BackupPass123!', 10);
    const [customer, owner] = await User.create([
      {
        name: 'Asha Customer',
        email: 'asha.backup.secret@example.com',
        phone: '9876500111',
        password: pwHash,
        role: 'customer',
        status: 'active',
      },
      {
        name: 'Vikram Merchant',
        email: 'vikram.owner@example.com',
        phone: '9876500222',
        password: pwHash,
        role: 'owner',
        status: 'active',
      },
    ]);

    await Category.create({ name: 'Artisan Bakery', slug: 'artisan-bakery', isActive: true });
    const store = await Business.create({
      owner: String(owner._id),
      name: 'Golden Crust Bakery',
      slug: 'golden-crust-backup-test',
      category: 'Artisan Bakery',
      phone: '9876500222',
      address: '42 Indiranagar 100ft Rd',
      city: 'Bengaluru',
      status: 'active',
      isDeleted: false,
    });

    const product = await Product.create({
      business: String(store._id),
      name: 'Brioche Burger Bun Pack',
      price: 180,
      category: 'Artisan Bakery',
      stock: 40,
      hasVariants: true,
      variantAttributes: ['Pack'],
      variants: [
        {
          _id: 'v-4pack',
          name: '4 Pack',
          options: { Pack: '4 Pack' },
          optionSignature: 'Pack=4 Pack',
          price: 180,
          stock: 25,
          isActive: true,
          sku: 'BAK-BUN-4',
        },
      ],
      sku: 'BAK-BUN-MAIN',
      isAvailable: true,
      moderationStatus: 'approved',
      isDeleted: false,
    });

    const orderDate = new Date('2026-11-15T10:30:00.000Z');
    const order = await Order.create({
      orderNumber: 'LH-BAK-1001',
      customer: String(customer._id),
      customerName: customer.name,
      business: String(store._id),
      businessName: store.name,
      items: [
        {
          product: String(product._id),
          variantId: 'v-4pack',
          variantName: '4 Pack',
          name: product.name,
          price: 180,
          quantity: 3,
        },
      ],
      subtotal: 540,
      discount: 40,
      totalAmount: 500,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      orderStatus: 'Completed',
      deliveryType: 'pickup',
      phone: '9876500111',
      createdAt: orderDate,
    });

    await Offer.create({
      ownershipType: 'merchant',
      business: String(store._id),
      title: 'Festive ₹40 Off',
      discountType: 'fixed',
      discountValue: 40,
      couponCode: 'CRUST40',
      isActive: true,
    });

    await SupportTicket.create({
      ticketRef: 'TKT-BAK-9001',
      subject: 'Packaging note',
      description: 'Gift box requested',
      category: 'order_issue',
      priority: 'low',
      status: 'Resolved',
      createdBy: String(customer._id),
      createdByRole: 'customer',
      creatorDisplayName: customer.name,
      relatedBusiness: String(store._id),
      relatedOrder: String(order._id),
    });

    await LoyaltyAccount.create({
      customer: String(customer._id),
      referralCode: 'REFBAKASHA',
      availablePoints: 50,
      lifetimePointsEarned: 50,
      currentTier: 'silver',
    });

    await LoyaltyTransaction.create({
      customer: String(customer._id),
      type: 'earn_order',
      pointsDelta: 50,
      remainingPoints: 50,
      balanceAfter: 50,
      status: 'completed',
      source: 'order',
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      reason: 'Order reward earned',
      idempotencyKey: `earn:${order._id}`,
    });

    await AuditLog.create({
      actor: String(owner._id),
      actorRole: 'owner',
      action: 'backup_test.event',
      targetType: 'order',
      targetId: String(order._id),
      details: { note: 'audit-integrity-marker-771' },
    });

    // -------------------------------------------------------------------------
    // 3. Encrypted Backup Creation, Zero-Plaintext Leak & Integrity Checks
    // -------------------------------------------------------------------------
    const backup = await createEncryptedDatabaseBackup({
      mongoUri: SRC_DB_URI,
      backupDir: tempBackupDir,
      encryptionKey: STRONG_BACKUP_KEY,
      retentionDays: 30,
      retentionMaxCount: 5,
    });

    assert.equal(backup.verified, true);
    assert.equal(backup.sourceDatabase, SRC_DB_NAME);
    assert.ok(fs.existsSync(backup.archivePath));
    assert.ok(backup.collectionCount >= 10);
    assert.ok(backup.totalDocuments >= 11);

    // Ensure zero sensitive data or schema names appear unencrypted inside the archive bytes
    const rawArchiveText = fs.readFileSync(backup.archivePath).toString('utf8');
    assert.equal(rawArchiveText.includes('asha.backup.secret@example.com'), false);
    assert.equal(rawArchiveText.includes('LH-BAK-1001'), false);
    assert.equal(rawArchiveText.includes('audit-integrity-marker-771'), false);
    assert.equal(rawArchiveText.includes('supporttickets'), false);

    // Wrong encryption key must fail closed
    assert.throws(
      () =>
        verifyBackupArchive({
          archivePath: backup.archivePath,
          encryptionKey: 'f'.repeat(64),
        }),
      (err: any) => err instanceof BackupRecoveryError && err.code === 'DECRYPTION_FAILED'
    );

    // 1-byte tamper in ciphertext must fail GCM authentication
    const tamperedPath = path.join(tempBackupDir, 'tampered.lhbak.enc');
    const copyBuf = Buffer.from(fs.readFileSync(backup.archivePath));
    copyBuf[copyBuf.length - 5] ^= 0xff;
    fs.writeFileSync(tamperedPath, copyBuf);
    assert.throws(
      () =>
        verifyBackupArchive({
          archivePath: tamperedPath,
          encryptionKey: STRONG_BACKUP_KEY,
        }),
      (err: any) => err instanceof BackupRecoveryError && err.code === 'DECRYPTION_FAILED'
    );
    fs.unlinkSync(tamperedPath);

    // Retention pruning test: old archive + > maxCount pruning (keeping protected latest backup)
    const oldFile = path.join(tempBackupDir, 'localhub-backup-2020-01-01.lhbak.enc');
    fs.writeFileSync(oldFile, Buffer.from('stale'));
    const oldDate = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldFile, oldDate, oldDate);
    const pruned = applyBackupRetentionPolicy({
      backupDir: tempBackupDir,
      retentionDays: 30,
      retentionMaxCount: 5,
      protectArchivePath: backup.archivePath,
    });
    assert.ok(pruned.includes('localhub-backup-2020-01-01.lhbak.enc'));
    assert.ok(fs.existsSync(backup.archivePath));
    console.log('PASS [2]: Encrypted backup created, ciphertext zero-leak verified, tamper/wrong-key blocked & retention pruned');

    // -------------------------------------------------------------------------
    // 4. Safety Blocks Against Accidental Production / Source DB Overwrite
    // -------------------------------------------------------------------------
    await assert.rejects(
      () =>
        restoreEncryptedDatabaseBackup({
          archivePath: backup.archivePath,
          targetDatabase: SRC_DB_NAME,
          targetUri: SRC_DB_URI,
          encryptionKey: STRONG_BACKUP_KEY,
        }),
      (err: any) => err instanceof BackupRecoveryError && err.code === 'UNSAFE_TARGET_DATABASE'
    );

    await assert.rejects(
      () =>
        restoreEncryptedDatabaseBackup({
          archivePath: backup.archivePath,
          targetDatabase: 'localhub',
          targetUri: SRC_DB_URI,
          encryptionKey: STRONG_BACKUP_KEY,
        }),
      (err: any) => err instanceof BackupRecoveryError && err.code === 'UNSAFE_TARGET_DATABASE'
    );

    process.env.NODE_ENV = 'production';
    await assert.rejects(
      () =>
        restoreEncryptedDatabaseBackup({
          archivePath: backup.archivePath,
          targetDatabase: RESTORE_DB_NAME,
          targetUri: RESTORE_DB_URI,
          encryptionKey: STRONG_BACKUP_KEY,
        }),
      (err: any) => err instanceof BackupRecoveryError && err.code === 'PRODUCTION_RESTORE_BLOCKED'
    );
    process.env.NODE_ENV = 'test';
    console.log('PASS [3]: Unsafe source/production overwrite guards blocked restore cleanly');

    // -------------------------------------------------------------------------
    // 5. Restore Into Isolated Target DB & Verify Full Data + EJSON + Index Integrity
    // -------------------------------------------------------------------------
    const restoreRes = await restoreEncryptedDatabaseBackup({
      archivePath: backup.archivePath,
      targetDatabase: RESTORE_DB_NAME,
      targetUri: SRC_DB_URI,
      encryptionKey: STRONG_BACKUP_KEY,
      dropTargetCollections: true,
    });

    assert.equal(restoreRes.restored, true);
    assert.equal(restoreRes.integrityVerified, true);
    assert.equal(restoreRes.sourceDatabase, SRC_DB_NAME);
    assert.equal(restoreRes.targetDatabase, RESTORE_DB_NAME);
    assert.equal(restoreRes.totalDocumentsRestored, backup.totalDocuments);
    assert.ok(restoreRes.indexesRecreated >= 10);

    // Inspect restored documents directly in isolated RESTORE_DB_NAME
    restoreCheckConn = await mongoose.createConnection(RESTORE_DB_URI).asPromise();
    const rDb = restoreCheckConn.db!;

    const [
      restoredUser,
      restoredStore,
      restoredProduct,
      restoredOrder,
      restoredTicket,
      restoredLoyalty,
      restoredAudit,
      restoredOrderIndexes,
    ] = await Promise.all([
      rDb.collection('users').findOne({ email: 'asha.backup.secret@example.com' }),
      rDb.collection('businesses').findOne({ slug: 'golden-crust-backup-test' }),
      rDb.collection('products').findOne({ sku: 'BAK-BUN-MAIN' }),
      rDb.collection('orders').findOne({ orderNumber: 'LH-BAK-1001' }),
      rDb.collection('supporttickets').findOne({ ticketRef: 'TKT-BAK-9001' }),
      rDb.collection('loyaltyaccounts').findOne({ referralCode: 'REFBAKASHA' }),
      rDb.collection('auditlogs').findOne({ action: 'backup_test.event' }),
      rDb.collection('orders').listIndexes().toArray(),
    ]);

    assert.ok(restoredUser);
    assert.ok(restoredStore);
    assert.ok(restoredProduct);
    assert.equal((restoredProduct as any).variants?.[0]?.sku, 'BAK-BUN-4');
    assert.ok(restoredOrder);
    assert.equal((restoredOrder as any).totalAmount, 500);
    assert.ok((restoredOrder as any).createdAt instanceof Date, 'EJSON must restore Date types accurately');
    assert.equal((restoredOrder as any).createdAt.toISOString(), orderDate.toISOString());
    assert.ok(restoredTicket);
    assert.equal((restoredLoyalty as any).availablePoints, 50);
    assert.equal((restoredAudit as any).details?.note, 'audit-integrity-marker-771');
    assert.ok(
      restoredOrderIndexes.some((idx: any) => idx.key?.orderNumber === 1 && idx.unique === true),
      'Restored orders collection must preserve unique orderNumber index'
    );

    // Verify source database remained untouched
    assert.equal(await Order.countDocuments({ orderNumber: 'LH-BAK-1001' }), 1);
    assert.equal(await User.countDocuments({}), 2);
    console.log('PASS [4]: Isolated restore into localhub_test_backup_restore verified 100% document, Date EJSON, and index fidelity');

    console.log('\nALL DATABASE BACKUP & RECOVERY TESTS PASSED!');
  } finally {
    process.env.NODE_ENV = 'test';
    if (restoreCheckConn) {
      await restoreCheckConn.dropDatabase().catch(() => {});
      await restoreCheckConn.close().catch(() => {});
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
    }
    fs.rmSync(tempBackupDir, { recursive: true, force: true });
  }
}

runBackupRecoveryTests().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
