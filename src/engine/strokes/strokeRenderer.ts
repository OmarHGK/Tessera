/**
 * Tessera Canvas 2D Ink Stroke Renderer
 *
 * Renders all 7 physical pen models using cached outline polygons, procedural
 * cached graphite paper-grain CanvasPatterns for pencil & mechanical-pencil,
 * single-polygon fills for marker & highlighter (zero overlap darkening), and
 * dark-background-aware highlighter blending.
 */

import type { Camera, InkObject, InkPoint, Point } from '../../types/document';
import type { PenToolSettings } from '../../types/tools';
import type { StrokeOutlineResult, ViewportSize } from '../types';
import { buildStrokeOutlineDetailed } from './outlineBuilder';

interface ParsedRgb {
  r: number;
  g: number;
  b: number;
}

function parseColorRgb(color: string): ParsedRgb | null {
  const c = color.trim();
  if (c.startsWith('#')) {
    const hex = c.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
      };
    }
    return null;
  }
  const match = c.match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i);
  if (match) {
    return {
      r: Number(match[1]),
      g: Number(match[2]),
      b: Number(match[3]),
    };
  }
  return null;
}

/**
 * Returns true if the given CSS color has low perceptual luminance (dark surface).
 * Used to switch highlighter blending cleanly from `multiply` (light paper) to
 * legible translucent compositing on dark blueprints.
 */
export function isDarkColor(color: string): boolean {
  const rgb = parseColorRgb(color);
  if (!rgb) return false;
  const lum = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
  return lum < 0.42;
}

// ---------------------------------------------------------------------------
// Outline Geometry Cache (WeakMap keyed by immutable InkObject reference)
// ---------------------------------------------------------------------------

interface CachedOutline {
  pointsLen: number;
  maxWidth: number;
  minWidth: number;
  preset: string;
  smoothing: number;
  nibAngle: number;
  result: StrokeOutlineResult;
}

const outlineCache = new WeakMap<InkObject, CachedOutline>();

export function getCachedStrokeOutline(
  stroke: InkObject,
  quality: 'balanced' | 'high' = 'high',
): StrokeOutlineResult {
  const cached = outlineCache.get(stroke);
  const nibAngle = stroke.nibAngle ?? 0;
  if (
    cached &&
    cached.pointsLen === stroke.points.length &&
    cached.maxWidth === stroke.maxWidth &&
    cached.minWidth === stroke.minWidth &&
    cached.preset === stroke.toolPreset &&
    cached.smoothing === stroke.smoothing &&
    cached.nibAngle === nibAngle
  ) {
    return cached.result;
  }
  const result = buildStrokeOutlineDetailed(stroke, {
    worldSpace: false,
    resolution: quality === 'high' ? 1 : 0.65,
  });
  outlineCache.set(stroke, {
    pointsLen: stroke.points.length,
    maxWidth: stroke.maxWidth,
    minWidth: stroke.minWidth,
    preset: stroke.toolPreset,
    smoothing: stroke.smoothing,
    nibAngle,
    result,
  });
  return result;
}

// ---------------------------------------------------------------------------
// Cached Procedural Graphite Paper-Grain Pattern for Pencil / Mechanical Pencil
// ---------------------------------------------------------------------------

const MAX_PATTERN_CACHE = 48;
const graphitePatternCache = new Map<string, CanvasPattern | null>();

function deterministicNoise(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function getGraphitePattern(
  ctx: CanvasRenderingContext2D,
  color: string,
  intensity: number,
  fineGrain: boolean,
): CanvasPattern | null {
  if (typeof document === 'undefined' || typeof ctx.createPattern !== 'function') {
    return null;
  }

  const bucket = Math.round(Math.max(0, Math.min(1, intensity)) * 10);
  const key = `${color}|${bucket}|${fineGrain ? 'f' : 'c'}`;
  if (graphitePatternCache.has(key)) {
    return graphitePatternCache.get(key) ?? null;
  }

  const rgb = parseColorRgb(color) ?? { r: 46, g: 52, b: 61 };
  const tileSize = 64;
  const tile = document.createElement('canvas');
  tile.width = tileSize;
  tile.height = tileSize;
  const tCtx = tile.getContext('2d');
  if (!tCtx || typeof tCtx.createImageData !== 'function') {
    return null;
  }

  const img = tCtx.createImageData(tileSize, tileSize);
  const data = img.data;
  const grainStrength = Math.max(0.15, Math.min(0.95, intensity));

  for (let y = 0; y < tileSize; y++) {
    for (let x = 0; x < tileSize; x++) {
      const idx = (y * tileSize + x) * 4;
      const n1 = deterministicNoise(x, y);
      const n2 = deterministicNoise(x >> 1, y >> 1);
      const tooth = fineGrain ? n1 * 0.72 + n2 * 0.28 : n1 * 0.5 + n2 * 0.5;
      // Paper valleys catch less graphite than peaks
      const threshold = grainStrength * 0.42;
      let coverage: number;
      if (tooth < threshold) {
        coverage = 0.16 + (tooth / Math.max(0.01, threshold)) * 0.35;
      } else {
        coverage = 0.62 + tooth * 0.38;
      }
      data[idx] = rgb.r;
      data[idx + 1] = rgb.g;
      data[idx + 2] = rgb.b;
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, coverage)) * 255);
    }
  }

  tCtx.putImageData(img, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');

  if (graphitePatternCache.size >= MAX_PATTERN_CACHE) {
    const firstKey = graphitePatternCache.keys().next().value;
    if (firstKey !== undefined) {
      graphitePatternCache.delete(firstKey);
    }
  }
  graphitePatternCache.set(key, pattern);
  return pattern;
}

function traceClosedPolygon(
  ctx: CanvasRenderingContext2D,
  polygon: readonly { x: number; y: number }[],
): void {
  if (polygon.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(polygon[0].x, polygon[0].y);
  for (let i = 1; i < polygon.length; i++) {
    ctx.lineTo(polygon[i].x, polygon[i].y);
  }
  ctx.closePath();
}

export interface InkRenderOptions {
  backgroundColor?: string;
  quality?: 'balanced' | 'high';
}

/**
 * Renders an `InkObject` in WORLD space onto `ctx` (assuming camera transform
 * is already active on `ctx`). Handles local translation, center-anchored
 * rotation, single-polygon fills, graphite paper-grain textures, and
 * background-aware highlighter compositing.
 */
export function renderInkStrokeToCanvas(
  ctx: CanvasRenderingContext2D,
  stroke: InkObject,
  options?: InkRenderOptions,
): void {
  if (!stroke.visible || stroke.points.length === 0) return;

  const outline = getCachedStrokeOutline(stroke, options?.quality ?? 'high');
  const { polygon, samples } = outline;
  if (polygon.length < 2) return;

  ctx.save();

  // Position & rotate in world space around object bounding-box center
  if (stroke.rotation !== 0) {
    const cx = stroke.x + stroke.width * 0.5;
    const cy = stroke.y + stroke.height * 0.5;
    ctx.translate(cx, cy);
    ctx.rotate(stroke.rotation);
    ctx.translate(-stroke.width * 0.5, -stroke.height * 0.5);
  } else {
    ctx.translate(stroke.x, stroke.y);
  }

  // Average pressure-derived opacity modulation for pencil/mechanical-pencil/brush
  let meanSampleOpacity = 1;
  if (samples.length > 0) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) {
      sum += samples[i].opacity;
    }
    meanSampleOpacity = sum / samples.length;
  }

  const preset = stroke.toolPreset;
  const darkBg = options?.backgroundColor
    ? isDarkColor(options.backgroundColor)
    : false;

  if (preset === 'highlighter') {
    // Single closed filled polygon — never self-darkens on overlapping sweeps
    if (darkBg) {
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.min(0.45, Math.max(0.24, stroke.opacity));
    } else {
      ctx.globalCompositeOperation =
        stroke.blendMode === 'normal' ? 'source-over' : 'multiply';
      ctx.globalAlpha = stroke.opacity;
    }
    ctx.fillStyle = stroke.color;
    traceClosedPolygon(ctx, polygon);
    ctx.fill();
  } else if (preset === 'marker') {
    // Single closed filled polygon with crisp felt-tip chroma (no self-overlap darkening)
    ctx.globalCompositeOperation =
      stroke.blendMode === 'multiply' && !darkBg ? 'multiply' : 'source-over';
    ctx.globalAlpha = stroke.opacity;
    ctx.fillStyle = stroke.color;
    traceClosedPolygon(ctx, polygon);
    ctx.fill();
  } else if (preset === 'pencil' || preset === 'mechanical-pencil') {
    // Tilt/pressure-responsive graphite clipped via cached procedural paper-grain pattern
    const texIntensity =
      stroke.textureIntensity ?? (preset === 'pencil' ? 0.65 : 0.28);
    const pattern = getGraphitePattern(
      ctx,
      stroke.color,
      texIntensity,
      preset === 'mechanical-pencil',
    );
    ctx.globalAlpha = Math.max(0.08, Math.min(1, stroke.opacity * meanSampleOpacity));
    ctx.fillStyle = pattern ?? stroke.color;
    traceClosedPolygon(ctx, polygon);
    ctx.fill();
  } else {
    // ballpoint, fountain, brush — crisp vector filled outline polygon
    ctx.globalCompositeOperation =
      stroke.blendMode === 'multiply' && !darkBg ? 'multiply' : 'source-over';
    ctx.globalAlpha = Math.max(0.08, Math.min(1, stroke.opacity * meanSampleOpacity));
    ctx.fillStyle = stroke.color;
    traceClosedPolygon(ctx, polygon);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Renders an active in-progress stroke on Layer 3 (interactive overlay) with
 * identical geometry to the committed stroke so pen-up causes zero visual shift.
 */
export function renderLiveStrokeToCanvas(
  ctx: CanvasRenderingContext2D,
  worldPoints: readonly InkPoint[],
  pen: PenToolSettings,
  camera: Camera,
  viewport: ViewportSize,
  backgroundColor?: string,
): void {
  if (worldPoints.length === 0) return;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const t0 = worldPoints[0].timestamp;

  for (let i = 0; i < worldPoints.length; i++) {
    const p = worldPoints[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const localPoints: InkPoint[] = new Array(worldPoints.length);
  for (let i = 0; i < worldPoints.length; i++) {
    const p = worldPoints[i];
    localPoints[i] = {
      x: p.x - minX,
      y: p.y - minY,
      pressure: pen.pressureEnabled ? p.pressure : 0.5,
      tiltX: pen.tiltEnabled ? p.tiltX : 0,
      tiltY: pen.tiltEnabled ? p.tiltY : 0,
      timestamp: Math.max(0, p.timestamp - t0),
    };
  }

  const maxWidth = Math.max(0.5, pen.size);
  const clampedMinRatio = pen.minWidthRatio < 0.05 ? 0.05 : pen.minWidthRatio > 1 ? 1 : pen.minWidthRatio;
  const minWidth = Math.max(0.25, maxWidth * clampedMinRatio);
  const clampedOpacity = pen.opacity < 0.05 ? 0.05 : pen.opacity > 1 ? 1 : pen.opacity;

  const tempStroke: InkObject = {
    id: '__live_stroke__',
    type: 'ink',
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    rotation: 0,
    zIndex: 0,
    layerId: 'layer-default',
    locked: false,
    visible: true,
    opacity: clampedOpacity,
    createdAt: '',
    updatedAt: '',
    points: localPoints,
    toolPreset: pen.tool,
    color: pen.color,
    minWidth,
    maxWidth,
    smoothing: pen.smoothing,
    streamline: pen.streamline,
    pressureCurve: pen.pressureCurve.points
      ? {
          ...pen.pressureCurve,
          points: [
            { ...pen.pressureCurve.points[0] },
            { ...pen.pressureCurve.points[1] },
            { ...pen.pressureCurve.points[2] },
            { ...pen.pressureCurve.points[3] },
          ] as [Point, Point, Point, Point],
        }
      : { ...pen.pressureCurve },
    taper: { ...pen.taper },
    blendMode: pen.blendMode,
    nibAngle: pen.nibAngle,
    textureIntensity: pen.textureIntensity,
  };

  ctx.save();
  ctx.translate(viewport.width * 0.5, viewport.height * 0.5);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);
  renderInkStrokeToCanvas(ctx, tempStroke, {
    backgroundColor,
    quality: worldPoints.length > 160 ? 'balanced' : 'high',
  });
  ctx.restore();
}
