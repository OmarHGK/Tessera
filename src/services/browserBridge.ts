/**
 * Tessera Browser Fallback Bridge (`window.tessera` implementation for web/Vite/Playwright)
 *
 * Allows the entire renderer UI, canvas engine, export/import workflows, and automated
 * browser tests to run seamlessly without Electron while preserving exact TesseraAPI semantics.
 */

import {
  DEFAULT_BOARD_BACKGROUND,
  DEFAULT_PAPER_BACKGROUND,
  type BoardDocument,
  type CanvasLayoutMode,
} from '../types/document';
import type { ExportResult, ImportedAssetInfo } from '../types/export';
import type {
  BackupEntry,
  BoardLoadResult,
  BoardSaveResult,
  DeepPartial,
  IntegrityCheckResult,
  TesseraAPI,
} from '../types/ipc';
import type {
  BoardMeta,
  LibrarySearchResult,
  LibraryTree,
  Notebook,
  Section,
} from '../types/library';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../types/settings';
import {
  computeChecksumHex,
  createEmptyBoardDocument,
  createId,
  isCompleteBoardBackground,
  normalizeBoardBackground,
  normalizePaperTemplateBackground,
  resolveBackgroundPreset,
  resolveNotebookDefaultBackground,
  resolveNotebookDefaultPaperBackground,
  stripPaperLayoutFromBackground,
} from '../utils/documentFactory';

const STORAGE_KEY = 'tessera.browser.state.v1';

interface StoredAsset {
  info: ImportedAssetInfo;
  base64: string;
}

interface StoredBackup {
  entry: BackupEntry;
  documentJson: string;
}

interface BrowserState {
  notebooks: Notebook[];
  sections: Section[];
  boards: Record<string, BoardMeta>;
  documents: Record<string, BoardDocument>;
  assets: Record<string, StoredAsset>;
  backups: StoredBackup[];
  settings: AppSettings;
}

function deepMerge<T extends Record<string, unknown>>(
  base: T,
  patch: DeepPartial<T>,
): T {
  const result: Record<string, unknown> = { ...base };
  for (const key of Object.keys(patch) as Array<keyof T>) {
    const patchVal = patch[key];
    if (patchVal === undefined) continue;
    const baseVal = base[key];
    if (
      patchVal !== null &&
      typeof patchVal === 'object' &&
      !Array.isArray(patchVal) &&
      baseVal !== null &&
      typeof baseVal === 'object' &&
      !Array.isArray(baseVal)
    ) {
      result[key as string] = deepMerge(
        baseVal as Record<string, unknown>,
        patchVal as DeepPartial<Record<string, unknown>>,
      );
    } else {
      result[key as string] = patchVal;
    }
  }
  return result as T;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function createInitialSeedState(): BrowserState {
  const now = new Date().toISOString();
  const nbId = createId();
  const boardId = createId();

  const notebook: Notebook = {
    id: nbId,
    name: 'Workspace',
    icon: 'compass',
    accentColor: '#2563EB',
    defaultBackground: stripPaperLayoutFromBackground(
      resolveBackgroundPreset('brainstorming'),
    ),
    defaultPaperBackground: normalizePaperTemplateBackground(
      DEFAULT_PAPER_BACKGROUND,
    ),
    sortOrder: 0,
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  };

  const doc = createEmptyBoardDocument({
    id: boardId,
    title: 'Welcome Canvas',
    presetId: 'brainstorming',
    now,
  });

  const boardMeta: BoardMeta = {
    id: boardId,
    notebookId: nbId,
    sectionId: null,
    title: doc.title,
    filePath: `Library/${nbId}/${boardId}.tessera`,
    favorite: true,
    sortOrder: 0,
    backgroundType: doc.background.type,
    backgroundColor: doc.background.backgroundColor,
    objectCount: 0,
    tags: ['welcome'],
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
  };

  return {
    notebooks: [notebook],
    sections: [],
    boards: { [boardId]: boardMeta },
    documents: { [boardId]: doc },
    assets: {},
    backups: [],
    settings: {
      ...DEFAULT_APP_SETTINGS,
      storageLocation: 'browser://localStorage/Tessera',
      lastOpenedBoardId: boardId,
    },
  };
}

export interface BrowserBridgeOptions {
  persist?: boolean;
  storageKey?: string;
}

export function createBrowserTesseraAPI(
  options: BrowserBridgeOptions = {},
): TesseraAPI {
  const persist = options.persist ?? true;
  const key = options.storageKey ?? STORAGE_KEY;

  const loadState = (): BrowserState => {
    if (persist && typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as BrowserState;
          if (parsed && Array.isArray(parsed.notebooks)) {
            parsed.notebooks = parsed.notebooks.map((nb) => {
              const normalizedBg = normalizeBoardBackground(nb.defaultBackground);
              const normalizedPaperBg = normalizeBoardBackground(
                nb.defaultPaperBackground,
              );
              const {
                defaultBackground: _raw,
                defaultPaperBackground: _rawPaper,
                ...rest
              } = nb;
              return {
                ...rest,
                ...(normalizedBg
                  ? { defaultBackground: stripPaperLayoutFromBackground(normalizedBg) }
                  : {}),
                ...(normalizedPaperBg
                  ? {
                      defaultPaperBackground:
                        normalizePaperTemplateBackground(normalizedPaperBg),
                    }
                  : {}),
              };
            });
            if (parsed.settings) {
              const normBoard = normalizeBoardBackground(
                parsed.settings.defaultBackground,
                DEFAULT_BOARD_BACKGROUND,
              );
              const normPaper = normalizeBoardBackground(
                parsed.settings.defaultPaperBackground,
                DEFAULT_PAPER_BACKGROUND,
              );
              parsed.settings = {
                ...DEFAULT_APP_SETTINGS,
                ...parsed.settings,
                canvasDefaults: {
                  ...DEFAULT_APP_SETTINGS.canvasDefaults,
                  ...(parsed.settings.canvasDefaults ?? {}),
                },
                defaultBackground: stripPaperLayoutFromBackground(
                  normBoard ?? DEFAULT_BOARD_BACKGROUND,
                ),
                defaultPaperBackground: normalizePaperTemplateBackground(
                  normPaper ?? DEFAULT_PAPER_BACKGROUND,
                ),
              };
            }
            return parsed;
          }
        }
      } catch {
        // Fall through to fresh seed state if localStorage is corrupt
      }
    }
    return createInitialSeedState();
  };

  let state: BrowserState = loadState();
  let maximized = false;
  const maximizedListeners = new Set<(v: boolean) => void>();

  const commit = (): void => {
    if (!persist || typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(state));
    } catch {
      // Ignore quota errors in constrained browser environments
    }
  };

  const buildTree = (): LibraryTree => {
    const sortedNotebooks = [...state.notebooks].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    const allBoards = Object.values(state.boards);

    const notebooks = sortedNotebooks.map((notebook) => {
      const sections = state.sections
        .filter((s) => s.notebookId === notebook.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((section) => ({
          section,
          boards: allBoards
            .filter(
              (b) => b.notebookId === notebook.id && b.sectionId === section.id,
            )
            .sort((a, b) => a.sortOrder - b.sortOrder),
        }));

      const directBoards = allBoards
        .filter((b) => b.notebookId === notebook.id && b.sectionId === null)
        .sort((a, b) => a.sortOrder - b.sortOrder);

      return { notebook, sections, directBoards };
    });

    const favorites = allBoards
      .filter((b) => b.favorite)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const recentBoards = allBoards
      .filter((b) => b.lastOpenedAt !== null)
      .sort((a, b) => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? ''))
      .slice(0, state.settings.sidebarBehavior.showRecentCount || 6);

    return {
      notebooks,
      favorites,
      recentBoards,
      totalBoards: allBoards.length,
    };
  };

  return {
    runtime: 'browser',

    library: {
      async getTree() {
        return buildTree();
      },

      async createNotebook(input) {
        const now = new Date().toISOString();
        const resolvedDefaultBackground = stripPaperLayoutFromBackground(
          input.defaultBackground
            ? (normalizeBoardBackground(input.defaultBackground) ?? {
                ...state.settings.defaultBackground,
              })
            : input.defaultPresetId
              ? resolveBackgroundPreset(
                  input.defaultPresetId,
                  state.settings.customBackgroundPresets,
                )
              : { ...state.settings.defaultBackground },
        );

        const resolvedDefaultPaperBackground = normalizePaperTemplateBackground(
          input.defaultPaperBackground
            ? (normalizeBoardBackground(input.defaultPaperBackground) ?? {
                ...state.settings.defaultPaperBackground,
              })
            : input.defaultPaperPresetId
              ? resolveBackgroundPreset(
                  input.defaultPaperPresetId,
                  state.settings.customBackgroundPresets,
                )
              : { ...state.settings.defaultPaperBackground },
        );

        const notebook: Notebook = {
          id: createId(),
          name: input.name.trim() || 'Untitled Notebook',
          icon: input.icon ?? 'book',
          accentColor: input.accentColor ?? '#2563EB',
          defaultBackground: resolvedDefaultBackground,
          defaultPaperBackground: resolvedDefaultPaperBackground,
          sortOrder: state.notebooks.length,
          collapsed: false,
          createdAt: now,
          updatedAt: now,
        };
        state.notebooks.push(notebook);
        commit();
        return {
          ...notebook,
          ...(notebook.defaultBackground
            ? { defaultBackground: { ...notebook.defaultBackground } }
            : {}),
          ...(notebook.defaultPaperBackground
            ? { defaultPaperBackground: structuredClone(notebook.defaultPaperBackground) }
            : {}),
        };
      },

      async updateNotebook(id, patch) {
        const nb = state.notebooks.find((n) => n.id === id);
        if (!nb) throw new Error(`Notebook not found: ${id}`);
        const { defaultBackground, defaultPaperBackground, ...otherFields } = patch;
        Object.assign(nb, otherFields, { updatedAt: new Date().toISOString() });
        if (defaultBackground === null) {
          delete nb.defaultBackground;
        } else if (defaultBackground !== undefined) {
          const normalized = normalizeBoardBackground(defaultBackground);
          if (normalized) {
            nb.defaultBackground = stripPaperLayoutFromBackground(normalized);
          }
        }
        if (defaultPaperBackground === null) {
          delete nb.defaultPaperBackground;
        } else if (defaultPaperBackground !== undefined) {
          const normalized = normalizeBoardBackground(defaultPaperBackground);
          if (normalized) {
            nb.defaultPaperBackground = normalizePaperTemplateBackground(normalized);
          }
        }
        commit();
        return {
          ...nb,
          ...(nb.defaultBackground
            ? { defaultBackground: { ...nb.defaultBackground } }
            : {}),
          ...(nb.defaultPaperBackground
            ? { defaultPaperBackground: structuredClone(nb.defaultPaperBackground) }
            : {}),
        };
      },

      async deleteNotebook(id) {
        state.notebooks = state.notebooks.filter((n) => n.id !== id);
        state.sections = state.sections.filter((s) => s.notebookId !== id);
        for (const [boardId, meta] of Object.entries(state.boards)) {
          if (meta.notebookId === id) {
            delete state.boards[boardId];
            delete state.documents[boardId];
          }
        }
        commit();
      },

      async reorderNotebooks(input) {
        input.orderedIds.forEach((id, idx) => {
          const nb = state.notebooks.find((n) => n.id === id);
          if (nb) nb.sortOrder = idx;
        });
        commit();
      },

      async createSection(input) {
        const now = new Date().toISOString();
        const existingCount = state.sections.filter(
          (s) => s.notebookId === input.notebookId,
        ).length;
        const section: Section = {
          id: createId(),
          notebookId: input.notebookId,
          name: input.name.trim() || 'Untitled Section',
          accentColor: input.accentColor,
          sortOrder: existingCount,
          collapsed: false,
          createdAt: now,
          updatedAt: now,
        };
        state.sections.push(section);
        commit();
        return section;
      },

      async updateSection(id, patch) {
        const sec = state.sections.find((s) => s.id === id);
        if (!sec) throw new Error(`Section not found: ${id}`);
        Object.assign(sec, patch, { updatedAt: new Date().toISOString() });
        commit();
        return { ...sec };
      },

      async deleteSection(id, moveBoardsToNotebook = false) {
        const sec = state.sections.find((s) => s.id === id);
        if (!sec) return;
        state.sections = state.sections.filter((s) => s.id !== id);
        for (const [boardId, meta] of Object.entries(state.boards)) {
          if (meta.sectionId === id) {
            if (moveBoardsToNotebook) {
              meta.sectionId = null;
              meta.updatedAt = new Date().toISOString();
            } else {
              delete state.boards[boardId];
              delete state.documents[boardId];
            }
          }
        }
        commit();
      },

      async moveSection(input) {
        const sec = state.sections.find((s) => s.id === input.sectionId);
        if (!sec) throw new Error(`Section not found: ${input.sectionId}`);
        sec.notebookId = input.targetNotebookId;
        if (input.targetSortOrder !== undefined) {
          sec.sortOrder = input.targetSortOrder;
        }
        sec.updatedAt = new Date().toISOString();
        for (const meta of Object.values(state.boards)) {
          if (meta.sectionId === sec.id) {
            meta.notebookId = input.targetNotebookId;
          }
        }
        commit();
        return { ...sec };
      },

      async createBoard(input) {
        const now = new Date().toISOString();
        const notebook = state.notebooks.find((n) => n.id === input.notebookId);
        const effectiveMode: CanvasLayoutMode =
          input.layoutMode ??
          (input.background?.layoutMode === 'paper' ? 'paper' : 'infinite');
        const notebookDefaultBackground =
          effectiveMode === 'paper'
            ? resolveNotebookDefaultPaperBackground(
                notebook,
                state.settings.defaultPaperBackground,
              )
            : resolveNotebookDefaultBackground(
                notebook,
                state.settings.defaultBackground,
              );
        const doc = createEmptyBoardDocument({
          title: input.title,
          background: input.background,
          presetId: input.presetId,
          layoutMode: input.layoutMode,
          paper: input.paper,
          defaultBackground: notebookDefaultBackground,
          customPresets: state.settings.customBackgroundPresets,
          tags: input.tags,
          now,
        });
        const siblingCount = Object.values(state.boards).filter(
          (b) =>
            b.notebookId === input.notebookId &&
            b.sectionId === (input.sectionId ?? null),
        ).length;
        const meta: BoardMeta = {
          id: doc.id,
          notebookId: input.notebookId,
          sectionId: input.sectionId ?? null,
          title: doc.title,
          filePath: `Library/${input.notebookId}/${doc.id}.tessera`,
          favorite: false,
          sortOrder: siblingCount,
          backgroundType: doc.background.type,
          backgroundColor: doc.background.backgroundColor,
          layoutMode: doc.background.layoutMode === 'paper' ? 'paper' : 'infinite',
          objectCount: 0,
          tags: input.tags ?? [],
          createdAt: now,
          updatedAt: now,
          lastOpenedAt: now,
        };
        state.boards[doc.id] = meta;
        state.documents[doc.id] = doc;
        commit();
        return { ...meta };
      },

      async updateBoardMeta(id, patch) {
        const meta = state.boards[id];
        if (!meta) throw new Error(`Board not found: ${id}`);
        const now = new Date().toISOString();
        Object.assign(meta, patch, { updatedAt: now });
        const doc = state.documents[id];
        if (doc) {
          if (patch.title !== undefined) doc.title = patch.title;
          if (patch.tags !== undefined) doc.metadata.tags = [...patch.tags];
          doc.updatedAt = now;
        }
        commit();
        return { ...meta };
      },

      async duplicateBoard(input) {
        const srcMeta = state.boards[input.boardId];
        const srcDoc = state.documents[input.boardId];
        if (!srcMeta || !srcDoc) {
          throw new Error(`Board not found: ${input.boardId}`);
        }
        const now = new Date().toISOString();
        const newId = createId();
        const clonedDoc: BoardDocument = JSON.parse(JSON.stringify(srcDoc));
        clonedDoc.id = newId;
        clonedDoc.title = input.newTitle?.trim() || `${srcMeta.title} (Copy)`;
        clonedDoc.createdAt = now;
        clonedDoc.updatedAt = now;

        const targetNotebookId = input.targetNotebookId ?? srcMeta.notebookId;
        const targetSectionId =
          input.targetSectionId !== undefined
            ? input.targetSectionId
            : srcMeta.sectionId;

        const meta: BoardMeta = {
          ...srcMeta,
          id: newId,
          notebookId: targetNotebookId,
          sectionId: targetSectionId,
          title: clonedDoc.title,
          filePath: `Library/${targetNotebookId}/${newId}.tessera`,
          backgroundType: clonedDoc.background.type,
          backgroundColor: clonedDoc.background.backgroundColor,
          layoutMode: clonedDoc.background.layoutMode === 'paper' ? 'paper' : 'infinite',
          favorite: false,
          createdAt: now,
          updatedAt: now,
          lastOpenedAt: now,
        };
        state.boards[newId] = meta;
        state.documents[newId] = clonedDoc;
        commit();
        return { ...meta };
      },

      async deleteBoard(id) {
        delete state.boards[id];
        delete state.documents[id];
        commit();
      },

      async moveBoard(input) {
        const meta = state.boards[input.boardId];
        if (!meta) throw new Error(`Board not found: ${input.boardId}`);
        meta.notebookId = input.targetNotebookId;
        meta.sectionId = input.targetSectionId;
        if (input.targetSortOrder !== undefined) {
          meta.sortOrder = input.targetSortOrder;
        }
        meta.updatedAt = new Date().toISOString();
        commit();
        return { ...meta };
      },

      async toggleFavorite(boardId) {
        const meta = state.boards[boardId];
        if (!meta) throw new Error(`Board not found: ${boardId}`);
        meta.favorite = !meta.favorite;
        meta.updatedAt = new Date().toISOString();
        commit();
        return { ...meta };
      },

      async recordBoardOpened(boardId) {
        const meta = state.boards[boardId];
        if (!meta) return;
        meta.lastOpenedAt = new Date().toISOString();
        state.settings.lastOpenedBoardId = boardId;
        commit();
      },

      async search(query) {
        const q = query.query.trim().toLowerCase();
        const nbMap = new Map(state.notebooks.map((n) => [n.id, n.name]));
        const secMap = new Map(state.sections.map((s) => [s.id, s.name]));
        const results: LibrarySearchResult[] = [];

        for (const board of Object.values(state.boards)) {
          if (query.notebookId && board.notebookId !== query.notebookId) continue;
          if (
            query.sectionId !== undefined &&
            board.sectionId !== query.sectionId
          ) {
            continue;
          }
          if (query.favoritesOnly && !board.favorite) continue;
          if (
            query.tags &&
            query.tags.length > 0 &&
            !query.tags.every((t) => board.tags.includes(t))
          ) {
            continue;
          }

          const notebookName = nbMap.get(board.notebookId) ?? 'Notebook';
          const sectionName = board.sectionId
            ? (secMap.get(board.sectionId) ?? null)
            : null;

          if (!q) {
            results.push({
              board,
              notebookName,
              sectionName,
              matchField: 'title',
              score: 1,
            });
            continue;
          }

          if (board.title.toLowerCase().includes(q)) {
            results.push({
              board,
              notebookName,
              sectionName,
              matchField: 'title',
              snippet: board.title,
              score: 100,
            });
            continue;
          }

          const matchedTag = board.tags.find((t) => t.toLowerCase().includes(q));
          if (matchedTag) {
            results.push({
              board,
              notebookName,
              sectionName,
              matchField: 'tag',
              snippet: `#${matchedTag}`,
              score: 80,
            });
            continue;
          }

          if (notebookName.toLowerCase().includes(q)) {
            results.push({
              board,
              notebookName,
              sectionName,
              matchField: 'notebook',
              snippet: notebookName,
              score: 50,
            });
          }
        }

        results.sort((a, b) => b.score - a.score);
        return query.limit ? results.slice(0, query.limit) : results;
      },
    },

    board: {
      async load(boardId): Promise<BoardLoadResult> {
        const meta = state.boards[boardId];
        const doc = state.documents[boardId];
        if (!meta || !doc) throw new Error(`Board not found: ${boardId}`);
        return {
          document: JSON.parse(JSON.stringify(doc)) as BoardDocument,
          meta: { ...meta },
          checksumValid: true,
          recoveredFromBackup: false,
        };
      },

      async save(document): Promise<BoardSaveResult> {
        const now = new Date().toISOString();
        const serialized = JSON.stringify(document);
        const checksum = await computeChecksumHex(serialized);
        const objectCount = Object.keys(document.objects).length;

        const savedDoc: BoardDocument = {
          ...JSON.parse(serialized),
          updatedAt: now,
          metadata: {
            ...document.metadata,
            objectCount,
            checksum,
          },
        };
        state.documents[document.id] = savedDoc;

        const meta = state.boards[document.id];
        if (meta) {
          meta.title = savedDoc.title;
          meta.updatedAt = now;
          meta.backgroundType = savedDoc.background.type;
          meta.backgroundColor = savedDoc.background.backgroundColor;
          meta.layoutMode = savedDoc.background.layoutMode === 'paper' ? 'paper' : 'infinite';
          meta.objectCount = objectCount;
          meta.checksum = checksum;
          meta.fileSizeBytes = serialized.length;
        }
        commit();

        return {
          boardId: document.id,
          updatedAt: now,
          checksum,
          fileSizeBytes: serialized.length,
          objectCount,
        };
      },

      async saveThumbnail(boardId, pngBase64) {
        const meta = state.boards[boardId];
        const dataUrl = pngBase64.startsWith('data:')
          ? pngBase64
          : `data:image/png;base64,${pngBase64}`;
        if (meta) {
          meta.thumbnailPath = dataUrl;
          commit();
        }
        return dataUrl;
      },

      async verifyIntegrity(boardId): Promise<IntegrityCheckResult> {
        const doc = state.documents[boardId];
        if (!doc) {
          return {
            boardId,
            exists: false,
            validJson: false,
            schemaValid: false,
            checksumValid: false,
            error: 'Board does not exist',
          };
        }
        return {
          boardId,
          exists: true,
          validJson: true,
          schemaValid: doc.schemaVersion === 1,
          checksumValid: true,
          actualChecksum: doc.metadata.checksum,
          expectedChecksum: state.boards[boardId]?.checksum,
        };
      },

      async listBackups(boardId) {
        return state.backups
          .filter((b) => (!boardId ? true : b.entry.boardId === boardId))
          .map((b) => ({ ...b.entry }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },

      async createBackup(boardId, reason = 'manual') {
        const doc = state.documents[boardId];
        if (!doc) throw new Error(`Board not found: ${boardId}`);
        const json = JSON.stringify(doc);
        const checksum = await computeChecksumHex(json);
        const now = new Date().toISOString();
        const entry: BackupEntry = {
          id: createId(),
          boardId,
          boardTitle: doc.title,
          reason,
          filePath: `Backups/${boardId}/${now.replace(/[:.]/g, '-')}.tessera`,
          fileSizeBytes: json.length,
          checksum,
          createdAt: now,
        };
        state.backups.push({ entry, documentJson: json });
        commit();
        return { ...entry };
      },

      async restoreBackup(backupId) {
        const found = state.backups.find((b) => b.entry.id === backupId);
        if (!found) throw new Error(`Backup not found: ${backupId}`);
        const doc = JSON.parse(found.documentJson) as BoardDocument;
        state.documents[doc.id] = doc;
        const meta = state.boards[doc.id];
        if (!meta) throw new Error(`Board metadata missing for ${doc.id}`);
        meta.updatedAt = new Date().toISOString();
        meta.objectCount = Object.keys(doc.objects).length;
        commit();
        return {
          document: doc,
          meta: { ...meta },
          checksumValid: true,
          recoveredFromBackup: true,
          recoveryMessage: `Restored backup from ${found.entry.createdAt}`,
        };
      },

      async exportNative(boardId, destinationPath): Promise<ExportResult> {
        const doc = state.documents[boardId];
        if (!doc) {
          return { success: false, error: `Board not found: ${boardId}` };
        }
        const json = JSON.stringify(doc, null, 2);
        return {
          success: true,
          outputPath: destinationPath,
          byteSize: json.length,
        };
      },

      async importNative(sourcePath, targetNotebookId, targetSectionId = null) {
        const title =
          sourcePath
            .split(/[\\/]/)
            .pop()
            ?.replace(/\.tessera$/i, '') ?? 'Imported Board';
        const now = new Date().toISOString();
        const doc = createEmptyBoardDocument({ title, now });
        const meta: BoardMeta = {
          id: doc.id,
          notebookId: targetNotebookId,
          sectionId: targetSectionId,
          title: doc.title,
          filePath: `Library/${targetNotebookId}/${doc.id}.tessera`,
          favorite: false,
          sortOrder: Object.keys(state.boards).length,
          backgroundType: doc.background.type,
          backgroundColor: doc.background.backgroundColor,
          layoutMode: doc.background.layoutMode === 'paper' ? 'paper' : 'infinite',
          objectCount: 0,
          tags: ['imported'],
          createdAt: now,
          updatedAt: now,
          lastOpenedAt: now,
        };
        state.boards[doc.id] = meta;
        state.documents[doc.id] = doc;
        commit();
        return { ...meta };
      },
    },

    assets: {
      async importFromBuffer(input) {
        const assetId = createId();
        const base64 = bytesToBase64(input.data);
        const info: ImportedAssetInfo = {
          assetId,
          fileName: input.fileName,
          mimeType: input.mimeType,
          width: 0,
          height: 0,
          byteSize: input.data.byteLength,
          relativePath: `Assets/${assetId}-${input.fileName}`,
        };
        state.assets[assetId] = { info, base64 };
        commit();
        return { ...info };
      },

      async importFromPath(filePath) {
        const fileName = filePath.split(/[\\/]/).pop() ?? 'asset.bin';
        const assetId = createId();
        const info: ImportedAssetInfo = {
          assetId,
          fileName,
          mimeType: 'application/octet-stream',
          width: 0,
          height: 0,
          byteSize: 0,
          relativePath: `Assets/${assetId}-${fileName}`,
        };
        state.assets[assetId] = { info, base64: '' };
        commit();
        return info;
      },

      async readAsBuffer(assetId) {
        const asset = state.assets[assetId];
        if (!asset) return null;
        return {
          data: base64ToBytes(asset.base64),
          mimeType: asset.info.mimeType,
          fileName: asset.info.fileName,
        };
      },

      async readAsDataUrl(assetId) {
        const asset = state.assets[assetId];
        if (!asset) return null;
        return `data:${asset.info.mimeType};base64,${asset.base64}`;
      },

      async getAssetUrl(assetId) {
        const asset = state.assets[assetId];
        if (!asset) return null;
        return `data:${asset.info.mimeType};base64,${asset.base64}`;
      },

      async deleteUnused() {
        const referenced = new Set<string>();
        if (state.settings.defaultBackground.backgroundImageAssetId) {
          referenced.add(state.settings.defaultBackground.backgroundImageAssetId);
        }
        if (state.settings.defaultPaperBackground?.backgroundImageAssetId) {
          referenced.add(state.settings.defaultPaperBackground.backgroundImageAssetId);
        }
        for (const preset of state.settings.customBackgroundPresets) {
          if (preset.background.backgroundImageAssetId) {
            referenced.add(preset.background.backgroundImageAssetId);
          }
        }
        for (const nb of state.notebooks) {
          if (nb.defaultBackground?.backgroundImageAssetId) {
            referenced.add(nb.defaultBackground.backgroundImageAssetId);
          }
          if (nb.defaultPaperBackground?.backgroundImageAssetId) {
            referenced.add(nb.defaultPaperBackground.backgroundImageAssetId);
          }
        }
        for (const doc of Object.values(state.documents)) {
          if (doc.background.backgroundImageAssetId) {
            referenced.add(doc.background.backgroundImageAssetId);
          }
          for (const obj of Object.values(doc.objects)) {
            if (obj.type === 'image') {
              referenced.add(obj.assetId);
              if (obj.sourcePdfAssetId) referenced.add(obj.sourcePdfAssetId);
            }
          }
        }
        let deletedCount = 0;
        let freedBytes = 0;
        for (const [id, asset] of Object.entries(state.assets)) {
          if (!referenced.has(id)) {
            deletedCount++;
            freedBytes += asset.info.byteSize;
            delete state.assets[id];
          }
        }
        commit();
        return { deletedCount, freedBytes };
      },
    },

    settings: {
      async get() {
        return JSON.parse(JSON.stringify(state.settings)) as AppSettings;
      },

      async update(patch) {
        const merged = deepMerge(
          state.settings as unknown as Record<string, unknown>,
          patch as unknown as DeepPartial<Record<string, unknown>>,
        ) as unknown as AppSettings;
        if (isCompleteBoardBackground(patch.defaultBackground)) {
          merged.defaultBackground = stripPaperLayoutFromBackground(
            JSON.parse(JSON.stringify(patch.defaultBackground)),
          );
        }
        if (isCompleteBoardBackground(patch.defaultPaperBackground)) {
          merged.defaultPaperBackground = normalizePaperTemplateBackground(
            JSON.parse(JSON.stringify(patch.defaultPaperBackground)),
          );
        }
        merged.defaultBackground = stripPaperLayoutFromBackground(
          normalizeBoardBackground(merged.defaultBackground, DEFAULT_BOARD_BACKGROUND) ??
            DEFAULT_BOARD_BACKGROUND,
        );
        merged.defaultPaperBackground = normalizePaperTemplateBackground(
          normalizeBoardBackground(
            merged.defaultPaperBackground,
            DEFAULT_PAPER_BACKGROUND,
          ) ?? DEFAULT_PAPER_BACKGROUND,
        );
        state.settings = merged;
        commit();
        return JSON.parse(JSON.stringify(state.settings)) as AppSettings;
      },

      async reset() {
        state.settings = {
          ...(JSON.parse(JSON.stringify(DEFAULT_APP_SETTINGS)) as AppSettings),
          storageLocation: 'browser://localStorage/Tessera',
        };
        commit();
        return JSON.parse(JSON.stringify(state.settings)) as AppSettings;
      },

      async changeStorageLocation(newPath) {
        state.settings.storageLocation = newPath;
        commit();
        return { storageLocation: newPath, migratedFiles: 0 };
      },
    },

    dialogs: {
      async openFile() {
        return null;
      },
      async saveFile(options) {
        return options.defaultFileName ?? 'tessera-export';
      },
      async selectDirectory() {
        return null;
      },
      async writeExportFile(filePath, data) {
        const bytes =
          typeof data === 'string' ? new TextEncoder().encode(data) : data;
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const blob = new Blob([copy]);
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filePath.split(/[\\/]/).pop() ?? 'tessera-export';
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        return { success: true, byteSize: bytes.byteLength };
      },
      async readFileBytes() {
        return null;
      },
      async revealInExplorer() {
        // No-op in browser runtime
      },
    },

    window: {
      async minimize() {},
      async toggleMaximize() {
        maximized = !maximized;
        maximizedListeners.forEach((cb) => cb(maximized));
        return maximized;
      },
      async close() {},
      async isMaximized() {
        return maximized;
      },
      async setFullscreen(fullscreen) {
        if (typeof document === 'undefined') return;
        if (fullscreen && !document.fullscreenElement) {
          await document.documentElement.requestFullscreen?.().catch(() => {});
        } else if (!fullscreen && document.fullscreenElement) {
          await document.exitFullscreen?.().catch(() => {});
        }
      },
      async setTitle(title) {
        if (typeof document !== 'undefined') {
          document.title = title;
        }
      },
      onMaximizedChange(callback) {
        maximizedListeners.add(callback);
        return () => {
          maximizedListeners.delete(callback);
        };
      },
      onBeforeClose() {
        return () => {};
      },
      async confirmClose() {},
    },

    system: {
      async getInfo() {
        return {
          platform: 'web',
          appVersion: '0.1.8',
          storageLocation: state.settings.storageLocation,
          isPackaged: false,
          runtime: 'browser',
        };
      },
      async openExternal(url) {
        if (typeof window !== 'undefined') {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
      },
      async consumePendingOpenFiles() {
        return [];
      },
      onOpenFile() {
        return () => {};
      },
      async writeClipboardPng(pngBytes) {
        if (
          typeof navigator === 'undefined' ||
          !navigator.clipboard?.write ||
          typeof ClipboardItem === 'undefined'
        ) {
          throw new Error('Clipboard image writing is not supported in this browser.');
        }
        const copy = new Uint8Array(pngBytes.byteLength);
        copy.set(pngBytes);
        const blob = new Blob([copy.buffer], { type: 'image/png' });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      },
      async writeClipboardText(text) {
        if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
          throw new Error('Clipboard text writing is not supported in this browser.');
        }
        await navigator.clipboard.writeText(text);
      },
    },
  };
}
