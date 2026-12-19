/**
 * Image, Screenshot, Multi-Page PDF & Native `.tessera` Importer / Validator
 *
 * - `importImageToBoard`: validates supported image types & natural dimensions,
 *   stores original bytes via `api.assets.importFromBuffer`, returns ready-to-insert
 *   `ImageObject` (`kind: 'image' | 'screenshot'`).
 * - `importPdfToBoard` / `importPdfPagesWithInfo` / `getPdfPageCount`: preserves
 *   the original PDF in local asset storage, uses `pdfjs-dist` with local offline
 *   worker (`pdfjs-dist/build/pdf.worker.min.mjs?url`) to render selected pages
 *   at requested scale/DPI into PNG assets, and lays out `ImageObject[]`
 *   (`kind: 'pdf-page'`) in vertical, horizontal, or grid arrangement.
 * - `exportNativeBoard` / `parseNativeBoard` / `validateNativeBoard`: strict
 *   Schema v1 `.tessera` serialization and validation with clear error messages.
 */

import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  DOCUMENT_SCHEMA_VERSION,
  type BackgroundType,
  type BoardDocument,
  type CanvasObjectType,
  type ImageObject,
  type ImageObjectKind,
  type Point,
} from '../types/document';
import type {
  ImportPdfOptions,
  ImportedPdfPage,
} from '../types/export';
import type { TesseraAPI } from '../types/ipc';
import { getTesseraAPI } from '../services/tesseraClient';
import { createId } from '../utils/documentFactory';
import {
  TesseraImportError,
  type ImportPdfBoardResult,
  type PdfImportProgress,
} from './types';

export const SUPPORTED_IMAGE_MIME_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/svg+xml',
];

const EXTENSION_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

const VALID_BACKGROUND_TYPES = new Set<BackgroundType>([
  'blank',
  'ruled',
  'narrow-ruled',
  'graph',
  'dotted',
  'isometric',
  'hexagonal',
  'engineering',
  'blueprint',
  'image',
]);

const VALID_OBJECT_TYPES = new Set<CanvasObjectType>([
  'ink',
  'text',
  'shape',
  'line',
  'arrow',
  'node',
  'connector',
  'image',
  'container',
  'group',
]);

// ---------------------------------------------------------------------------
// Binary Helpers & Header Dimension Parsers
// ---------------------------------------------------------------------------

async function toUint8Array(
  input: File | Blob | Uint8Array | ArrayBuffer,
): Promise<Uint8Array> {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new TesseraImportError(
    'UNSUPPORTED_FORMAT',
    'Expected a File, Blob, Uint8Array, or ArrayBuffer.',
  );
}

function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // Check for SVG XML signature in first 512 bytes
  const headStr = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, Math.min(512, bytes.length)))
    .trimStart();
  if (
    headStr.startsWith('<svg') ||
    (headStr.startsWith('<?xml') && headStr.includes('<svg'))
  ) {
    return 'image/svg+xml';
  }
  return null;
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0x01) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 4 > bytes.length) break;
    const len = view.getUint16(offset + 2, false);
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 9 <= bytes.length) {
        const height = view.getUint16(offset + 5, false);
        const width = view.getUint16(offset + 7, false);
        if (width > 0 && height > 0) return { width, height };
      }
      break;
    }
    if (len < 2) break;
    offset += 2 + len;
  }
  return null;
}

function parseGifDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 10) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseBmpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 26) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = Math.abs(view.getInt32(18, true));
  const height = Math.abs(view.getInt32(22, true));
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseWebpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (chunk === 'VP8X') {
    const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  if (chunk === 'VP8 ') {
    const w = view.getUint16(26, true) & 0x3fff;
    const h = view.getUint16(28, true) & 0x3fff;
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const bits = view.getUint32(21, true);
    const w = (bits & 0x3fff) + 1;
    const h = ((bits >> 14) & 0x3fff) + 1;
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  return null;
}

function parseSvgDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.subarray(0, Math.min(4096, bytes.length)),
  );
  const svgTag = text.match(/<svg\b[^>]*>/i)?.[0];
  if (!svgTag) return null;

  const widthMatch = svgTag.match(/\bwidth\s*=\s*["']([\d.]+)/i);
  const heightMatch = svgTag.match(/\bheight\s*=\s*["']([\d.]+)/i);
  if (widthMatch && heightMatch) {
    const w = parseFloat(widthMatch[1]);
    const h = parseFloat(heightMatch[1]);
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  }

  const vbMatch = svgTag.match(
    /\bviewBox\s*=\s*["'][\s]*[-+\d.]+[\s,]+[-+\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i,
  );
  if (vbMatch) {
    const w = parseFloat(vbMatch[1]);
    const h = parseFloat(vbMatch[2]);
    if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  }
  return { width: 400, height: 300 };
}

function parseImageDimensionsFromHeader(
  bytes: Uint8Array,
  mimeType: string,
): { width: number; height: number } | null {
  switch (mimeType) {
    case 'image/png':
      return parsePngDimensions(bytes);
    case 'image/jpeg':
      return parseJpegDimensions(bytes);
    case 'image/gif':
      return parseGifDimensions(bytes);
    case 'image/bmp':
      return parseBmpDimensions(bytes);
    case 'image/webp':
      return parseWebpDimensions(bytes);
    case 'image/svg+xml':
      return parseSvgDimensions(bytes);
    default:
      return null;
  }
}

async function decodeImageDimensionsInBrowser(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap === 'function' && typeof Blob !== 'undefined') {
    try {
      const copy = new Uint8Array(bytes);
      const blob = new Blob([copy.buffer], { type: mimeType });
      const bmp = await createImageBitmap(blob);
      const dims = { width: bmp.width, height: bmp.height };
      bmp.close?.();
      if (dims.width > 0 && dims.height > 0) return dims;
    } catch {
      // Fall through to HTMLImageElement
    }
  }
  if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    try {
      return await new Promise<{ width: number; height: number } | null>((resolve) => {
        const img = new Image();
        img.onload = () =>
          resolve(
            img.naturalWidth > 0 && img.naturalHeight > 0
              ? { width: img.naturalWidth, height: img.naturalHeight }
              : null,
          );
        img.onerror = () => resolve(null);
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 1. Image & Screenshot Importer
// ---------------------------------------------------------------------------

/**
 * Validates and stores an image or pasted screenshot locally via `api.assets`,
 * detects its natural dimensions, and returns a ready-to-insert `ImageObject`
 * centered around `centerWorldPos`.
 */
export async function importImageToBoard(
  fileOrBuffer: File | Blob | Uint8Array | ArrayBuffer,
  mimeType: string,
  fileName: string,
  centerWorldPos: Point,
  api?: TesseraAPI,
  kind: ImageObjectKind = 'image',
): Promise<ImageObject> {
  const bytes = await toUint8Array(fileOrBuffer);
  if (bytes.byteLength === 0) {
    throw new TesseraImportError(
      'EMPTY_FILE',
      'Cannot import an empty image file.',
    );
  }

  const inferredName =
    fileName?.trim() ||
    (typeof File !== 'undefined' && fileOrBuffer instanceof File
      ? fileOrBuffer.name
      : 'imported-image.png');

  const detectedMime = detectImageMimeFromBytes(bytes);
  const ext = inferredName.split('.').pop()?.toLowerCase() ?? '';
  const declaredMime = (
    mimeType?.trim() ||
    (typeof Blob !== 'undefined' && fileOrBuffer instanceof Blob
      ? fileOrBuffer.type
      : '') ||
    EXTENSION_MIME_MAP[ext] ||
    ''
  ).toLowerCase();

  const resolvedMime = detectedMime ?? declaredMime;

  if (!SUPPORTED_IMAGE_MIME_TYPES.includes(resolvedMime)) {
    throw new TesseraImportError(
      'UNSUPPORTED_FORMAT',
      `Unsupported image format "${resolvedMime || 'unknown'}" for "${inferredName}". Supported formats: PNG, JPEG, WebP, GIF, BMP, SVG.`,
    );
  }

  // If caller declared an image mime but bytes don't match ANY valid image signature
  if (!detectedMime) {
    throw new TesseraImportError(
      'CORRUPT_FILE',
      `File "${inferredName}" does not contain valid ${resolvedMime} image data.`,
    );
  }

  let dims = parseImageDimensionsFromHeader(bytes, resolvedMime);
  if (!dims) {
    dims = await decodeImageDimensionsInBrowser(bytes, resolvedMime);
  }
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    throw new TesseraImportError(
      'CORRUPT_FILE',
      `Could not decode image dimensions for "${inferredName}". The file may be corrupted.`,
    );
  }

  const client = api ?? getTesseraAPI();
  const stored = await client.assets.importFromBuffer({
    data: bytes,
    fileName: inferredName,
    mimeType: resolvedMime,
  });

  // Scale initial canvas display size sensibly while preserving aspect ratio
  const maxInitialSide = 720;
  const displayScale =
    Math.max(dims.width, dims.height) > maxInitialSide
      ? maxInitialSide / Math.max(dims.width, dims.height)
      : 1;
  const displayWidth = Math.max(16, Math.round(dims.width * displayScale));
  const displayHeight = Math.max(16, Math.round(dims.height * displayScale));

  const now = new Date().toISOString();
  return {
    id: createId(),
    type: 'image',
    x: Math.round(centerWorldPos.x - displayWidth / 2),
    y: Math.round(centerWorldPos.y - displayHeight / 2),
    width: displayWidth,
    height: displayHeight,
    rotation: 0,
    zIndex: 0,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    assetId: stored.assetId,
    naturalWidth: dims.width,
    naturalHeight: dims.height,
    kind,
  };
}

// ---------------------------------------------------------------------------
// 2. Multi-Page PDF Importer (`pdfjs-dist` with Local Offline Worker)
// ---------------------------------------------------------------------------

function hasPdfHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  // PDF spec allows header within first 1024 bytes
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

let pdfjsConfigured = false;

async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjsConfigured && pdfjs.GlobalWorkerOptions) {
    let resolvedWorkerSrc = pdfWorkerUrl;
    if (
      typeof window === 'undefined' &&
      typeof process !== 'undefined' &&
      Boolean(process.versions?.node)
    ) {
      try {
        const pathMod = ['node', 'path'].join(':');
        const urlMod = ['node', 'url'].join(':');
        const path = (await import(/* @vite-ignore */ pathMod)) as typeof import('node:path');
        const { pathToFileURL } = (await import(/* @vite-ignore */ urlMod)) as typeof import('node:url');
        resolvedWorkerSrc = pathToFileURL(
          path.resolve(
            process.cwd(),
            'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
          ),
        ).href;
      } catch {
        // Keep Vite asset URL fallback
      }
    }
    pdfjs.GlobalWorkerOptions.workerSrc = resolvedWorkerSrc;
    pdfjsConfigured = true;
  }
  return pdfjs;
}

async function renderPdfPageCanvasToPng(
  canvas: HTMLCanvasElement,
): Promise<Uint8Array> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (blob) {
      return new Uint8Array(await blob.arrayBuffer());
    }
  }
  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function resolveRequestedPages(
  pageRange: ImportPdfOptions['pageRange'],
  totalPages: number,
): number[] {
  if (!pageRange || pageRange === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const seen = new Set<number>();
  const pages: number[] = [];
  for (const num of pageRange) {
    if (!Number.isInteger(num) || num < 1 || num > totalPages) {
      throw new TesseraImportError(
        'INVALID_PAGE_RANGE',
        `Page ${num} is out of range. This PDF has ${totalPages} page${totalPages === 1 ? '' : 's'}.`,
      );
    }
    if (!seen.has(num)) {
      seen.add(num);
      pages.push(num);
    }
  }
  if (pages.length === 0) {
    throw new TesseraImportError(
      'INVALID_PAGE_RANGE',
      'Select at least one page to import from the PDF.',
    );
  }
  return pages;
}

/**
 * Inspects a PDF file and returns its total page count without importing assets.
 */
export async function getPdfPageCount(
  pdfBytes: Uint8Array | ArrayBuffer | File | Blob,
): Promise<number> {
  const bytes = await toUint8Array(pdfBytes);
  if (bytes.byteLength === 0) {
    throw new TesseraImportError('EMPTY_FILE', 'PDF file is empty.');
  }
  if (!hasPdfHeader(bytes)) {
    throw new TesseraImportError(
      'CORRUPT_FILE',
      'File does not appear to be a valid PDF document (missing %PDF- header).',
    );
  }

  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const pdfDoc = await task.promise.catch((err: unknown) => {
    throw new TesseraImportError(
      'PDF_LOAD_FAILED',
      `Failed to open PDF document: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
  try {
    return pdfDoc.numPages;
  } finally {
    await pdfDoc.cleanup();
    await task.destroy();
  }
}

/**
 * Imports a PDF into Tessera: stores the original PDF locally, renders the
 * requested page range into crisp local PNG assets via `pdfjs-dist`, lays out
 * the pages cleanly, and returns both structured metadata and `ImageObject[]`.
 */
export async function importPdfPagesWithInfo(
  pdfBytes: Uint8Array | ArrayBuffer | File | Blob,
  fileName: string,
  options: ImportPdfOptions,
  startWorldPos: Point,
  api?: TesseraAPI,
  onProgress?: (progress: PdfImportProgress) => void,
): Promise<ImportPdfBoardResult> {
  const bytes = await toUint8Array(pdfBytes);
  if (bytes.byteLength === 0) {
    throw new TesseraImportError('EMPTY_FILE', 'Cannot import an empty PDF file.');
  }
  if (!hasPdfHeader(bytes)) {
    throw new TesseraImportError(
      'CORRUPT_FILE',
      `File "${fileName}" is not a valid PDF document (missing %PDF- header).`,
    );
  }

  if (typeof document === 'undefined') {
    throw new TesseraImportError(
      'PDF_LOAD_FAILED',
      'PDF page rasterization requires a browser or Electron renderer DOM canvas.',
    );
  }

  const client = api ?? getTesseraAPI();
  const safeName = fileName?.trim() || 'document.pdf';
  const baseStem = safeName.replace(/\.pdf$/i, '') || 'document';

  onProgress?.({ currentPage: 0, totalPages: 0, phase: 'storing-pdf' });

  // Preserve original PDF in local asset storage
  const sourcePdfAsset = await client.assets.importFromBuffer({
    data: bytes,
    fileName: safeName,
    mimeType: 'application/pdf',
  });

  onProgress?.({ currentPage: 0, totalPages: 0, phase: 'loading' });

  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({ data: bytes.slice() });
  const pdfDoc = await loadingTask.promise.catch((err: unknown) => {
    throw new TesseraImportError(
      'PDF_LOAD_FAILED',
      `Could not parse PDF "${safeName}": ${err instanceof Error ? err.message : String(err)}`,
    );
  });

  try {
    const totalPageCount = pdfDoc.numPages;
    const selectedPages = resolveRequestedPages(options.pageRange, totalPageCount);
    const renderScale = Math.max(0.5, Math.min(4, options.renderScale ?? 2.0));
    const gap = Math.max(0, options.gapPx ?? 36);

    interface RenderedPageTemp {
      pageNumber: number;
      asset: Awaited<ReturnType<TesseraAPI['assets']['importFromBuffer']>>;
      naturalWidth: number;
      naturalHeight: number;
      worldWidth: number;
      worldHeight: number;
    }

    const rendered: RenderedPageTemp[] = [];

    for (let idx = 0; idx < selectedPages.length; idx++) {
      const pageNumber = selectedPages[idx];
      onProgress?.({
        currentPage: idx + 1,
        totalPages: selectedPages.length,
        phase: 'rendering',
      });

      const page = await pdfDoc.getPage(pageNumber);
      try {
        const baseViewport = page.getViewport({ scale: 1.0 });
        const hiResViewport = page.getViewport({ scale: renderScale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(hiResViewport.width));
        canvas.height = Math.max(1, Math.round(hiResViewport.height));

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new TesseraImportError(
            'PDF_LOAD_FAILED',
            'Unable to acquire 2D canvas context for PDF page rendering.',
          );
        }

        // Fill crisp white page background before rendering PDF page
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvas,
          viewport: hiResViewport,
        }).promise;

        const pngBytes = await renderPdfPageCanvasToPng(canvas);
        const pageAsset = await client.assets.importFromBuffer({
          data: pngBytes,
          fileName: `${baseStem}-page-${pageNumber}.png`,
          mimeType: 'image/png',
        });

        rendered.push({
          pageNumber,
          asset: {
            ...pageAsset,
            width: canvas.width,
            height: canvas.height,
          },
          naturalWidth: canvas.width,
          naturalHeight: canvas.height,
          worldWidth: Math.max(100, Math.round(baseViewport.width)),
          worldHeight: Math.max(100, Math.round(baseViewport.height)),
        });
      } finally {
        page.cleanup();
      }
    }

    // Compute clean non-overlapping world positions for layout mode
    const importedPages: ImportedPdfPage[] = [];
    const objects: ImageObject[] = [];
    const now = new Date().toISOString();

    if (options.layout === 'vertical') {
      let cursorY = startWorldPos.y;
      for (const item of rendered) {
        const wx = Math.round(startWorldPos.x);
        const wy = Math.round(cursorY);
        importedPages.push({
          pageNumber: item.pageNumber,
          asset: item.asset,
          worldX: wx,
          worldY: wy,
          worldWidth: item.worldWidth,
          worldHeight: item.worldHeight,
        });
        cursorY += item.worldHeight + gap;
      }
    } else if (options.layout === 'horizontal') {
      let cursorX = startWorldPos.x;
      for (const item of rendered) {
        const wx = Math.round(cursorX);
        const wy = Math.round(startWorldPos.y);
        importedPages.push({
          pageNumber: item.pageNumber,
          asset: item.asset,
          worldX: wx,
          worldY: wy,
          worldWidth: item.worldWidth,
          worldHeight: item.worldHeight,
        });
        cursorX += item.worldWidth + gap;
      }
    } else {
      // Grid layout
      const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(rendered.length))));
      let cursorX = startWorldPos.x;
      let cursorY = startWorldPos.y;
      let rowMaxH = 0;

      for (let i = 0; i < rendered.length; i++) {
        const item = rendered[i];
        const col = i % cols;
        if (col === 0 && i > 0) {
          cursorX = startWorldPos.x;
          cursorY += rowMaxH + gap;
          rowMaxH = 0;
        }
        const wx = Math.round(cursorX);
        const wy = Math.round(cursorY);
        importedPages.push({
          pageNumber: item.pageNumber,
          asset: item.asset,
          worldX: wx,
          worldY: wy,
          worldWidth: item.worldWidth,
          worldHeight: item.worldHeight,
        });
        cursorX += item.worldWidth + gap;
        if (item.worldHeight > rowMaxH) rowMaxH = item.worldHeight;
      }
    }

    for (let i = 0; i < importedPages.length; i++) {
      const p = importedPages[i];
      const item = rendered[i];
      objects.push({
        id: createId(),
        type: 'image',
        x: p.worldX,
        y: p.worldY,
        width: p.worldWidth,
        height: p.worldHeight,
        rotation: 0,
        zIndex: i,
        locked: false,
        visible: true,
        opacity: 1,
        createdAt: now,
        updatedAt: now,
        assetId: p.asset.assetId,
        naturalWidth: item.naturalWidth,
        naturalHeight: item.naturalHeight,
        kind: 'pdf-page',
        sourcePdfAssetId: sourcePdfAsset.assetId,
        pageNumber: p.pageNumber,
        caption: `${baseStem} — Page ${p.pageNumber}`,
        borderColor: '#CBD5E1',
        borderWidth: 1,
        borderRadius: 2,
      });
    }

    onProgress?.({
      currentPage: selectedPages.length,
      totalPages: selectedPages.length,
      phase: 'done',
    });

    return {
      sourcePdfAssetId: sourcePdfAsset.assetId,
      fileName: safeName,
      totalPageCount,
      importedPages,
      objects,
    };
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }
}

/**
 * Convenience wrapper matching the standard signature: preserves original PDF
 * locally, renders selected pages, and returns laid-out `ImageObject[]`.
 */
export async function importPdfToBoard(
  pdfBytes: Uint8Array | ArrayBuffer | File | Blob,
  fileName: string,
  options: ImportPdfOptions,
  startWorldPos: Point,
  api?: TesseraAPI,
  onProgress?: (progress: PdfImportProgress) => void,
): Promise<ImageObject[]> {
  const result = await importPdfPagesWithInfo(
    pdfBytes,
    fileName,
    options,
    startWorldPos,
    api,
    onProgress,
  );
  return result.objects;
}

// ---------------------------------------------------------------------------
// 3. Native `.tessera` Schema v1 Serialization & Strict Validation
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Serializes a BoardDocument to clean `.tessera` Schema v1 JSON.
 */
export function exportNativeBoard(
  doc: BoardDocument,
  prettyPrint = true,
): string {
  const normalized: BoardDocument = {
    ...doc,
    schemaVersion: DOCUMENT_SCHEMA_VERSION,
    metadata: {
      ...doc.metadata,
      objectCount: Object.keys(doc.objects).length,
    },
  };
  return JSON.stringify(normalized, null, prettyPrint ? 2 : undefined);
}

/**
 * Validates an unknown parsed JSON payload against Tessera Schema v1.
 */
export function validateNativeBoard(
  data: unknown,
): { valid: true; document: BoardDocument } | { valid: false; errors: string[] } {
  const errors: string[] = [];

  if (!isRecord(data)) {
    return {
      valid: false,
      errors: ['Root value must be a JSON object representing a Tessera BoardDocument.'],
    };
  }

  if (data.schemaVersion !== DOCUMENT_SCHEMA_VERSION) {
    errors.push(
      `Unsupported schemaVersion "${String(data.schemaVersion)}". Expected Schema v${DOCUMENT_SCHEMA_VERSION}.`,
    );
  }

  if (typeof data.id !== 'string' || data.id.trim().length === 0) {
    errors.push('Missing or invalid document "id" (non-empty string required).');
  }
  if (typeof data.title !== 'string') {
    errors.push('Missing or invalid document "title" (string required).');
  }
  if (typeof data.createdAt !== 'string' || typeof data.updatedAt !== 'string') {
    errors.push('Missing or invalid "createdAt" / "updatedAt" timestamps.');
  }

  // Camera
  if (!isRecord(data.camera)) {
    errors.push('Missing or invalid "camera" object.');
  } else {
    if (!isFiniteNumber(data.camera.x) || !isFiniteNumber(data.camera.y)) {
      errors.push('Camera coordinates (x, y) must be finite numbers.');
    }
    if (!isFiniteNumber(data.camera.zoom) || data.camera.zoom <= 0) {
      errors.push('Camera "zoom" must be a positive finite number.');
    }
  }

  // Background
  if (!isRecord(data.background)) {
    errors.push('Missing or invalid "background" configuration.');
  } else {
    if (
      typeof data.background.type !== 'string' ||
      !VALID_BACKGROUND_TYPES.has(data.background.type as BackgroundType)
    ) {
      errors.push(`Invalid background.type "${String(data.background.type)}".`);
    }
    if (typeof data.background.backgroundColor !== 'string') {
      errors.push('Missing or invalid background.backgroundColor.');
    }
    if (!isFiniteNumber(data.background.gridSpacing) || data.background.gridSpacing <= 0) {
      errors.push('background.gridSpacing must be a positive finite number.');
    }
    if (!isFiniteNumber(data.background.gridOpacity)) {
      errors.push('background.gridOpacity must be a finite number.');
    }
    if (typeof data.background.gridVisible !== 'boolean') {
      errors.push('background.gridVisible must be a boolean.');
    }
  }

  // Objects
  if (!isRecord(data.objects)) {
    errors.push('Missing or invalid "objects" map.');
  } else {
    for (const [key, value] of Object.entries(data.objects)) {
      if (!isRecord(value)) {
        errors.push(`Object "${key}" must be an object.`);
        continue;
      }
      if (typeof value.id !== 'string' || value.id.length === 0) {
        errors.push(`Object "${key}" is missing a valid string "id".`);
      }
      if (
        typeof value.type !== 'string' ||
        !VALID_OBJECT_TYPES.has(value.type as CanvasObjectType)
      ) {
        errors.push(`Object "${key}" has unsupported type "${String(value.type)}".`);
        continue;
      }
      if (
        !isFiniteNumber(value.x) ||
        !isFiniteNumber(value.y) ||
        !isFiniteNumber(value.width) ||
        !isFiniteNumber(value.height) ||
        !isFiniteNumber(value.rotation) ||
        !isFiniteNumber(value.opacity)
      ) {
        errors.push(`Object "${key}" has invalid numeric geometry or opacity.`);
      }
      if (typeof value.locked !== 'boolean' || typeof value.visible !== 'boolean') {
        errors.push(`Object "${key}" must specify boolean "locked" and "visible".`);
      }

      // Type-specific critical fields
      switch (value.type) {
        case 'ink':
          if (!Array.isArray(value.points)) {
            errors.push(`Ink object "${key}" must contain a "points" array.`);
          }
          break;
        case 'text':
          if (typeof value.content !== 'string') {
            errors.push(`Text object "${key}" must contain string "content".`);
          }
          break;
        case 'shape':
          if (typeof value.shapeKind !== 'string') {
            errors.push(`Shape object "${key}" must specify "shapeKind".`);
          }
          break;
        case 'image':
          if (typeof value.assetId !== 'string' || value.assetId.length === 0) {
            errors.push(`Image object "${key}" must specify a non-empty "assetId".`);
          }
          break;
        case 'connector':
          if (!isRecord(value.source) || !isRecord(value.target)) {
            errors.push(`Connector object "${key}" must specify "source" and "target".`);
          }
          break;
        case 'node':
          if (typeof value.nodeKind !== 'string' || !Array.isArray(value.ports)) {
            errors.push(`Diagram node "${key}" must specify "nodeKind" and "ports".`);
          }
          break;
        case 'container':
        case 'group':
          if (!Array.isArray(value.childIds)) {
            errors.push(`${value.type} object "${key}" must contain a "childIds" array.`);
          }
          break;
      }
    }
  }

  // Object order
  if (
    !Array.isArray(data.objectOrder) ||
    !data.objectOrder.every((id) => typeof id === 'string')
  ) {
    errors.push('Missing or invalid "objectOrder" array of string IDs.');
  }

  // Layers
  if (!Array.isArray(data.layers)) {
    errors.push('Missing or invalid "layers" array.');
  } else {
    for (let i = 0; i < data.layers.length; i++) {
      const layer = data.layers[i];
      if (
        !isRecord(layer) ||
        typeof layer.id !== 'string' ||
        typeof layer.name !== 'string' ||
        typeof layer.visible !== 'boolean' ||
        !isFiniteNumber(layer.opacity)
      ) {
        errors.push(`Layer at index ${i} is invalid.`);
      }
    }
  }

  // Metadata
  if (!isRecord(data.metadata) || !Array.isArray(data.metadata.tags)) {
    errors.push('Missing or invalid "metadata" object with "tags" array.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    document: data as unknown as BoardDocument,
  };
}

/**
 * Parses and strictly validates a `.tessera` Schema v1 string or byte buffer.
 * Throws a descriptive `TesseraImportError` when corrupt or schema-invalid.
 */
export function parseNativeBoard(raw: string | Uint8Array): BoardDocument {
  const text =
    typeof raw === 'string'
      ? raw
      : new TextDecoder('utf-8', { fatal: false }).decode(raw);

  if (!text || text.trim().length === 0) {
    throw new TesseraImportError(
      'EMPTY_FILE',
      'The .tessera file is empty and cannot be imported.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new TesseraImportError(
      'CORRUPT_FILE',
      `Corrupt .tessera file: invalid JSON (${err instanceof Error ? err.message : String(err)}).`,
    );
  }

  const validation = validateNativeBoard(parsed);
  if (!validation.valid) {
    throw new TesseraImportError(
      'INVALID_SCHEMA',
      `Invalid .tessera board file: ${validation.errors[0]}`,
      validation.errors,
    );
  }

  return validation.document;
}

// ---------------------------------------------------------------------------
// 4. Browser Download Fallback Helper
// ---------------------------------------------------------------------------

export function triggerBrowserDownload(
  data: Uint8Array | string,
  fileName: string,
  mimeType: string,
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const blobPart: BlobPart =
    typeof data === 'string' ? data : new Uint8Array(data).buffer;
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
