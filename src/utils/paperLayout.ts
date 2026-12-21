/**
 * Tessera Fixed-Margin Paper Layout Helpers
 *
 * Pure shared geometry, clamping, normalization, and factory functions for
 * notebook-style fixed-margin paper boards (`layoutMode: 'paper'`).
 */

import {
  DEFAULT_PAPER_LAYOUT,
  PAPER_MARGIN_PRESETS,
  PAPER_SIZE_DIMENSIONS_PX,
  type BoardBackground,
  type Bounds,
  type Camera,
  type PaperLayoutConfig,
  type PaperMarginPreset,
  type PaperMargins,
  type PaperOrientation,
  type PaperSizePreset,
  type Point,
} from '../types/document';

export const MIN_PAPER_PAGES = 1;
export const MAX_PAPER_PAGES = 50;
export const PAPER_CAMERA_PAN_PADDING = 280;

const VALID_PAPER_SIZES = new Set<PaperSizePreset>(['a4', 'letter', 'b5', 'a5']);
const VALID_ORIENTATIONS = new Set<PaperOrientation>(['portrait', 'landscape']);

export interface PaperPageRect {
  pageIndex: number;
  /** Full physical sheet bounds in world space. */
  sheet: Bounds;
  /** Printable/writing content area inset by the fixed margins. */
  content: Bounds;
}

export function isPaperBackground(
  bg: BoardBackground | null | undefined,
): boolean {
  return bg?.layoutMode === 'paper';
}

export function resolvePaperSizeDimensions(
  size: PaperSizePreset,
  orientation: PaperOrientation,
): { width: number; height: number } {
  const base = PAPER_SIZE_DIMENSIONS_PX[size] ?? PAPER_SIZE_DIMENSIONS_PX.a4;
  const shortSide = Math.min(base.width, base.height);
  const longSide = Math.max(base.width, base.height);
  return orientation === 'landscape'
    ? { width: longSide, height: shortSide }
    : { width: shortSide, height: longSide };
}

export function clampMarginsForPage(
  margins: PaperMargins,
  pageWidth: number,
  pageHeight: number,
): PaperMargins {
  const maxX = Math.max(24, Math.floor(pageWidth * 0.35));
  const maxY = Math.max(24, Math.floor(pageHeight * 0.35));
  const clampAxis = (v: number, fallback: number, max: number): number =>
    Number.isFinite(v) ? Math.round(Math.max(0, Math.min(max, v))) : fallback;
  return {
    top: clampAxis(margins.top, DEFAULT_PAPER_LAYOUT.margins.top, maxY),
    right: clampAxis(margins.right, DEFAULT_PAPER_LAYOUT.margins.right, maxX),
    bottom: clampAxis(margins.bottom, DEFAULT_PAPER_LAYOUT.margins.bottom, maxY),
    left: clampAxis(margins.left, DEFAULT_PAPER_LAYOUT.margins.left, maxX),
  };
}

export function createPaperLayout(
  options?: Partial<PaperLayoutConfig> & { marginPreset?: PaperMarginPreset },
): PaperLayoutConfig {
  const size: PaperSizePreset =
    options?.size && VALID_PAPER_SIZES.has(options.size)
      ? options.size
      : DEFAULT_PAPER_LAYOUT.size;
  const orientation: PaperOrientation =
    options?.orientation && VALID_ORIENTATIONS.has(options.orientation)
      ? options.orientation
      : DEFAULT_PAPER_LAYOUT.orientation;

  const resolvedDims = resolvePaperSizeDimensions(size, orientation);
  const width =
    typeof options?.width === 'number' && Number.isFinite(options.width) && options.width >= 200
      ? Math.round(Math.min(4000, options.width))
      : resolvedDims.width;
  const height =
    typeof options?.height === 'number' && Number.isFinite(options.height) && options.height >= 200
      ? Math.round(Math.min(4000, options.height))
      : resolvedDims.height;

  const baseMargins = options?.marginPreset
    ? PAPER_MARGIN_PRESETS[options.marginPreset]
    : DEFAULT_PAPER_LAYOUT.margins;
  const margins = clampMarginsForPage(
    {
      top: options?.margins?.top ?? baseMargins.top,
      right: options?.margins?.right ?? baseMargins.right,
      bottom: options?.margins?.bottom ?? baseMargins.bottom,
      left: options?.margins?.left ?? baseMargins.left,
    },
    width,
    height,
  );

  const pageCount =
    typeof options?.pageCount === 'number' && Number.isFinite(options.pageCount)
      ? Math.max(MIN_PAPER_PAGES, Math.min(MAX_PAPER_PAGES, Math.round(options.pageCount)))
      : DEFAULT_PAPER_LAYOUT.pageCount;

  const pageGap =
    typeof options?.pageGap === 'number' && Number.isFinite(options.pageGap)
      ? Math.max(0, Math.min(200, Math.round(options.pageGap)))
      : DEFAULT_PAPER_LAYOUT.pageGap;

  return {
    size,
    orientation,
    width,
    height,
    margins,
    pageCount,
    pageGap,
  };
}

export function normalizePaperLayout(raw: unknown): PaperLayoutConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createPaperLayout();
  }
  const src = raw as Record<string, unknown>;
  const rawMargins =
    src.margins && typeof src.margins === 'object' && !Array.isArray(src.margins)
      ? (src.margins as Record<string, unknown>)
      : undefined;

  const size =
    typeof src.size === 'string' && VALID_PAPER_SIZES.has(src.size as PaperSizePreset)
      ? (src.size as PaperSizePreset)
      : DEFAULT_PAPER_LAYOUT.size;
  const orientation =
    typeof src.orientation === 'string' &&
    VALID_ORIENTATIONS.has(src.orientation as PaperOrientation)
      ? (src.orientation as PaperOrientation)
      : DEFAULT_PAPER_LAYOUT.orientation;

  const defaultDims = resolvePaperSizeDimensions(size, orientation);

  return createPaperLayout({
    size,
    orientation,
    width:
      typeof src.width === 'number' && Number.isFinite(src.width)
        ? src.width
        : defaultDims.width,
    height:
      typeof src.height === 'number' && Number.isFinite(src.height)
        ? src.height
        : defaultDims.height,
    margins: rawMargins
      ? {
          top:
            typeof rawMargins.top === 'number'
              ? rawMargins.top
              : DEFAULT_PAPER_LAYOUT.margins.top,
          right:
            typeof rawMargins.right === 'number'
              ? rawMargins.right
              : DEFAULT_PAPER_LAYOUT.margins.right,
          bottom:
            typeof rawMargins.bottom === 'number'
              ? rawMargins.bottom
              : DEFAULT_PAPER_LAYOUT.margins.bottom,
          left:
            typeof rawMargins.left === 'number'
              ? rawMargins.left
              : DEFAULT_PAPER_LAYOUT.margins.left,
        }
      : undefined,
    pageCount: typeof src.pageCount === 'number' ? src.pageCount : DEFAULT_PAPER_LAYOUT.pageCount,
    pageGap: typeof src.pageGap === 'number' ? src.pageGap : DEFAULT_PAPER_LAYOUT.pageGap,
  });
}

export function getEffectivePaperLayout(
  bg: BoardBackground | null | undefined,
): PaperLayoutConfig | null {
  if (!bg || bg.layoutMode !== 'paper') return null;
  return bg.paper ? normalizePaperLayout(bg.paper) : createPaperLayout();
}

export function createPaperBackground(
  baseBg: BoardBackground,
  paperOptions?: Partial<PaperLayoutConfig> & { marginPreset?: PaperMarginPreset },
): BoardBackground {
  const existingPaper =
    baseBg.layoutMode === 'paper' && baseBg.paper
      ? normalizePaperLayout(baseBg.paper)
      : undefined;
  const mergedPaper = createPaperLayout(
    existingPaper && !paperOptions
      ? existingPaper
      : {
          ...existingPaper,
          ...paperOptions,
          margins:
            paperOptions?.margins ??
            (paperOptions?.marginPreset
              ? PAPER_MARGIN_PRESETS[paperOptions.marginPreset]
              : existingPaper?.margins),
        },
  );
  return {
    ...baseBg,
    layoutMode: 'paper',
    paper: mergedPaper,
    marginGuides: true,
  };
}

export function detectPaperMarginPreset(
  margins: PaperMargins,
): PaperMarginPreset | 'custom' {
  const presets = Object.entries(PAPER_MARGIN_PRESETS) as Array<
    [PaperMarginPreset, PaperMargins]
  >;
  for (const [key, preset] of presets) {
    if (
      Math.abs(margins.top - preset.top) <= 1 &&
      Math.abs(margins.right - preset.right) <= 1 &&
      Math.abs(margins.bottom - preset.bottom) <= 1 &&
      Math.abs(margins.left - preset.left) <= 1
    ) {
      return key;
    }
  }
  return 'custom';
}

export function arePaperLayoutsEqual(
  a: PaperLayoutConfig | null | undefined,
  b: PaperLayoutConfig | null | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.size === b.size &&
    a.orientation === b.orientation &&
    a.width === b.width &&
    a.height === b.height &&
    a.pageCount === b.pageCount &&
    a.pageGap === b.pageGap &&
    a.margins.top === b.margins.top &&
    a.margins.right === b.margins.right &&
    a.margins.bottom === b.margins.bottom &&
    a.margins.left === b.margins.left
  );
}

export function getPaperPageRects(paper: PaperLayoutConfig): PaperPageRect[] {
  const count = Math.max(MIN_PAPER_PAGES, Math.min(MAX_PAPER_PAGES, Math.round(paper.pageCount || 1)));
  const x = -paper.width / 2;
  const pages: PaperPageRect[] = [];

  for (let i = 0; i < count; i++) {
    const y = i * (paper.height + paper.pageGap);
    const sheet: Bounds = {
      x,
      y,
      width: paper.width,
      height: paper.height,
    };
    const content: Bounds = {
      x: sheet.x + paper.margins.left,
      y: sheet.y + paper.margins.top,
      width: Math.max(16, sheet.width - paper.margins.left - paper.margins.right),
      height: Math.max(16, sheet.height - paper.margins.top - paper.margins.bottom),
    };
    pages.push({ pageIndex: i, sheet, content });
  }

  return pages;
}

export function getPaperTotalBounds(paper: PaperLayoutConfig): Bounds {
  const count = Math.max(MIN_PAPER_PAGES, Math.min(MAX_PAPER_PAGES, Math.round(paper.pageCount || 1)));
  const totalHeight = count * paper.height + Math.max(0, count - 1) * paper.pageGap;
  return {
    x: -paper.width / 2,
    y: 0,
    width: paper.width,
    height: totalHeight,
  };
}

export function getPaperFillCamera(
  paper: PaperLayoutConfig,
  viewport: { width: number; height: number },
  limits?: { minZoom?: number; maxZoom?: number },
): Camera {
  if (!viewport || viewport.width <= 1 || viewport.height <= 1) {
    return {
      x: 0,
      y: Math.min(paper.height * 0.5, 390),
      zoom: 1,
    };
  }
  const minZoom = limits?.minZoom ?? 0.05;
  const maxZoom = limits?.maxZoom ?? 16.0;
  const rawZoom = viewport.width / Math.max(1, paper.width);
  const zoom = Number.isFinite(rawZoom)
    ? Math.max(minZoom, Math.min(maxZoom, rawZoom))
    : 1;
  const visibleWorldHeight = viewport.height / Math.max(0.01, zoom);
  const y =
    paper.height <= visibleWorldHeight
      ? paper.height * 0.5
      : visibleWorldHeight * 0.5;
  return { x: 0, y, zoom };
}

export function getInitialPaperCamera(
  paper: PaperLayoutConfig,
  viewport?: { width: number; height: number },
  limits?: { minZoom?: number; maxZoom?: number },
): Camera {
  if (viewport && viewport.width > 1 && viewport.height > 1) {
    return getPaperFillCamera(paper, viewport, limits);
  }
  return {
    x: 0,
    y: Math.min(paper.height * 0.5, 390),
    zoom: 1,
  };
}

export function normalizePaperTemplateBackground(
  bg: BoardBackground,
): BoardBackground {
  const paper = createPaperLayout({
    ...(bg.paper ?? {}),
    pageCount: 1,
  });
  return {
    ...bg,
    layoutMode: 'paper',
    paper,
    marginGuides: typeof bg.marginGuides === 'boolean' ? bg.marginGuides : true,
  };
}

export function stripPaperLayoutFromBackground(
  bg: BoardBackground,
): BoardBackground {
  const { layoutMode: _mode, paper: _paper, ...rest } = bg;
  return { ...rest };
}

export function findPaperPageAtPoint(
  paper: PaperLayoutConfig,
  worldPt: Point,
  tolerance = 0,
): PaperPageRect | null {
  const pages = getPaperPageRects(paper);
  for (const page of pages) {
    const { x, y, width, height } = page.sheet;
    if (
      worldPt.x >= x - tolerance &&
      worldPt.x <= x + width + tolerance &&
      worldPt.y >= y - tolerance &&
      worldPt.y <= y + height + tolerance
    ) {
      return page;
    }
  }
  return null;
}

export function findNearestPaperPage(
  paper: PaperLayoutConfig,
  worldPt: Point,
): PaperPageRect {
  const pages = getPaperPageRects(paper);
  let best = pages[0];
  let bestDist = Infinity;
  for (const page of pages) {
    const cx = page.sheet.x + page.sheet.width * 0.5;
    const cy = page.sheet.y + page.sheet.height * 0.5;
    const d = Math.hypot(worldPt.x - cx, worldPt.y - cy);
    if (d < bestDist) {
      bestDist = d;
      best = page;
    }
  }
  return best;
}

export function clampPointToBounds(pt: Point, bounds: Bounds): Point {
  return {
    x: Math.max(bounds.x, Math.min(bounds.x + bounds.width, pt.x)),
    y: Math.max(bounds.y, Math.min(bounds.y + bounds.height, pt.y)),
  };
}

export function clampCameraToPaper(
  camera: Camera,
  paper: PaperLayoutConfig,
  _viewport?: { width: number; height: number },
  padding: number = PAPER_CAMERA_PAN_PADDING,
): Camera {
  const total = getPaperTotalBounds(paper);
  const minX = total.x - padding;
  const maxX = total.x + total.width + padding;
  const minY = total.y - padding;
  const maxY = total.y + total.height + padding;
  return {
    x: Math.max(minX, Math.min(maxX, camera.x)),
    y: Math.max(minY, Math.min(maxY, camera.y)),
    zoom: camera.zoom,
  };
}
