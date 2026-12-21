/**
 * Multi-Board, Section & Notebook Batch Exporter
 *
 * Exports one or many boards as individual PDF / PNG / SVG / `.tessera` files
 * or merges multiple PDFs into one crisp multi-page PDF document, with live
 * progress callbacks and explicit error aggregation (never silently fails).
 */

import type { BoardDocument } from '../types/document';
import type {
  ExportFormat,
  ExportResult,
  PdfExportOptions,
  PngExportOptions,
  SvgExportOptions,
} from '../types/export';
import type { TesseraAPI } from '../types/ipc';
import { getTesseraAPI } from '../services/tesseraClient';
import { exportNativeBoard } from './importer';
import { exportBoardsToMergedPdf, exportBoardToPdf } from './pdfExporter';
import { computePdfPreviewInfo } from './pagination';
import { exportBoardToPng } from './pngExporter';
import { exportBoardToSvg } from './svgExporter';
import {
  createApiAssetResolver,
  type AssetResolver,
  type BatchExportProgress,
  type BatchFileWriter,
  type ExtendedBatchExportOptions,
} from './types';

const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

/**
 * Converts a board/notebook/section title into a clean, Windows-safe file slug.
 */
export function sanitizeExportFileName(
  name: string,
  fallback = 'tessera-board',
): string {
  const cleaned = (name || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f<>:"/\\|?*]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/\.+$/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 96);

  const candidate = cleaned || fallback;
  if (WINDOWS_RESERVED_NAMES.has(candidate.toLowerCase())) {
    return `${candidate}-export`;
  }
  return candidate;
}

function joinExportPath(directory: string, fileName: string): string {
  const dir = directory.trim();
  if (!dir) return fileName;
  const useBackslash = dir.includes('\\') && !dir.includes('/');
  const sep = useBackslash ? '\\' : '/';
  const trimmedDir = dir.replace(/[\\/]+$/, '');
  return `${trimmedDir}${sep}${fileName}`;
}

function extensionForFormat(format: ExportFormat): string {
  return format === 'tessera' ? 'tessera' : format;
}

function defaultPdfOptions(
  partial?: Omit<PdfExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'>,
): Omit<PdfExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'> {
  return {
    format: 'pdf',
    layoutMode: 'whiteboard',
    paperSize: 'A4',
    orientation: 'auto',
    includeBackground: true,
    marginMm: 0,
    showPageNumbers: false,
    showCropMarks: false,
    ...partial,
  };
}

function defaultPngOptions(
  partial?: Omit<PngExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'>,
): Omit<PngExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'> {
  return {
    format: 'png',
    scale: 2,
    dpi: 192,
    transparentBackground: false,
    includeBackground: true,
    paddingPx: 24,
    ...partial,
  };
}

function defaultSvgOptions(
  partial?: Omit<SvgExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'>,
): Omit<SvgExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'> {
  return {
    format: 'svg',
    includeBackground: true,
    embedImages: true,
    paddingPx: 24,
    prettyPrint: true,
    ...partial,
  };
}

/**
 * Default file writer delegating to `TesseraAPI.dialogs.writeExportFile`.
 */
export function createDefaultBatchWriter(api?: TesseraAPI): BatchFileWriter {
  const client = api ?? getTesseraAPI();
  return (filePath, data) => client.dialogs.writeExportFile(filePath, data);
}

/**
 * Exports a list of BoardDocuments according to `options`:
 * - Merges all boards into a single multi-page PDF when `format === 'pdf'` and
 *   (`mergeIntoSinglePdf` or `combinePdfPages`) is enabled.
 * - Otherwise writes one cleanly named file per board into `options.outputDirectory`.
 * - Aggregates and reports all errors explicitly without silent failures.
 */
export async function exportBatch(
  docs: BoardDocument[],
  options: ExtendedBatchExportOptions,
  writer?: BatchFileWriter,
  onProgress?: (progress: BatchExportProgress) => void,
  assetResolver?: AssetResolver,
): Promise<ExportResult> {
  if (!docs || docs.length === 0) {
    return {
      success: false,
      error: 'No boards were provided for batch export.',
    };
  }

  const effectiveWriter = writer ?? createDefaultBatchWriter();
  const combinePdf =
    options.format === 'pdf' &&
    Boolean(options.mergeIntoSinglePdf ?? options.combinePdfPages);

  onProgress?.({
    completed: 0,
    total: docs.length,
    phase: 'preparing',
  });

  // Combined multi-board PDF mode
  if (combinePdf) {
    try {
      onProgress?.({
        completed: 0,
        total: docs.length,
        currentBoardId: docs[0].id,
        currentBoardTitle: docs[0].title,
        phase: 'merging',
      });

      const pdfOpts = defaultPdfOptions(options.pdfOptions);
      const { bytes, pageCount } = await exportBoardsToMergedPdf(
        docs,
        pdfOpts,
        assetResolver,
      );

      const rawBase =
        options.mergedFileName?.replace(/\.pdf$/i, '') ||
        (docs.length === 1 ? docs[0].title : 'tessera-boards-export');
      const fileName = `${sanitizeExportFileName(rawBase, 'tessera-export')}.pdf`;
      const outputPath = joinExportPath(options.outputDirectory, fileName);

      onProgress?.({
        completed: docs.length,
        total: docs.length,
        phase: 'writing',
      });

      const writeRes = await effectiveWriter(outputPath, bytes);
      if (!writeRes.success) {
        return {
          success: false,
          error:
            writeRes.error ??
            `Failed to write merged PDF to "${outputPath}".`,
        };
      }

      onProgress?.({
        completed: docs.length,
        total: docs.length,
        phase: 'done',
      });

      return {
        success: true,
        outputPath,
        outputPaths: [outputPath],
        byteSize: writeRes.byteSize || bytes.byteLength,
        pageCount,
      };
    } catch (err) {
      return {
        success: false,
        error: `Merged PDF batch export failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // Individual file per board mode
  const usedSlugs = new Map<string, number>();
  const outputPaths: string[] = [];
  const errors: string[] = [];
  let totalBytes = 0;
  let totalPages = 0;
  const ext = extensionForFormat(options.format);

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    onProgress?.({
      completed: i,
      total: docs.length,
      currentBoardId: doc.id,
      currentBoardTitle: doc.title,
      phase: 'exporting',
    });

    const baseSlug = sanitizeExportFileName(doc.title, `board-${i + 1}`);
    const count = usedSlugs.get(baseSlug.toLowerCase()) ?? 0;
    usedSlugs.set(baseSlug.toLowerCase(), count + 1);
    const uniqueSlug = count === 0 ? baseSlug : `${baseSlug}-${count + 1}`;
    const filePath = joinExportPath(
      options.outputDirectory,
      `${uniqueSlug}.${ext}`,
    );

    try {
      let payload: Uint8Array | string;

      switch (options.format) {
        case 'pdf': {
          const pdfOpts: PdfExportOptions = {
            ...defaultPdfOptions(options.pdfOptions),
            scope: 'entire-board',
          };
          const info = computePdfPreviewInfo(doc, pdfOpts);
          payload = await exportBoardToPdf(doc, pdfOpts, undefined, assetResolver);
          totalPages += info.pageCount;
          break;
        }
        case 'png': {
          const pngOpts: PngExportOptions = {
            ...defaultPngOptions(options.pngOptions),
            scope: 'entire-board',
          };
          payload = await exportBoardToPng(doc, pngOpts, undefined, assetResolver);
          break;
        }
        case 'svg': {
          const svgOpts: SvgExportOptions = {
            ...defaultSvgOptions(options.svgOptions),
            scope: 'entire-board',
          };
          payload = await exportBoardToSvg(doc, svgOpts, undefined, assetResolver);
          break;
        }
        case 'tessera': {
          payload = exportNativeBoard(doc, true);
          break;
        }
      }

      onProgress?.({
        completed: i,
        total: docs.length,
        currentBoardId: doc.id,
        currentBoardTitle: doc.title,
        phase: 'writing',
      });

      const writeRes = await effectiveWriter(filePath, payload);
      if (!writeRes.success) {
        errors.push(
          `Failed to write "${doc.title}" (${filePath}): ${writeRes.error ?? 'Unknown write error'}`,
        );
      } else {
        outputPaths.push(filePath);
        totalBytes +=
          writeRes.byteSize ||
          (typeof payload === 'string'
            ? new TextEncoder().encode(payload).byteLength
            : payload.byteLength);
      }
    } catch (err) {
      errors.push(
        `Failed to export "${doc.title}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  onProgress?.({
    completed: docs.length,
    total: docs.length,
    phase: 'done',
  });

  return {
    success: errors.length === 0,
    outputPath: outputPaths[0],
    outputPaths,
    byteSize: totalBytes,
    pageCount: totalPages > 0 ? totalPages : undefined,
    error: errors.length > 0 ? errors.join('\n') : undefined,
  };
}

/**
 * High-level library batch export helper: resolves all boards for a list of
 * board IDs, a section, or an entire notebook via `api.library.getTree()`,
 * loads each board, and runs `exportBatch`.
 */
export async function exportBatchFromLibrary(
  options: ExtendedBatchExportOptions,
  api?: TesseraAPI,
  onProgress?: (progress: BatchExportProgress) => void,
): Promise<ExportResult> {
  const client = api ?? getTesseraAPI();
  const tree = await client.library.getTree();
  const targetBoardIds: string[] = [];
  let defaultMergedName = options.mergedFileName;

  if (options.target === 'boards') {
    targetBoardIds.push(...(options.boardIds ?? []));
  } else if (options.target === 'section' && options.sectionId) {
    for (const nbNode of tree.notebooks) {
      const secNode = nbNode.sections.find(
        (s) => s.section.id === options.sectionId,
      );
      if (secNode) {
        if (!defaultMergedName) defaultMergedName = secNode.section.name;
        for (const b of secNode.boards) targetBoardIds.push(b.id);
        break;
      }
    }
  } else if (options.target === 'notebook' && options.notebookId) {
    const nbNode = tree.notebooks.find(
      (n) => n.notebook.id === options.notebookId,
    );
    if (nbNode) {
      if (!defaultMergedName) defaultMergedName = nbNode.notebook.name;
      for (const b of nbNode.directBoards) targetBoardIds.push(b.id);
      for (const secNode of nbNode.sections) {
        for (const b of secNode.boards) targetBoardIds.push(b.id);
      }
    }
  }

  const uniqueIds = Array.from(new Set(targetBoardIds));
  if (uniqueIds.length === 0) {
    return {
      success: false,
      error: 'No boards found matching the selected batch export target.',
    };
  }

  const docs: BoardDocument[] = [];
  const loadErrors: string[] = [];

  for (const boardId of uniqueIds) {
    try {
      const loaded = await client.board.load(boardId);
      docs.push(loaded.document);
    } catch (err) {
      loadErrors.push(
        `Failed to load board "${boardId}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (docs.length === 0) {
    return {
      success: false,
      error: loadErrors.join('\n') || 'Unable to load any selected boards.',
    };
  }

  const result = await exportBatch(
    docs,
    { ...options, mergedFileName: defaultMergedName },
    createDefaultBatchWriter(client),
    onProgress,
    createApiAssetResolver(client),
  );

  if (loadErrors.length > 0) {
    return {
      ...result,
      success: false,
      error: [...loadErrors, ...(result.error ? [result.error] : [])].join('\n'),
    };
  }

  return result;
}
