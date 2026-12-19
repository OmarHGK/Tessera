/**
 * Tessera Electron Main Process Entrypoint
 *
 * Responsibilities:
 * - Creates the frameless Windows desktop window with crisp native controls & focus behavior.
 * - Registers the custom `tessera-asset://` protocol for zero-copy local asset streaming.
 * - Wires typed IPC channels (`IPC_CHANNELS`) cleanly to `StorageService` (implemented by
 *   the `storage` worker in `electron/storage/*`) and native OS dialog/window/filesystem hooks.
 */

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron';
import {
  IPC_CHANNELS,
  type DirectoryDialogOptions,
  type FileDialogOptions,
  type SaveDialogOptions,
  type SystemInfo,
} from '../src/types/ipc';
import { createStorageService } from './storage';
import type { StorageService } from './types';

let mainWindow: BrowserWindow | null = null;
let storageService: StorageService | null = null;

// Register `tessera-asset://` as a privileged scheme before app ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'tessera-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function inferMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    case '.pdf':
      return 'application/pdf';
    case '.tessera':
    case '.json':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}

function getDefaultStorageRoot(): string {
  if (process.env.TESSERA_STORAGE_ROOT) {
    return path.resolve(process.env.TESSERA_STORAGE_ROOT);
  }
  return path.join(app.getPath('documents'), 'Tessera');
}

function registerAssetProtocol(storage: StorageService): void {
  protocol.handle('tessera-asset', async (request) => {
    try {
      const parsed = new URL(request.url);
      const assetId = decodeURIComponent(
        parsed.hostname || parsed.pathname.replace(/^\/+/, ''),
      );
      if (!assetId) {
        return new Response('Missing asset ID', { status: 400 });
      }
      const resolved = await storage.resolveAssetFile(assetId);
      if (!resolved) {
        return new Response('Asset not found', { status: 404 });
      }
      const data = await fs.readFile(resolved.absolutePath);
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'Content-Type': resolved.mimeType,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Asset load error';
      return new Response(message, { status: 500 });
    }
  });
}

function registerIpcHandlers(storage: StorageService): void {
  // Library CRUD, organization & search
  ipcMain.handle(IPC_CHANNELS.LIBRARY_GET_TREE, () => storage.library.getTree());
  ipcMain.handle(IPC_CHANNELS.LIBRARY_CREATE_NOTEBOOK, (_e, input) =>
    storage.library.createNotebook(input),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_UPDATE_NOTEBOOK, (_e, id, patch) =>
    storage.library.updateNotebook(id, patch),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_DELETE_NOTEBOOK, (_e, id) =>
    storage.library.deleteNotebook(id),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_REORDER_NOTEBOOKS, (_e, input) =>
    storage.library.reorderNotebooks(input),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_CREATE_SECTION, (_e, input) =>
    storage.library.createSection(input),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_UPDATE_SECTION, (_e, id, patch) =>
    storage.library.updateSection(id, patch),
  );
  ipcMain.handle(
    IPC_CHANNELS.LIBRARY_DELETE_SECTION,
    (_e, id, moveBoardsToNotebook) =>
      storage.library.deleteSection(id, moveBoardsToNotebook),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_MOVE_SECTION, (_e, input) =>
    storage.library.moveSection(input),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_CREATE_BOARD, (_e, input) =>
    storage.library.createBoard(input),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_UPDATE_BOARD_META, (_e, id, patch) =>
    storage.library.updateBoardMeta(id, patch),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_DUPLICATE_BOARD, (_e, input) =>
    storage.library.duplicateBoard(input),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_DELETE_BOARD, (_e, id) =>
    storage.library.deleteBoard(id),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_MOVE_BOARD, (_e, input) =>
    storage.library.moveBoard(input),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_TOGGLE_FAVORITE, (_e, boardId) =>
    storage.library.toggleFavorite(boardId),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_RECORD_OPENED, (_e, boardId) =>
    storage.library.recordBoardOpened(boardId),
  );
  ipcMain.handle(IPC_CHANNELS.LIBRARY_SEARCH, (_e, query) =>
    storage.library.search(query),
  );

  // Board atomic persistence, checksums, backups & native .tessera import/export
  ipcMain.handle(IPC_CHANNELS.BOARD_LOAD, (_e, boardId) =>
    storage.board.load(boardId),
  );
  ipcMain.handle(IPC_CHANNELS.BOARD_SAVE, (_e, document) =>
    storage.board.save(document),
  );
  ipcMain.handle(IPC_CHANNELS.BOARD_SAVE_THUMBNAIL, (_e, boardId, pngBase64) =>
    storage.board.saveThumbnail(boardId, pngBase64),
  );
  ipcMain.handle(IPC_CHANNELS.BOARD_VERIFY_INTEGRITY, (_e, boardId) =>
    storage.board.verifyIntegrity(boardId),
  );
  ipcMain.handle(IPC_CHANNELS.BOARD_LIST_BACKUPS, (_e, boardId) =>
    storage.board.listBackups(boardId),
  );
  ipcMain.handle(IPC_CHANNELS.BOARD_CREATE_BACKUP, (_e, boardId, reason) =>
    storage.board.createBackup(boardId, reason),
  );
  ipcMain.handle(IPC_CHANNELS.BOARD_RESTORE_BACKUP, (_e, backupId) =>
    storage.board.restoreBackup(backupId),
  );
  ipcMain.handle(IPC_CHANNELS.BOARD_EXPORT_NATIVE, (_e, boardId, destPath) =>
    storage.board.exportNative(boardId, destPath),
  );
  ipcMain.handle(
    IPC_CHANNELS.BOARD_IMPORT_NATIVE,
    (_e, sourcePath, targetNotebookId, targetSectionId) =>
      storage.board.importNative(sourcePath, targetNotebookId, targetSectionId),
  );

  // Local Assets
  ipcMain.handle(IPC_CHANNELS.ASSETS_IMPORT_BUFFER, (_e, input) =>
    storage.assets.importFromBuffer(input),
  );
  ipcMain.handle(IPC_CHANNELS.ASSETS_IMPORT_PATH, (_e, filePath) =>
    storage.assets.importFromPath(filePath),
  );
  ipcMain.handle(IPC_CHANNELS.ASSETS_READ_BUFFER, (_e, assetId) =>
    storage.assets.readAsBuffer(assetId),
  );
  ipcMain.handle(IPC_CHANNELS.ASSETS_READ_DATA_URL, (_e, assetId) =>
    storage.assets.readAsDataUrl(assetId),
  );
  ipcMain.handle(IPC_CHANNELS.ASSETS_GET_URL, (_e, assetId) =>
    storage.assets.getAssetUrl(assetId),
  );
  ipcMain.handle(IPC_CHANNELS.ASSETS_DELETE_UNUSED, () =>
    storage.assets.deleteUnused(),
  );

  // Settings & storage location migration
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => storage.settings.get());
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_e, patch) =>
    storage.settings.update(patch),
  );
  ipcMain.handle(IPC_CHANNELS.SETTINGS_RESET, () => storage.settings.reset());
  ipcMain.handle(
    IPC_CHANNELS.SETTINGS_CHANGE_LOCATION,
    (_e, newPath, migrateExisting) =>
      storage.settings.changeStorageLocation(newPath, migrateExisting),
  );

  // Native File Dialogs & Atomic Export File Writing
  ipcMain.handle(
    IPC_CHANNELS.DIALOGS_OPEN_FILE,
    async (_e, options: FileDialogOptions) => {
      const properties: Array<'openFile' | 'multiSelections'> = ['openFile'];
      if (options.multiSelections) properties.push('multiSelections');
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, {
            title: options.title,
            defaultPath: options.defaultPath,
            filters: options.filters,
            properties,
          })
        : await dialog.showOpenDialog({
            title: options.title,
            defaultPath: options.defaultPath,
            filters: options.filters,
            properties,
          });
      return result.canceled ? null : result.filePaths;
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DIALOGS_SAVE_FILE,
    async (_e, options: SaveDialogOptions) => {
      const defaultPath =
        options.defaultPath && options.defaultFileName
          ? path.join(options.defaultPath, options.defaultFileName)
          : (options.defaultPath ?? options.defaultFileName);
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, {
            title: options.title,
            defaultPath,
            filters: options.filters,
          })
        : await dialog.showSaveDialog({
            title: options.title,
            defaultPath,
            filters: options.filters,
          });
      return result.canceled ? null : (result.filePath ?? null);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DIALOGS_SELECT_DIR,
    async (_e, options?: DirectoryDialogOptions) => {
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, {
            title: options?.title,
            defaultPath: options?.defaultPath,
            properties: ['openDirectory', 'createDirectory'],
          })
        : await dialog.showOpenDialog({
            title: options?.title,
            defaultPath: options?.defaultPath,
            properties: ['openDirectory', 'createDirectory'],
          });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DIALOGS_WRITE_EXPORT,
    async (_e, filePath: string, data: Uint8Array | string) => {
      try {
        const dir = path.dirname(filePath);
        await fs.mkdir(dir, { recursive: true });
        const tmpPath = `${filePath}.${Date.now()}.tmp`;
        const buffer =
          typeof data === 'string'
            ? Buffer.from(data, 'utf8')
            : Buffer.from(data);
        const fh = await fs.open(tmpPath, 'w');
        try {
          await fh.writeFile(buffer);
          await fh.sync();
        } finally {
          await fh.close();
        }
        await fs.rename(tmpPath, filePath);
        return { success: true, byteSize: buffer.byteLength };
      } catch (error) {
        return {
          success: false,
          byteSize: 0,
          error: error instanceof Error ? error.message : 'Failed to write file',
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DIALOGS_READ_FILE,
    async (_e, filePath: string) => {
      try {
        const buf = await fs.readFile(filePath);
        return {
          data: new Uint8Array(buf),
          fileName: path.basename(filePath),
          mimeType: inferMimeType(filePath),
        };
      } catch {
        return null;
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.DIALOGS_REVEAL_EXPLORER,
    async (_e, targetPath: string) => {
      shell.showItemInFolder(targetPath);
    },
  );

  // Window Controls
  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    mainWindow?.minimize();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    mainWindow?.close();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_IS_MAXIMIZED, () => {
    return mainWindow?.isMaximized() ?? false;
  });

  ipcMain.handle(
    IPC_CHANNELS.WINDOW_SET_FULLSCREEN,
    (_e, fullscreen: boolean) => {
      mainWindow?.setFullScreen(fullscreen);
    },
  );

  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_TITLE, (_e, title: string) => {
    mainWindow?.setTitle(title);
  });

  // System Info
  ipcMain.handle(IPC_CHANNELS.SYSTEM_GET_INFO, (): SystemInfo => {
    const platform =
      process.platform === 'win32' ||
      process.platform === 'darwin' ||
      process.platform === 'linux'
        ? process.platform
        : 'win32';
    return {
      platform,
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      storageLocation: storage.getStorageLocation(),
      isPackaged: app.isPackaged,
      runtime: 'electron',
    };
  });

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_EXTERNAL, async (_e, url: string) => {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      await shell.openExternal(url);
    }
  });
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(process.resourcesPath ?? '', 'icon.ico'),
  ];
  return candidates.find((p) => p && existsSync(p));
}

function createMainWindow(): BrowserWindow {
  const iconPath = resolveAppIconPath();
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 620,
    title: 'Tessera — Think without boundaries',
    icon: iconPath,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#f4f4f2',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('maximize', () => {
    win.webContents.send(IPC_CHANNELS.WINDOW_MAXIMIZED_EVENT, true);
  });

  win.on('unmaximize', () => {
    win.webContents.send(IPC_CHANNELS.WINDOW_MAXIMIZED_EVENT, false);
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  const devUrl = process.env.TESSERA_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    storageService = await createStorageService({
      defaultStorageRoot: getDefaultStorageRoot(),
      userDataPath: app.getPath('userData'),
    });

    registerAssetProtocol(storageService);
    registerIpcHandlers(storageService);
    mainWindow = createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    if (storageService) {
      void storageService.close();
    }
  });
}
