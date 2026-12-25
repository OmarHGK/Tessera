import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStorageService } from '../../electron/storage';
import { detectImageDimensions } from '../../electron/storage/imageDimensions';
import { normalizeSettings } from '../../electron/storage/settingsStore';
import {
  loadWindowState,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  saveWindowStateSync,
} from '../../electron/windowState';
import {
  validateAppSettings,
  validatePenPinnedColors,
} from '../../electron/storage/validation';
import type { StorageService } from '../../electron/types';
import type { ImageObject } from '../../src/types/document';
import type { DeepPartial } from '../../src/types/ipc';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../../src/types/settings';
import {
  DEFAULT_PEN_PINNED_COLORS,
  INK_TOOLS,
  MAX_PEN_PINNED_COLORS,
} from '../../src/types/tools';

const tempDirs: string[] = [];
const openServices: StorageService[] = [];

async function createTempEnv(): Promise<{
  rootDir: string;
  storageRoot: string;
  userDataPath: string;
}> {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-assets-'));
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

function createMinimalPng(width: number, height: number): Uint8Array {
  const buf = Buffer.alloc(33);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length = 13
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  return new Uint8Array(buf);
}

function createMinimalJpeg(width: number, height: number): Uint8Array {
  // SOI + APP0 (length 6) + SOF0 (length 11) + EOI
  const buf = Buffer.alloc(2 + 8 + 13 + 2);
  let o = 0;
  buf[o++] = 0xff;
  buf[o++] = 0xd8; // SOI
  buf[o++] = 0xff;
  buf[o++] = 0xe0; // APP0
  buf.writeUInt16BE(6, o);
  o += 2;
  o += 4; // 4 bytes payload
  buf[o++] = 0xff;
  buf[o++] = 0xc0; // SOF0
  buf.writeUInt16BE(11, o);
  o += 2;
  buf[o++] = 8; // precision
  buf.writeUInt16BE(height, o);
  o += 2;
  buf.writeUInt16BE(width, o);
  o += 2;
  buf[o++] = 3; // components
  o += 3;
  buf[o++] = 0xff;
  buf[o++] = 0xd9; // EOI
  return new Uint8Array(buf);
}

function createMinimalWebpVp8x(width: number, height: number): Uint8Array {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return new Uint8Array(buf);
}

function createMinimalWebpVp8l(width: number, height: number): Uint8Array {
  const buf = Buffer.alloc(25);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(17, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(5, 16);
  buf[20] = 0x2f; // VP8L signature
  const w = width - 1;
  const h = height - 1;
  buf[21] = w & 0xff;
  buf[22] = ((w >> 8) & 0x3f) | ((h & 0x03) << 6);
  buf[23] = (h >> 2) & 0xff;
  buf[24] = (h >> 10) & 0x0f;
  return new Uint8Array(buf);
}

function createMinimalWebpVp8(width: number, height: number): Uint8Array {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf.writeUInt16LE(width, 26);
  buf.writeUInt16LE(height, 28);
  return new Uint8Array(buf);
}

function createMinimalGif(width: number, height: number): Uint8Array {
  const buf = Buffer.alloc(10);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return new Uint8Array(buf);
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

describe('Tessera Storage — Image Dimensions, Local Assets, Settings & Storage Relocation', () => {
  it('parses PNG, JPEG, WebP (VP8X & VP8L), and SVG image dimensions accurately in pure TS', () => {
    expect(detectImageDimensions(createMinimalPng(1920, 1080), 'image/png')).toEqual({
      width: 1920,
      height: 1080,
    });
    expect(detectImageDimensions(createMinimalJpeg(800, 600), 'image/jpeg')).toEqual({
      width: 800,
      height: 600,
    });
    expect(detectImageDimensions(createMinimalWebpVp8x(1280, 720), 'image/webp')).toEqual({
      width: 1280,
      height: 720,
    });
    expect(detectImageDimensions(createMinimalWebpVp8l(640, 480), 'image/webp')).toEqual({
      width: 640,
      height: 480,
    });
    expect(detectImageDimensions(createMinimalWebpVp8(1024, 768), 'image/webp')).toEqual({
      width: 1024,
      height: 768,
    });
    expect(detectImageDimensions(createMinimalGif(200, 150), 'image/gif')).toEqual({
      width: 200,
      height: 150,
    });

    const svgExplicit = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320px" height="240px"></svg>',
    );
    expect(detectImageDimensions(svgExplicit, 'image/svg+xml')).toEqual({
      width: 320,
      height: 240,
    });

    const svgViewBox = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 384"></svg>',
    );
    expect(detectImageDimensions(svgViewBox, 'image/svg+xml')).toEqual({
      width: 512,
      height: 384,
    });
  });

  it('imports assets from buffer/path, resolves custom protocol files, and prunes only unreferenced assets', async () => {
    const { rootDir, storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    // 1. Import from buffer (PNG)
    const pngBytes = createMinimalPng(640, 480);
    const usedImg = await svc.assets.importFromBuffer({
      data: pngBytes,
      fileName: 'diagram.png',
      mimeType: 'image/png',
    });
    expect(usedImg.width).toBe(640);
    expect(usedImg.height).toBe(480);
    expect(usedImg.byteSize).toBe(pngBytes.byteLength);
    expect(usedImg.relativePath).toMatch(/^Assets\/.+\.png$/);

    // 2. Import from path (SVG)
    const externalSvgPath = path.join(rootDir, 'schematic.svg');
    await fs.writeFile(
      externalSvgPath,
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"></svg>',
      'utf8',
    );
    const bgAsset = await svc.assets.importFromPath(externalSvgPath);
    expect(bgAsset.mimeType).toBe('image/svg+xml');
    expect(bgAsset.width).toBe(400);
    expect(bgAsset.height).toBe(200);

    // 3. Import an orphaned asset that no board references
    const orphanBytes = createMinimalJpeg(300, 200);
    const orphanAsset = await svc.assets.importFromBuffer({
      data: orphanBytes,
      fileName: 'orphan.jpg',
      mimeType: 'image/jpeg',
    });

    // Verify reads & custom protocol resolution
    const readBack = await svc.assets.readAsBuffer(usedImg.assetId);
    expect(readBack).not.toBeNull();
    expect(readBack?.data.byteLength).toBe(pngBytes.byteLength);
    expect(readBack?.fileName).toBe('diagram.png');

    const dataUrl = await svc.assets.readAsDataUrl(usedImg.assetId);
    expect(dataUrl?.startsWith('data:image/png;base64,')).toBe(true);

    const assetUrl = await svc.assets.getAssetUrl(usedImg.assetId);
    expect(assetUrl).toBe(`tessera-asset://${usedImg.assetId}`);

    const resolved = await svc.resolveAssetFile(usedImg.assetId);
    expect(resolved).not.toBeNull();
    expect(resolved?.mimeType).toBe('image/png');
    expect(resolved?.absolutePath).toBe(path.join(storageRoot, usedImg.relativePath));

    // Verify case-insensitive resolution (URL hostnames are lowercased) & traversal rejection
    const resolvedUpper = await svc.resolveAssetFile(usedImg.assetId.toUpperCase());
    expect(resolvedUpper?.absolutePath).toBe(resolved?.absolutePath);
    expect(await svc.resolveAssetFile('thumbnail-../../Settings/settings.json')).toBeNull();

    // Attach usedImg (as ImageObject) and bgAsset (as BoardBackground image) to Welcome Canvas
    const tree = await svc.library.getTree();
    const welcomeId = tree.notebooks[0].directBoards[0].id;
    const loaded = await svc.board.load(welcomeId);
    const now = new Date().toISOString();
    const imgObj: ImageObject = {
      id: 'img-ref-1',
      type: 'image',
      x: 0,
      y: 0,
      width: 640,
      height: 480,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      assetId: usedImg.assetId,
      naturalWidth: 640,
      naturalHeight: 480,
      kind: 'image',
    };
    loaded.document.objects = { [imgObj.id]: imgObj };
    loaded.document.objectOrder = [imgObj.id];
    loaded.document.background.backgroundImageAssetId = bgAsset.assetId;
    await svc.board.save(loaded.document);

    // Prune unused assets: orphanAsset should be deleted, usedImg & bgAsset kept!
    const cleanup = await svc.assets.deleteUnused();
    expect(cleanup.deletedCount).toBe(1);
    expect(cleanup.freedBytes).toBe(orphanBytes.byteLength);

    expect(await svc.assets.readAsBuffer(orphanAsset.assetId)).toBeNull();
    expect(await svc.assets.readAsBuffer(usedImg.assetId)).not.toBeNull();
    expect(await svc.assets.readAsBuffer(bgAsset.assetId)).not.toBeNull();
  });

  it('persists deep-merged settings across restarts, resets cleanly, and recovers corrupt settings.json', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc1 = await openStorage(storageRoot, userDataPath);

    const partialPatch = {
      appTheme: 'dark',
      canvasDefaults: { snapToGrid: true, showCoordinates: true },
      sidebarBehavior: { width: 310, showRecentCount: 10 },
    } as unknown as DeepPartial<AppSettings>;
    const updated = await svc1.settings.update(partialPatch);
    expect(updated.appTheme).toBe('dark');
    expect(updated.canvasDefaults.snapToGrid).toBe(true);
    expect(updated.canvasDefaults.snapToObjects).toBe(
      DEFAULT_APP_SETTINGS.canvasDefaults.snapToObjects,
    );
    expect(updated.sidebarBehavior.width).toBe(310);
    expect(updated.storageLocation).toBe(path.resolve(storageRoot));

    await svc1.close();

    // Restart and verify persisted settings
    const svc2 = await openStorage(storageRoot, userDataPath);
    const reloaded = await svc2.settings.get();
    expect(reloaded.appTheme).toBe('dark');
    expect(reloaded.canvasDefaults.snapToGrid).toBe(true);
    expect(reloaded.sidebarBehavior.width).toBe(310);

    // Reset restores defaults while preserving storageLocation
    const reset = await svc2.settings.reset();
    expect(reset.appTheme).toBe(DEFAULT_APP_SETTINGS.appTheme);
    expect(reset.canvasDefaults.snapToGrid).toBe(false);
    expect(reset.storageLocation).toBe(path.resolve(storageRoot));
    await svc2.close();

    // Corrupt settings.json on disk -> startup preserves corrupt copy & recovers defaults
    await fs.writeFile(
      path.join(storageRoot, 'Settings', 'settings.json'),
      '{broken settings',
      'utf8',
    );
    const svc3 = await openStorage(storageRoot, userDataPath);
    const recoveredSettings = await svc3.settings.get();
    expect(recoveredSettings.schemaVersion).toBe(1);
    const settingsDirFiles = await fs.readdir(path.join(storageRoot, 'Settings'));
    expect(settingsDirFiles.some((f) => f.startsWith('settings.corrupt-'))).toBe(
      true,
    );
  });

  it('relocates storage with full migration, updates bootstrap.json, and persists across restarts', async () => {
    const { rootDir, storageRoot, userDataPath } = await createTempEnv();
    const svc1 = await openStorage(storageRoot, userDataPath);

    // Create rich workspace state before relocating
    const nb = await svc1.library.createNotebook({ name: 'Relocation Test' });
    const board = await svc1.library.createBoard({
      notebookId: nb.id,
      title: 'Portable Architecture',
      tags: ['migration'],
    });
    const png = await svc1.assets.importFromBuffer({
      data: createMinimalPng(256, 256),
      fileName: 'logo.png',
      mimeType: 'image/png',
    });
    const loaded = await svc1.board.load(board.id);
    loaded.document.background.backgroundImageAssetId = png.assetId;
    await svc1.board.save(loaded.document);
    await svc1.board.createBackup(board.id, 'manual');
    await svc1.settings.update({ appTheme: 'dark' });

    // Relocating into a subdirectory of the current root must be rejected safely
    await expect(
      svc1.settings.changeStorageLocation(path.join(storageRoot, 'Nested'), true),
    ).rejects.toThrow(/inside the current storage directory/i);

    // Relocate to a brand-new sibling directory with migration
    const newStorageRoot = path.join(rootDir, 'RelocatedTessera');
    const result = await svc1.settings.changeStorageLocation(newStorageRoot, true);
    expect(result.storageLocation).toBe(path.resolve(newStorageRoot));
    expect(result.migratedFiles).toBeGreaterThanOrEqual(4);
    expect(svc1.getStorageLocation()).toBe(path.resolve(newStorageRoot));

    // Verify bootstrap.json points to newStorageRoot
    const bootstrapRaw = await fs.readFile(
      path.join(userDataPath, 'bootstrap.json'),
      'utf8',
    );
    const bootstrap = JSON.parse(bootstrapRaw);
    expect(bootstrap.storageLocation).toBe(path.resolve(newStorageRoot));

    // Verify data works immediately after relocation
    const relocatedLoad = await svc1.board.load(board.id);
    expect(relocatedLoad.checksumValid).toBe(true);
    expect(relocatedLoad.document.background.backgroundImageAssetId).toBe(
      png.assetId,
    );
    const relocatedAsset = await svc1.assets.readAsBuffer(png.assetId);
    expect(relocatedAsset?.data.byteLength).toBe(33);

    await svc1.close();

    // Restart with the ORIGINAL defaultStorageRoot + same userDataPath:
    // bootstrap.json must automatically route startup to newStorageRoot!
    const svc2 = await openStorage(storageRoot, userDataPath);
    expect(svc2.getStorageLocation()).toBe(path.resolve(newStorageRoot));

    const restartedSettings = await svc2.settings.get();
    expect(restartedSettings.appTheme).toBe('dark');
    expect(restartedSettings.storageLocation).toBe(path.resolve(newStorageRoot));

    const restartedTree = await svc2.library.getTree();
    expect(
      restartedTree.notebooks.some((n) => n.notebook.name === 'Relocation Test'),
    ).toBe(true);
    const restartedBackups = await svc2.board.listBackups(board.id);
    expect(restartedBackups.length).toBeGreaterThanOrEqual(1);

    // Also test non-migrating relocation to a fresh clean directory
    const freshRoot = path.join(rootDir, 'FreshEmptyRoot');
    const freshResult = await svc2.settings.changeStorageLocation(freshRoot, false);
    expect(freshResult.storageLocation).toBe(path.resolve(freshRoot));
    expect(freshResult.migratedFiles).toBe(0);
    const freshTree = await svc2.library.getTree();
    expect(freshTree.notebooks).toHaveLength(1);
    expect(freshTree.notebooks[0].notebook.name).toBe('Workspace');
  });

  it('validates, persists, sanitizes, and backward-compatibly migrates per-pen pinned colors in settings.json', async () => {
    // 1. Validation helpers
    expect(
      validatePenPinnedColors({
        ballpoint: ['#1C2430', '#abc'],
        highlighter: ['#FACC15'],
      }),
    ).toEqual({ valid: true, errors: [] });

    const invalidPinned = validatePenPinnedColors({
      ballpoint: [],
      highlighter: ['#FACC15', 'not-a-color', '123456'],
      marker: Array.from(
        { length: MAX_PEN_PINNED_COLORS + 1 },
        (_, i) => `#${String(i).padStart(6, '0')}`,
      ),
      unknownPen: ['#000000'],
    });
    expect(invalidPinned.valid).toBe(false);
    expect(invalidPinned.errors.length).toBeGreaterThanOrEqual(5);

    // Legacy settings without `penPinnedColors` still pass schema validation
    expect(
      validateAppSettings({
        schemaVersion: 1,
        appTheme: 'dark',
      }).valid,
    ).toBe(true);

    // 2. Backward-compatible migration of a legacy settings.json lacking `penPinnedColors`
    const { storageRoot, userDataPath } = await createTempEnv();
    await fs.mkdir(path.join(storageRoot, 'Settings'), { recursive: true });
    const legacySettings = {
      schemaVersion: 1,
      appTheme: 'dark',
      canvasDefaults: { snapToGrid: true },
    };
    await fs.writeFile(
      path.join(storageRoot, 'Settings', 'settings.json'),
      JSON.stringify(legacySettings, null, 2),
      'utf8',
    );

    const svc1 = await openStorage(storageRoot, userDataPath);
    const migrated = await svc1.settings.get();
    expect(migrated.appTheme).toBe('dark');
    expect(migrated.canvasDefaults.snapToGrid).toBe(true);
    for (const tool of INK_TOOLS) {
      expect(migrated.penPinnedColors[tool]).toEqual([
        ...DEFAULT_PEN_PINNED_COLORS[tool],
      ]);
    }

    // 3. Persist custom per-pen pinned colors across restart
    const updated = await svc1.settings.update({
      penPinnedColors: {
        ballpoint: ['#0f766e', '#e11d48'],
        highlighter: ['#fef08a', '#bbf7d0', '#bfdbfe'],
      },
    });
    expect(updated.penPinnedColors.ballpoint).toEqual(['#0F766E', '#E11D48']);
    expect(updated.penPinnedColors.highlighter).toEqual([
      '#FEF08A',
      '#BBF7D0',
      '#BFDBFE',
    ]);
    expect(updated.penPinnedColors.fountain).toEqual([
      ...DEFAULT_PEN_PINNED_COLORS.fountain,
    ]);
    await svc1.close();

    const svc2 = await openStorage(storageRoot, userDataPath);
    const reloaded = await svc2.settings.get();
    expect(reloaded.penPinnedColors.ballpoint).toEqual(['#0F766E', '#E11D48']);
    expect(reloaded.penPinnedColors.highlighter).toEqual([
      '#FEF08A',
      '#BBF7D0',
      '#BFDBFE',
    ]);
    expect(reloaded.penPinnedColors.fountain).toEqual([
      ...DEFAULT_PEN_PINNED_COLORS.fountain,
    ]);
    await svc2.close();

    // 4. Sanitization of partially malformed penPinnedColors entries
    const sanitized = normalizeSettings(
      {
        penPinnedColors: {
          ballpoint: ['#abc', 'invalid', '#123456'],
          pencil: [],
          marker: Array.from(
            { length: MAX_PEN_PINNED_COLORS + 5 },
            (_, i) => `#${String(i).padStart(2, '0')}1122`,
          ),
        },
      },
      storageRoot,
    );
    expect(sanitized.penPinnedColors.ballpoint).toEqual(['#AABBCC', '#123456']);
    expect(sanitized.penPinnedColors.pencil).toEqual([
      ...DEFAULT_PEN_PINNED_COLORS.pencil,
    ]);
    expect(sanitized.penPinnedColors.marker).toHaveLength(MAX_PEN_PINNED_COLORS);
    expect(sanitized.penPinnedColors.brush).toEqual([
      ...DEFAULT_PEN_PINNED_COLORS.brush,
    ]);
  });

  it('backfills toolDefaults and laser shortcut cleanly for legacy settings files', async () => {
    const { storageRoot } = await createTempEnv();
    const legacy = normalizeSettings(
      {
        appTheme: 'dark',
        penDefaults: {
          fountain: {
            streamline: 0.72,
            smoothing: 0.8,
          },
        },
      },
      storageRoot,
    );
    expect(legacy.appTheme).toBe('dark');
    expect(legacy.penDefaults.fountain.streamline).toBe(0.72);
    expect(legacy.penDefaults.fountain.smoothing).toBe(0.8);
    expect(legacy.penDefaults.fountain.size).toBe(
      DEFAULT_APP_SETTINGS.penDefaults.fountain.size,
    );
    expect(legacy.toolDefaults).toEqual(DEFAULT_APP_SETTINGS.toolDefaults);
    expect(legacy.shortcuts['tool.laser']).toBe('K');
  });

  it('persists window bounds, clamps minimums, and drops off-screen positions', async () => {
    const { userDataPath } = await createTempEnv();
    const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];

    saveWindowStateSync(userDataPath, {
      x: 120,
      y: 80,
      width: 1280,
      height: 760,
      isMaximized: true,
    });
    expect(loadWindowState(userDataPath, displays)).toEqual({
      x: 120,
      y: 80,
      width: 1280,
      height: 760,
      isMaximized: true,
    });

    // Small dimensions are clamped; disconnected monitor position is dropped
    saveWindowStateSync(userDataPath, {
      x: 4000,
      y: 2000,
      width: 400,
      height: 300,
      isMaximized: false,
    });
    expect(loadWindowState(userDataPath, displays)).toEqual({
      width: MIN_WINDOW_WIDTH,
      height: MIN_WINDOW_HEIGHT,
      isMaximized: false,
    });
  });
});
