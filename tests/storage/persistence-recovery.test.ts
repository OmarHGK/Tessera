import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStorageService } from '../../electron/storage';
import type { StorageService } from '../../electron/types';
import type { InkObject, TextObject } from '../../src/types/document';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import { DEFAULT_PRESSURE_CURVE } from '../../src/types/tools';

const tempDirs: string[] = [];
const openServices: StorageService[] = [];

async function createTempEnv(): Promise<{
  rootDir: string;
  storageRoot: string;
  userDataPath: string;
}> {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-persist-'));
  tempDirs.push(rootDir);
  return {
    rootDir,
    storageRoot: path.join(rootDir, 'TesseraData'),
    userDataPath: path.join(rootDir, 'UserData'),
  };
}

async function openStorage(
  storageRoot: string,
  userDataPath: string,
): Promise<StorageService> {
  const svc = await createStorageService({
    defaultStorageRoot: storageRoot,
    userDataPath,
  });
  openServices.push(svc);
  return svc;
}

function makeTextObject(id: string, content: string): TextObject {
  const now = new Date().toISOString();
  return {
    id,
    type: 'text',
    x: 40,
    y: 80,
    width: 260,
    height: 64,
    rotation: 0,
    zIndex: 0,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    content,
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: 500,
    align: 'left',
    color: '#0F172A',
    backgroundColor: null,
    padding: 8,
    autoHeight: true,
  };
}

function makeInkObject(id: string): InkObject {
  const now = new Date().toISOString();
  return {
    id,
    type: 'ink',
    x: 120,
    y: 200,
    width: 80,
    height: 40,
    rotation: 0,
    zIndex: 1,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    toolPreset: 'fountain',
    color: '#1E293B',
    minWidth: 1.2,
    maxWidth: 4.5,
    smoothing: 0.45,
    pressureCurve: { ...DEFAULT_PRESSURE_CURVE },
    taper: { start: 0.1, end: 0.25, easing: 'ease-out' },
    nibAngle: Math.PI / 6,
    points: [
      { x: 0, y: 0, pressure: 0.4, tiltX: 10, tiltY: -5, timestamp: 0 },
      { x: 40, y: 20, pressure: 0.85, tiltX: 12, tiltY: -4, timestamp: 16 },
      { x: 80, y: 40, pressure: 0.3, tiltX: 8, tiltY: -6, timestamp: 32 },
    ],
  };
}

afterEach(async () => {
  while (openServices.length > 0) {
    const svc = openServices.pop();
    if (svc) {
      await svc.close().catch(() => {});
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe('Tessera Storage — Atomic Persistence, Checksums, Backups & Crash Recovery', () => {
  it('persists atomic saves across full service restart with verified SHA-256 checksums', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc1 = await openStorage(storageRoot, userDataPath);

    const nb = await svc1.library.createNotebook({ name: 'Calculus' });
    const board = await svc1.library.createBoard({
      notebookId: nb.id,
      title: 'Stokes Theorem',
      presetId: 'mathematics',
    });

    const loaded1 = await svc1.board.load(board.id);
    const txt = makeTextObject('t-1', 'Integral over boundary equals curl over surface');
    const ink = makeInkObject('ink-1');
    loaded1.document.camera = { x: 250, y: -140, zoom: 1.75 };
    loaded1.document.objects = { [txt.id]: txt, [ink.id]: ink };
    loaded1.document.objectOrder = [txt.id, ink.id];

    const saveRes = await svc1.board.save(loaded1.document);
    expect(saveRes.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(saveRes.objectCount).toBe(2);
    expect(saveRes.fileSizeBytes).toBeGreaterThan(100);

    // Save a board thumbnail as well
    const tinyPngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const thumbUrl = await svc1.board.saveThumbnail(board.id, tinyPngBase64);
    expect(thumbUrl).toBe(`tessera-asset://thumbnail-${board.id}`);

    const resolvedThumb = await svc1.resolveAssetFile(`thumbnail-${board.id}`);
    expect(resolvedThumb).not.toBeNull();
    expect(resolvedThumb?.mimeType).toBe('image/png');

    await svc1.close();
    // Double close must be safely idempotent
    await svc1.close();

    // Reopen fresh StorageService instance on the exact same storage directory
    const svc2 = await openStorage(storageRoot, userDataPath);
    const integrity = await svc2.board.verifyIntegrity(board.id);
    expect(integrity.exists).toBe(true);
    expect(integrity.validJson).toBe(true);
    expect(integrity.schemaValid).toBe(true);
    expect(integrity.checksumValid).toBe(true);
    expect(integrity.actualChecksum).toBe(saveRes.checksum);

    const loaded2 = await svc2.board.load(board.id);
    expect(loaded2.checksumValid).toBe(true);
    expect(loaded2.recoveredFromBackup).toBe(false);
    expect(loaded2.document.camera).toEqual({ x: 250, y: -140, zoom: 1.75 });
    expect(Object.keys(loaded2.document.objects)).toHaveLength(2);
    expect((loaded2.document.objects['t-1'] as TextObject).content).toBe(
      'Integral over boundary equals curl over surface',
    );
    expect(loaded2.meta.thumbnailPath).toBe(`tessera-asset://thumbnail-${board.id}`);
  });

  it('reports accurate verifyIntegrity failures for missing, truncated, bad-schema, and tampered files', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const nb = await svc.library.createNotebook({ name: 'Integrity' });
    const board = await svc.library.createBoard({
      notebookId: nb.id,
      title: 'Checksums',
    });
    const absPath = path.join(storageRoot, board.filePath);

    // 1. Valid initially
    const ok = await svc.board.verifyIntegrity(board.id);
    expect(ok).toMatchObject({
      exists: true,
      validJson: true,
      schemaValid: true,
      checksumValid: true,
    });

    // 2. Tampered JSON payload (valid JSON + schema, invalid SHA-256)
    const raw = await fs.readFile(absPath, 'utf8');
    const tampered = JSON.parse(raw);
    tampered.title = 'Silently Corrupted Title';
    await fs.writeFile(absPath, JSON.stringify(tampered), 'utf8');

    const badChecksum = await svc.board.verifyIntegrity(board.id);
    expect(badChecksum.exists).toBe(true);
    expect(badChecksum.validJson).toBe(true);
    expect(badChecksum.schemaValid).toBe(true);
    expect(badChecksum.checksumValid).toBe(false);
    expect(badChecksum.error).toMatch(/checksum/i);

    // 3. Invalid schemaVersion
    tampered.schemaVersion = 999;
    await fs.writeFile(absPath, JSON.stringify(tampered), 'utf8');
    const badSchema = await svc.board.verifyIntegrity(board.id);
    expect(badSchema.validJson).toBe(true);
    expect(badSchema.schemaValid).toBe(false);
    expect(badSchema.checksumValid).toBe(false);

    // 4. Truncated / invalid JSON
    await fs.writeFile(absPath, '{"schemaVersion":1,"title":"trunc', 'utf8');
    const badJson = await svc.board.verifyIntegrity(board.id);
    expect(badJson.exists).toBe(true);
    expect(badJson.validJson).toBe(false);
    expect(badJson.schemaValid).toBe(false);
    expect(badJson.checksumValid).toBe(false);

    // 5. Missing file
    await fs.unlink(absPath);
    const missing = await svc.board.verifyIntegrity(board.id);
    expect(missing.exists).toBe(false);
    expect(missing.checksumValid).toBe(false);
  });

  it('auto-recovers from newest valid backup on corruption, preserves corrupt file, and skips corrupt backups', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const nb = await svc.library.createNotebook({ name: 'Recovery' });
    const board = await svc.library.createBoard({
      notebookId: nb.id,
      title: 'Critical Notes',
    });

    // Save v1 and create explicit manual backup
    const v1 = await svc.board.load(board.id);
    v1.document.objects = { 't-1': makeTextObject('t-1', 'Version 1 Safe') };
    v1.document.objectOrder = ['t-1'];
    await svc.board.save(v1.document);
    const backup1 = await svc.board.createBackup(board.id, 'manual');

    // Save v2 and create a second backup that we will ALSO corrupt
    await new Promise((r) => setTimeout(r, 15));
    const v2 = await svc.board.load(board.id);
    v2.document.objects = { 't-2': makeTextObject('t-2', 'Version 2 Newest') };
    v2.document.objectOrder = ['t-2'];
    await svc.board.save(v2.document);
    const backup2 = await svc.board.createBackup(board.id, 'manual');

    // Corrupt BOTH the live file AND the newest backup (backup2)
    const liveAbs = path.join(storageRoot, board.filePath);
    await fs.writeFile(liveAbs, '<<<CORRUPTED LIVE BYTES>>>', 'utf8');
    await fs.writeFile(
      path.join(storageRoot, backup2.filePath),
      '<<<CORRUPTED BACKUP2>>>',
      'utf8',
    );

    // Loading must preserve the corrupt live file, skip corrupt backup2, and recover backup1!
    const recovered = await svc.board.load(board.id);
    expect(recovered.checksumValid).toBe(false);
    expect(recovered.recoveredFromBackup).toBe(true);
    expect(recovered.recoveryMessage).toContain('Recovered board');
    expect((recovered.document.objects['t-1'] as TextObject).content).toBe(
      'Version 1 Safe',
    );
    expect(backup1.id).toBeTruthy();

    // Corrupt file must be preserved under Backups/<boardId>/corrupt-*.tessera
    const backupFiles = await fs.readdir(
      path.join(storageRoot, 'Backups', board.id),
    );
    const corruptCopies = backupFiles.filter((f) => f.startsWith('corrupt-'));
    expect(corruptCopies.length).toBeGreaterThanOrEqual(1);
    const savedCorruptContent = await fs.readFile(
      path.join(storageRoot, 'Backups', board.id, corruptCopies[0]),
      'utf8',
    );
    expect(savedCorruptContent).toBe('<<<CORRUPTED LIVE BYTES>>>');

    // Subsequent load & verifyIntegrity must now succeed cleanly
    const afterRecovery = await svc.board.load(board.id);
    expect(afterRecovery.checksumValid).toBe(true);
    expect(afterRecovery.recoveredFromBackup).toBe(false);
    const integrity = await svc.board.verifyIntegrity(board.id);
    expect(integrity.checksumValid).toBe(true);
  });

  it('throws a clear error and preserves corrupt bytes when NO valid backup exists', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    await svc.settings.update({
      backupSettings: {
        ...DEFAULT_APP_SETTINGS.backupSettings,
        autoBackupEnabled: false,
        backupOnClose: false,
      },
    });

    const nb = await svc.library.createNotebook({ name: 'NoBackup' });
    const board = await svc.library.createBoard({
      notebookId: nb.id,
      title: 'Unbacked Board',
    });

    const absPath = path.join(storageRoot, board.filePath);
    await fs.writeFile(absPath, '{truncated json', 'utf8');

    await expect(svc.board.load(board.id)).rejects.toThrow(
      /No valid backup was found/i,
    );

    // Must still preserve the corrupt bytes on disk (never silently discard)
    const backupDir = path.join(storageRoot, 'Backups', board.id);
    const files = await fs.readdir(backupDir);
    expect(files.some((f) => f.startsWith('corrupt-'))).toBe(true);
  });

  it('enforces maxBackupsPerBoard rolling retention and saves a pre-recovery safety backup on restoreBackup', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    await svc.settings.update({
      backupSettings: {
        ...DEFAULT_APP_SETTINGS.backupSettings,
        autoBackupEnabled: false,
        maxBackupsPerBoard: 3,
      },
    });

    const nb = await svc.library.createNotebook({ name: 'Retention' });
    const board = await svc.library.createBoard({
      notebookId: nb.id,
      title: 'Versioned Board',
    });

    const createdBackups = [];
    for (let i = 1; i <= 5; i++) {
      await new Promise((r) => setTimeout(r, 12));
      const loaded = await svc.board.load(board.id);
      loaded.document.objects = {
        [`t-${i}`]: makeTextObject(`t-${i}`, `Revision ${i}`),
      };
      loaded.document.objectOrder = [`t-${i}`];
      await svc.board.save(loaded.document);
      createdBackups.push(await svc.board.createBackup(board.id, 'manual'));
    }

    // Only the newest 3 backups should remain in DB and on disk
    const remaining = await svc.board.listBackups(board.id);
    expect(remaining).toHaveLength(3);
    expect(remaining.map((b) => b.id)).toEqual([
      createdBackups[4].id,
      createdBackups[3].id,
      createdBackups[2].id,
    ]);

    // Old pruned files must be removed from disk
    await expect(
      fs.access(path.join(storageRoot, createdBackups[0].filePath)),
    ).rejects.toThrow();

    // Increase limit so we can verify restoreBackup creates a pre-recovery safety backup
    await svc.settings.update({
      backupSettings: {
        ...DEFAULT_APP_SETTINGS.backupSettings,
        autoBackupEnabled: false,
        maxBackupsPerBoard: 10,
      },
    });

    const restored = await svc.board.restoreBackup(createdBackups[2].id);
    expect(restored.recoveredFromBackup).toBe(true);
    expect((restored.document.objects['t-3'] as TextObject).content).toBe(
      'Revision 3',
    );

    const backupsAfterRestore = await svc.board.listBackups(board.id);
    expect(
      backupsAfterRestore.some((b) => b.reason === 'pre-recovery'),
    ).toBe(true);
  });

  it('supports native .tessera export and validated import with fresh IDs and corruption rejection', async () => {
    const { rootDir, storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const nbSource = await svc.library.createNotebook({ name: 'Source' });
    const nbTarget = await svc.library.createNotebook({ name: 'Imported' });
    const secTarget = await svc.library.createSection({
      notebookId: nbTarget.id,
      name: 'Inbox',
    });

    const srcBoard = await svc.library.createBoard({
      notebookId: nbSource.id,
      title: 'Exportable Spec',
      tags: ['spec', 'v1'],
    });
    const loadedSrc = await svc.board.load(srcBoard.id);
    loadedSrc.document.objects = { 'txt-orig': makeTextObject('txt-orig', 'Hello native export') };
    loadedSrc.document.objectOrder = ['txt-orig'];
    await svc.board.save(loadedSrc.document);

    const exportPath = path.join(rootDir, 'exported-spec.tessera');
    const expRes = await svc.board.exportNative(srcBoard.id, exportPath);
    expect(expRes.success).toBe(true);
    expect(expRes.byteSize).toBeGreaterThan(100);

    // Import into target notebook/section
    const importedMeta = await svc.board.importNative(
      exportPath,
      nbTarget.id,
      secTarget.id,
    );
    expect(importedMeta.id).not.toBe(srcBoard.id);
    expect(importedMeta.notebookId).toBe(nbTarget.id);
    expect(importedMeta.sectionId).toBe(secTarget.id);
    expect(importedMeta.title).toBe('Exportable Spec');
    expect(importedMeta.objectCount).toBe(1);

    const loadedImported = await svc.board.load(importedMeta.id);
    expect(loadedImported.checksumValid).toBe(true);
    const importedObjIds = Object.keys(loadedImported.document.objects);
    expect(importedObjIds).toHaveLength(1);
    expect(importedObjIds[0]).not.toBe('txt-orig');
    expect((loadedImported.document.objects[importedObjIds[0]] as TextObject).content).toBe(
      'Hello native export',
    );

    // Reject tampered native file (checksum mismatch)
    const tamperedPath = path.join(rootDir, 'tampered.tessera');
    const parsedExport = JSON.parse(await fs.readFile(exportPath, 'utf8'));
    parsedExport.title = 'Tampered!';
    await fs.writeFile(tamperedPath, JSON.stringify(parsedExport), 'utf8');
    await expect(
      svc.board.importNative(tamperedPath, nbTarget.id),
    ).rejects.toThrow(/checksum mismatch/i);

    // Reject unsupported schema version
    const unsupportedPath = path.join(rootDir, 'v99.tessera');
    parsedExport.schemaVersion = 99;
    delete parsedExport.metadata.checksum;
    await fs.writeFile(unsupportedPath, JSON.stringify(parsedExport), 'utf8');
    await expect(
      svc.board.importNative(unsupportedPath, nbTarget.id),
    ).rejects.toThrow(/Unsupported schemaVersion/i);

    // Reject invalid JSON
    const badJsonPath = path.join(rootDir, 'broken.tessera');
    await fs.writeFile(badJsonPath, 'not-json-at-all', 'utf8');
    await expect(
      svc.board.importNative(badJsonPath, nbTarget.id),
    ).rejects.toThrow(/not valid JSON/i);
  });

  it('recovers missing .tessera files from backup, creates backupOnClose on shutdown, and cleans files on deleteBoard', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc1 = await openStorage(storageRoot, userDataPath);

    // Disable autoBackup on save, keep backupOnClose enabled
    await svc1.settings.update({
      backupSettings: {
        ...DEFAULT_APP_SETTINGS.backupSettings,
        autoBackupEnabled: false,
        backupOnClose: true,
      },
    });

    const nb = await svc1.library.createNotebook({ name: 'Lifecycle' });
    const board = await svc1.library.createBoard({
      notebookId: nb.id,
      title: 'Close Backup Board',
    });
    const loaded = await svc1.board.load(board.id);
    loaded.document.objects = { 't-close': makeTextObject('t-close', 'Saved before close') };
    loaded.document.objectOrder = ['t-close'];
    await svc1.board.save(loaded.document);
    await svc1.library.recordBoardOpened(board.id);

    // Before close, no backup exists yet
    expect(await svc1.board.listBackups(board.id)).toHaveLength(0);

    // Close triggers backupOnClose
    await svc1.close();

    // Simulate external deletion of live .tessera file while app is closed
    const absPath = path.join(storageRoot, board.filePath);
    await fs.unlink(absPath);

    // Reopen service and load -> should auto-recover from the close-time backup!
    const svc2 = await openStorage(storageRoot, userDataPath);
    const recovered = await svc2.board.load(board.id);
    expect(recovered.recoveredFromBackup).toBe(true);
    expect(recovered.checksumValid).toBe(false);
    expect((recovered.document.objects['t-close'] as TextObject).content).toBe(
      'Saved before close',
    );

    // Save thumbnail then delete board -> removes file, backups dir, thumbnail, and clears lastOpenedBoardId
    const tinyPng =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await svc2.board.saveThumbnail(board.id, tinyPng);
    expect(await svc2.resolveAssetFile(`thumbnail-${board.id}`)).not.toBeNull();

    await svc2.library.deleteBoard(board.id);
    await expect(fs.access(absPath)).rejects.toThrow();
    await expect(
      fs.access(path.join(storageRoot, 'Backups', board.id)),
    ).rejects.toThrow();
    expect(await svc2.resolveAssetFile(`thumbnail-${board.id}`)).toBeNull();
    expect((await svc2.settings.get()).lastOpenedBoardId).toBeNull();
  });
});
