/**
 * Tessera Export & Import Engine — Public API Barrel
 *
 * Exports:
 * - Bounds & PDF pagination math (`computeExportBounds`, `computePdfPreviewInfo`)
 * - True vector editable SVG exporter (`exportBoardToSvg`)
 * - True vector `pdf-lib` PDF exporter & live preview (`exportBoardToPdf`,
 *   `exportBoardsToMergedPdf`, `renderPdfPreview`)
 * - High-DPI PNG raster exporter (`exportBoardToPng`, `renderBoardTo2DCanvas`)
 * - Multi-board / section / notebook batch exporter (`exportBatch`, `exportBatchFromLibrary`)
 * - Image, screenshot, multi-page PDF (`pdfjs-dist`), and native `.tessera`
 *   importers & validators (`importImageToBoard`, `importPdfToBoard`,
 *   `importPdfPagesWithInfo`, `getPdfPageCount`, `exportNativeBoard`, `parseNativeBoard`)
 */

export const EXPORT_ENGINE_VERSION = '0.2.0';

// Shared types, helpers & errors
export {
  TesseraImportError,
  assetToDataUrl,
  createApiAssetResolver,
  resolveAssetSafely,
  uint8ArrayToBase64,
  type AssetResolver,
  type BatchExportProgress,
  type BatchFileWriter,
  type ExtendedBatchExportOptions,
  type ExtendedPngExportOptions,
  type ImportPdfBoardResult,
  type PdfImportOptions,
  type PdfImportProgress,
  type ResolvedAsset,
  type TesseraImportErrorCode,
} from './types';

// Bounds & PDF pagination
export {
  DEFAULT_EMPTY_BOUNDS,
  MM_TO_PT,
  PX_PER_MM,
  computeExportBounds,
  computeObjectBounds,
  computePdfPreviewInfo,
  resolveEffectivePdfMarginMm,
  resolvePaperDimensionsMm,
  resolveWhiteboardPageMetrics,
} from './pagination';

// Vector SVG exporter
export { exportBoardToSvg } from './svgExporter';

// Vector PDF exporter & live preview
export {
  exportBoardToPdf,
  exportBoardsToMergedPdf,
  renderPdfPreview,
} from './pdfExporter';

// High-DPI PNG exporter & Canvas 2D renderer
export {
  exportBoardToPng,
  injectPngDpiChunk,
  renderBoardTo2DCanvas,
  type RenderBoard2DOptions,
} from './pngExporter';

// Batch exporter
export {
  createDefaultBatchWriter,
  exportBatch,
  exportBatchFromLibrary,
  sanitizeExportFileName,
} from './batchExporter';

// Importers & native `.tessera` format
export {
  SUPPORTED_IMAGE_MIME_TYPES,
  exportNativeBoard,
  getPdfPageCount,
  importImageToBoard,
  importPdfPagesWithInfo,
  importPdfToBoard,
  parseNativeBoard,
  triggerBrowserDownload,
  validateNativeBoard,
} from './importer';
