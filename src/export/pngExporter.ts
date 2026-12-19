/**
 * High-DPI PNG Exporter
 *
 * Renders an entire board, selected region, or viewport into a crisp high-DPI
 * PNG `Uint8Array` with optional transparent background, board background
 * surface, safe max-dimension clamping, and embedded PNG `pHYs` DPI metadata.
 */

import type { BoardDocument } from '../types/document';
import { renderBoardTo2DCanvas } from './canvasRenderer';
import { getRenderableObjects } from './geometry';
import { computeExportBounds } from './pagination';
import {
  assetToDataUrl,
  resolveAssetSafely,
  type AssetResolver,
  type ExtendedPngExportOptions,
  type ResolvedAsset,
} from './types';

export { renderBoardTo2DCanvas, type RenderBoard2DOptions } from './canvasRenderer';

// ---------------------------------------------------------------------------
// PNG `pHYs` DPI Metadata Chunk Injection (IEEE CRC-32)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Injects a standard PNG `pHYs` chunk right after `IHDR` so print and layout
 * tools read the exact target DPI (e.g. 150 or 300 DPI).
 */
export function injectPngDpiChunk(pngBytes: Uint8Array, dpi: number): Uint8Array {
  if (
    pngBytes.length < 33 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes;
  }

  const pixelsPerMeter = Math.max(1, Math.round((dpi / 25.4) * 1000));
  const chunk = new Uint8Array(4 + 4 + 9 + 4);
  const view = new DataView(chunk.buffer);

  // Length = 9
  view.setUint32(0, 9, false);
  // Type = "pHYs"
  chunk[4] = 0x70;
  chunk[5] = 0x48;
  chunk[6] = 0x59;
  chunk[7] = 0x73;
  // Pixels per unit X, Y and unit specifier (1 = meter)
  view.setUint32(8, pixelsPerMeter, false);
  view.setUint32(12, pixelsPerMeter, false);
  chunk[16] = 1;
  // CRC over Type + Data
  const checksum = crc32(chunk.subarray(4, 17));
  view.setUint32(17, checksum, false);

  // IHDR ends at byte 8 (signature) + 4 (len) + 4 (type) + 13 (data) + 4 (crc) = 33
  const ihdrEnd = 33;
  const output = new Uint8Array(pngBytes.length + chunk.length);
  output.set(pngBytes.subarray(0, ihdrEnd), 0);
  output.set(chunk, ihdrEnd);
  output.set(pngBytes.subarray(ihdrEnd), ihdrEnd + chunk.length);
  return output;
}

async function decodeAssetToImageSource(
  asset: ResolvedAsset,
): Promise<CanvasImageSource | null> {
  if (typeof createImageBitmap === 'function' && typeof Blob !== 'undefined') {
    try {
      const copy = new Uint8Array(asset.data);
      const blob = new Blob([copy.buffer], {
        type: asset.mimeType || 'image/png',
      });
      return await createImageBitmap(blob);
    } catch {
      // Fall through to HTMLImageElement loader
    }
  }
  if (typeof Image !== 'undefined') {
    return await new Promise<CanvasImageSource | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = assetToDataUrl(asset);
    });
  }
  return null;
}

async function canvasToPngBytes(
  canvas: HTMLCanvasElement | OffscreenCanvas,
): Promise<Uint8Array> {
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  }

  const htmlCanvas = canvas as HTMLCanvasElement;
  if (typeof htmlCanvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) =>
      htmlCanvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (blob) {
      return new Uint8Array(await blob.arrayBuffer());
    }
  }

  const dataUrl = htmlCanvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Exports a BoardDocument (or selected region) to a high-DPI PNG byte buffer.
 */
export async function exportBoardToPng(
  doc: BoardDocument,
  options: ExtendedPngExportOptions,
  selectedIds?: string[],
  assetResolver?: AssetResolver,
): Promise<Uint8Array> {
  const effectiveSelectedIds = selectedIds ?? options.selectedObjectIds;
  const hasExplicitBounds = Boolean(
    options.customBounds &&
      (options.scope === 'selected-region' || options.scope === 'viewport') &&
      options.customBounds.width > 0 &&
      options.customBounds.height > 0,
  );

  const bounds = computeExportBounds(
    doc,
    options.scope,
    effectiveSelectedIds,
    hasExplicitBounds ? 0 : options.paddingPx ?? 24,
    options.customBounds,
  );

  const filterIds =
    options.scope === 'selected-region' &&
    effectiveSelectedIds &&
    effectiveSelectedIds.length > 0 &&
    !hasExplicitBounds
      ? effectiveSelectedIds
      : undefined;

  const requestedScale = Math.max(
    0.25,
    Number.isFinite(options.scale) && options.scale > 0
      ? options.scale
      : options.dpi
        ? options.dpi / 96
        : 2,
  );
  const maxDim = Math.max(256, options.maxDimension ?? 8192);
  const maxScaleX = maxDim / Math.max(1, bounds.width);
  const maxScaleY = maxDim / Math.max(1, bounds.height);
  const effectiveScale = Math.min(requestedScale, maxScaleX, maxScaleY);

  const pixelWidth = Math.max(1, Math.round(bounds.width * effectiveScale));
  const pixelHeight = Math.max(1, Math.round(bounds.height * effectiveScale));

  let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  let ctx: CanvasRenderingContext2D | null = null;

  if (typeof document !== 'undefined') {
    const el = document.createElement('canvas');
    el.width = pixelWidth;
    el.height = pixelHeight;
    canvas = el;
    ctx = el.getContext('2d');
  } else if (typeof OffscreenCanvas !== 'undefined') {
    const oc = new OffscreenCanvas(pixelWidth, pixelHeight);
    canvas = oc;
    ctx = oc.getContext('2d') as unknown as CanvasRenderingContext2D | null;
  }

  if (!canvas || !ctx) {
    throw new Error(
      'PNG export requires a browser or Electron Canvas 2D rendering context.',
    );
  }

  // Resolve and decode referenced image assets in parallel
  const entries = getRenderableObjects(doc, filterIds);
  const assetIds = new Set<string>();
  if (
    options.includeBackground &&
    !options.transparentBackground &&
    doc.background.backgroundImageAssetId
  ) {
    assetIds.add(doc.background.backgroundImageAssetId);
  }
  for (const { object } of entries) {
    if (object.type === 'image') {
      assetIds.add(object.assetId);
    }
  }

  const loadedImages = new Map<string, CanvasImageSource>();
  if (assetIds.size > 0) {
    await Promise.all(
      Array.from(assetIds).map(async (id) => {
        const resolved = await resolveAssetSafely(id, assetResolver);
        if (!resolved) return;
        const decoded = await decodeAssetToImageSource(resolved);
        if (decoded) loadedImages.set(id, decoded);
      }),
    );
  }

  ctx.save();
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  ctx.scale(effectiveScale, effectiveScale);
  ctx.translate(-bounds.x, -bounds.y);

  renderBoardTo2DCanvas(ctx, doc, bounds, {
    includeBackground: options.includeBackground && !options.transparentBackground,
    transparentBackground: options.transparentBackground,
    selectedIds: filterIds,
    loadedImages,
  });

  ctx.restore();

  const rawPng = await canvasToPngBytes(canvas);
  const targetDpi = options.dpi ?? Math.round(96 * effectiveScale);
  return injectPngDpiChunk(rawPng, targetDpi);
}
