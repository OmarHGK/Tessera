/**
 * Tessera Export & Import Contract
 *
 * READ-ONLY CONTRACT for Phase 2 workers.
 * Covers vector PDF export (fit-to-page, multi-page tiling, paper sizes, preview),
 * high-DPI PNG export, editable SVG export, batch export, and image/PDF import.
 */

import type { Bounds, ImageObjectKind, Point } from './document';

export type ExportFormat = 'pdf' | 'png' | 'svg' | 'tessera';

export type ExportScope = 'entire-board' | 'selected-region' | 'viewport';

export type PdfPaperSize = 'A4' | 'A3' | 'Letter' | 'Legal' | 'custom';

export type PdfOrientation = 'portrait' | 'landscape' | 'auto';

export type PdfLayoutMode = 'whiteboard' | 'fit-to-page' | 'tile-pages';

/** Standard paper dimensions in millimeters (portrait orientation). */
export const PDF_PAPER_DIMENSIONS_MM: Record<
  Exclude<PdfPaperSize, 'custom'>,
  { width: number; height: number }
> = {
  A4: { width: 210, height: 297 },
  A3: { width: 297, height: 420 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
};

// ---------------------------------------------------------------------------
// Export Options
// ---------------------------------------------------------------------------

export interface PdfExportOptions {
  format: 'pdf';
  scope: ExportScope;
  /** Used when scope === 'selected-region' without customBounds. */
  selectedObjectIds?: string[];
  /** Explicit world-space crop rectangle when scope === 'selected-region' or 'viewport'. */
  customBounds?: Bounds;
  layoutMode: PdfLayoutMode;
  paperSize: PdfPaperSize;
  /** Custom page width in millimeters (used when paperSize === 'custom'). */
  customWidthMm?: number;
  /** Custom page height in millimeters (used when paperSize === 'custom'). */
  customHeightMm?: number;
  orientation: PdfOrientation;
  includeBackground: boolean;
  /** Page margin in millimeters on all sides (defaults to 0 for full-bleed export). */
  marginMm: number;
  /** Overlap between adjacent tiled pages in millimeters when layoutMode === 'tile-pages'. */
  tileOverlapMm?: number;
  /** World-to-print scale multiplier for tiled pages (1.0 = 96 CSS px per inch / 3.7795 px/mm). */
  tileScale?: number;
  showPageNumbers?: boolean;
  showCropMarks?: boolean;
  title?: string;
}

export interface PdfPreviewInfo {
  pageCount: number;
  pageWidthMm: number;
  pageHeightMm: number;
  resolvedOrientation: 'portrait' | 'landscape';
  columns: number;
  rows: number;
  contentBounds: Bounds;
  /** World-space bounds mapped onto each generated PDF page (row-major order). */
  pageRects: Bounds[];
}

export interface PngExportOptions {
  format: 'png';
  scope: ExportScope;
  selectedObjectIds?: string[];
  customBounds?: Bounds;
  /** Pixel density multiplier (e.g. 1, 2, 3, 4). */
  scale: number;
  /** Target DPI metadata (e.g. 96, 150, 300). */
  dpi?: number;
  transparentBackground: boolean;
  includeBackground: boolean;
  /** Extra world-space padding around content bounds in logical pixels. */
  paddingPx: number;
}

export interface SvgExportOptions {
  format: 'svg';
  scope: ExportScope;
  selectedObjectIds?: string[];
  customBounds?: Bounds;
  includeBackground: boolean;
  /** When true, embeds local image assets as base64 data URIs inside the SVG. */
  embedImages: boolean;
  paddingPx: number;
  prettyPrint?: boolean;
}

export type SingleBoardExportOptions =
  | PdfExportOptions
  | PngExportOptions
  | SvgExportOptions;

export interface BatchExportOptions {
  target: 'boards' | 'section' | 'notebook';
  boardIds?: string[];
  sectionId?: string;
  notebookId?: string;
  format: ExportFormat;
  outputDirectory: string;
  /** For PDF batch exports: merge all exported boards into one multi-page PDF file. */
  mergeIntoSinglePdf?: boolean;
  mergedFileName?: string;
  pdfOptions?: Omit<PdfExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'>;
  pngOptions?: Omit<PngExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'>;
  svgOptions?: Omit<SvgExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'>;
}

export interface ExportResult {
  success: boolean;
  outputPath?: string;
  outputPaths?: string[];
  byteSize?: number;
  pageCount?: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// Import Options & Results
// ---------------------------------------------------------------------------

export interface ImportedAssetInfo {
  assetId: string;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  /** Relative path inside the active Tessera storage directory (`Assets/...`). */
  relativePath: string;
}

export interface ImportImageOptions {
  filePath?: string;
  data?: Uint8Array;
  mimeType?: string;
  fileName?: string;
  targetPosition?: Point;
  kind?: ImageObjectKind;
}

export interface ImportPdfOptions {
  filePath?: string;
  data?: Uint8Array;
  fileName?: string;
  /** Either `'all'` or an explicit 1-based list of page numbers to import. */
  pageRange?: 'all' | number[];
  /** Rasterization scale for crisp PDF page rendering (default 2.0). */
  renderScale?: number;
  layout: 'vertical' | 'horizontal' | 'grid';
  /** Gap between placed PDF pages in world pixels (default 36). */
  gapPx?: number;
  targetPosition?: Point;
}

export interface ImportedPdfPage {
  pageNumber: number;
  asset: ImportedAssetInfo;
  worldX: number;
  worldY: number;
  worldWidth: number;
  worldHeight: number;
}

export interface ImportPdfResult {
  sourcePdfAssetId: string;
  fileName: string;
  totalPageCount: number;
  importedPages: ImportedPdfPage[];
}
