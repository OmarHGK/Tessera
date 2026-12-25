/**
 * Tessera Electron Preload Bridge
 *
 * Exposes the typed `window.tessera` API via `contextBridge` with strict
 * `contextIsolation: true` and zero Node.js primitives leaked to the renderer.
 */

import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type TesseraAPI } from '../src/types/ipc';

const api: TesseraAPI = {
  runtime: 'electron',

  library: {
    getTree: () => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_GET_TREE),
    createNotebook: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_CREATE_NOTEBOOK, input),
    updateNotebook: (id, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_UPDATE_NOTEBOOK, id, patch),
    deleteNotebook: (id) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_DELETE_NOTEBOOK, id),
    reorderNotebooks: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_REORDER_NOTEBOOKS, input),

    createSection: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_CREATE_SECTION, input),
    updateSection: (id, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_UPDATE_SECTION, id, patch),
    deleteSection: (id, moveBoardsToNotebook) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.LIBRARY_DELETE_SECTION,
        id,
        moveBoardsToNotebook,
      ),
    moveSection: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_MOVE_SECTION, input),

    createBoard: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_CREATE_BOARD, input),
    updateBoardMeta: (id, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_UPDATE_BOARD_META, id, patch),
    duplicateBoard: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_DUPLICATE_BOARD, input),
    deleteBoard: (id) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_DELETE_BOARD, id),
    moveBoard: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_MOVE_BOARD, input),
    toggleFavorite: (boardId) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_TOGGLE_FAVORITE, boardId),
    recordBoardOpened: (boardId) =>
      ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_RECORD_OPENED, boardId),
    search: (query) => ipcRenderer.invoke(IPC_CHANNELS.LIBRARY_SEARCH, query),
  },

  board: {
    load: (boardId) => ipcRenderer.invoke(IPC_CHANNELS.BOARD_LOAD, boardId),
    save: (document) => ipcRenderer.invoke(IPC_CHANNELS.BOARD_SAVE, document),
    saveThumbnail: (boardId, pngBase64) =>
      ipcRenderer.invoke(IPC_CHANNELS.BOARD_SAVE_THUMBNAIL, boardId, pngBase64),
    verifyIntegrity: (boardId) =>
      ipcRenderer.invoke(IPC_CHANNELS.BOARD_VERIFY_INTEGRITY, boardId),
    listBackups: (boardId) =>
      ipcRenderer.invoke(IPC_CHANNELS.BOARD_LIST_BACKUPS, boardId),
    createBackup: (boardId, reason) =>
      ipcRenderer.invoke(IPC_CHANNELS.BOARD_CREATE_BACKUP, boardId, reason),
    restoreBackup: (backupId) =>
      ipcRenderer.invoke(IPC_CHANNELS.BOARD_RESTORE_BACKUP, backupId),
    exportNative: (boardId, destinationPath) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.BOARD_EXPORT_NATIVE,
        boardId,
        destinationPath,
      ),
    importNative: (sourcePath, targetNotebookId, targetSectionId) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.BOARD_IMPORT_NATIVE,
        sourcePath,
        targetNotebookId,
        targetSectionId,
      ),
  },

  assets: {
    importFromBuffer: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.ASSETS_IMPORT_BUFFER, input),
    importFromPath: (filePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.ASSETS_IMPORT_PATH, filePath),
    readAsBuffer: (assetId) =>
      ipcRenderer.invoke(IPC_CHANNELS.ASSETS_READ_BUFFER, assetId),
    readAsDataUrl: (assetId) =>
      ipcRenderer.invoke(IPC_CHANNELS.ASSETS_READ_DATA_URL, assetId),
    getAssetUrl: (assetId) =>
      ipcRenderer.invoke(IPC_CHANNELS.ASSETS_GET_URL, assetId),
    deleteUnused: () => ipcRenderer.invoke(IPC_CHANNELS.ASSETS_DELETE_UNUSED),
  },

  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_RESET),
    changeStorageLocation: (newPath, migrateExisting) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.SETTINGS_CHANGE_LOCATION,
        newPath,
        migrateExisting,
      ),
  },

  dialogs: {
    openFile: (options) =>
      ipcRenderer.invoke(IPC_CHANNELS.DIALOGS_OPEN_FILE, options),
    saveFile: (options) =>
      ipcRenderer.invoke(IPC_CHANNELS.DIALOGS_SAVE_FILE, options),
    selectDirectory: (options) =>
      ipcRenderer.invoke(IPC_CHANNELS.DIALOGS_SELECT_DIR, options),
    writeExportFile: (filePath, data) =>
      ipcRenderer.invoke(IPC_CHANNELS.DIALOGS_WRITE_EXPORT, filePath, data),
    readFileBytes: (filePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.DIALOGS_READ_FILE, filePath),
    revealInExplorer: (targetPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.DIALOGS_REVEAL_EXPLORER, targetPath),
  },

  window: {
    minimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
    toggleMaximize: () =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
    isMaximized: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
    setFullscreen: (fullscreen) =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_FULLSCREEN, fullscreen),
    setTitle: (title) =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_TITLE, title),
    onMaximizedChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: boolean) => {
        callback(value);
      };
      ipcRenderer.on(IPC_CHANNELS.WINDOW_MAXIMIZED_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(
          IPC_CHANNELS.WINDOW_MAXIMIZED_EVENT,
          listener,
        );
      };
    },
    onBeforeClose: (callback) => {
      const listener = () => {
        callback();
      };
      ipcRenderer.on(IPC_CHANNELS.WINDOW_BEFORE_CLOSE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(
          IPC_CHANNELS.WINDOW_BEFORE_CLOSE_EVENT,
          listener,
        );
      };
    },
    confirmClose: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CONFIRM_CLOSE),
  },

  system: {
    getInfo: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_INFO),
    openExternal: (url) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL, url),
    consumePendingOpenFiles: () =>
      ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_CONSUME_PENDING_FILES),
    onOpenFile: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, filePath: string) => {
        callback(filePath);
      };
      ipcRenderer.on(IPC_CHANNELS.SYSTEM_OPEN_FILE_EVENT, listener);
      return () => {
        ipcRenderer.removeListener(
          IPC_CHANNELS.SYSTEM_OPEN_FILE_EVENT,
          listener,
        );
      };
    },
    writeClipboardPng: (pngBytes) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_WRITE_CLIPBOARD_PNG, pngBytes),
    writeClipboardText: (text) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_WRITE_CLIPBOARD_TEXT, text),
  },
};

contextBridge.exposeInMainWorld('tessera', api);
