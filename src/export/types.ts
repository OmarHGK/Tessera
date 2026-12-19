/**
 * Shared types for Tessera's Export & Import engine (`src/export/*`).
 */

import type { ImageObject } from '../types/document';
import type {
  BatchExportOptions,
  ImportPdfOptions,
  ImportPdfResult,
  PngExportOptions,
} from '../types/export';
import type { TesseraAPI } from '../types/ipc';
import { getTesseraAPI } from '../services/tesseraClient';

export type { ImportPdfOptions as PdfImportOptions };

export interface ResolvedAsset {
  data: Uint8Array;
  mimeType: string;
  fileName?: string;
  dataUrl?: string;
}

export type AssetResolver = (assetId: string) => Promise<ResolvedAsset | null>;

export interface ExtendedPngExportOptions extends PngExportOptions {
  /** Optional safety clamp on output pixel width or height (default 8192). */
  maxDimension?: number;
}

export interface ExtendedBatchExportOptions extends BatchExportOptions {
  /** Alias for `mergeIntoSinglePdf` for caller convenience. */
  combinePdfPages?: boolean;
}

export interface BatchExportProgress {
  completed: number;
  total: number;
  currentBoardId?: string;
  currentBoardTitle?: string;
  phase: 'preparing' | 'exporting' | 'merging' | 'writing' | 'done';
}

export type BatchFileWriter = (
  filePath: string,
  data: Uint8Array | string,
) => Promise<{ success: boolean; byteSize: number; error?: string }>;

export interface PdfImportProgress {
  currentPage: number;
  totalPages: number;
  phase: 'storing-pdf' | 'loading' | 'rendering' | 'done';
}

export interface ImportPdfBoardResult extends ImportPdfResult {
  objects: ImageObject[];
}

export type TesseraImportErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPT_FILE'
  | 'INVALID_SCHEMA'
  | 'EMPTY_FILE'
  | 'PDF_LOAD_FAILED'
  | 'INVALID_PAGE_RANGE';

export class TesseraImportError extends Error {
  readonly code: TesseraImportErrorCode;
  readonly details?: string[];

  constructor(code: TesseraImportErrorCode, message: string, details?: string[]) {
    super(message);
    this.name = 'TesseraImportError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Creates an `AssetResolver` backed by `TesseraAPI.assets.readAsBuffer`.
 */
export function createApiAssetResolver(api?: TesseraAPI): AssetResolver {
  const client = api ?? getTesseraAPI();
  return async (assetId: string): Promise<ResolvedAsset | null> => {
    try {
      const result = await client.assets.readAsBuffer(assetId);
      if (!result) return null;
      return {
        data: result.data,
        mimeType: result.mimeType,
        fileName: result.fileName,
      };
    } catch {
      return null;
    }
  };
}

/**
 * Resolves an asset using an explicit resolver when provided, or falls back
 * to `window.tessera` in browser/Electron renderer environments.
 */
export async function resolveAssetSafely(
  assetId: string | null | undefined,
  assetResolver?: AssetResolver,
): Promise<ResolvedAsset | null> {
  if (!assetId) return null;
  if (assetResolver) {
    try {
      return await assetResolver(assetId);
    } catch {
      return null;
    }
  }
  if (typeof window !== 'undefined' && window.tessera) {
    try {
      const res = await window.tessera.assets.readAsBuffer(assetId);
      if (res) {
        return {
          data: res.data,
          mimeType: res.mimeType,
          fileName: res.fileName,
        };
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Encodes a Uint8Array to base64 in both browser and Node environments.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
      'base64',
    );
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Builds a `data:<mime>;base64,...` URI from a resolved asset.
 */
export function assetToDataUrl(asset: ResolvedAsset): string {
  if (asset.dataUrl && asset.dataUrl.startsWith('data:')) {
    return asset.dataUrl;
  }
  const mime = asset.mimeType || 'image/png';
  return `data:${mime};base64,${uint8ArrayToBase64(asset.data)}`;
}
