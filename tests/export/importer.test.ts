import { describe, expect, it } from 'vitest';
import {
  TesseraImportError,
  exportBoardsToMergedPdf,
  exportNativeBoard,
  getPdfPageCount,
  importImageToBoard,
  importPdfToBoard,
  injectPngDpiChunk,
  parseNativeBoard,
  validateNativeBoard,
} from '../../src/export';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import {
  TINY_GIF_BYTES,
  TINY_PNG_BYTES,
  createRichTestDocument,
} from './fixtures';

describe('Image, PDF, PNG DPI & Native .tessera Importer/Validator', () => {
  it('injects valid PNG pHYs DPI metadata chunk immediately after IHDR', () => {
    const with300Dpi = injectPngDpiChunk(TINY_PNG_BYTES, 300);
    expect(with300Dpi.byteLength).toBe(TINY_PNG_BYTES.byteLength + 21);
    // PNG magic signature intact
    expect(Array.from(with300Dpi.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    // Chunk at byte 33..54 is "pHYs" with unit=1 (meter)
    const type = String.fromCharCode(
      with300Dpi[37],
      with300Dpi[38],
      with300Dpi[39],
      with300Dpi[40],
    );
    expect(type).toBe('pHYs');
    const view = new DataView(with300Dpi.buffer, with300Dpi.byteOffset);
    const ppmX = view.getUint32(41, false);
    const ppmY = view.getUint32(45, false);
    expect(ppmX).toBe(Math.round((300 / 25.4) * 1000));
    expect(ppmY).toBe(ppmX);
    expect(with300Dpi[49]).toBe(1);
  });

  it('imports valid PNG, GIF, and SVG images via api.assets and centers ImageObject on target position', async () => {
    const api = createBrowserTesseraAPI({ persist: false });

    const pngObj = await importImageToBoard(
      TINY_PNG_BYTES,
      'image/png',
      'diagram.png',
      { x: 500, y: 300 },
      api,
      'screenshot',
    );
    expect(pngObj.type).toBe('image');
    expect(pngObj.kind).toBe('screenshot');
    expect(pngObj.naturalWidth).toBe(2);
    expect(pngObj.naturalHeight).toBe(2);
    expect(pngObj.assetId).toBeTruthy();
    // Centered around (500, 300)
    expect(pngObj.x + pngObj.width / 2).toBeCloseTo(500, 0);
    expect(pngObj.y + pngObj.height / 2).toBeCloseTo(300, 0);

    // Stored bytes retrievable from local asset store
    const stored = await api.assets.readAsBuffer(pngObj.assetId);
    expect(stored).not.toBeNull();
    expect(stored!.mimeType).toBe('image/png');
    expect(stored!.data.byteLength).toBe(TINY_PNG_BYTES.byteLength);

    // GIF import
    const gifObj = await importImageToBoard(
      TINY_GIF_BYTES,
      'image/gif',
      'pixel.gif',
      { x: 0, y: 0 },
      api,
    );
    expect(gifObj.naturalWidth).toBe(1);
    expect(gifObj.naturalHeight).toBe(1);

    // SVG import
    const svgBytes = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"></svg>',
    );
    const svgObj = await importImageToBoard(
      svgBytes,
      'image/svg+xml',
      'logo.svg',
      { x: 100, y: 100 },
      api,
    );
    expect(svgObj.naturalWidth).toBe(320);
    expect(svgObj.naturalHeight).toBe(180);
  });

  it('rejects empty, unsupported, and corrupt image/PDF files with clear TesseraImportError', async () => {
    const api = createBrowserTesseraAPI({ persist: false });

    await expect(
      importImageToBoard(new Uint8Array(0), 'image/png', 'empty.png', { x: 0, y: 0 }, api),
    ).rejects.toMatchObject({ name: 'TesseraImportError', code: 'EMPTY_FILE' });

    const textBytes = new TextEncoder().encode('hello world not an image');
    await expect(
      importImageToBoard(textBytes, 'application/octet-stream', 'malware.exe', { x: 0, y: 0 }, api),
    ).rejects.toMatchObject({ name: 'TesseraImportError', code: 'UNSUPPORTED_FORMAT' });

    await expect(
      importImageToBoard(textBytes, 'image/png', 'spoofed.png', { x: 0, y: 0 }, api),
    ).rejects.toMatchObject({ name: 'TesseraImportError', code: 'CORRUPT_FILE' });

    await expect(getPdfPageCount(new Uint8Array(0))).rejects.toMatchObject({
      name: 'TesseraImportError',
      code: 'EMPTY_FILE',
    });
    await expect(
      importPdfToBoard(
        textBytes,
        'fake.pdf',
        { layout: 'vertical', pageRange: 'all' },
        { x: 0, y: 0 },
        api,
      ),
    ).rejects.toMatchObject({ name: 'TesseraImportError', code: 'CORRUPT_FILE' });
  });

  it('round-trips valid .tessera Schema v1 files cleanly via exportNativeBoard and parseNativeBoard', () => {
    const doc = createRichTestDocument('Native Roundtrip Board', 'blueprint');
    const serialized = exportNativeBoard(doc, true);
    const parsedFromStr = parseNativeBoard(serialized);
    expect(parsedFromStr.schemaVersion).toBe(1);
    expect(parsedFromStr.id).toBe(doc.id);
    expect(parsedFromStr.title).toBe('Native Roundtrip Board');
    expect(Object.keys(parsedFromStr.objects)).toHaveLength(
      Object.keys(doc.objects).length,
    );

    const parsedFromBytes = parseNativeBoard(new TextEncoder().encode(serialized));
    expect(parsedFromBytes.background.type).toBe('blueprint');
    expect(parsedFromBytes.metadata.objectCount).toBe(Object.keys(doc.objects).length);
  });

  it('rejects malformed, corrupt, or schema-invalid .tessera files with explicit errors', () => {
    expect(() => parseNativeBoard('')).toThrowError(TesseraImportError);
    expect(() => parseNativeBoard('   ')).toThrow(/empty/i);
    expect(() => parseNativeBoard('{broken json')).toThrow(/invalid JSON/i);

    const wrongVersion = validateNativeBoard({ schemaVersion: 2, id: 'x' });
    expect(wrongVersion.valid).toBe(false);
    if (!wrongVersion.valid) {
      expect(wrongVersion.errors.some((e) => e.includes('schemaVersion'))).toBe(true);
    }

    const doc = createRichTestDocument();
    const corrupt = JSON.parse(exportNativeBoard(doc));
    corrupt.objects['bad-obj'] = {
      id: 'bad-obj',
      type: 'unknown-type',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
    };
    corrupt.camera.zoom = -5;

    let thrown: unknown;
    try {
      parseNativeBoard(JSON.stringify(corrupt));
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(TesseraImportError);
    const importErr = thrown as TesseraImportError;
    expect(importErr.code).toBe('INVALID_SCHEMA');
    expect(importErr.details?.length).toBeGreaterThanOrEqual(2);
  });

  it('reads exact page count from a real multi-page PDF via pdfjs-dist offline worker', async () => {
    const b1 = createRichTestDocument('Page One');
    const b2 = createRichTestDocument('Page Two');
    const merged = await exportBoardsToMergedPdf([b1, b2], {
      format: 'pdf',
      layoutMode: 'fit-to-page',
      paperSize: 'A4',
      orientation: 'portrait',
      includeBackground: true,
      marginMm: 10,
    });
    expect(merged.pageCount).toBe(2);

    const detectedPages = await getPdfPageCount(merged.bytes);
    expect(detectedPages).toBe(2);
  });
});
