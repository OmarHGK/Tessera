/**
 * Tessera Storage Service — Phase 1 Bootstrap Stub
 *
 * OWNED BY PHASE 2 WORKER: `storage`
 * Replace this stub with the complete `node:sqlite` (`DatabaseSync`) + atomic
 * `.tessera` filesystem persistence, SHA-256 checksum integrity verification,
 * backup & corruption recovery, asset store, settings store, and migration logic.
 *
 * Must preserve the exported signature:
 *   `export async function createStorageService(options: StorageServiceInitOptions): Promise<StorageService>`
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { BoardDocument } from '../../src/types/document';
import type { BoardMeta, LibraryTree, Notebook, Section } from '../../src/types/library';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../../src/types/settings';
import {
  computeChecksumHex,
  createEmptyBoardDocument,
  createId,
} from '../../src/utils/documentFactory';
import type { StorageService, StorageServiceInitOptions } from '../types';

export async function createStorageService(
  options: StorageServiceInitOptions,
): Promise<StorageService> {
  let storageRoot = options.defaultStorageRoot;
  await Promise.all([
    fs.mkdir(path.join(storageRoot, 'Library'), { recursive: true }),
    fs.mkdir(path.join(storageRoot, 'Assets'), { recursive: true }),
    fs.mkdir(path.join(storageRoot, 'Backups'), { recursive: true }),
    fs.mkdir(path.join(storageRoot, 'Settings'), { recursive: true }),
  ]);

  const now = new Date().toISOString();
  const seedNotebookId = createId();
  const seedBoardId = createId();
  const seedDoc = createEmptyBoardDocument({
    id: seedBoardId,
    title: 'Welcome Canvas',
    presetId: 'brainstorming',
    now,
  });

  const notebooks: Notebook[] = [
    {
      id: seedNotebookId,
      name: 'Workspace',
      icon: 'compass',
      accentColor: '#2563EB',
      sortOrder: 0,
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const sections: Section[] = [];
  const boards: Record<string, BoardMeta> = {
    [seedBoardId]: {
      id: seedBoardId,
      notebookId: seedNotebookId,
      sectionId: null,
      title: seedDoc.title,
      filePath: `Library/${seedNotebookId}/${seedBoardId}.tessera`,
      favorite: true,
      sortOrder: 0,
      backgroundType: seedDoc.background.type,
      backgroundColor: seedDoc.background.backgroundColor,
      objectCount: 0,
      tags: ['welcome'],
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
    },
  };
  const documents: Record<string, BoardDocument> = { [seedBoardId]: seedDoc };
  let settings: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    storageLocation: storageRoot,
    lastOpenedBoardId: seedBoardId,
  };

  return {
    getStorageLocation: () => storageRoot,
    async resolveAssetFile() {
      return null;
    },
    async close() {},

    library: {
      async getTree(): Promise<LibraryTree> {
        const allBoards = Object.values(boards);
        return {
          notebooks: notebooks.map((notebook) => ({
            notebook,
            sections: sections
              .filter((s) => s.notebookId === notebook.id)
              .map((section) => ({
                section,
                boards: allBoards.filter(
                  (b) => b.notebookId === notebook.id && b.sectionId === section.id,
                ),
              })),
            directBoards: allBoards.filter(
              (b) => b.notebookId === notebook.id && b.sectionId === null,
            ),
          })),
          favorites: allBoards.filter((b) => b.favorite),
          recentBoards: allBoards.filter((b) => b.lastOpenedAt !== null),
          totalBoards: allBoards.length,
        };
      },
      async createNotebook(input) {
        const ts = new Date().toISOString();
        const nb: Notebook = {
          id: createId(),
          name: input.name,
          icon: input.icon ?? 'book',
          accentColor: input.accentColor ?? '#2563EB',
          sortOrder: notebooks.length,
          createdAt: ts,
          updatedAt: ts,
        };
        notebooks.push(nb);
        return nb;
      },
      async updateNotebook(id, patch) {
        const nb = notebooks.find((n) => n.id === id);
        if (!nb) throw new Error(`Notebook not found: ${id}`);
        Object.assign(nb, patch, { updatedAt: new Date().toISOString() });
        return nb;
      },
      async deleteNotebook(id) {
        const idx = notebooks.findIndex((n) => n.id === id);
        if (idx >= 0) notebooks.splice(idx, 1);
      },
      async reorderNotebooks(input) {
        input.orderedIds.forEach((id, i) => {
          const nb = notebooks.find((n) => n.id === id);
          if (nb) nb.sortOrder = i;
        });
      },
      async createSection(input) {
        const ts = new Date().toISOString();
        const sec: Section = {
          id: createId(),
          notebookId: input.notebookId,
          name: input.name,
          accentColor: input.accentColor,
          sortOrder: sections.length,
          createdAt: ts,
          updatedAt: ts,
        };
        sections.push(sec);
        return sec;
      },
      async updateSection(id, patch) {
        const sec = sections.find((s) => s.id === id);
        if (!sec) throw new Error(`Section not found: ${id}`);
        Object.assign(sec, patch, { updatedAt: new Date().toISOString() });
        return sec;
      },
      async deleteSection(id) {
        const idx = sections.findIndex((s) => s.id === id);
        if (idx >= 0) sections.splice(idx, 1);
      },
      async moveSection(input) {
        const sec = sections.find((s) => s.id === input.sectionId);
        if (!sec) throw new Error(`Section not found: ${input.sectionId}`);
        sec.notebookId = input.targetNotebookId;
        return sec;
      },
      async createBoard(input) {
        const ts = new Date().toISOString();
        const doc = createEmptyBoardDocument({
          title: input.title,
          background: input.background,
          presetId: input.presetId,
          tags: input.tags,
          now: ts,
        });
        const meta: BoardMeta = {
          id: doc.id,
          notebookId: input.notebookId,
          sectionId: input.sectionId ?? null,
          title: doc.title,
          filePath: `Library/${input.notebookId}/${doc.id}.tessera`,
          favorite: false,
          sortOrder: Object.keys(boards).length,
          backgroundType: doc.background.type,
          backgroundColor: doc.background.backgroundColor,
          objectCount: 0,
          tags: input.tags ?? [],
          createdAt: ts,
          updatedAt: ts,
          lastOpenedAt: ts,
        };
        boards[doc.id] = meta;
        documents[doc.id] = doc;
        return meta;
      },
      async updateBoardMeta(id, patch) {
        const meta = boards[id];
        if (!meta) throw new Error(`Board not found: ${id}`);
        Object.assign(meta, patch, { updatedAt: new Date().toISOString() });
        return meta;
      },
      async duplicateBoard(input) {
        const src = boards[input.boardId];
        const srcDoc = documents[input.boardId];
        if (!src || !srcDoc) throw new Error(`Board not found: ${input.boardId}`);
        const newId = createId();
        const ts = new Date().toISOString();
        const cloned: BoardDocument = {
          ...JSON.parse(JSON.stringify(srcDoc)),
          id: newId,
          title: input.newTitle ?? `${src.title} (Copy)`,
          createdAt: ts,
          updatedAt: ts,
        };
        const meta: BoardMeta = {
          ...src,
          id: newId,
          title: cloned.title,
          createdAt: ts,
          updatedAt: ts,
        };
        boards[newId] = meta;
        documents[newId] = cloned;
        return meta;
      },
      async deleteBoard(id) {
        delete boards[id];
        delete documents[id];
      },
      async moveBoard(input) {
        const meta = boards[input.boardId];
        if (!meta) throw new Error(`Board not found: ${input.boardId}`);
        meta.notebookId = input.targetNotebookId;
        meta.sectionId = input.targetSectionId;
        return meta;
      },
      async toggleFavorite(boardId) {
        const meta = boards[boardId];
        if (!meta) throw new Error(`Board not found: ${boardId}`);
        meta.favorite = !meta.favorite;
        return meta;
      },
      async recordBoardOpened(boardId) {
        const meta = boards[boardId];
        if (meta) meta.lastOpenedAt = new Date().toISOString();
      },
      async search() {
        return [];
      },
    },

    board: {
      async load(boardId) {
        const meta = boards[boardId];
        const document = documents[boardId];
        if (!meta || !document) throw new Error(`Board not found: ${boardId}`);
        return {
          document,
          meta,
          checksumValid: true,
          recoveredFromBackup: false,
        };
      },
      async save(document) {
        const ts = new Date().toISOString();
        const serialized = JSON.stringify(document);
        const checksum = await computeChecksumHex(serialized);
        const objectCount = Object.keys(document.objects).length;
        documents[document.id] = { ...document, updatedAt: ts };
        if (boards[document.id]) {
          boards[document.id].updatedAt = ts;
          boards[document.id].objectCount = objectCount;
          boards[document.id].checksum = checksum;
        }
        return {
          boardId: document.id,
          updatedAt: ts,
          checksum,
          fileSizeBytes: serialized.length,
          objectCount,
        };
      },
      async saveThumbnail(_boardId, pngBase64) {
        return pngBase64;
      },
      async verifyIntegrity(boardId) {
        return {
          boardId,
          exists: Boolean(documents[boardId]),
          validJson: true,
          schemaValid: true,
          checksumValid: true,
        };
      },
      async listBackups() {
        return [];
      },
      async createBackup(boardId, reason = 'manual') {
        const doc = documents[boardId];
        const ts = new Date().toISOString();
        return {
          id: createId(),
          boardId,
          boardTitle: doc?.title ?? 'Board',
          reason,
          filePath: `Backups/${boardId}/${ts}.tessera`,
          fileSizeBytes: 0,
          checksum: '',
          createdAt: ts,
        };
      },
      async restoreBackup(backupId) {
        throw new Error(`Backup not implemented in Phase 1 stub: ${backupId}`);
      },
      async exportNative(_boardId, destinationPath) {
        return { success: true, outputPath: destinationPath, byteSize: 0 };
      },
      async importNative(_sourcePath, targetNotebookId, targetSectionId = null) {
        const ts = new Date().toISOString();
        const doc = createEmptyBoardDocument({ title: 'Imported Board', now: ts });
        const meta: BoardMeta = {
          id: doc.id,
          notebookId: targetNotebookId,
          sectionId: targetSectionId,
          title: doc.title,
          filePath: `Library/${targetNotebookId}/${doc.id}.tessera`,
          favorite: false,
          sortOrder: Object.keys(boards).length,
          backgroundType: doc.background.type,
          backgroundColor: doc.background.backgroundColor,
          objectCount: 0,
          tags: [],
          createdAt: ts,
          updatedAt: ts,
          lastOpenedAt: ts,
        };
        boards[doc.id] = meta;
        documents[doc.id] = doc;
        return meta;
      },
    },

    assets: {
      async importFromBuffer(input) {
        const assetId = createId();
        return {
          assetId,
          fileName: input.fileName,
          mimeType: input.mimeType,
          width: 0,
          height: 0,
          byteSize: input.data.byteLength,
          relativePath: `Assets/${assetId}-${input.fileName}`,
        };
      },
      async importFromPath(filePath) {
        const assetId = createId();
        const fileName = path.basename(filePath);
        return {
          assetId,
          fileName,
          mimeType: 'application/octet-stream',
          width: 0,
          height: 0,
          byteSize: 0,
          relativePath: `Assets/${assetId}-${fileName}`,
        };
      },
      async readAsBuffer() {
        return null;
      },
      async readAsDataUrl() {
        return null;
      },
      async getAssetUrl() {
        return null;
      },
      async deleteUnused() {
        return { deletedCount: 0, freedBytes: 0 };
      },
    },

    settings: {
      async get() {
        return settings;
      },
      async update(patch) {
        settings = { ...settings, ...(patch as Partial<AppSettings>) };
        return settings;
      },
      async reset() {
        settings = { ...DEFAULT_APP_SETTINGS, storageLocation: storageRoot };
        return settings;
      },
      async changeStorageLocation(newPath) {
        storageRoot = newPath;
        settings = { ...settings, storageLocation: newPath };
        return { storageLocation: newPath, migratedFiles: 0 };
      },
    },
  };
}
