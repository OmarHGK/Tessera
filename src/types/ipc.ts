/**
 * Tessera Desktop IPC & Preload API Contract (`window.tessera`)
 *
 * READ-ONLY CONTRACT for Phase 2 workers.
 * Exposes a complete, strongly-typed bridge implemented by:
 *   1. Electron main + preload (`electron/main.ts`, `electron/preload.ts`)
 *   2. Browser/IndexedDB fallback (`src/services/browserBridge.ts`) so Vite dev &
 *      Playwright/Vitest suites run cleanly with identical API semantics.
 */

import type { BoardDocument } from './document';
import type { ExportResult, ImportedAssetInfo } from './export';
import type {
  BoardMeta,
  CreateBoardInput,
  CreateNotebookInput,
  CreateSectionInput,
  DuplicateBoardInput,
  LibrarySearchQuery,
  LibrarySearchResult,
  LibraryTree,
  MoveBoardInput,
  MoveSectionInput,
  Notebook,
  ReorderNotebooksInput,
  Section,
  UpdateBoardInput,
  UpdateNotebookInput,
  UpdateSectionInput,
} from './library';
import type { AppSettings } from './settings';

type DeepPartialValue<V> = V extends
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | ((...args: never[]) => unknown)
  | readonly unknown[]
  ? V
  : V extends object
    ? DeepPartial<V>
    : V;

export type DeepPartial<T> = {
  [K in keyof T]?: DeepPartialValue<T[K]>;
};

// ---------------------------------------------------------------------------
// Board Persistence, Atomic Recovery & Backup DTOs
// ---------------------------------------------------------------------------

export interface BoardLoadResult {
  document: BoardDocument;
  meta: BoardMeta;
  checksumValid: boolean;
  recoveredFromBackup: boolean;
  recoveryMessage?: string;
}

export interface BoardSaveResult {
  boardId: string;
  updatedAt: string;
  checksum: string;
  fileSizeBytes: number;
  objectCount: number;
}

export interface IntegrityCheckResult {
  boardId: string;
  exists: boolean;
  validJson: boolean;
  schemaValid: boolean;
  checksumValid: boolean;
  expectedChecksum?: string;
  actualChecksum?: string;
  error?: string;
}

export interface BackupEntry {
  id: string;
  boardId: string;
  boardTitle: string;
  reason: 'manual' | 'auto' | 'pre-recovery';
  filePath: string;
  fileSizeBytes: number;
  checksum: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Native File Dialogs & System Info DTOs
// ---------------------------------------------------------------------------

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface FileDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: FileFilter[];
  multiSelections?: boolean;
}

export interface SaveDialogOptions {
  title?: string;
  defaultPath?: string;
  defaultFileName?: string;
  filters?: FileFilter[];
}

export interface DirectoryDialogOptions {
  title?: string;
  defaultPath?: string;
}

export interface SystemInfo {
  platform: 'win32' | 'darwin' | 'linux' | 'web';
  appVersion: string;
  electronVersion?: string;
  storageLocation: string;
  isPackaged: boolean;
  runtime: 'electron' | 'browser';
}

// ---------------------------------------------------------------------------
// Complete `window.tessera` API Surface
// ---------------------------------------------------------------------------

export interface TesseraAPI {
  readonly runtime: 'electron' | 'browser';

  library: {
    getTree(): Promise<LibraryTree>;
    createNotebook(input: CreateNotebookInput): Promise<Notebook>;
    updateNotebook(id: string, patch: UpdateNotebookInput): Promise<Notebook>;
    deleteNotebook(id: string): Promise<void>;
    reorderNotebooks(input: ReorderNotebooksInput): Promise<void>;

    createSection(input: CreateSectionInput): Promise<Section>;
    updateSection(id: string, patch: UpdateSectionInput): Promise<Section>;
    deleteSection(id: string, moveBoardsToNotebook?: boolean): Promise<void>;
    moveSection(input: MoveSectionInput): Promise<Section>;

    createBoard(input: CreateBoardInput): Promise<BoardMeta>;
    updateBoardMeta(id: string, patch: UpdateBoardInput): Promise<BoardMeta>;
    duplicateBoard(input: DuplicateBoardInput): Promise<BoardMeta>;
    deleteBoard(id: string): Promise<void>;
    moveBoard(input: MoveBoardInput): Promise<BoardMeta>;
    toggleFavorite(boardId: string): Promise<BoardMeta>;
    recordBoardOpened(boardId: string): Promise<void>;
    search(query: LibrarySearchQuery): Promise<LibrarySearchResult[]>;
  };

  board: {
    load(boardId: string): Promise<BoardLoadResult>;
    save(document: BoardDocument): Promise<BoardSaveResult>;
    saveThumbnail(boardId: string, pngBase64: string): Promise<string>;
    verifyIntegrity(boardId: string): Promise<IntegrityCheckResult>;
    listBackups(boardId?: string): Promise<BackupEntry[]>;
    createBackup(
      boardId: string,
      reason?: 'manual' | 'auto' | 'pre-recovery',
    ): Promise<BackupEntry>;
    restoreBackup(backupId: string): Promise<BoardLoadResult>;
    exportNative(boardId: string, destinationPath: string): Promise<ExportResult>;
    importNative(
      sourcePath: string,
      targetNotebookId: string,
      targetSectionId?: string | null,
    ): Promise<BoardMeta>;
  };

  assets: {
    importFromBuffer(input: {
      data: Uint8Array;
      fileName: string;
      mimeType: string;
    }): Promise<ImportedAssetInfo>;
    importFromPath(filePath: string): Promise<ImportedAssetInfo>;
    readAsBuffer(
      assetId: string,
    ): Promise<{ data: Uint8Array; mimeType: string; fileName: string } | null>;
    readAsDataUrl(assetId: string): Promise<string | null>;
    getAssetUrl(assetId: string): Promise<string | null>;
    deleteUnused(): Promise<{ deletedCount: number; freedBytes: number }>;
  };

  settings: {
    get(): Promise<AppSettings>;
    update(patch: DeepPartial<AppSettings>): Promise<AppSettings>;
    reset(): Promise<AppSettings>;
    changeStorageLocation(
      newPath: string,
      migrateExisting: boolean,
    ): Promise<{ storageLocation: string; migratedFiles: number }>;
  };

  dialogs: {
    openFile(options: FileDialogOptions): Promise<string[] | null>;
    saveFile(options: SaveDialogOptions): Promise<string | null>;
    selectDirectory(options?: DirectoryDialogOptions): Promise<string | null>;
    writeExportFile(
      filePath: string,
      data: Uint8Array | string,
    ): Promise<{ success: boolean; byteSize: number; error?: string }>;
    readFileBytes(
      filePath: string,
    ): Promise<{ data: Uint8Array; fileName: string; mimeType: string } | null>;
    revealInExplorer(targetPath: string): Promise<void>;
  };

  window: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<boolean>;
    close(): Promise<void>;
    isMaximized(): Promise<boolean>;
    setFullscreen(fullscreen: boolean): Promise<void>;
    setTitle(title: string): Promise<void>;
    onMaximizedChange(callback: (isMaximized: boolean) => void): () => void;
    onBeforeClose(callback: () => void): () => void;
    confirmClose(): Promise<void>;
  };

  system: {
    getInfo(): Promise<SystemInfo>;
    openExternal(url: string): Promise<void>;
    consumePendingOpenFiles(): Promise<string[]>;
    onOpenFile(callback: (filePath: string) => void): () => void;
    writeClipboardPng(pngBytes: Uint8Array): Promise<void>;
    writeClipboardText(text: string): Promise<void>;
  };
}

// ---------------------------------------------------------------------------
// Canonical IPC Channel Names (shared by electron/main.ts & electron/preload.ts)
// ---------------------------------------------------------------------------

export const IPC_CHANNELS = {
  LIBRARY_GET_TREE: 'tessera:library:getTree',
  LIBRARY_CREATE_NOTEBOOK: 'tessera:library:createNotebook',
  LIBRARY_UPDATE_NOTEBOOK: 'tessera:library:updateNotebook',
  LIBRARY_DELETE_NOTEBOOK: 'tessera:library:deleteNotebook',
  LIBRARY_REORDER_NOTEBOOKS: 'tessera:library:reorderNotebooks',
  LIBRARY_CREATE_SECTION: 'tessera:library:createSection',
  LIBRARY_UPDATE_SECTION: 'tessera:library:updateSection',
  LIBRARY_DELETE_SECTION: 'tessera:library:deleteSection',
  LIBRARY_MOVE_SECTION: 'tessera:library:moveSection',
  LIBRARY_CREATE_BOARD: 'tessera:library:createBoard',
  LIBRARY_UPDATE_BOARD_META: 'tessera:library:updateBoardMeta',
  LIBRARY_DUPLICATE_BOARD: 'tessera:library:duplicateBoard',
  LIBRARY_DELETE_BOARD: 'tessera:library:deleteBoard',
  LIBRARY_MOVE_BOARD: 'tessera:library:moveBoard',
  LIBRARY_TOGGLE_FAVORITE: 'tessera:library:toggleFavorite',
  LIBRARY_RECORD_OPENED: 'tessera:library:recordBoardOpened',
  LIBRARY_SEARCH: 'tessera:library:search',

  BOARD_LOAD: 'tessera:board:load',
  BOARD_SAVE: 'tessera:board:save',
  BOARD_SAVE_THUMBNAIL: 'tessera:board:saveThumbnail',
  BOARD_VERIFY_INTEGRITY: 'tessera:board:verifyIntegrity',
  BOARD_LIST_BACKUPS: 'tessera:board:listBackups',
  BOARD_CREATE_BACKUP: 'tessera:board:createBackup',
  BOARD_RESTORE_BACKUP: 'tessera:board:restoreBackup',
  BOARD_EXPORT_NATIVE: 'tessera:board:exportNative',
  BOARD_IMPORT_NATIVE: 'tessera:board:importNative',

  ASSETS_IMPORT_BUFFER: 'tessera:assets:importFromBuffer',
  ASSETS_IMPORT_PATH: 'tessera:assets:importFromPath',
  ASSETS_READ_BUFFER: 'tessera:assets:readAsBuffer',
  ASSETS_READ_DATA_URL: 'tessera:assets:readAsDataUrl',
  ASSETS_GET_URL: 'tessera:assets:getAssetUrl',
  ASSETS_DELETE_UNUSED: 'tessera:assets:deleteUnused',

  SETTINGS_GET: 'tessera:settings:get',
  SETTINGS_UPDATE: 'tessera:settings:update',
  SETTINGS_RESET: 'tessera:settings:reset',
  SETTINGS_CHANGE_LOCATION: 'tessera:settings:changeStorageLocation',

  DIALOGS_OPEN_FILE: 'tessera:dialogs:openFile',
  DIALOGS_SAVE_FILE: 'tessera:dialogs:saveFile',
  DIALOGS_SELECT_DIR: 'tessera:dialogs:selectDirectory',
  DIALOGS_WRITE_EXPORT: 'tessera:dialogs:writeExportFile',
  DIALOGS_READ_FILE: 'tessera:dialogs:readFileBytes',
  DIALOGS_REVEAL_EXPLORER: 'tessera:dialogs:revealInExplorer',

  WINDOW_MINIMIZE: 'tessera:window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'tessera:window:toggleMaximize',
  WINDOW_CLOSE: 'tessera:window:close',
  WINDOW_IS_MAXIMIZED: 'tessera:window:isMaximized',
  WINDOW_SET_FULLSCREEN: 'tessera:window:setFullscreen',
  WINDOW_SET_TITLE: 'tessera:window:setTitle',
  WINDOW_MAXIMIZED_EVENT: 'tessera:window:maximizedChanged',
  WINDOW_BEFORE_CLOSE_EVENT: 'tessera:window:beforeClose',
  WINDOW_CONFIRM_CLOSE: 'tessera:window:confirmClose',

  SYSTEM_GET_INFO: 'tessera:system:getInfo',
  SYSTEM_OPEN_EXTERNAL: 'tessera:system:openExternal',
  SYSTEM_OPEN_FILE_EVENT: 'tessera:system:openFile',
  SYSTEM_CONSUME_PENDING_FILES: 'tessera:system:consumePendingFiles',
  SYSTEM_WRITE_CLIPBOARD_PNG: 'tessera:system:writeClipboardPng',
  SYSTEM_WRITE_CLIPBOARD_TEXT: 'tessera:system:writeClipboardText',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

declare global {
  interface Window {
    tessera?: TesseraAPI;
  }
}
