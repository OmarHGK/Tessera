/**
 * Tessera Local-First Storage Service
 *
 * Production-grade desktop persistence layer built on:
 * - Node built-in `node:sqlite` (`DatabaseSync`, WAL mode, foreign keys, FTS5 search)
 * - Atomic `.tessera` Schema v1 filesystem writes (`.tmp` -> `fsync` -> `rename`)
 * - SHA-256 integrity checksums + rolling backups + automatic corruption recovery
 * - Local asset store with pure-TS image dimension parsing & `tessera-asset://` resolution
 * - Persistent `bootstrap.json` pointer, atomic `Settings/settings.json`, & verified relocation
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { BoardDocument, CanvasLayoutMode } from '../../src/types/document';
import type { ExportResult } from '../../src/types/export';
import type {
  BackupEntry,
  BoardLoadResult,
  BoardSaveResult,
  DeepPartial,
  IntegrityCheckResult,
} from '../../src/types/ipc';
import type {
  BoardMeta,
  LibraryTree,
  Notebook,
  Section,
} from '../../src/types/library';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
} from '../../src/types/settings';
import {
  createEmptyBoardDocument,
  createId,
  isCompleteBoardBackground,
  normalizePaperTemplateBackground,
  resolveBackgroundPreset,
  resolveNotebookDefaultBackground,
  resolveNotebookDefaultPaperBackground,
  stripPaperLayoutFromBackground,
} from '../../src/utils/documentFactory';
import type { StorageService, StorageServiceInitOptions } from '../types';
import { AssetStore } from './assetStore';
import { BackupManager } from './backupManager';
import {
  resolveBootstrapStorageRoot,
  saveBootstrapStorageRoot,
} from './bootstrap';
import { StorageDatabase } from './database';
import {
  AsyncKeyedLock,
  cleanupStaleTempFiles,
  computeDocumentChecksum,
  copyDirectoryVerified,
  copyFileVerified,
  isSubpathOrSame,
  pathExists,
  renameWithRetry,
  resolveInsideRoot,
  writeFileAtomic,
} from './fsUtils';
import {
  deepMerge,
  loadSettingsFromDisk,
  normalizeSettings,
  saveSettingsToDisk,
} from './settingsStore';
import {
  cloneDocumentWithNewIds,
  extractReferencedAssetIds,
  extractSearchableText,
  validateBoardDocument,
  validateNotebookDefaultBackground,
} from './validation';

const DB_FILE_NAME = 'tessera.db';

function getBoardRelativePath(
  notebookId: string,
  sectionId: string | null,
  boardId: string,
): string {
  return sectionId
    ? `Library/${notebookId}/${sectionId}/${boardId}.tessera`
    : `Library/${notebookId}/${boardId}.tessera`;
}

async function ensureStorageDirectories(root: string): Promise<void> {
  await Promise.all([
    fs.mkdir(path.join(root, 'Library'), { recursive: true }),
    fs.mkdir(path.join(root, 'Assets'), { recursive: true }),
    fs.mkdir(path.join(root, 'Backups'), { recursive: true }),
    fs.mkdir(path.join(root, 'Settings'), { recursive: true }),
  ]);
}

function finalizeDocumentForSave(
  doc: BoardDocument,
  updatedAt: string,
): { finalized: BoardDocument; checksum: string; serialized: string; objectCount: number } {
  const objectCount = Object.keys(doc.objects ?? {}).length;
  const tags = Array.isArray(doc.metadata?.tags) ? [...doc.metadata.tags] : [];
  const { checksum: _oldChecksum, ...restMeta } = doc.metadata ?? { tags: [] };

  const withoutChecksum: BoardDocument = {
    ...doc,
    updatedAt,
    metadata: {
      ...restMeta,
      tags,
      objectCount,
    },
  };
  const checksum = computeDocumentChecksum(withoutChecksum);
  const finalized: BoardDocument = {
    ...withoutChecksum,
    metadata: {
      ...withoutChecksum.metadata,
      checksum,
    },
  };
  const serialized = JSON.stringify(finalized);
  return { finalized, checksum, serialized, objectCount };
}

export async function createStorageService(
  options: StorageServiceInitOptions,
): Promise<StorageService> {
  const userDataPath = path.resolve(options.userDataPath);
  const defaultStorageRoot = path.resolve(options.defaultStorageRoot);
  await fs.mkdir(userDataPath, { recursive: true });

  let storageRoot = await resolveBootstrapStorageRoot(
    userDataPath,
    defaultStorageRoot,
  );
  await ensureStorageDirectories(storageRoot);
  await cleanupStaleTempFiles(storageRoot);

  let db = new StorageDatabase(path.join(storageRoot, DB_FILE_NAME));
  let settings = await loadSettingsFromDisk(storageRoot);
  let closed = false;

  const lock = new AsyncKeyedLock();
  const modifiedBoardsInSession = new Set<string>();

  const assetStore = new AssetStore({
    getStorageRoot: () => storageRoot,
    getDb: () => db,
  });

  const backupManager = new BackupManager({
    getStorageRoot: () => storageRoot,
    getDb: () => db,
    getMaxBackupsPerBoard: () => settings.backupSettings.maxBackupsPerBoard,
  });

  const assertOpen = (): void => {
    if (closed || !db.isOpen) {
      throw new Error('StorageService is closed');
    }
  };

  /**
   * Persists a BoardDocument atomically and synchronizes SQLite metadata + FTS5.
   */
  const writeBoardDocumentInternal = async (
    meta: BoardMeta,
    doc: BoardDocument,
    isNew: boolean,
  ): Promise<{
    finalized: BoardDocument;
    updatedMeta: BoardMeta;
    checksum: string;
    serialized: string;
    fileSizeBytes: number;
    objectCount: number;
  }> => {
    const absPath = resolveInsideRoot(storageRoot, meta.filePath);
    const updatedAt = doc.updatedAt || new Date().toISOString();
    const { finalized, checksum, serialized, objectCount } =
      finalizeDocumentForSave(doc, updatedAt);

    const fileSizeBytes = await writeFileAtomic(absPath, serialized);
    const contentText = extractSearchableText(finalized);

    const updatedMeta: BoardMeta = {
      ...meta,
      title: finalized.title,
      backgroundType: finalized.background.type,
      backgroundColor: finalized.background.backgroundColor,
      layoutMode: finalized.background.layoutMode === 'paper' ? 'paper' : 'infinite',
      objectCount,
      tags: [...finalized.metadata.tags],
      updatedAt,
      checksum,
      fileSizeBytes,
    };

    try {
      if (isNew) {
        db.insertBoard(updatedMeta, contentText);
      } else {
        const prevContentText = db.getBoardContentText(meta.id);
        const prevTags = Array.isArray(meta.tags) ? meta.tags : [];
        const tagsChanged =
          prevTags.length !== updatedMeta.tags.length ||
          prevTags.some((t, i) => t !== updatedMeta.tags[i]);
        const skipFtsSync =
          updatedMeta.title === meta.title &&
          !tagsChanged &&
          prevContentText !== null &&
          prevContentText === contentText;
        db.updateBoard(updatedMeta, contentText, { skipFtsSync });
      }
    } catch (err) {
      if (isNew) {
        await fs.unlink(absPath).catch(() => {});
      }
      throw err;
    }

    return {
      finalized,
      updatedMeta,
      checksum,
      serialized,
      fileSizeBytes,
      objectCount,
    };
  };

  /**
   * Reads and verifies a board's `.tessera` file without mutating state.
   */
  const inspectBoardFile = async (
    boardId: string,
    meta: BoardMeta,
  ): Promise<{
    result: IntegrityCheckResult;
    document?: BoardDocument;
  }> => {
    const absPath = resolveInsideRoot(storageRoot, meta.filePath);
    if (!(await pathExists(absPath))) {
      return {
        result: {
          boardId,
          exists: false,
          validJson: false,
          schemaValid: false,
          checksumValid: false,
          expectedChecksum: meta.checksum,
          error: `Board file missing on disk: ${meta.filePath}`,
        },
      };
    }

    let raw: string;
    try {
      raw = await fs.readFile(absPath, 'utf8');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        result: {
          boardId,
          exists: true,
          validJson: false,
          schemaValid: false,
          checksumValid: false,
          expectedChecksum: meta.checksum,
          error: `Failed to read board file: ${msg}`,
        },
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        result: {
          boardId,
          exists: true,
          validJson: false,
          schemaValid: false,
          checksumValid: false,
          expectedChecksum: meta.checksum,
          error: `Invalid or truncated JSON: ${msg}`,
        },
      };
    }

    const validation = validateBoardDocument(parsed);
    if (!validation.valid) {
      return {
        result: {
          boardId,
          exists: true,
          validJson: true,
          schemaValid: false,
          checksumValid: false,
          expectedChecksum: meta.checksum,
          error: validation.error,
        },
      };
    }

    const doc = parsed as BoardDocument;
    if (doc.id !== boardId) {
      return {
        result: {
          boardId,
          exists: true,
          validJson: true,
          schemaValid: false,
          checksumValid: false,
          expectedChecksum: meta.checksum,
          error: `Board ID mismatch in file: expected "${boardId}", found "${doc.id}"`,
        },
      };
    }

    const actualChecksum = computeDocumentChecksum(doc);
    const expectedChecksum = meta.checksum ?? doc.metadata.checksum;
    const matchesExpected =
      expectedChecksum !== undefined ? actualChecksum === expectedChecksum : true;
    const matchesEmbedded =
      doc.metadata.checksum !== undefined
        ? actualChecksum === doc.metadata.checksum
        : meta.checksum !== undefined;
    const checksumValid = matchesExpected && matchesEmbedded;

    return {
      document: doc,
      result: {
        boardId,
        exists: true,
        validJson: true,
        schemaValid: true,
        checksumValid,
        expectedChecksum,
        actualChecksum,
        ...(checksumValid
          ? {}
          : {
              error: `SHA-256 checksum mismatch (expected ${expectedChecksum ?? 'none'}, computed ${actualChecksum})`,
            }),
      },
    };
  };

  /**
   * Seeds the default "Workspace" notebook and "Welcome Canvas" board on first run.
   */
  const seedInitialWorkspaceIfNeeded = async (): Promise<void> => {
    const alreadySeeded = db.getMeta('seeded') === '1';
    const existingNotebooks = db.listNotebooks();
    if (alreadySeeded || existingNotebooks.length > 0) {
      if (!alreadySeeded) {
        db.setMeta('seeded', '1');
      }
      return;
    }

    const now = new Date().toISOString();
    const notebookId = createId();
    const boardId = createId();

    const notebook: Notebook = {
      id: notebookId,
      name: 'Workspace',
      icon: 'compass',
      accentColor: '#2563EB',
      defaultBackground: stripPaperLayoutFromBackground(settings.defaultBackground),
      defaultPaperBackground: normalizePaperTemplateBackground(
        settings.defaultPaperBackground,
      ),
      sortOrder: 0,
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    };
    db.insertNotebook(notebook);

    const welcomeDoc = createEmptyBoardDocument({
      id: boardId,
      title: 'Welcome Canvas',
      presetId: 'brainstorming',
      tags: ['welcome'],
      now,
    });

    const boardMeta: BoardMeta = {
      id: boardId,
      notebookId,
      sectionId: null,
      title: welcomeDoc.title,
      filePath: getBoardRelativePath(notebookId, null, boardId),
      favorite: true,
      sortOrder: 0,
      backgroundType: welcomeDoc.background.type,
      backgroundColor: welcomeDoc.background.backgroundColor,
      objectCount: 0,
      tags: ['welcome'],
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
    };

    await writeBoardDocumentInternal(boardMeta, welcomeDoc, true);
    db.setMeta('seeded', '1');

    if (!settings.lastOpenedBoardId) {
      settings = await saveSettingsToDisk(storageRoot, {
        ...settings,
        lastOpenedBoardId: boardId,
      });
    }
  };

  await seedInitialWorkspaceIfNeeded();

  // -------------------------------------------------------------------------
  // Library API Implementation
  // -------------------------------------------------------------------------

  const libraryApi: StorageService['library'] = {
    async getTree(): Promise<LibraryTree> {
      assertOpen();
      const allNotebooks = db.listNotebooks();
      const allSections = db.listSections();
      const allBoards = db.listBoards();

      const sectionsByNotebook = new Map<string, Section[]>();
      for (const sec of allSections) {
        const list = sectionsByNotebook.get(sec.notebookId) ?? [];
        list.push(sec);
        sectionsByNotebook.set(sec.notebookId, list);
      }

      const directBoardsByNotebook = new Map<string, BoardMeta[]>();
      const boardsBySection = new Map<string, BoardMeta[]>();
      for (const board of allBoards) {
        if (board.sectionId === null) {
          const list = directBoardsByNotebook.get(board.notebookId) ?? [];
          list.push(board);
          directBoardsByNotebook.set(board.notebookId, list);
        } else {
          const list = boardsBySection.get(board.sectionId) ?? [];
          list.push(board);
          boardsBySection.set(board.sectionId, list);
        }
      }

      const notebooks = allNotebooks.map((notebook) => {
        const notebookSections = sectionsByNotebook.get(notebook.id) ?? [];
        return {
          notebook,
          sections: notebookSections.map((section) => ({
            section,
            boards: boardsBySection.get(section.id) ?? [],
          })),
          directBoards: directBoardsByNotebook.get(notebook.id) ?? [],
        };
      });

      const favorites = allBoards
        .filter((b) => b.favorite)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

      const recentLimit = Math.max(1, settings.sidebarBehavior.showRecentCount || 6);
      const recentBoards = allBoards
        .filter((b) => b.lastOpenedAt !== null)
        .sort((a, b) => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? ''))
        .slice(0, recentLimit);

      return {
        notebooks,
        favorites,
        recentBoards,
        totalBoards: allBoards.length,
      };
    },

    async createNotebook(input) {
      assertOpen();
      const now = new Date().toISOString();
      const resolvedDefaultBackground = stripPaperLayoutFromBackground(
        input.defaultBackground
          ? (validateNotebookDefaultBackground(input.defaultBackground) ?? {
              ...settings.defaultBackground,
            })
          : input.defaultPresetId
            ? resolveBackgroundPreset(
                input.defaultPresetId,
                settings.customBackgroundPresets,
              )
            : { ...settings.defaultBackground },
      );

      const resolvedDefaultPaperBackground = normalizePaperTemplateBackground(
        input.defaultPaperBackground
          ? (validateNotebookDefaultBackground(input.defaultPaperBackground) ?? {
              ...settings.defaultPaperBackground,
            })
          : input.defaultPaperPresetId
            ? resolveBackgroundPreset(
                input.defaultPaperPresetId,
                settings.customBackgroundPresets,
              )
            : { ...settings.defaultPaperBackground },
      );

      const notebook: Notebook = {
        id: createId(),
        name: input.name.trim() || 'Untitled Notebook',
        icon: input.icon ?? 'book',
        accentColor: input.accentColor ?? '#2563EB',
        defaultBackground: resolvedDefaultBackground,
        defaultPaperBackground: resolvedDefaultPaperBackground,
        sortOrder: db.getNextNotebookSortOrder(),
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      };
      await fs.mkdir(
        resolveInsideRoot(storageRoot, `Library/${notebook.id}`),
        { recursive: true },
      );
      db.insertNotebook(notebook);
      return notebook;
    },

    async updateNotebook(id, patch) {
      assertOpen();
      const existing = db.getNotebook(id);
      if (!existing) throw new Error(`Notebook not found: ${id}`);

      const {
        defaultBackground: existingDefaultBg,
        defaultPaperBackground: existingDefaultPaperBg,
        ...restExisting
      } = existing;
      let nextDefaultBackground = existingDefaultBg;
      if (patch.defaultBackground === null) {
        nextDefaultBackground = undefined;
      } else if (patch.defaultBackground !== undefined) {
        const validated = validateNotebookDefaultBackground(
          patch.defaultBackground,
        );
        if (validated) {
          nextDefaultBackground = stripPaperLayoutFromBackground(validated);
        }
      }

      let nextDefaultPaperBackground = existingDefaultPaperBg;
      if (patch.defaultPaperBackground === null) {
        nextDefaultPaperBackground = undefined;
      } else if (patch.defaultPaperBackground !== undefined) {
        const validated = validateNotebookDefaultBackground(
          patch.defaultPaperBackground,
        );
        if (validated) {
          nextDefaultPaperBackground = normalizePaperTemplateBackground(validated);
        }
      }

      const updated: Notebook = {
        ...restExisting,
        ...(nextDefaultBackground
          ? { defaultBackground: nextDefaultBackground }
          : {}),
        ...(nextDefaultPaperBackground
          ? { defaultPaperBackground: nextDefaultPaperBackground }
          : {}),
        ...(patch.name !== undefined
          ? { name: patch.name.trim() || existing.name }
          : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        ...(patch.accentColor !== undefined
          ? { accentColor: patch.accentColor }
          : {}),
        ...(patch.collapsed !== undefined ? { collapsed: patch.collapsed } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
        updatedAt: new Date().toISOString(),
      };

      db.runInTransaction(() => {
        db.updateNotebook(updated);
        if (patch.name !== undefined && patch.name !== existing.name) {
          db.syncNotebookBoardsFts(id);
        }
      });

      return updated;
    },

    async deleteNotebook(id) {
      assertOpen();
      const existing = db.getNotebook(id);
      if (!existing) return;

      const containedBoards = db.listBoardsByNotebook(id);
      db.deleteNotebook(id);

      const notebookDir = resolveInsideRoot(storageRoot, `Library/${id}`);
      await fs.rm(notebookDir, { recursive: true, force: true }).catch(() => {});

      let clearedLastOpened = false;
      for (const board of containedBoards) {
        modifiedBoardsInSession.delete(board.id);
        await backupManager.deleteBoardBackupsDir(board.id);
        await assetStore.deleteBoardThumbnail(board.id);
        if (settings.lastOpenedBoardId === board.id) {
          clearedLastOpened = true;
        }
      }

      if (clearedLastOpened) {
        settings = await saveSettingsToDisk(storageRoot, {
          ...settings,
          lastOpenedBoardId: null,
        });
      }
    },

    async reorderNotebooks(input) {
      assertOpen();
      db.reorderNotebooks(input.orderedIds, new Date().toISOString());
    },

    async createSection(input) {
      assertOpen();
      const notebook = db.getNotebook(input.notebookId);
      if (!notebook) {
        throw new Error(`Notebook not found: ${input.notebookId}`);
      }

      const now = new Date().toISOString();
      const section: Section = {
        id: createId(),
        notebookId: input.notebookId,
        name: input.name.trim() || 'Untitled Section',
        ...(input.accentColor !== undefined
          ? { accentColor: input.accentColor }
          : {}),
        sortOrder: db.getNextSectionSortOrder(input.notebookId),
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      };

      await fs.mkdir(
        resolveInsideRoot(
          storageRoot,
          `Library/${section.notebookId}/${section.id}`,
        ),
        { recursive: true },
      );
      db.insertSection(section);
      return section;
    },

    async updateSection(id, patch) {
      assertOpen();
      const existing = db.getSection(id);
      if (!existing) throw new Error(`Section not found: ${id}`);

      const updated: Section = {
        ...existing,
        ...(patch.name !== undefined
          ? { name: patch.name.trim() || existing.name }
          : {}),
        ...(patch.accentColor !== undefined
          ? { accentColor: patch.accentColor }
          : {}),
        ...(patch.collapsed !== undefined ? { collapsed: patch.collapsed } : {}),
        ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
        updatedAt: new Date().toISOString(),
      };

      db.runInTransaction(() => {
        db.updateSection(updated);
        if (patch.name !== undefined && patch.name !== existing.name) {
          db.syncSectionBoardsFts(id);
        }
      });

      return updated;
    },

    async deleteSection(id, moveBoardsToNotebook = false) {
      assertOpen();
      const section = db.getSection(id);
      if (!section) return;

      const containedBoards = db.listBoardsBySection(id);
      const sectionDir = resolveInsideRoot(
        storageRoot,
        `Library/${section.notebookId}/${section.id}`,
      );

      if (moveBoardsToNotebook) {
        const now = new Date().toISOString();
        const movedFiles: Array<{ from: string; to: string }> = [];
        const boardUpdates: Array<{ board: BoardMeta; newRelPath: string }> = [];

        try {
          for (const board of containedBoards) {
            const newRelPath = getBoardRelativePath(
              section.notebookId,
              null,
              board.id,
            );
            const oldAbs = resolveInsideRoot(storageRoot, board.filePath);
            const newAbs = resolveInsideRoot(storageRoot, newRelPath);
            if (oldAbs !== newAbs && (await pathExists(oldAbs))) {
              await renameWithRetry(oldAbs, newAbs);
              movedFiles.push({ from: oldAbs, to: newAbs });
            }
            boardUpdates.push({ board, newRelPath });
          }

          let nextSortOrder = db.getNextBoardSortOrder(section.notebookId, null);
          db.runInTransaction(() => {
            for (const { board, newRelPath } of boardUpdates) {
              db.updateBoard({
                ...board,
                sectionId: null,
                filePath: newRelPath,
                sortOrder: nextSortOrder++,
                updatedAt: now,
              });
            }
            db.deleteSectionRow(id);
            for (const { board } of boardUpdates) {
              db.syncBoardFts(board.id);
            }
          });
        } catch (err) {
          for (const moved of movedFiles.reverse()) {
            await renameWithRetry(moved.to, moved.from).catch(() => {});
          }
          throw err;
        }

        await fs.rm(sectionDir, { recursive: true, force: true }).catch(() => {});
        return;
      }

      // Cascade delete contained boards along with the section
      db.runInTransaction(() => {
        for (const board of containedBoards) {
          db.deleteBoard(board.id);
        }
        db.deleteSectionRow(id);
      });

      await fs.rm(sectionDir, { recursive: true, force: true }).catch(() => {});
      let clearedLastOpened = false;
      for (const board of containedBoards) {
        modifiedBoardsInSession.delete(board.id);
        const absPath = resolveInsideRoot(storageRoot, board.filePath);
        await fs.unlink(absPath).catch(() => {});
        await backupManager.deleteBoardBackupsDir(board.id);
        await assetStore.deleteBoardThumbnail(board.id);
        if (settings.lastOpenedBoardId === board.id) {
          clearedLastOpened = true;
        }
      }

      if (clearedLastOpened) {
        settings = await saveSettingsToDisk(storageRoot, {
          ...settings,
          lastOpenedBoardId: null,
        });
      }
    },

    async moveSection(input) {
      assertOpen();
      const section = db.getSection(input.sectionId);
      if (!section) throw new Error(`Section not found: ${input.sectionId}`);

      const targetNotebook = db.getNotebook(input.targetNotebookId);
      if (!targetNotebook) {
        throw new Error(`Target notebook not found: ${input.targetNotebookId}`);
      }

      const now = new Date().toISOString();
      const changingNotebook = section.notebookId !== input.targetNotebookId;
      const containedBoards = db.listBoardsBySection(section.id);
      const movedFiles: Array<{ from: string; to: string }> = [];
      const boardRelUpdates = new Map<string, string>();

      try {
        if (changingNotebook) {
          await fs.mkdir(
            resolveInsideRoot(
              storageRoot,
              `Library/${input.targetNotebookId}/${section.id}`,
            ),
            { recursive: true },
          );
          for (const board of containedBoards) {
            const newRelPath = getBoardRelativePath(
              input.targetNotebookId,
              section.id,
              board.id,
            );
            const oldAbs = resolveInsideRoot(storageRoot, board.filePath);
            const newAbs = resolveInsideRoot(storageRoot, newRelPath);
            if (oldAbs !== newAbs && (await pathExists(oldAbs))) {
              await renameWithRetry(oldAbs, newAbs);
              movedFiles.push({ from: oldAbs, to: newAbs });
            }
            boardRelUpdates.set(board.id, newRelPath);
          }
        }

        const updatedSection: Section = {
          ...section,
          notebookId: input.targetNotebookId,
          sortOrder:
            input.targetSortOrder ??
            (changingNotebook
              ? db.getNextSectionSortOrder(input.targetNotebookId)
              : section.sortOrder),
          updatedAt: now,
        };

        db.runInTransaction(() => {
          db.updateSection(updatedSection);
          if (changingNotebook) {
            for (const board of containedBoards) {
              const newRelPath =
                boardRelUpdates.get(board.id) ??
                getBoardRelativePath(input.targetNotebookId, section.id, board.id);
              db.updateBoard({
                ...board,
                notebookId: input.targetNotebookId,
                filePath: newRelPath,
                updatedAt: now,
              });
            }
            db.syncSectionBoardsFts(section.id);
          }
        });

        if (changingNotebook) {
          const oldSectionDir = resolveInsideRoot(
            storageRoot,
            `Library/${section.notebookId}/${section.id}`,
          );
          await fs
            .rm(oldSectionDir, { recursive: true, force: true })
            .catch(() => {});
        }

        return updatedSection;
      } catch (err) {
        for (const moved of movedFiles.reverse()) {
          await renameWithRetry(moved.to, moved.from).catch(() => {});
        }
        throw err;
      }
    },

    async createBoard(input) {
      assertOpen();
      const notebook = db.getNotebook(input.notebookId);
      if (!notebook) {
        throw new Error(`Notebook not found: ${input.notebookId}`);
      }

      const sectionId = input.sectionId ?? null;
      if (sectionId !== null) {
        const section = db.getSection(sectionId);
        if (!section) {
          throw new Error(`Section not found: ${sectionId}`);
        }
        if (section.notebookId !== input.notebookId) {
          throw new Error(
            `Section "${sectionId}" does not belong to notebook "${input.notebookId}"`,
          );
        }
      }

      const now = new Date().toISOString();
      const effectiveMode: CanvasLayoutMode =
        input.layoutMode ??
        (input.background?.layoutMode === 'paper' ? 'paper' : 'infinite');
      const notebookDefaultBackground =
        effectiveMode === 'paper'
          ? resolveNotebookDefaultPaperBackground(
              notebook,
              settings.defaultPaperBackground,
            )
          : resolveNotebookDefaultBackground(
              notebook,
              settings.defaultBackground,
            );
      const doc = createEmptyBoardDocument({
        title: input.title,
        background: input.background,
        presetId: input.presetId,
        layoutMode: input.layoutMode,
        paper: input.paper,
        defaultBackground: notebookDefaultBackground,
        customPresets: settings.customBackgroundPresets,
        tags: input.tags,
        now,
      });

      const meta: BoardMeta = {
        id: doc.id,
        notebookId: input.notebookId,
        sectionId,
        title: doc.title,
        filePath: getBoardRelativePath(input.notebookId, sectionId, doc.id),
        favorite: false,
        sortOrder: db.getNextBoardSortOrder(input.notebookId, sectionId),
        backgroundType: doc.background.type,
        backgroundColor: doc.background.backgroundColor,
        layoutMode: doc.background.layoutMode === 'paper' ? 'paper' : 'infinite',
        objectCount: 0,
        tags: [...doc.metadata.tags],
        createdAt: now,
        updatedAt: now,
        lastOpenedAt: now,
      };

      const written = await writeBoardDocumentInternal(meta, doc, true);
      return written.updatedMeta;
    },

    async updateBoardMeta(id, patch) {
      assertOpen();
      return lock.run(`board:${id}`, async () => {
        const existing = db.getBoard(id);
        if (!existing) throw new Error(`Board not found: ${id}`);

        const now = new Date().toISOString();
        const nextTitle =
          patch.title !== undefined
            ? patch.title.trim() || existing.title
            : existing.title;
        const nextTags =
          patch.tags !== undefined ? [...patch.tags] : [...existing.tags];

        const updated: BoardMeta = {
          ...existing,
          title: nextTitle,
          favorite: patch.favorite ?? existing.favorite,
          tags: nextTags,
          sortOrder: patch.sortOrder ?? existing.sortOrder,
          updatedAt: now,
        };

        // Keep the on-disk `.tessera` document synchronized when title or tags change
        const needsDocSync =
          (patch.title !== undefined && nextTitle !== existing.title) ||
          patch.tags !== undefined;

        if (needsDocSync) {
          const inspected = await inspectBoardFile(id, existing);
          if (inspected.document && inspected.result.checksumValid) {
            const patchedDoc: BoardDocument = {
              ...inspected.document,
              title: nextTitle,
              updatedAt: now,
              metadata: {
                ...inspected.document.metadata,
                tags: nextTags,
              },
            };
            const written = await writeBoardDocumentInternal(
              updated,
              patchedDoc,
              false,
            );
            return written.updatedMeta;
          }
        }

        db.updateBoard(updated);
        return updated;
      });
    },

    async duplicateBoard(input) {
      assertOpen();
      const srcMeta = db.getBoard(input.boardId);
      if (!srcMeta) throw new Error(`Board not found: ${input.boardId}`);

      const loaded = await boardApi.load(input.boardId);
      const targetNotebookId = input.targetNotebookId ?? srcMeta.notebookId;
      const targetSectionId =
        input.targetSectionId !== undefined
          ? input.targetSectionId
          : srcMeta.sectionId;

      const targetNotebook = db.getNotebook(targetNotebookId);
      if (!targetNotebook) {
        throw new Error(`Target notebook not found: ${targetNotebookId}`);
      }
      if (targetSectionId !== null) {
        const targetSection = db.getSection(targetSectionId);
        if (!targetSection) {
          throw new Error(`Target section not found: ${targetSectionId}`);
        }
        if (targetSection.notebookId !== targetNotebookId) {
          throw new Error(
            `Target section "${targetSectionId}" does not belong to notebook "${targetNotebookId}"`,
          );
        }
      }

      const now = new Date().toISOString();
      const clonedDoc = cloneDocumentWithNewIds(loaded.document, {
        newTitle: input.newTitle?.trim() || `${srcMeta.title} (Copy)`,
        now,
      });

      const newMeta: BoardMeta = {
        id: clonedDoc.id,
        notebookId: targetNotebookId,
        sectionId: targetSectionId,
        title: clonedDoc.title,
        filePath: getBoardRelativePath(
          targetNotebookId,
          targetSectionId,
          clonedDoc.id,
        ),
        favorite: false,
        sortOrder: db.getNextBoardSortOrder(targetNotebookId, targetSectionId),
        backgroundType: clonedDoc.background.type,
        backgroundColor: clonedDoc.background.backgroundColor,
        layoutMode: clonedDoc.background.layoutMode === 'paper' ? 'paper' : 'infinite',
        objectCount: Object.keys(clonedDoc.objects).length,
        tags: [...clonedDoc.metadata.tags],
        createdAt: now,
        updatedAt: now,
        lastOpenedAt: now,
      };

      const written = await writeBoardDocumentInternal(newMeta, clonedDoc, true);
      return written.updatedMeta;
    },

    async deleteBoard(id) {
      assertOpen();
      await lock.run(`board:${id}`, async () => {
        const existing = db.getBoard(id);
        if (!existing) return;

        db.deleteBoard(id);
        modifiedBoardsInSession.delete(id);

        const absPath = resolveInsideRoot(storageRoot, existing.filePath);
        await fs.unlink(absPath).catch(() => {});
        await backupManager.deleteBoardBackupsDir(id);
        await assetStore.deleteBoardThumbnail(id);

        if (settings.lastOpenedBoardId === id) {
          settings = await saveSettingsToDisk(storageRoot, {
            ...settings,
            lastOpenedBoardId: null,
          });
        }
      });
    },

    async moveBoard(input) {
      assertOpen();
      return lock.run(`board:${input.boardId}`, async () => {
        const existing = db.getBoard(input.boardId);
        if (!existing) throw new Error(`Board not found: ${input.boardId}`);

        const targetNotebook = db.getNotebook(input.targetNotebookId);
        if (!targetNotebook) {
          throw new Error(`Target notebook not found: ${input.targetNotebookId}`);
        }
        if (input.targetSectionId !== null) {
          const targetSection = db.getSection(input.targetSectionId);
          if (!targetSection) {
            throw new Error(`Target section not found: ${input.targetSectionId}`);
          }
          if (targetSection.notebookId !== input.targetNotebookId) {
            throw new Error(
              `Target section "${input.targetSectionId}" does not belong to notebook "${input.targetNotebookId}"`,
            );
          }
        }

        const newRelPath = getBoardRelativePath(
          input.targetNotebookId,
          input.targetSectionId,
          existing.id,
        );
        const oldAbs = resolveInsideRoot(storageRoot, existing.filePath);
        const newAbs = resolveInsideRoot(storageRoot, newRelPath);
        const pathChanged = oldAbs !== newAbs;

        let movedOnDisk = false;
        if (pathChanged && (await pathExists(oldAbs))) {
          await renameWithRetry(oldAbs, newAbs);
          movedOnDisk = true;
        }

        const now = new Date().toISOString();
        const destinationChanged =
          existing.notebookId !== input.targetNotebookId ||
          existing.sectionId !== input.targetSectionId;

        const targetSortOrder =
          input.targetSortOrder ??
          (destinationChanged
            ? db.getNextBoardSortOrder(
                input.targetNotebookId,
                input.targetSectionId,
              )
            : existing.sortOrder);

        const updated: BoardMeta = {
          ...existing,
          notebookId: input.targetNotebookId,
          sectionId: input.targetSectionId,
          filePath: newRelPath,
          sortOrder: targetSortOrder,
          updatedAt: now,
        };

        try {
          db.runInTransaction(() => {
            db.updateBoard(updated);

            if (input.targetSortOrder !== undefined) {
              const siblings = db
                .listBoardsByNotebook(input.targetNotebookId)
                .filter(
                  (b) =>
                    b.sectionId === input.targetSectionId &&
                    b.id !== existing.id,
                );
              const clamped = Math.max(
                0,
                Math.min(input.targetSortOrder, siblings.length),
              );
              siblings.splice(clamped, 0, updated);
              siblings.forEach((b, idx) => {
                if (b.sortOrder !== idx) {
                  db.updateBoard({ ...b, sortOrder: idx });
                }
              });
              updated.sortOrder = clamped;
            }
          });
        } catch (err) {
          if (movedOnDisk) {
            await renameWithRetry(newAbs, oldAbs).catch(() => {});
          }
          throw err;
        }

        return db.getBoard(existing.id) ?? updated;
      });
    },

    async toggleFavorite(boardId) {
      assertOpen();
      const existing = db.getBoard(boardId);
      if (!existing) throw new Error(`Board not found: ${boardId}`);
      const updated: BoardMeta = {
        ...existing,
        favorite: !existing.favorite,
        updatedAt: new Date().toISOString(),
      };
      db.updateBoard(updated);
      return updated;
    },

    async recordBoardOpened(boardId) {
      assertOpen();
      const existing = db.getBoard(boardId);
      if (!existing) return;
      const now = new Date().toISOString();
      db.updateBoardLastOpened(boardId, now);
      if (settings.lastOpenedBoardId !== boardId) {
        settings = await lock.run('settings', () =>
          saveSettingsToDisk(storageRoot, {
            ...settings,
            lastOpenedBoardId: boardId,
          }),
        );
      }
    },

    async search(query) {
      assertOpen();
      return db.searchBoards(query);
    },
  };

  // -------------------------------------------------------------------------
  // Board Persistence, Checksums, Backups & Native Export/Import
  // -------------------------------------------------------------------------

  const boardApi: StorageService['board'] = {
    async load(boardId): Promise<BoardLoadResult> {
      assertOpen();
      return lock.run(`board:${boardId}`, async () => {
        const meta = db.getBoard(boardId);
        if (!meta) {
          throw new Error(`Board not found: ${boardId}`);
        }

        const inspected = await inspectBoardFile(boardId, meta);
        if (
          inspected.document &&
          inspected.result.exists &&
          inspected.result.validJson &&
          inspected.result.schemaValid &&
          inspected.result.checksumValid
        ) {
          return {
            document: inspected.document,
            meta,
            checksumValid: true,
            recoveredFromBackup: false,
          };
        }

        // File missing, truncated, invalid JSON, schema invalid, or checksum mismatch:
        // 1. Preserve corrupt file for forensic safety
        const absPath = resolveInsideRoot(storageRoot, meta.filePath);
        const failureReason =
          inspected.result.error ?? 'Board integrity check failed';
        const corruptRelPath = await backupManager.preserveCorruptFile(
          boardId,
          absPath,
        );

        // 2. Scan for the newest valid backup
        const validBackup = await backupManager.findNewestValidBackup(boardId);
        if (!validBackup) {
          const preservedNote = corruptRelPath
            ? ` Corrupt file preserved at "${corruptRelPath}".`
            : '';
          throw new Error(
            `Failed to load board "${meta.title}" (${boardId}): ${failureReason}. No valid backup was found for automatic recovery.${preservedNote}`,
          );
        }

        // 3. Restore newest valid backup atomically and synchronize SQLite
        const restoredDoc: BoardDocument = {
          ...validBackup.document,
          id: boardId,
        };
        const written = await writeBoardDocumentInternal(meta, restoredDoc, false);

        const preservedNote = corruptRelPath
          ? ` Corrupt file preserved at ${corruptRelPath}.`
          : '';
        return {
          document: written.finalized,
          meta: written.updatedMeta,
          checksumValid: false,
          recoveredFromBackup: true,
          recoveryMessage: `Recovered board "${written.updatedMeta.title}" from backup (${validBackup.createdAt}) after detecting: ${failureReason}.${preservedNote}`,
        };
      });
    },

    async save(document): Promise<BoardSaveResult> {
      assertOpen();
      const validation = validateBoardDocument(document);
      if (!validation.valid) {
        throw new Error(`Cannot save invalid BoardDocument: ${validation.error}`);
      }

      return lock.run(`board:${document.id}`, async () => {
        const existingMeta = db.getBoard(document.id);
        if (!existingMeta) {
          throw new Error(`Board not found: ${document.id}`);
        }

        const now = new Date().toISOString();
        const docToSave: BoardDocument = {
          ...document,
          updatedAt: now,
        };

        const written = await writeBoardDocumentInternal(
          existingMeta,
          docToSave,
          false,
        );
        modifiedBoardsInSession.add(document.id);

        // Rolling automatic backups respecting settings.backupSettings
        if (settings.backupSettings.autoBackupEnabled) {
          const existingBackups = db.listBackups(document.id);
          const intervalMs =
            Math.max(0, settings.backupSettings.autoBackupIntervalMinutes) *
            60_000;
          const latest = existingBackups[0];
          const shouldAutoBackup =
            !latest ||
            (latest.checksum !== written.checksum &&
              Date.now() - Date.parse(latest.createdAt) >= intervalMs);

          if (shouldAutoBackup) {
            await backupManager.createBackup(
              document.id,
              written.finalized,
              'auto',
              {
                checksum: written.checksum,
                serialized: written.serialized,
              },
            );
          }
        }

        return {
          boardId: document.id,
          updatedAt: now,
          checksum: written.checksum,
          fileSizeBytes: written.fileSizeBytes,
          objectCount: written.objectCount,
        };
      });
    },

    async saveThumbnail(boardId, pngBase64) {
      assertOpen();
      const meta = db.getBoard(boardId);
      if (!meta) throw new Error(`Board not found: ${boardId}`);
      const thumbnailUrl = await assetStore.saveBoardThumbnail(boardId, pngBase64);
      db.updateBoardThumbnail(boardId, thumbnailUrl);
      return thumbnailUrl;
    },

    async verifyIntegrity(boardId): Promise<IntegrityCheckResult> {
      assertOpen();
      const meta = db.getBoard(boardId);
      if (!meta) {
        return {
          boardId,
          exists: false,
          validJson: false,
          schemaValid: false,
          checksumValid: false,
          error: `Board not found: ${boardId}`,
        };
      }
      const inspected = await inspectBoardFile(boardId, meta);
      return inspected.result;
    },

    async listBackups(boardId): Promise<BackupEntry[]> {
      assertOpen();
      return db.listBackups(boardId);
    },

    async createBackup(boardId, reason = 'manual'): Promise<BackupEntry> {
      assertOpen();
      return lock.run(`board:${boardId}`, async () => {
        const meta = db.getBoard(boardId);
        if (!meta) throw new Error(`Board not found: ${boardId}`);

        const inspected = await inspectBoardFile(boardId, meta);
        if (!inspected.document || !inspected.result.checksumValid) {
          throw new Error(
            `Cannot create backup for board "${boardId}": ${inspected.result.error ?? 'board file is invalid'}`,
          );
        }

        return backupManager.createBackup(boardId, inspected.document, reason);
      });
    },

    async restoreBackup(backupId): Promise<BoardLoadResult> {
      assertOpen();
      const backupEntry = db.getBackup(backupId);
      if (!backupEntry) {
        throw new Error(`Backup not found: ${backupId}`);
      }

      return lock.run(`board:${backupEntry.boardId}`, async () => {
        const meta = db.getBoard(backupEntry.boardId);
        if (!meta) {
          throw new Error(
            `Board metadata missing for backup "${backupId}" (boardId: ${backupEntry.boardId})`,
          );
        }

        const validatedBackup = await backupManager.readAndValidateBackupFile(
          backupEntry.filePath,
          backupEntry.checksum || undefined,
        );
        if (!validatedBackup) {
          throw new Error(
            `Backup "${backupId}" is missing, corrupt, or failed checksum verification`,
          );
        }

        // Create a safety backup of the current live file before overwriting
        const currentInspection = await inspectBoardFile(meta.id, meta);
        if (currentInspection.document && currentInspection.result.checksumValid) {
          await backupManager.createBackup(
            meta.id,
            currentInspection.document,
            'pre-recovery',
          );
        } else {
          const liveAbs = resolveInsideRoot(storageRoot, meta.filePath);
          await backupManager.preserveCorruptFile(meta.id, liveAbs);
        }

        const restoredDoc: BoardDocument = {
          ...validatedBackup.document,
          id: meta.id,
          updatedAt: new Date().toISOString(),
        };
        const written = await writeBoardDocumentInternal(meta, restoredDoc, false);

        return {
          document: written.finalized,
          meta: written.updatedMeta,
          checksumValid: true,
          recoveredFromBackup: true,
          recoveryMessage: `Restored backup "${backupEntry.id}" from ${backupEntry.createdAt}`,
        };
      });
    },

    async exportNative(boardId, destinationPath): Promise<ExportResult> {
      assertOpen();
      try {
        const meta = db.getBoard(boardId);
        if (!meta) {
          return { success: false, error: `Board not found: ${boardId}` };
        }
        const inspected = await inspectBoardFile(boardId, meta);
        if (!inspected.document || !inspected.result.checksumValid) {
          return {
            success: false,
            error: `Board "${boardId}" failed integrity check before export: ${inspected.result.error ?? 'corrupt file'}`,
          };
        }

        const checksum = computeDocumentChecksum(inspected.document);
        const exportDoc: BoardDocument = {
          ...inspected.document,
          metadata: {
            ...inspected.document.metadata,
            objectCount: Object.keys(inspected.document.objects).length,
            checksum,
          },
        };
        const pretty = JSON.stringify(exportDoc, null, 2);
        const byteSize = await writeFileAtomic(destinationPath, pretty);

        return {
          success: true,
          outputPath: destinationPath,
          byteSize,
        };
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Native export failed',
        };
      }
    },

    async importNative(
      sourcePath,
      targetNotebookId,
      targetSectionId = null,
    ): Promise<BoardMeta> {
      assertOpen();
      const targetNotebook = db.getNotebook(targetNotebookId);
      if (!targetNotebook) {
        throw new Error(`Target notebook not found: ${targetNotebookId}`);
      }
      if (targetSectionId !== null) {
        const targetSection = db.getSection(targetSectionId);
        if (!targetSection) {
          throw new Error(`Target section not found: ${targetSectionId}`);
        }
        if (targetSection.notebookId !== targetNotebookId) {
          throw new Error(
            `Target section "${targetSectionId}" does not belong to notebook "${targetNotebookId}"`,
          );
        }
      }

      let raw: string;
      try {
        raw = await fs.readFile(sourcePath, 'utf8');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed to read .tessera file "${sourcePath}": ${msg}`);
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Failed to import "${sourcePath}": file is not valid JSON (${msg})`,
        );
      }

      const validation = validateBoardDocument(parsed);
      if (!validation.valid) {
        throw new Error(
          `Failed to import "${sourcePath}": ${validation.error}`,
        );
      }

      const sourceDoc = parsed as BoardDocument;
      if (sourceDoc.metadata?.checksum) {
        const actualChecksum = computeDocumentChecksum(sourceDoc);
        if (actualChecksum !== sourceDoc.metadata.checksum) {
          throw new Error(
            `Failed to import "${sourcePath}": SHA-256 checksum mismatch (file appears corrupted or tampered with)`,
          );
        }
      }

      const now = new Date().toISOString();
      const fallbackTitle =
        path.basename(sourcePath).replace(/\.tessera$/i, '') || 'Imported Board';
      const importedDoc = cloneDocumentWithNewIds(sourceDoc, {
        newTitle: sourceDoc.title.trim() || fallbackTitle,
        now,
      });

      const meta: BoardMeta = {
        id: importedDoc.id,
        notebookId: targetNotebookId,
        sectionId: targetSectionId,
        title: importedDoc.title,
        filePath: getBoardRelativePath(
          targetNotebookId,
          targetSectionId,
          importedDoc.id,
        ),
        favorite: false,
        sortOrder: db.getNextBoardSortOrder(targetNotebookId, targetSectionId),
        backgroundType: importedDoc.background.type,
        backgroundColor: importedDoc.background.backgroundColor,
        layoutMode: importedDoc.background.layoutMode === 'paper' ? 'paper' : 'infinite',
        objectCount: Object.keys(importedDoc.objects).length,
        tags: [...importedDoc.metadata.tags],
        createdAt: now,
        updatedAt: now,
        lastOpenedAt: now,
      };

      const written = await writeBoardDocumentInternal(meta, importedDoc, true);
      return written.updatedMeta;
    },
  };

  // -------------------------------------------------------------------------
  // Local Asset Store API
  // -------------------------------------------------------------------------

  const assetsApi: StorageService['assets'] = {
    async importFromBuffer(input) {
      assertOpen();
      return assetStore.importFromBuffer(input);
    },
    async importFromPath(filePath) {
      assertOpen();
      return assetStore.importFromPath(filePath);
    },
    async readAsBuffer(assetId) {
      assertOpen();
      return assetStore.readAsBuffer(assetId);
    },
    async readAsDataUrl(assetId) {
      assertOpen();
      return assetStore.readAsDataUrl(assetId);
    },
    async getAssetUrl(assetId) {
      assertOpen();
      return assetStore.getAssetUrl(assetId);
    },
    async deleteUnused() {
      assertOpen();
      const boards = db.listBoards();
      const referenced = new Set<string>();
      const activeBoardIds = new Set<string>();

      if (settings.defaultBackground.backgroundImageAssetId) {
        referenced.add(settings.defaultBackground.backgroundImageAssetId);
      }
      if (settings.defaultPaperBackground?.backgroundImageAssetId) {
        referenced.add(settings.defaultPaperBackground.backgroundImageAssetId);
      }
      for (const preset of settings.customBackgroundPresets) {
        if (preset.background.backgroundImageAssetId) {
          referenced.add(preset.background.backgroundImageAssetId);
        }
      }
      for (const nb of db.listNotebooks()) {
        if (nb.defaultBackground?.backgroundImageAssetId) {
          referenced.add(nb.defaultBackground.backgroundImageAssetId);
        }
        if (nb.defaultPaperBackground?.backgroundImageAssetId) {
          referenced.add(nb.defaultPaperBackground.backgroundImageAssetId);
        }
      }

      for (const board of boards) {
        activeBoardIds.add(board.id);
        const inspected = await inspectBoardFile(board.id, board);
        let doc = inspected.document;
        if (!doc) {
          const validBackup = await backupManager.findNewestValidBackup(board.id);
          doc = validBackup?.document;
        }
        if (!doc) {
          throw new Error(
            `Aborting unused asset cleanup: board "${board.title}" (${board.id}) is unreadable and has no valid backup; refusing to risk deleting referenced assets.`,
          );
        }
        for (const assetId of extractReferencedAssetIds(doc)) {
          referenced.add(assetId);
        }
      }

      return assetStore.deleteUnused(referenced, activeBoardIds);
    },
  };

  // -------------------------------------------------------------------------
  // Settings & Verified Storage Relocation API
  // -------------------------------------------------------------------------

  const settingsApi: StorageService['settings'] = {
    async get(): Promise<AppSettings> {
      assertOpen();
      return structuredClone(settings);
    },

    async update(patch: DeepPartial<AppSettings>): Promise<AppSettings> {
      assertOpen();
      return lock.run('settings', async () => {
        const sanitizedPatch = structuredClone(patch) as Record<string, unknown>;
        // Storage location must only change through `changeStorageLocation`
        delete sanitizedPatch.storageLocation;
        delete sanitizedPatch.schemaVersion;

        const merged = deepMerge(
          settings as unknown as Record<string, unknown>,
          sanitizedPatch,
        );
        // Replace complete background templates atomically so stale optional fields
        // (majorGridColor, marginOffset) do not leak across presets.
        if (isCompleteBoardBackground(sanitizedPatch.defaultBackground)) {
          merged.defaultBackground = structuredClone(sanitizedPatch.defaultBackground);
        }
        if (isCompleteBoardBackground(sanitizedPatch.defaultPaperBackground)) {
          merged.defaultPaperBackground = structuredClone(
            sanitizedPatch.defaultPaperBackground,
          );
        }
        const normalized = normalizeSettings(merged, storageRoot);
        settings = await saveSettingsToDisk(storageRoot, normalized);
        return structuredClone(settings);
      });
    },

    async reset(): Promise<AppSettings> {
      assertOpen();
      return lock.run('settings', async () => {
        const fresh = normalizeSettings(DEFAULT_APP_SETTINGS, storageRoot);
        settings = await saveSettingsToDisk(storageRoot, fresh);
        return structuredClone(settings);
      });
    },

    async changeStorageLocation(newPath, migrateExisting) {
      assertOpen();
      return lock.run('storage-relocation', async () => {
        const oldRoot = storageRoot;
        const targetRoot = path.resolve(newPath);

        if (targetRoot === oldRoot) {
          return { storageLocation: storageRoot, migratedFiles: 0 };
        }
        if (isSubpathOrSame(oldRoot, targetRoot)) {
          throw new Error(
            `Cannot relocate storage inside the current storage directory ("${oldRoot}")`,
          );
        }

        await ensureStorageDirectories(targetRoot);

        // Flush WAL into tessera.db and close SQLite handles cleanly before copying
        db.checkpoint();
        db.close();

        let newDb: StorageDatabase | null = null;
        try {
          let migratedFiles = 0;

          if (migrateExisting) {
            for (const sub of ['Library', 'Assets', 'Backups', 'Settings']) {
              migratedFiles += await copyDirectoryVerified(
                path.join(oldRoot, sub),
                path.join(targetRoot, sub),
              );
            }

            const oldDbPath = path.join(oldRoot, DB_FILE_NAME);
            const newDbPath = path.join(targetRoot, DB_FILE_NAME);
            if (await pathExists(oldDbPath)) {
              await copyFileVerified(oldDbPath, newDbPath);
              migratedFiles++;
            }
          }

          // Open and verify SQLite database at the new location
          newDb = new StorageDatabase(path.join(targetRoot, DB_FILE_NAME));
          if (!newDb.quickCheck()) {
            throw new Error(
              `Migrated database at "${targetRoot}" failed SQLite integrity quick_check`,
            );
          }

          // Write updated settings.json pointing to targetRoot
          const updatedSettings = migrateExisting
            ? normalizeSettings(settings, targetRoot)
            : await loadSettingsFromDisk(targetRoot);
          const persistedSettings = await saveSettingsToDisk(
            targetRoot,
            updatedSettings,
          );

          // Atomically update `<userData>/bootstrap.json` only after verification succeeds
          await saveBootstrapStorageRoot(userDataPath, targetRoot);

          // Switch active handles to the new location
          storageRoot = targetRoot;
          db = newDb;
          newDb = null;
          settings = persistedSettings;
          modifiedBoardsInSession.clear();

          await cleanupStaleTempFiles(storageRoot);
          if (!migrateExisting) {
            await seedInitialWorkspaceIfNeeded();
          }

          return {
            storageLocation: storageRoot,
            migratedFiles,
          };
        } catch (err) {
          if (newDb && newDb.isOpen) {
            newDb.close();
          }
          // Restore previous DB handle cleanly on failure
          db = new StorageDatabase(path.join(oldRoot, DB_FILE_NAME));
          throw err;
        }
      });
    },
  };

  return {
    getStorageLocation: () => storageRoot,

    async resolveAssetFile(assetId: string) {
      if (closed || !db.isOpen) return null;
      return assetStore.resolveAssetFile(assetId);
    },

    async close(): Promise<void> {
      if (closed) return;

      if (db.isOpen && settings.backupSettings.backupOnClose) {
        for (const boardId of modifiedBoardsInSession) {
          try {
            const meta = db.getBoard(boardId);
            if (!meta) continue;
            const inspected = await inspectBoardFile(boardId, meta);
            if (!inspected.document || !inspected.result.checksumValid) continue;
            const latest = db.listBackups(boardId)[0];
            if (!latest || latest.checksum !== inspected.result.actualChecksum) {
              await backupManager.createBackup(
                boardId,
                inspected.document,
                'auto',
              );
            }
          } catch {
            // Never block graceful shutdown on best-effort close-time backup
          }
        }
      }

      closed = true;
      db.close();
    },

    library: libraryApi,
    board: boardApi,
    assets: assetsApi,
    settings: settingsApi,
  };
}
