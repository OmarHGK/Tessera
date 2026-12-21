/**
 * Export Bounds & PDF Pagination Math
 *
 * Pure deterministic geometry calculating content bounds for entire boards,
 * selected regions, and viewports, plus exact mm paper dimensions, auto
 * orientation, fit-to-page projection, and multi-page tiling grids.
 */

import type {
  BoardDocument,
  Bounds,
  CanvasObject,
  Point,
} from '../types/document';
import {
  PDF_PAPER_DIMENSIONS_MM,
  type ExportScope,
  type PdfExportOptions,
  type PdfOrientation,
  type PdfPaperSize,
  type PdfPreviewInfo,
} from '../types/export';
import {
  getEffectivePaperLayout,
  getPaperPageRects,
  getPaperTotalBounds,
} from '../utils/paperLayout';
import {
  computeConnectorRoute,
  expandSelectedObjectIds,
  getRenderableObjects,
} from './geometry';

/** PDF points per millimeter (72 pt/in ÷ 25.4 mm/in). */
export const MM_TO_PT = 72 / 25.4;

/** Logical CSS pixels per millimeter at 96 DPI (96 px/in ÷ 25.4 mm/in). */
export const PX_PER_MM = 96 / 25.4;

/** Sensible fallback world frame when exporting an empty board. */
export const DEFAULT_EMPTY_BOUNDS: Bounds = {
  x: -400,
  y: -300,
  width: 800,
  height: 600,
};

function computeRotatedAABB(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
): Bounds {
  if (Math.abs(rotation) < 1e-6) {
    return { x, y, width, height };
  }
  const cx = x + width / 2;
  const cy = y + height / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const corners: Point[] = [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of corners) {
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    const rx = cx + dx * cos - dy * sin;
    const ry = cy + dx * sin + dy * cos;
    if (rx < minX) minX = rx;
    if (ry < minY) minY = ry;
    if (rx > maxX) maxX = rx;
    if (ry > maxY) maxY = ry;
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Computes the accurate world-space axis-aligned bounding box of any CanvasObject.
 */
export function computeObjectBounds(
  obj: CanvasObject,
  allObjects: Record<string, CanvasObject> = {},
): Bounds {
  switch (obj.type) {
    case 'connector': {
      const route = computeConnectorRoute(obj, allObjects);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pt of route.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      if (!Number.isFinite(minX)) {
        return { x: obj.x, y: obj.y, width: obj.width, height: obj.height };
      }
      const pad = Math.max(6, obj.strokeWidth * 2.5);
      return {
        x: minX - pad,
        y: minY - pad,
        width: Math.max(1, maxX - minX + pad * 2),
        height: Math.max(1, maxY - minY + pad * 2),
      };
    }

    case 'ink': {
      const pad = Math.max(2, obj.maxWidth * 1.25);
      if (obj.points.length === 0) {
        return computeRotatedAABB(
          obj.x - pad,
          obj.y - pad,
          obj.width + pad * 2,
          obj.height + pad * 2,
          obj.rotation,
        );
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pt of obj.points) {
        const wx = obj.x + pt.x;
        const wy = obj.y + pt.y;
        if (wx < minX) minX = wx;
        if (wy < minY) minY = wy;
        if (wx > maxX) maxX = wx;
        if (wy > maxY) maxY = wy;
      }
      return computeRotatedAABB(
        minX - pad,
        minY - pad,
        Math.max(1, maxX - minX) + pad * 2,
        Math.max(1, maxY - minY) + pad * 2,
        obj.rotation,
      );
    }

    case 'line':
    case 'arrow': {
      const pts: Point[] = [
        { x: obj.x + obj.startPoint.x, y: obj.y + obj.startPoint.y },
        { x: obj.x + obj.endPoint.x, y: obj.y + obj.endPoint.y },
      ];
      if (obj.controlPoint) {
        pts.push({
          x: obj.x + obj.controlPoint.x,
          y: obj.y + obj.controlPoint.y,
        });
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pt of pts) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      const pad = Math.max(6, obj.strokeWidth * 2.5);
      return computeRotatedAABB(
        minX - pad,
        minY - pad,
        Math.max(1, maxX - minX) + pad * 2,
        Math.max(1, maxY - minY) + pad * 2,
        obj.rotation,
      );
    }

    case 'shape': {
      const pad = obj.strokeWidth / 2;
      return computeRotatedAABB(
        obj.x - pad,
        obj.y - pad,
        Math.max(1, obj.width) + pad * 2,
        Math.max(1, obj.height) + pad * 2,
        obj.rotation,
      );
    }

    case 'node':
    case 'container': {
      const pad = (obj.strokeWidth ?? 1.5) / 2;
      return computeRotatedAABB(
        obj.x - pad,
        obj.y - pad,
        Math.max(1, obj.width) + pad * 2,
        Math.max(1, obj.height) + pad * 2,
        obj.rotation,
      );
    }

    case 'image': {
      const captionH = obj.caption && obj.caption.trim() ? 24 : 0;
      return computeRotatedAABB(
        obj.x,
        obj.y,
        Math.max(1, obj.width),
        Math.max(1, obj.height) + captionH,
        obj.rotation,
      );
    }

    default:
      return computeRotatedAABB(
        obj.x,
        obj.y,
        Math.max(1, obj.width),
        Math.max(1, obj.height),
        obj.rotation,
      );
  }
}

/**
 * Computes world-space export bounds for `'entire-board'`, `'selected-region'`,
 * or `'viewport'`, handling empty boards gracefully with `DEFAULT_EMPTY_BOUNDS`.
 */
export function computeExportBounds(
  doc: BoardDocument,
  scope: ExportScope,
  selectedIds?: string[],
  padding = 32,
  customBounds?: Bounds,
): Bounds {
  const safePad = Math.max(0, Number.isFinite(padding) ? padding : 0);

  if (
    customBounds &&
    (scope === 'selected-region' || scope === 'viewport') &&
    customBounds.width > 0 &&
    customBounds.height > 0
  ) {
    return {
      x: customBounds.x - safePad,
      y: customBounds.y - safePad,
      width: customBounds.width + safePad * 2,
      height: customBounds.height + safePad * 2,
    };
  }

  if (scope === 'viewport') {
    const vp = doc.metadata.lastViewportBounds;
    if (vp && vp.width > 0 && vp.height > 0) {
      return {
        x: vp.x - safePad,
        y: vp.y - safePad,
        width: vp.width + safePad * 2,
        height: vp.height + safePad * 2,
      };
    }
    const zoom = Math.max(0.05, doc.camera.zoom || 1);
    const w = 1280 / zoom;
    const h = 720 / zoom;
    return {
      x: doc.camera.x - w / 2,
      y: doc.camera.y - h / 2,
      width: w,
      height: h,
    };
  }

  if (scope === 'entire-board') {
    const paper = getEffectivePaperLayout(doc.background);
    if (paper) {
      return getPaperTotalBounds(paper);
    }
  }

  let entries = getRenderableObjects(
    doc,
    scope === 'selected-region' && selectedIds && selectedIds.length > 0
      ? selectedIds
      : undefined,
  );

  // If selected-region matched a GroupObject whose children weren't visible, or empty selection,
  // check expanded IDs gracefully and fall back to entire board if selection was empty
  if (scope === 'selected-region' && entries.length === 0) {
    if (selectedIds && selectedIds.length > 0) {
      const expanded = expandSelectedObjectIds(doc, selectedIds);
      const rawObjs = Array.from(expanded)
        .map((id) => doc.objects[id])
        .filter((o): o is CanvasObject => Boolean(o && o.type !== 'group'));
      if (rawObjs.length > 0) {
        entries = rawObjs.map((object) => ({ object, effectiveOpacity: object.opacity }));
      }
    }
    if (entries.length === 0) {
      entries = getRenderableObjects(doc);
    }
  }

  if (entries.length === 0) {
    return { ...DEFAULT_EMPTY_BOUNDS };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const { object } of entries) {
    const b = computeObjectBounds(object, doc.objects);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { ...DEFAULT_EMPTY_BOUNDS };
  }

  return {
    x: minX - safePad,
    y: minY - safePad,
    width: Math.max(1, maxX - minX) + safePad * 2,
    height: Math.max(1, maxY - minY) + safePad * 2,
  };
}

/**
 * Resolves physical page dimensions in millimeters and final orientation
 * for A4, A3, Letter, Legal, and custom mm sizes.
 */
export function resolvePaperDimensionsMm(
  paperSize: PdfPaperSize,
  orientation: PdfOrientation,
  contentBounds: Bounds,
  customWidthMm?: number,
  customHeightMm?: number,
): {
  pageWidthMm: number;
  pageHeightMm: number;
  resolvedOrientation: 'portrait' | 'landscape';
} {
  let rawWidth: number;
  let rawHeight: number;

  if (paperSize === 'custom') {
    rawWidth = Math.max(20, Number.isFinite(customWidthMm) ? (customWidthMm as number) : 210);
    rawHeight = Math.max(20, Number.isFinite(customHeightMm) ? (customHeightMm as number) : 297);
  } else {
    const dims = PDF_PAPER_DIMENSIONS_MM[paperSize];
    rawWidth = dims.width;
    rawHeight = dims.height;
  }

  const shortSide = Math.min(rawWidth, rawHeight);
  const longSide = Math.max(rawWidth, rawHeight);

  let resolvedOrientation: 'portrait' | 'landscape';
  if (orientation === 'auto') {
    resolvedOrientation =
      contentBounds.width > contentBounds.height ? 'landscape' : 'portrait';
  } else {
    resolvedOrientation = orientation;
  }

  if (resolvedOrientation === 'landscape') {
    return {
      pageWidthMm: longSide,
      pageHeightMm: shortSide,
      resolvedOrientation,
    };
  }
  return {
    pageWidthMm: shortSide,
    pageHeightMm: longSide,
    resolvedOrientation,
  };
}

/** Maximum single-page dimension in millimeters (safely under ISO 32000-1 14,400 pt limit). */
const MAX_WHITEBOARD_PAGE_MM = 5000;
/** Minimum long-side dimension in millimeters so tiny single-dot boards stay readable. */
const MIN_WHITEBOARD_LONG_SIDE_MM = 20;

/**
 * Computes exact content-matched dimensions and effective clamped margin for
 * `'whiteboard'` layout mode. Shared by `computePdfPreviewInfo`,
 * `appendBoardPagesToPdf`, and `renderPdfPreview` so page size and margin
 * calculations are guaranteed identical.
 */
export function resolveWhiteboardPageMetrics(
  contentBounds: Bounds,
  requestedMarginMm: number,
): {
  contentWidthMm: number;
  contentHeightMm: number;
  marginMm: number;
  pageWidthMm: number;
  pageHeightMm: number;
  resolvedOrientation: 'portrait' | 'landscape';
} {
  let contentWidthMm = Math.max(1, contentBounds.width) / PX_PER_MM;
  let contentHeightMm = Math.max(1, contentBounds.height) / PX_PER_MM;

  const maxSide = Math.max(contentWidthMm, contentHeightMm);
  if (maxSide > MAX_WHITEBOARD_PAGE_MM) {
    const shrink = MAX_WHITEBOARD_PAGE_MM / maxSide;
    contentWidthMm *= shrink;
    contentHeightMm *= shrink;
  } else if (maxSide < MIN_WHITEBOARD_LONG_SIDE_MM) {
    const grow = MIN_WHITEBOARD_LONG_SIDE_MM / maxSide;
    contentWidthMm *= grow;
    contentHeightMm *= grow;
  }

  const rawMargin = Math.max(
    0,
    Number.isFinite(requestedMarginMm) ? requestedMarginMm : 0,
  );
  const maxByContent = Math.min(contentWidthMm, contentHeightMm) * 0.4;
  const maxByPdfLimit = Math.max(
    0,
    (MAX_WHITEBOARD_PAGE_MM - Math.max(contentWidthMm, contentHeightMm)) / 2,
  );
  const marginMm = Math.min(rawMargin, maxByContent, maxByPdfLimit);
  const pageWidthMm = contentWidthMm + marginMm * 2;
  const pageHeightMm = contentHeightMm + marginMm * 2;
  const resolvedOrientation: 'portrait' | 'landscape' =
    pageWidthMm >= pageHeightMm ? 'landscape' : 'portrait';

  return {
    contentWidthMm,
    contentHeightMm,
    marginMm,
    pageWidthMm,
    pageHeightMm,
    resolvedOrientation,
  };
}

/**
 * Resolves the exact effective PDF page margin in millimeters for any layout mode,
 * keeping `computePdfPreviewInfo`, `exportBoardToPdf`, and `renderPdfPreview` in lockstep.
 */
export function resolveEffectivePdfMarginMm(
  options: PdfExportOptions,
  info: PdfPreviewInfo,
): number {
  if (options.layoutMode === 'whiteboard') {
    return resolveWhiteboardPageMetrics(info.contentBounds, options.marginMm).marginMm;
  }
  const maxMarginMm = Math.min(info.pageWidthMm, info.pageHeightMm) * 0.4;
  return Math.max(
    0,
    Math.min(Number.isFinite(options.marginMm) ? options.marginMm : 0, maxMarginMm),
  );
}

/**
 * Computes exact PDF pagination metadata (`pageWidthMm`, `pageHeightMm`,
 * `resolvedOrientation`, `columns`, `rows`, `pageCount`, `contentBounds`,
 * and row-major world-space `pageRects`) for `'whiteboard'` (Microsoft
 * Whiteboard-style single full-bleed continuous page), `'fit-to-page'`, and
 * `'tile-pages'`.
 */
export function computePdfPreviewInfo(
  doc: BoardDocument,
  options: PdfExportOptions,
  selectedIds?: string[],
): PdfPreviewInfo {
  const effectiveSelectedIds = selectedIds ?? options.selectedObjectIds;
  const hasExplicitBounds = Boolean(
    options.customBounds &&
      (options.scope === 'selected-region' || options.scope === 'viewport') &&
      options.customBounds.width > 0 &&
      options.customBounds.height > 0,
  );

  const isWhiteboardMode = options.layoutMode === 'whiteboard';
  const paper = options.scope === 'entire-board' ? getEffectivePaperLayout(doc.background) : null;

  if (isWhiteboardMode && paper) {
    const pageRects = getPaperPageRects(paper).map((p) => ({ ...p.sheet }));
    const contentBounds = getPaperTotalBounds(paper);
    const pageWidthMm = paper.width / PX_PER_MM;
    const pageHeightMm = paper.height / PX_PER_MM;
    return {
      pageCount: pageRects.length,
      pageWidthMm,
      pageHeightMm,
      resolvedOrientation: paper.orientation,
      columns: 1,
      rows: pageRects.length,
      contentBounds,
      pageRects,
    };
  }

  const contentBounds = computeExportBounds(
    doc,
    options.scope,
    effectiveSelectedIds,
    hasExplicitBounds ? 0 : isWhiteboardMode ? 16 : 24,
    options.customBounds,
  );

  if (isWhiteboardMode) {
    const metrics = resolveWhiteboardPageMetrics(contentBounds, options.marginMm);
    return {
      pageCount: 1,
      pageWidthMm: metrics.pageWidthMm,
      pageHeightMm: metrics.pageHeightMm,
      resolvedOrientation: metrics.resolvedOrientation,
      columns: 1,
      rows: 1,
      contentBounds,
      pageRects: [{ ...contentBounds }],
    };
  }

  const { pageWidthMm, pageHeightMm, resolvedOrientation } =
    resolvePaperDimensionsMm(
      options.paperSize,
      options.orientation,
      contentBounds,
      options.customWidthMm,
      options.customHeightMm,
    );

  const maxMargin = Math.min(pageWidthMm, pageHeightMm) * 0.4;
  const marginMm = Math.max(
    0,
    Math.min(Number.isFinite(options.marginMm) ? options.marginMm : 0, maxMargin),
  );
  const printableWidthMm = Math.max(10, pageWidthMm - marginMm * 2);
  const printableHeightMm = Math.max(10, pageHeightMm - marginMm * 2);

  if (options.layoutMode === 'fit-to-page') {
    const printableAspect = printableWidthMm / printableHeightMm;
    const contentAspect = contentBounds.width / contentBounds.height;

    let fittedWidth: number;
    let fittedHeight: number;
    if (contentAspect >= printableAspect) {
      fittedWidth = contentBounds.width;
      fittedHeight = contentBounds.width / printableAspect;
    } else {
      fittedHeight = contentBounds.height;
      fittedWidth = contentBounds.height * printableAspect;
    }

    const cx = contentBounds.x + contentBounds.width / 2;
    const cy = contentBounds.y + contentBounds.height / 2;

    return {
      pageCount: 1,
      pageWidthMm,
      pageHeightMm,
      resolvedOrientation,
      columns: 1,
      rows: 1,
      contentBounds,
      pageRects: [
        {
          x: cx - fittedWidth / 2,
          y: cy - fittedHeight / 2,
          width: fittedWidth,
          height: fittedHeight,
        },
      ],
    };
  }

  // Tile-pages mode
  const tileScale = Math.max(
    0.05,
    Number.isFinite(options.tileScale) && (options.tileScale as number) > 0
      ? (options.tileScale as number)
      : 1.0,
  );
  const maxOverlapMm = Math.min(printableWidthMm, printableHeightMm) * 0.4;
  const overlapMm = Math.max(
    0,
    Math.min(options.tileOverlapMm ?? 0, maxOverlapMm),
  );

  const tileWorldWidth = (printableWidthMm * PX_PER_MM) / tileScale;
  const tileWorldHeight = (printableHeightMm * PX_PER_MM) / tileScale;
  const overlapWorld = (overlapMm * PX_PER_MM) / tileScale;
  const stepX = Math.max(1, tileWorldWidth - overlapWorld);
  const stepY = Math.max(1, tileWorldHeight - overlapWorld);

  const columns =
    contentBounds.width <= tileWorldWidth + 1e-4
      ? 1
      : Math.ceil((contentBounds.width - tileWorldWidth) / stepX - 1e-6) + 1;
  const rows =
    contentBounds.height <= tileWorldHeight + 1e-4
      ? 1
      : Math.ceil((contentBounds.height - tileWorldHeight) / stepY - 1e-6) + 1;

  const pageRects: Bounds[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      pageRects.push({
        x: contentBounds.x + c * stepX,
        y: contentBounds.y + r * stepY,
        width: tileWorldWidth,
        height: tileWorldHeight,
      });
    }
  }

  return {
    pageCount: columns * rows,
    pageWidthMm,
    pageHeightMm,
    resolvedOrientation,
    columns,
    rows,
    contentBounds,
    pageRects,
  };
}
