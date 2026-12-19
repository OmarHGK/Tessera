/**
 * Electron Main Process Modular Delegation Contract
 *
 * READ-ONLY CONTRACT for Phase 2 workers.
 * `electron/main.ts` delegates all Library, Board, Asset, and Settings IPC calls
 * to the `StorageService` exported by `electron/storage/index.ts` (owned by `storage`).
 */

import type { TesseraAPI } from '../src/types/ipc';

export interface StorageServiceInitOptions {
  /** Default storage root directory when no custom path is configured (e.g. `Documents/Tessera`). */
  defaultStorageRoot: string;
  /** Electron userData path for bootstrap pointer config (`bootstrap.json`). */
  userDataPath: string;
}

export interface StorageService {
  readonly library: TesseraAPI['library'];
  readonly board: TesseraAPI['board'];
  readonly assets: TesseraAPI['assets'];
  readonly settings: TesseraAPI['settings'];

  /** Returns the currently active absolute storage root directory on disk. */
  getStorageLocation(): string;

  /**
   * Resolves a local asset ID to its absolute file path & MIME type for
   * streaming via Electron's `tessera-asset://` custom protocol.
   */
  resolveAssetFile(
    assetId: string,
  ): Promise<{ absolutePath: string; mimeType: string } | null>;

  /** Gracefully flushes pending writes, runs optional close-time backup, and closes SQLite. */
  close(): Promise<void>;
}
