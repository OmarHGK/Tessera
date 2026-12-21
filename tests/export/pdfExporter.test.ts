import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { PDFArray, PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { createInkObjectFromPoints } from '../../src/engine/strokes/outlineBuilder';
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
import { buildInkOutlineLocalDetailed } from '../../src/export/geometry';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import type {
  DiagramNodeObject,
  ImageObject,
  PdfExportOptions,
  ShapeObject,
  TextObject,
} from '../../src/types';
import { DEFAULT_PEN_SETTINGS } from '../../src/types/tools';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';
import { TINY_PNG_BYTES, createRichTestDocument } from './fixtures';

/** Pure-Node PNG encoder generating a crisp two-tone red/blue PNG without native canvas deps. */
function buildSplitRedBluePng(width: number, height: number): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type

  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const rowOff = y * (1 + width * 3);
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 3;
      if (x < width / 2) {
        raw[px] = 0xef;
        raw[px + 1] = 0x44;
        raw[px + 2] = 0x44;
      } else {
        raw[px] = 0x25;
        raw[px + 1] = 0x63;
        raw[px + 2] = 0xeb;
      }
    }
  }
  const idat = new Uint8Array(zlib.deflateSync(raw));
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', new Uint8Array(0)),
  ];
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    png.set(c, offset);
    offset += c.length;
  }
  return png;
}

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

  it('exports Microsoft Whiteboard-style zero-margin full-bleed PDF with all 7 pens, sticky notes, text ligatures, shapes, connectors, images & background verified via pdf-lib and pdfjs-dist', async () => {
    const now = '2026-01-15T12:00:00.000Z';
    const doc = createEmptyBoardDocument({
      title: 'Whiteboard Full-Bleed Verification',
      presetId: 'engineering',
      now,
    });
    // Distinct warm cream-green background (#F3F6EE = RGB 243, 246, 238) so edge pixels prove zero white margin
    doc.background.backgroundColor = '#F3F6EE';

    // Generate a 120x80 asymmetric PNG image (red left half, blue right half) in pure JS
    const customPngBytes = buildSplitRedBluePng(120, 80);

    const imageObj: ImageObject = {
      id: 'img-board',
      type: 'image',
      x: 40,
      y: 40,
      width: 180,
      height: 120,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      assetId: 'asset-custom-png',
      naturalWidth: 120,
      naturalHeight: 80,
      kind: 'pdf-page',
      caption: 'Imported Slide',
      borderColor: '#94A3B8',
      borderWidth: 1,
      borderRadius: 4,
    };

    const stickyNote: DiagramNodeObject = {
      id: 'sticky-note',
      type: 'node',
      x: 260,
      y: 40,
      width: 190,
      height: 120,
      rotation: 0,
      zIndex: 1,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      nodeKind: 'note',
      title: 'Sprint Notes',
      body: 'Zero margins edge to edge.',
      headerColor: '#D97706',
      fill: '#FEF3C7',
      stroke: '#F59E0B',
      strokeWidth: 1.5,
      ports: [],
    };

    const shapeBox: ShapeObject = {
      id: 'shape-box',
      type: 'shape',
      x: 490,
      y: 40,
      width: 150,
      height: 100,
      rotation: 0,
      zIndex: 2,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      shapeKind: 'rounded-rectangle',
      fill: '#DBEAFE',
      stroke: '#2563EB',
      strokeWidth: 2,
      strokeStyle: 'solid',
      cornerRadius: 10,
      label: { text: 'API Gateway', fontSize: 13, color: '#1E3A8A' },
    };

    const monoText: TextObject = {
      id: 'mono-text',
      type: 'text',
      x: 40,
      y: 320,
      width: 340,
      height: 70,
      rotation: 0,
      zIndex: 3,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      // Explicitly includes JetBrains Mono ligature sequences & Unicode arrows
      content: 'Pipeline: a -> b => c != d <= e === f\nUnicode arrow → works cleanly.',
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: 13,
      fontWeight: 500,
      align: 'left',
      color: '#0F172A',
      backgroundColor: '#FFFFFF',
      borderColor: '#CBD5E1',
      borderRadius: 6,
      padding: 8,
      autoHeight: false,
    };

    // Multi-stroke handwriting across all 7 pen models including a horizontal highlighter
    const makeWave = (baseX: number, baseY: number, tool: keyof typeof DEFAULT_PEN_SETTINGS, color: string, z: number) => {
      const pts = Array.from({ length: 24 }, (_, i) => {
        const t = i / 23;
        return {
          x: baseX + t * 180,
          y: baseY + (tool === 'highlighter' ? 0 : Math.sin(t * Math.PI * 3) * 18),
          pressure: 0.35 + 0.5 * Math.sin(t * Math.PI),
          tiltX: tool === 'pencil' ? 35 : 10,
          tiltY: 5,
          timestamp: i * 12,
        };
      });
      return createInkObjectFromPoints(pts, { ...DEFAULT_PEN_SETTINGS[tool], color }, z);
    };

    const highlighterStroke = makeWave(40, 230, 'highlighter', '#FACC15', 4);
    const ballpointStroke = makeWave(40, 230, 'ballpoint', '#0F172A', 5);
    const fountainStroke = makeWave(250, 230, 'fountain', '#1D4ED8', 6);
    const brushStroke = makeWave(460, 230, 'brush', '#9333EA', 7);
    const markerStroke = makeWave(410, 340, 'marker', '#16A34A', 8);
    const pencilStroke = makeWave(410, 375, 'pencil', '#334155', 9);
    const mechStroke = makeWave(40, 275, 'mechanical-pencil', '#475569', 10);

    // Regression guard: horizontal highlighter outline MUST have non-zero vertical thickness
    const hlOutline = buildInkOutlineLocalDetailed(highlighterStroke);
    expect(hlOutline.polygon.length).toBeGreaterThan(10);
    expect(hlOutline.localBounds.height).toBeGreaterThan(8);

    const allObjs = [
      imageObj,
      stickyNote,
      shapeBox,
      monoText,
      highlighterStroke,
      ballpointStroke,
      fountainStroke,
      brushStroke,
      markerStroke,
      pencilStroke,
      mechStroke,
    ];
    for (const o of allObjs) {
      doc.objects[o.id] = o;
      doc.objectOrder.push(o.id);
    }

    const opts: PdfExportOptions = {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'whiteboard',
      paperSize: 'A4',
      orientation: 'auto',
      includeBackground: true,
      marginMm: 0,
      showPageNumbers: false,
      showCropMarks: false,
    };

    const previewInfo = computePdfPreviewInfo(doc, opts);
    const pdfBytes = await exportBoardToPdf(
      doc,
      opts,
      undefined,
      async (id) =>
        id === 'asset-custom-png'
          ? { data: customPngBytes, mimeType: 'image/png', fileName: 'slide.png' }
          : null,
    );

    // 1. Inspect PDF structure with pdf-lib: exact MediaBox/CropBox & zero margins
    const parsed = await PDFDocument.load(pdfBytes);
    expect(parsed.getPageCount()).toBe(1);
    const page = parsed.getPage(0);
    const mediaBox = page.getMediaBox();
    const cropBox = page.getCropBox();
    const expectedW = previewInfo.pageWidthMm * MM_TO_PT;
    const expectedH = previewInfo.pageHeightMm * MM_TO_PT;

    expect(mediaBox.x).toBe(0);
    expect(mediaBox.y).toBe(0);
    expect(mediaBox.width).toBeCloseTo(expectedW, 1);
    expect(mediaBox.height).toBeCloseTo(expectedH, 1);
    expect(cropBox).toEqual(mediaBox);

    // Verify full-bleed clip rect starts at (0, 0) in content stream (no white margin inset)
    const contents = page.node.Contents();
    const arr = parsed.context.lookup(contents);
    let streamText = '';
    if (arr instanceof PDFArray) {
      for (let i = 0; i < arr.size(); i++) {
        const s = parsed.context.lookup(arr.get(i)) as { contents?: Uint8Array };
        if (s?.contents) {
          try {
            streamText += zlib.inflateSync(Buffer.from(s.contents)).toString('latin1');
          } catch {
            streamText += Buffer.from(s.contents).toString('latin1');
          }
        }
      }
    }
    expect(streamText).toContain('0 0 ');
    expect(streamText).not.toContain('NaN');

    // 2. Verify exported PDF via pdfjs-dist (real text extraction + optional @napi-rs/canvas pixel check)
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
      path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'),
    ).href;
    const loadingTask = pdfjs.getDocument({ data: pdfBytes.slice() });
    const pdfDoc = await loadingTask.promise;
    try {
      expect(pdfDoc.numPages).toBe(1);
      const pdfPage = await pdfDoc.getPage(1);

      // Verify real selectable PDF text extracted cleanly without page number footer or missing glyphs
      const textContent = await pdfPage.getTextContent();
      const extractedText = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ');
      expect(extractedText).toContain('Sprint Notes');
      expect(extractedText).toContain('Zero margins edge to edge.');
      expect(extractedText).toContain('API Gateway');
      expect(extractedText).toContain('a -> b => c != d <= e === f');
      expect(extractedText).toContain('Unicode arrow -> works cleanly.');
      expect(extractedText).not.toContain('1 / 1');

      // Pixel-level full-bleed & color verification when optional @napi-rs/canvas is available
      type NapiCanvasModule = {
        createCanvas: (w: number, h: number) => {
          width: number;
          height: number;
          getContext: (type: '2d') => CanvasRenderingContext2D;
        };
      };
      let napiCanvas: NapiCanvasModule | null = null;
      try {
        const modName = ['@napi-rs', 'canvas'].join('/');
        napiCanvas = (await import(/* @vite-ignore */ modName)) as unknown as NapiCanvasModule;
      } catch {
        napiCanvas = null;
      }

      if (napiCanvas) {
        const viewport = pdfPage.getViewport({ scale: 1.5 });
        const canvas = napiCanvas.createCanvas(
          Math.ceil(viewport.width),
          Math.ceil(viewport.height),
        );
        const ctx = canvas.getContext('2d');
        // Pre-fill bright magenta underneath so ANY unpainted white/transparent margin edge would stand out
        ctx.fillStyle = '#FF00FF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await pdfPage.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: ctx,
          viewport,
        }).promise;

        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const samplePixel = (px: number, py: number) => {
          const idx = (py * canvas.width + px) * 4;
          return [imgData[idx], imgData[idx + 1], imgData[idx + 2]];
        };

        // Corner pixels MUST match board background #F3F6EE (243, 246, 238) — NOT white (255,255,255) or magenta
        for (const [cx, cy] of [
          [2, 2],
          [canvas.width - 3, 2],
          [2, canvas.height - 3],
          [canvas.width - 3, canvas.height - 3],
        ]) {
          const [r, g, b] = samplePixel(cx, cy);
          expect(Math.abs(r - 243)).toBeLessThanOrEqual(8);
          expect(Math.abs(g - 246)).toBeLessThanOrEqual(8);
          expect(Math.abs(b - 238)).toBeLessThanOrEqual(8);
        }

        // Verify drawn objects produced distinct non-background colors (red/blue image, yellow sticky/highlighter, dark ink)
        let redPixels = 0;
        let bluePixels = 0;
        let yellowPixels = 0;
        let darkInkPixels = 0;
        for (let i = 0; i < imgData.length; i += 4) {
          const r = imgData[i];
          const g = imgData[i + 1];
          const b = imgData[i + 2];
          if (r > 210 && g < 100 && b < 100) redPixels++;
          if (b > 200 && r < 80 && g < 130) bluePixels++;
          if (r > 220 && g > 180 && b < 150) yellowPixels++;
          if (r < 45 && g < 55 && b < 70) darkInkPixels++;
        }
        expect(redPixels).toBeGreaterThan(200);
        expect(bluePixels).toBeGreaterThan(200);
        expect(yellowPixels).toBeGreaterThan(500);
        expect(darkInkPixels).toBeGreaterThan(200);
      }
    } finally {
      await pdfDoc.cleanup();
      await loadingTask.destroy();
    }

    // 3. Verify renderPdfPreview in zero-margin Whiteboard mode renders images and omits dashed overlay/badge
    const previewDraws: string[] = [];
    const previewDashCalls: number[][] = [];
    const previewMockCtx = {
      save: () => {},
      restore: () => {},
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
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
        if (d.length > 0) previewDashCalls.push(d);
      },
      measureText: (t: string) => ({ width: t.length * 7 }),
      fillText: () => {},
      drawImage: () => previewDraws.push('drawImage'),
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
    const previewCanvas = {
      width: 360,
      height: 380,
      style: { width: '360px' },
      getContext: () => previewMockCtx,
    } as unknown as HTMLCanvasElement;

    const fakeImageCache = new Map<string, CanvasImageSource>([
      ['asset-custom-png', { width: 120, height: 80 } as unknown as CanvasImageSource],
    ]);
    const wbPreview = renderPdfPreview(
      previewCanvas,
      doc,
      opts,
      undefined,
      fakeImageCache,
    );
    expect(wbPreview.pageCount).toBe(1);
    expect(previewDraws).toContain('drawImage');
    expect(previewDashCalls).toHaveLength(0);
  });
});
