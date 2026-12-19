/**
 * Local Asset Store (`<storageRoot>/Assets/`)
 *
 * Persists imported images, pasted screenshots, PDFs, and board thumbnails
 * locally with pure-TS dimension parsing and `tessera-asset://` resolution.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { ImportedAssetInfo } from '../../src/types/export';
import { createId } from '../../src/utils/documentFactory';
import type { StorageDatabase, StoredAssetRecord } from './database';
import {
  pathExists,
  resolveInsideRoot,
  sanitizeFileName,
  sha256Hex,
  writeFileAtomic,
} from './fsUtils';
import {
  detectImageDimensions,
  extensionForMimeType,
  inferMimeType,
} from './imageDimensions';

export interface AssetStoreContext {
  getStorageRoot(): string;
  getDb(): StorageDatabase;
}

const THUMBNAIL_PREFIX = 'thumbnail-';

export class AssetStore {
  constructor(private readonly ctx: AssetStoreContext) {}

  async importFromBuffer(input: {
    data: Uint8Array;
    fileName: string;
    mimeType: string;
  }): Promise<ImportedAssetInfo> {
    const data = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
    const safeName = sanitizeFileName(input.fileName, 'asset.bin');
    const resolvedMime =
      input.mimeType && input.mimeType !== 'application/octet-stream'
        ? input.mimeType
        : inferMimeType(safeName, data);
    const ext = extensionForMimeType(resolvedMime, safeName);
    const assetId = createId();
    const relativePath = `Assets/${assetId}${ext}`;
    const absolutePath = resolveInsideRoot(this.ctx.getStorageRoot(), relativePath);

    const dimensions = detectImageDimensions(data, resolvedMime);
    const digest = sha256Hex(data);
    await writeFileAtomic(absolutePath, data);

    const record: StoredAssetRecord = {
      assetId,
      fileName: safeName,
      mimeType: resolvedMime,
      width: dimensions.width,
      height: dimensions.height,
      byteSize: data.byteLength,
      relativePath,
      sha256: digest,
      createdAt: new Date().toISOString(),
    };

    try {
      this.ctx.getDb().insertAsset(record);
    } catch (err) {
      await fs.unlink(absolutePath).catch(() => {});
      throw err;
    }

    return toImportedAssetInfo(record);
  }

  async importFromPath(filePath: string): Promise<ImportedAssetInfo> {
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(filePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to read asset file "${filePath}": ${msg}`);
    }
    const data = new Uint8Array(buffer);
    const fileName = path.basename(filePath);
    const mimeType = inferMimeType(fileName, data);
    return this.importFromBuffer({ data, fileName, mimeType });
  }

  async readAsBuffer(
    assetId: string,
  ): Promise<{ data: Uint8Array; mimeType: string; fileName: string } | null> {
    const record = this.ctx.getDb().getAsset(assetId);
    if (!record) return null;
    const absPath = resolveInsideRoot(
      this.ctx.getStorageRoot(),
      record.relativePath,
    );
    try {
      const buf = await fs.readFile(absPath);
      return {
        data: new Uint8Array(buf),
        mimeType: record.mimeType,
        fileName: record.fileName,
      };
    } catch {
      return null;
    }
  }

  async readAsDataUrl(assetId: string): Promise<string | null> {
    const loaded = await this.readAsBuffer(assetId);
    if (!loaded) return null;
    const base64 = Buffer.from(loaded.data).toString('base64');
    return `data:${loaded.mimeType};base64,${base64}`;
  }

  async getAssetUrl(assetId: string): Promise<string | null> {
    const resolved = await this.resolveAssetFile(assetId);
    if (!resolved) return null;
    return `tessera-asset://${encodeURIComponent(assetId)}`;
  }

  async resolveAssetFile(
    assetId: string,
  ): Promise<{ absolutePath: string; mimeType: string } | null> {
    if (!assetId || typeof assetId !== 'string') return null;

    // 1. Check regular indexed assets in SQLite
    const record = this.ctx.getDb().getAsset(assetId);
    if (record) {
      const absolutePath = resolveInsideRoot(
        this.ctx.getStorageRoot(),
        record.relativePath,
      );
      if (await pathExists(absolutePath)) {
        return { absolutePath, mimeType: record.mimeType };
      }
      return null;
    }

    // 2. Check board thumbnail assets (`tessera-asset://thumbnail-<boardId>`)
    if (assetId.startsWith(THUMBNAIL_PREFIX)) {
      const boardId = assetId.slice(THUMBNAIL_PREFIX.length);
      if (
        boardId.length > 0 &&
        !boardId.includes('/') &&
        !boardId.includes('\\') &&
        !boardId.includes('..')
      ) {
        const relativePath = `Assets/thumbnails/${boardId}.png`;
        const absolutePath = resolveInsideRoot(
          this.ctx.getStorageRoot(),
          relativePath,
        );
        if (await pathExists(absolutePath)) {
          return { absolutePath, mimeType: 'image/png' };
        }
      }
    }

    return null;
  }

  async saveBoardThumbnail(boardId: string, pngBase64: string): Promise<string> {
    const stripped = pngBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    const buffer = Buffer.from(stripped, 'base64');
    const relativePath = `Assets/thumbnails/${boardId}.png`;
    const absolutePath = resolveInsideRoot(this.ctx.getStorageRoot(), relativePath);
    await writeFileAtomic(absolutePath, buffer);
    return `tessera-asset://${THUMBNAIL_PREFIX}${encodeURIComponent(boardId)}`;
  }

  async deleteBoardThumbnail(boardId: string): Promise<void> {
    const relativePath = `Assets/thumbnails/${boardId}.png`;
    const absolutePath = resolveInsideRoot(this.ctx.getStorageRoot(), relativePath);
    await fs.unlink(absolutePath).catch(() => {});
  }

  async deleteUnused(
    referencedAssetIds: Set<string>,
    activeBoardIds?: Set<string>,
  ): Promise<{ deletedCount: number; freedBytes: number }> {
    const db = this.ctx.getDb();
    const allAssets = db.listAssets();
    let deletedCount = 0;
    let freedBytes = 0;

    for (const asset of allAssets) {
      if (referencedAssetIds.has(asset.assetId)) continue;
      const absPath = resolveInsideRoot(
        this.ctx.getStorageRoot(),
        asset.relativePath,
      );
      let fileSize = asset.byteSize;
      try {
        const stat = await fs.stat(absPath);
        fileSize = stat.size;
        await fs.unlink(absPath);
      } catch {
        // File already missing on disk; still prune DB record
      }
      db.deleteAsset(asset.assetId);
      deletedCount++;
      freedBytes += fileSize;
    }

    // Clean up orphaned board thumbnails when board IDs are known
    if (activeBoardIds) {
      const thumbDir = path.join(this.ctx.getStorageRoot(), 'Assets', 'thumbnails');
      try {
        const entries = await fs.readdir(thumbDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith('.png')) continue;
          const boardId = entry.name.slice(0, -'.png'.length);
          if (!activeBoardIds.has(boardId)) {
            await fs.unlink(path.join(thumbDir, entry.name)).catch(() => {});
          }
        }
      } catch {
        // Thumbnails directory may not exist yet
      }
    }

    return { deletedCount, freedBytes };
  }
}

function toImportedAssetInfo(record: StoredAssetRecord): ImportedAssetInfo {
  return {
    assetId: record.assetId,
    fileName: record.fileName,
    mimeType: record.mimeType,
    width: record.width,
    height: record.height,
    byteSize: record.byteSize,
    relativePath: record.relativePath,
  };
}
