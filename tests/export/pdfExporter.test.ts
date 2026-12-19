import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  MM_TO_PT,
  computePdfPreviewInfo,
  exportBatch,
  exportBatchFromLibrary,
  exportBoardToPdf,
  exportBoardsToMergedPdf,
  renderPdfPreview,
  sanitizeExportFileName,
  type AssetResolver,
  type BatchExportProgress,
  type BatchFileWriter,
} from '../../src/export';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import type { PdfExportOptions, ShapeObject } from '../../src/types';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';
import { TINY_PNG_BYTES, createRichTestDocument } from './fixtures';

const mockAssetResolver: AssetResolver = async (assetId) => {
  if (assetId === 'asset-sample-png') {
    return {
      data: TINY_PNG_BYTES,
      mimeType: 'image/png',
      fileName: 'snapshot.png',
    };
  }
  return null;
};

describe('True Vector PDF Exporter & Batch Exporter', () => {
  it('generates a valid PDF with exact A4, A3, Letter, and custom mm page dimensions in points', async () => {
    const doc = createRichTestDocument('Vector PDF Spec', 'engineering');

    const cases: Array<{
      paperSize: PdfExportOptions['paperSize'];
      orientation: PdfExportOptions['orientation'];
      customWidthMm?: number;
      customHeightMm?: number;
      expectedWidthMm: number;
      expectedHeightMm: number;
    }> = [
      {
        paperSize: 'A4',
        orientation: 'portrait',
        expectedWidthMm: 210,
        expectedHeightMm: 297,
      },
      {
        paperSize: 'A3',
        orientation: 'landscape',
        expectedWidthMm: 420,
        expectedHeightMm: 297,
      },
      {
        paperSize: 'Letter',
        orientation: 'portrait',
        expectedWidthMm: 215.9,
        expectedHeightMm: 279.4,
      },
      {
        paperSize: 'custom',
        orientation: 'landscape',
        customWidthMm: 250,
        customHeightMm: 180,
        expectedWidthMm: 250,
        expectedHeightMm: 180,
      },
    ];

    for (const c of cases) {
      const pdfBytes = await exportBoardToPdf(
        doc,
        {
          format: 'pdf',
          scope: 'entire-board',
          layoutMode: 'fit-to-page',
          paperSize: c.paperSize,
          orientation: c.orientation,
          customWidthMm: c.customWidthMm,
          customHeightMm: c.customHeightMm,
          includeBackground: true,
          marginMm: 10,
          showPageNumbers: true,
          showCropMarks: true,
        },
        undefined,
        mockAssetResolver,
      );

      // Valid %PDF- binary header
      const header = new TextDecoder('ascii').decode(pdfBytes.subarray(0, 5));
      expect(header).toBe('%PDF-');
      expect(pdfBytes.byteLength).toBeGreaterThan(1500);

      // Parse back with pdf-lib and verify exact physical dimensions in points
      const parsed = await PDFDocument.load(pdfBytes);
      expect(parsed.getPageCount()).toBe(1);
      const { width, height } = parsed.getPage(0).getSize();
      expect(width).toBeCloseTo(c.expectedWidthMm * MM_TO_PT, 1);
      expect(height).toBeCloseTo(c.expectedHeightMm * MM_TO_PT, 1);
    }
  });

  it('generates multi-page tiled PDF matching computePdfPreviewInfo page count', async () => {
    const doc = createEmptyBoardDocument({ title: 'Large Tiled Board' });
    const now = '2026-01-15T12:00:00.000Z';
    const bigRect: ShapeObject = {
      id: 'big-rect',
      type: 'shape',
      x: 0,
      y: 0,
      width: 1900,
      height: 1400,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      shapeKind: 'rounded-rectangle',
      fill: '#EFF6FF',
      stroke: '#2563EB',
      strokeWidth: 3,
      strokeStyle: 'solid',
      cornerRadius: 16,
      label: { text: 'Multi-Page Schematic', fontSize: 24, color: '#1E3A8A' },
    };
    doc.objects[bigRect.id] = bigRect;
    doc.objectOrder.push(bigRect.id);

    const opts: PdfExportOptions = {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'tile-pages',
      paperSize: 'A4',
      orientation: 'portrait',
      includeBackground: true,
      marginMm: 12,
      tileScale: 1.0,
      showPageNumbers: true,
    };

    const preview = computePdfPreviewInfo(doc, opts);
    expect(preview.pageCount).toBeGreaterThan(1);

    const bytes = await exportBoardToPdf(doc, opts);
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBe(preview.pageCount);
  });

  it('merges multiple boards into a single multi-page PDF via exportBoardsToMergedPdf and exportBatch', async () => {
    const board1 = createRichTestDocument('Board Alpha', 'engineering');
    const board2 = createRichTestDocument('Board Beta', 'blueprint');
    const board3 = createEmptyBoardDocument({ title: 'Board Gamma' });

    const merged = await exportBoardsToMergedPdf(
      [board1, board2, board3],
      {
        format: 'pdf',
        layoutMode: 'fit-to-page',
        paperSize: 'A4',
        orientation: 'auto',
        includeBackground: true,
        marginMm: 10,
        showPageNumbers: true,
      },
      mockAssetResolver,
    );

    expect(merged.pageCount).toBe(3);
    const parsed = await PDFDocument.load(merged.bytes);
    expect(parsed.getPageCount()).toBe(3);

    // Test via exportBatch with combinePdfPages alias
    const written = new Map<string, Uint8Array | string>();
    const progressEvents: BatchExportProgress[] = [];
    const writer: BatchFileWriter = async (filePath, data) => {
      written.set(filePath, data);
      return {
        success: true,
        byteSize: typeof data === 'string' ? data.length : data.byteLength,
      };
    };

    const result = await exportBatch(
      [board1, board2],
      {
        target: 'boards',
        format: 'pdf',
        outputDirectory: 'C:\\Exports\\Tessera',
        combinePdfPages: true,
        mergedFileName: 'Q1 Architecture Pack',
      },
      writer,
      (p) => progressEvents.push(p),
      mockAssetResolver,
    );

    expect(result.success).toBe(true);
    expect(result.pageCount).toBe(2);
    expect(result.outputPath).toBe('C:\\Exports\\Tessera\\Q1-Architecture-Pack.pdf');
    expect(written.size).toBe(1);
    expect(progressEvents[progressEvents.length - 1].phase).toBe('done');

    const savedBytes = written.get(result.outputPath!) as Uint8Array;
    const loadedMerged = await PDFDocument.load(savedBytes);
    expect(loadedMerged.getPageCount()).toBe(2);
  });

  it('exports separate deduplicated files per board and aggregates write errors explicitly', async () => {
    const d1 = createRichTestDocument('Notes: Lab/1?');
    const d2 = createRichTestDocument('Notes: Lab/1?');
    const written = new Map<string, Uint8Array | string>();

    const writer: BatchFileWriter = async (filePath, data) => {
      written.set(filePath, data);
      return {
        success: true,
        byteSize: typeof data === 'string' ? data.length : data.byteLength,
      };
    };

    const svgResult = await exportBatch(
      [d1, d2],
      {
        target: 'boards',
        format: 'svg',
        outputDirectory: '/exports',
      },
      writer,
      undefined,
      mockAssetResolver,
    );

    expect(svgResult.success).toBe(true);
    expect(svgResult.outputPaths).toEqual([
      '/exports/Notes-Lab-1.svg',
      '/exports/Notes-Lab-1-2.svg',
    ]);

    // Windows reserved names & illegal chars
    expect(sanitizeExportFileName('CON')).toBe('CON-export');
    expect(sanitizeExportFileName('a/b:c*d?"e<f>g|h')).toBe('a-b-c-d-e-f-g-h');

    // Explicit error aggregation when one file write fails
    let callCount = 0;
    const flakyWriter: BatchFileWriter = async (_path, data) => {
      callCount++;
      if (callCount === 2) {
        return { success: false, byteSize: 0, error: 'Disk full' };
      }
      return {
        success: true,
        byteSize: typeof data === 'string' ? data.length : data.byteLength,
      };
    };

    const partialResult = await exportBatch(
      [d1, d2],
      {
        target: 'boards',
        format: 'tessera',
        outputDirectory: '/exports',
      },
      flakyWriter,
    );
    expect(partialResult.success).toBe(false);
    expect(partialResult.outputPaths).toHaveLength(1);
    expect(partialResult.error).toContain('Disk full');
  });

  it('supports notebook and section batch exports via exportBatchFromLibrary', async () => {
    const api = createBrowserTesseraAPI({ persist: false });
    const nb = await api.library.createNotebook({ name: 'Physics' });
    const sec = await api.library.createSection({
      notebookId: nb.id,
      name: 'Mechanics',
    });
    await api.library.createBoard({
      notebookId: nb.id,
      sectionId: null,
      title: 'Overview',
    });
    await api.library.createBoard({
      notebookId: nb.id,
      sectionId: sec.id,
      title: 'Kinematics',
    });

    const sectionRes = await exportBatchFromLibrary(
      {
        target: 'section',
        sectionId: sec.id,
        format: 'pdf',
        outputDirectory: '/out',
        mergeIntoSinglePdf: true,
      },
      api,
    );
    expect(sectionRes.success).toBe(true);
    expect(sectionRes.pageCount).toBe(1);

    const notebookRes = await exportBatchFromLibrary(
      {
        target: 'notebook',
        notebookId: nb.id,
        format: 'pdf',
        outputDirectory: '/out',
        mergeIntoSinglePdf: true,
      },
      api,
    );
    expect(notebookRes.success).toBe(true);
    expect(notebookRes.pageCount).toBe(2);
  });

  it('embeds bundled Inter and JetBrains Mono .woff fonts into generated PDFs', async () => {
    const doc = createRichTestDocument('Font Embedding Verification');
    const bytes = await exportBoardToPdf(
      doc,
      {
        format: 'pdf',
        scope: 'entire-board',
        layoutMode: 'fit-to-page',
        paperSize: 'A4',
        orientation: 'landscape',
        includeBackground: true,
        marginMm: 10,
        showPageNumbers: true,
      },
      undefined,
      mockAssetResolver,
    );

    const parsed = await PDFDocument.load(bytes);
    const fontNames: string[] = [];
    for (const [, obj] of parsed.context.enumerateIndirectObjects()) {
      const str = obj.toString();
      if (str.includes('/BaseFont')) {
        fontNames.push(str);
      }
    }
    const combined = fontNames.join('\n');
    expect(combined).toMatch(/Inter/i);
    expect(combined).toMatch(/JetBrainsMono/i);
  });

  it('renders live pagination preview overlay with dashed tile dividers and page badges', () => {
    const doc = createRichTestDocument('Live Preview Test');
    const calls: string[] = [];
    const textDraws: string[] = [];

    const mockCtx = {
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      clearRect: () => calls.push('clearRect'),
      fillRect: () => calls.push('fillRect'),
      strokeRect: () => calls.push('strokeRect'),
      beginPath: () => calls.push('beginPath'),
      closePath: () => {},
      rect: () => {},
      clip: () => {},
      translate: () => {},
      scale: () => {},
      rotate: () => {},
      moveTo: () => {},
      lineTo: () => {},
      bezierCurveTo: () => {},
      quadraticCurveTo: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      setLineDash: (d: number[]) => {
        if (d.length > 0) calls.push(`dash:${d.join(',')}`);
      },
      measureText: (t: string) => ({ width: t.length * 7 }),
      fillText: (t: string) => textDraws.push(t),
      drawImage: () => {},
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetY: 0,
    };

    const mockCanvas = {
      width: 480,
      height: 320,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    const info = renderPdfPreview(mockCanvas, doc, {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'tile-pages',
      paperSize: 'A4',
      orientation: 'portrait',
      includeBackground: true,
      marginMm: 10,
      tileScale: 1.5,
    });

    expect(info.pageCount).toBeGreaterThanOrEqual(2);
    expect(calls.some((c) => c.startsWith('dash:'))).toBe(true);
    expect(textDraws).toContain('1');
    expect(textDraws).toContain('2');

    // Verify theme-aware backdrop in dark mode
    const fillRectStyles: string[] = [];
    const darkMockCtx = {
      ...mockCtx,
      fillRect: () => fillRectStyles.push(darkMockCtx.fillStyle),
    };
    const darkMockCanvas = {
      width: 320,
      height: 240,
      getContext: () => darkMockCtx,
    } as unknown as HTMLCanvasElement;

    const prevDoc = globalThis.document;
    (globalThis as unknown as { document: unknown }).document = {
      documentElement: { dataset: { theme: 'dark' } },
    };
    try {
      renderPdfPreview(darkMockCanvas, doc, {
        format: 'pdf',
        scope: 'entire-board',
        layoutMode: 'fit-to-page',
        paperSize: 'A4',
        orientation: 'portrait',
        includeBackground: true,
        marginMm: 10,
      });
      expect(fillRectStyles[0]).toBe('#141517');
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
    }
  });
});
