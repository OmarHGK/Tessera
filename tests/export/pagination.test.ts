import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EMPTY_BOUNDS,
  computeExportBounds,
  computePdfPreviewInfo,
  resolveEffectivePdfMarginMm,
  resolvePaperDimensionsMm,
  resolveWhiteboardPageMetrics,
} from '../../src/export';
import type { PdfExportOptions, ShapeObject } from '../../src/types';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';
import { createRichTestDocument } from './fixtures';

function makeShape(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  rotation = 0,
): ShapeObject {
  const now = '2026-01-15T12:00:00.000Z';
  return {
    id,
    type: 'shape',
    x,
    y,
    width,
    height,
    rotation,
    zIndex: 0,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    shapeKind: 'rectangle',
    fill: '#FFFFFF',
    stroke: '#000000',
    strokeWidth: 2,
    strokeStyle: 'solid',
    cornerRadius: 0,
  };
}

describe('Export Bounds & PDF Pagination Math', () => {
  it('handles empty boards gracefully with a sensible default frame', () => {
    const empty = createEmptyBoardDocument({ title: 'Empty Canvas' });
    const bounds = computeExportBounds(empty, 'entire-board', undefined, 24);
    expect(bounds).toEqual(DEFAULT_EMPTY_BOUNDS);
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.height).toBeGreaterThan(0);
  });

  it('computes accurate bounds for entire-board, selected-region, groups, and customBounds', () => {
    const doc = createRichTestDocument();

    const full = computeExportBounds(doc, 'entire-board', undefined, 0);
    expect(full.x).toBeLessThanOrEqual(40);
    expect(full.y).toBeLessThanOrEqual(40);
    expect(full.x + full.width).toBeGreaterThanOrEqual(800);
    expect(full.y + full.height).toBeGreaterThanOrEqual(500);

    // Selecting group-1 should expand to include both shape-1 and shape-2
    const groupBounds = computeExportBounds(doc, 'selected-region', ['group-1'], 0);
    expect(groupBounds.x).toBeLessThanOrEqual(90);
    expect(groupBounds.x + groupBounds.width).toBeGreaterThanOrEqual(390);
    expect(groupBounds.width).toBeLessThan(full.width);

    // Explicit customBounds honored verbatim with padding
    const custom = computeExportBounds(
      doc,
      'selected-region',
      undefined,
      10,
      { x: 100, y: 200, width: 300, height: 150 },
    );
    expect(custom).toEqual({ x: 90, y: 190, width: 320, height: 170 });
  });

  it('resolves exact mm dimensions for A4, A3, Letter, Legal, and custom mm sizes', () => {
    const wide = { x: 0, y: 0, width: 1200, height: 500 };
    const tall = { x: 0, y: 0, width: 400, height: 1000 };

    // A4 portrait / landscape / auto
    expect(resolvePaperDimensionsMm('A4', 'portrait', wide)).toEqual({
      pageWidthMm: 210,
      pageHeightMm: 297,
      resolvedOrientation: 'portrait',
    });
    expect(resolvePaperDimensionsMm('A4', 'landscape', tall)).toEqual({
      pageWidthMm: 297,
      pageHeightMm: 210,
      resolvedOrientation: 'landscape',
    });
    expect(resolvePaperDimensionsMm('A4', 'auto', wide)).toEqual({
      pageWidthMm: 297,
      pageHeightMm: 210,
      resolvedOrientation: 'landscape',
    });
    expect(resolvePaperDimensionsMm('A4', 'auto', tall)).toEqual({
      pageWidthMm: 210,
      pageHeightMm: 297,
      resolvedOrientation: 'portrait',
    });

    // A3, Letter, Legal
    expect(resolvePaperDimensionsMm('A3', 'portrait', wide)).toEqual({
      pageWidthMm: 297,
      pageHeightMm: 420,
      resolvedOrientation: 'portrait',
    });
    expect(resolvePaperDimensionsMm('Letter', 'landscape', tall)).toEqual({
      pageWidthMm: 279.4,
      pageHeightMm: 215.9,
      resolvedOrientation: 'landscape',
    });
    expect(resolvePaperDimensionsMm('Legal', 'portrait', wide)).toEqual({
      pageWidthMm: 215.9,
      pageHeightMm: 355.6,
      resolvedOrientation: 'portrait',
    });

    // Custom mm
    expect(resolvePaperDimensionsMm('custom', 'auto', wide, 250, 180)).toEqual({
      pageWidthMm: 250,
      pageHeightMm: 180,
      resolvedOrientation: 'landscape',
    });
    expect(resolvePaperDimensionsMm('custom', 'portrait', wide, 250, 180)).toEqual({
      pageWidthMm: 180,
      pageHeightMm: 250,
      resolvedOrientation: 'portrait',
    });
  });

  it('computes single-page fit-to-page preview info preserving printable aspect ratio', () => {
    const doc = createEmptyBoardDocument({ title: 'Wide Diagram' });
    const rect = makeShape('s1', 0, 0, 1400, 500);
    doc.objects[rect.id] = rect;
    doc.objectOrder.push(rect.id);

    const opts: PdfExportOptions = {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'fit-to-page',
      paperSize: 'A4',
      orientation: 'auto',
      includeBackground: true,
      marginMm: 10,
    };

    const info = computePdfPreviewInfo(doc, opts);
    expect(info.resolvedOrientation).toBe('landscape');
    expect(info.pageWidthMm).toBe(297);
    expect(info.pageHeightMm).toBe(210);
    expect(info.columns).toBe(1);
    expect(info.rows).toBe(1);
    expect(info.pageCount).toBe(1);
    expect(info.pageRects).toHaveLength(1);

    const pageRect = info.pageRects[0];
    const printableAspect = (297 - 20) / (210 - 20);
    expect(pageRect.width / pageRect.height).toBeCloseTo(printableAspect, 4);
    // Fitted page rect completely encloses contentBounds
    expect(pageRect.x).toBeLessThanOrEqual(info.contentBounds.x + 1e-6);
    expect(pageRect.y).toBeLessThanOrEqual(info.contentBounds.y + 1e-6);
    expect(pageRect.x + pageRect.width).toBeGreaterThanOrEqual(
      info.contentBounds.x + info.contentBounds.width - 1e-6,
    );
    expect(pageRect.y + pageRect.height).toBeGreaterThanOrEqual(
      info.contentBounds.y + info.contentBounds.height - 1e-6,
    );
  });

  it('tiles large boards across multiple rows and columns with full coverage and overlap support', () => {
    const doc = createEmptyBoardDocument({ title: 'Huge Blueprint' });
    const big = makeShape('big', 0, 0, 2000, 1500);
    doc.objects[big.id] = big;
    doc.objectOrder.push(big.id);

    const baseOpts: PdfExportOptions = {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'tile-pages',
      paperSize: 'A4',
      orientation: 'portrait',
      includeBackground: true,
      marginMm: 10,
      tileScale: 1.0,
      tileOverlapMm: 0,
    };

    const info = computePdfPreviewInfo(doc, baseOpts);
    // A4 portrait printable = 190mm x 277mm -> ~718.1 x 1046.9 world px
    // Content is ~2050 x 1550 -> 3 columns x 2 rows = 6 pages
    expect(info.columns).toBe(3);
    expect(info.rows).toBe(2);
    expect(info.pageCount).toBe(6);
    expect(info.pageRects).toHaveLength(6);

    // Row-major ordering: page 1 is right of page 0, page 3 is below page 0
    expect(info.pageRects[1].x).toBeGreaterThan(info.pageRects[0].x);
    expect(info.pageRects[1].y).toBeCloseTo(info.pageRects[0].y, 5);
    expect(info.pageRects[3].x).toBeCloseTo(info.pageRects[0].x, 5);
    expect(info.pageRects[3].y).toBeGreaterThan(info.pageRects[0].y);

    // Last page covers bottom-right of contentBounds
    const last = info.pageRects[info.pageRects.length - 1];
    expect(last.x + last.width).toBeGreaterThanOrEqual(
      info.contentBounds.x + info.contentBounds.width - 1e-3,
    );
    expect(last.y + last.height).toBeGreaterThanOrEqual(
      info.contentBounds.y + info.contentBounds.height - 1e-3,
    );

    // Zooming out tileScale (0.5) reduces page count; adding overlap increases or preserves it
    const zoomedOut = computePdfPreviewInfo(doc, { ...baseOpts, tileScale: 0.5 });
    expect(zoomedOut.pageCount).toBeLessThan(info.pageCount);

    const withOverlap = computePdfPreviewInfo(doc, {
      ...baseOpts,
      tileOverlapMm: 25,
    });
    expect(withOverlap.pageRects[1].x).toBeLessThan(
      withOverlap.pageRects[0].x + withOverlap.pageRects[0].width,
    );
  });

  it('computes Microsoft Whiteboard-style single full-bleed page matching content aspect ratio with zero margins', () => {
    const wideDoc = createEmptyBoardDocument({ title: 'Wide Whiteboard' });
    const wideShape = makeShape('w1', -200, 50, 1600, 400);
    wideDoc.objects[wideShape.id] = wideShape;
    wideDoc.objectOrder.push(wideShape.id);

    const wideInfo = computePdfPreviewInfo(wideDoc, {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'whiteboard',
      paperSize: 'A4',
      orientation: 'auto',
      includeBackground: true,
      marginMm: 0,
    });

    expect(wideInfo.pageCount).toBe(1);
    expect(wideInfo.columns).toBe(1);
    expect(wideInfo.rows).toBe(1);
    expect(wideInfo.resolvedOrientation).toBe('landscape');
    expect(wideInfo.pageRects).toHaveLength(1);
    expect(wideInfo.pageRects[0]).toEqual(wideInfo.contentBounds);
    expect(wideInfo.pageWidthMm / wideInfo.pageHeightMm).toBeCloseTo(
      wideInfo.contentBounds.width / wideInfo.contentBounds.height,
      4,
    );

    // Tall board resolves to portrait aspect ratio with exact 1:1 ratio
    const tallDoc = createEmptyBoardDocument({ title: 'Tall Whiteboard' });
    const tallShape = makeShape('t1', 0, 0, 300, 1200);
    tallDoc.objects[tallShape.id] = tallShape;
    tallDoc.objectOrder.push(tallShape.id);

    const tallInfo = computePdfPreviewInfo(tallDoc, {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'whiteboard',
      paperSize: 'A4',
      orientation: 'auto',
      includeBackground: true,
      marginMm: Number.NaN, // Defaults to 0
    });
    expect(tallInfo.resolvedOrientation).toBe('portrait');
    expect(tallInfo.pageWidthMm / tallInfo.pageHeightMm).toBeCloseTo(
      tallInfo.contentBounds.width / tallInfo.contentBounds.height,
      4,
    );

    // Extreme huge board stays safely under PDF 14,400 pt (5080 mm) limit while preserving aspect
    const hugeDoc = createEmptyBoardDocument({ title: 'Huge Whiteboard' });
    const hugeShape = makeShape('h1', 0, 0, 40000, 20000);
    hugeDoc.objects[hugeShape.id] = hugeShape;
    hugeDoc.objectOrder.push(hugeShape.id);

    const hugeInfo = computePdfPreviewInfo(hugeDoc, {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'whiteboard',
      paperSize: 'A4',
      orientation: 'auto',
      includeBackground: true,
      marginMm: 0,
    });
    expect(hugeInfo.pageWidthMm).toBeLessThanOrEqual(5000.1);
    expect(hugeInfo.pageWidthMm / hugeInfo.pageHeightMm).toBeCloseTo(
      hugeInfo.contentBounds.width / hugeInfo.contentBounds.height,
      3,
    );

    // Tiny board (20x20 mm) with large requested marginMm (15 mm) clamps identically across pagination & PDF exporter
    const tinyDoc = createEmptyBoardDocument({ title: 'Tiny Dot Board' });
    const tinyShape = makeShape('tiny', 0, 0, 10, 10);
    tinyDoc.objects[tinyShape.id] = tinyShape;
    tinyDoc.objectOrder.push(tinyShape.id);

    const tinyOpts: PdfExportOptions = {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'whiteboard',
      paperSize: 'A4',
      orientation: 'auto',
      includeBackground: true,
      marginMm: 15,
    };
    const tinyInfo = computePdfPreviewInfo(tinyDoc, tinyOpts);
    const metrics = resolveWhiteboardPageMetrics(tinyInfo.contentBounds, tinyOpts.marginMm);
    const effectiveMargin = resolveEffectivePdfMarginMm(tinyOpts, tinyInfo);
    expect(effectiveMargin).toBeCloseTo(metrics.marginMm, 6);
    expect(tinyInfo.pageWidthMm - effectiveMargin * 2).toBeCloseTo(metrics.contentWidthMm, 6);
    expect(tinyInfo.pageHeightMm - effectiveMargin * 2).toBeCloseTo(metrics.contentHeightMm, 6);
  });
});
