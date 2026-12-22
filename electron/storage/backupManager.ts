/**
 * Rolling Backup Manager & Corruption Recovery Engine (`<storageRoot>/Backups/<boardId>/`)
 *
 * Handles manual, automatic, and pre-recovery backups, rolling retention pruning,
 * corrupt-file preservation, and verified newest-backup scanning.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BoardDocument } from '../../src/types/document';
import type { BackupEntry } from '../../src/types/ipc';
import { createId } from '../../src/utils/documentFactory';
import type { StorageDatabase } from './database';
import {
  computeDocumentChecksum,
  formatFilenameTimestamp,
  pathExists,
  resolveInsideRoot,
  writeFileAtomic,
} from './fsUtils';
import { validateBoardDocument } from './validation';

export interface BackupManagerContext {
  getStorageRoot(): string;
  getDb(): StorageDatabase;
  getMaxBackupsPerBoard(): number;
}

export interface ValidBackupCandidate {
  document: BoardDocument;
  checksum: string;
  createdAt: string;
  relativePath: string;
  backupId?: string;
}

export class BackupManager {
  constructor(private readonly ctx: BackupManagerContext) {}

  async createBackup(
    boardId: string,
    document: BoardDocument,
    reason: BackupEntry['reason'] = 'manual',
    precomputed?: { checksum: string; serialized: string },
  ): Promise<BackupEntry> {
    const now = new Date();
    const createdAt = now.toISOString();
    const backupId = createId();
    const shortTag = crypto.randomBytes(3).toString('hex');

    let checksum: string;
    let serialized: string;
    let boardTitle: string;

    if (precomputed) {
      checksum = precomputed.checksum;
      serialized = precomputed.serialized;
      boardTitle = document.title;
    } else {
      checksum = computeDocumentChecksum(document);
      const normalizedDoc: BoardDocument = {
        ...document,
        metadata: {
          ...document.metadata,
          objectCount: Object.keys(document.objects).length,
          checksum,
        },
      };
      serialized = JSON.stringify(normalizedDoc);
      boardTitle = normalizedDoc.title;
    }

    const fileName = `${formatFilenameTimestamp(now)}-${reason}-${shortTag}.tessera`;
    const relativePath = `Backups/${boardId}/${fileName}`;
    const absolutePath = resolveInsideRoot(this.ctx.getStorageRoot(), relativePath);

    const fileSizeBytes = await writeFileAtomic(absolutePath, serialized);

    const entry: BackupEntry = {
      id: backupId,
      boardId,
      boardTitle,
      reason,
      filePath: relativePath,
      fileSizeBytes,
      checksum,
      createdAt,
    };

    try {
      this.ctx.getDb().insertBackup(entry);
    } catch (err) {
      await fs.unlink(absolutePath).catch(() => {});
      throw err;
    }

    await this.pruneBackups(boardId);
    return entry;
  }

  async pruneBackups(boardId: string): Promise<number> {
    const maxBackups = this.ctx.getMaxBackupsPerBoard();
    if (!Number.isFinite(maxBackups) || maxBackups < 1) {
      return 0;
    }

    const db = this.ctx.getDb();
    const entries = db.listBackups(boardId);
    if (entries.length <= maxBackups) {
      return 0;
    }

    const toDelete = entries.slice(maxBackups);
    let pruned = 0;
    for (const entry of toDelete) {
      const absPath = resolveInsideRoot(this.ctx.getStorageRoot(), entry.filePath);
      await fs.unlink(absPath).catch(() => {});
      db.deleteBackup(entry.id);
      pruned++;
    }
    return pruned;
  }

  /**
   * Preserves a corrupt `.tessera` file under `Backups/<boardId>/corrupt-<ts>.tessera`
   * so user bytes are never silently discarded.
   */
  async preserveCorruptFile(
    boardId: string,
    corruptFileAbsPath: string,
  ): Promise<string | null> {
    if (!(await pathExists(corruptFileAbsPath))) {
      return null;
    }
    const shortTag = crypto.randomBytes(3).toString('hex');
    const relativePath = `Backups/${boardId}/corrupt-${formatFilenameTimestamp()}-${shortTag}.tessera`;
    const destAbsPath = resolveInsideRoot(this.ctx.getStorageRoot(), relativePath);
    await fs.mkdir(path.dirname(destAbsPath), { recursive: true });
    await fs.copyFile(corruptFileAbsPath, destAbsPath);
    return relativePath;
  }

  /**
   * Reads and cryptographically validates a backup file on disk.
   */
  async readAndValidateBackupFile(
    relativePath: string,
    expectedChecksum?: string,
  ): Promise<{ document: BoardDocument; checksum: string } | null> {
    const absPath = resolveInsideRoot(this.ctx.getStorageRoot(), relativePath);
    if (!(await pathExists(absPath))) return null;

    try {
      const raw = await fs.readFile(absPath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      const validation = validateBoardDocument(parsed);
      if (!validation.valid) return null;

      const doc = parsed as BoardDocument;
      const actualChecksum = computeDocumentChecksum(doc);
      if (expectedChecksum && actualChecksum !== expectedChecksum) {
        return null;
      }
      if (doc.metadata?.checksum && doc.metadata.checksum !== actualChecksum) {
        return null;
      }

      return { document: doc, checksum: actualChecksum };
    } catch {
      return null;
    }
  }

  /**
   * Scans the newest valid backup for `boardId`, checking SQLite-tracked backups
   * first (newest first) and then any untracked valid `.tessera` files inside
   * `Backups/<boardId>/` (excluding `corrupt-*` snapshots).
   */
  async findNewestValidBackup(
    boardId: string,
  ): Promise<ValidBackupCandidate | null> {
    const db = this.ctx.getDb();
    const tracked = db.listBackups(boardId);
    const seenRelPaths = new Set<string>();

    for (const entry of tracked) {
      seenRelPaths.add(entry.filePath);
      const valid = await this.readAndValidateBackupFile(
        entry.filePath,
        entry.checksum || undefined,
      );
      if (valid) {
        return {
          document: valid.document,
          checksum: valid.checksum,
          createdAt: entry.createdAt,
          relativePath: entry.filePath,
          backupId: entry.id,
        };
      }
    }

    // Fallback scan of `Backups/<boardId>/` on disk in case backups exist outside DB
    const backupDir = resolveInsideRoot(
      this.ctx.getStorageRoot(),
      `Backups/${boardId}`,
    );
    try {
      const entries = await fs.readdir(backupDir, { withFileTypes: true });
      const candidates: Array<{ name: string; mtimeMs: number }> = [];
      for (const entry of entries) {
        if (
          !entry.isFile() ||
          !entry.name.endsWith('.tessera') ||
          entry.name.startsWith('corrupt-')
        ) {
          continue;
        }
        const relPath = `Backups/${boardId}/${entry.name}`;
        if (seenRelPaths.has(relPath)) continue;
        const stat = await fs.stat(path.join(backupDir, entry.name));
        candidates.push({ name: entry.name, mtimeMs: stat.mtimeMs });
      }

      candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
      for (const candidate of candidates) {
        const relPath = `Backups/${boardId}/${candidate.name}`;
        const valid = await this.readAndValidateBackupFile(relPath);
        if (valid) {
          return {
            document: valid.document,
            checksum: valid.checksum,
            createdAt: new Date(candidate.mtimeMs).toISOString(),
            relativePath: relPath,
          };
        }
      }
    } catch {
      // Directory may not exist
    }

    return null;
  }

  async deleteBoardBackupsDir(boardId: string): Promise<void> {
    const dir = resolveInsideRoot(
      this.ctx.getStorageRoot(),
      `Backups/${boardId}`,
    );
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
