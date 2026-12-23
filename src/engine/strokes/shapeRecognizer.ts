/**
 * Tessera Pure Geometric Shape Recognizer
 *
 * Classifies freehand polylines into crisp Schema v1 `ShapeObject`, `LineObject`,
 * or `ArrowObject` instances with zero DOM/Canvas dependencies.
 *
 * Supported shapes:
 * - Open strokes: `line`, `arrow` (single-barb and two-barb single-stroke arrows)
 * - Closed strokes: `circle`, `ellipse`, `rectangle`, `rounded-rectangle`,
 *   `triangle`, `diamond`, `pentagon`, `hexagon`
 */

import type {
  ArrowheadStyle,
  ArrowObject,
  Bounds,
  InkObject,
  LineObject,
  Point,
  ShapeObject,
} from '../../types/document';
import { createId } from '../../utils/documentFactory';
import { localToWorldPoint, pointToSegmentDistance } from '../geometry';

export type RecognizedShapeKind =
  | 'line'
  | 'arrow'
  | 'circle'
  | 'ellipse'
  | 'rectangle'
  | 'rounded-rectangle'
  | 'triangle'
  | 'diamond'
  | 'pentagon'
  | 'hexagon';

export interface ShapeRecognitionStyle {
  color: string;
  strokeWidth: number;
  opacity: number;
  zIndex: number;
  layerId?: string;
  endArrowhead?: ArrowheadStyle;
  clampBounds?: Bounds;
  /** Current camera zoom (defaults to 1) so minimum stroke thresholds track screen pixels. */
  zoom?: number;
}

export interface RecognizedShapeResult {
  kind: RecognizedShapeKind;
  label: string;
  confidence: number;
  object: ShapeObject | LineObject | ArrowObject;
}

const MIN_POINTS = 3;
const MIN_PATH_LENGTH = 36;
const MIN_BBOX_DIAG = 32;
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

const SHAPE_LABELS: Record<RecognizedShapeKind, string> = {
  line: 'Line',
  arrow: 'Arrow',
  circle: 'Circle',
  ellipse: 'Ellipse',
  rectangle: 'Rectangle',
  'rounded-rectangle': 'Rounded Rectangle',
  triangle: 'Triangle',
  diamond: 'Diamond',
  pentagon: 'Pentagon',
  hexagon: 'Hexagon',
};

// ---------------------------------------------------------------------------
// Geometry & Vector Helpers
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= TAU;
  while (a <= -Math.PI) a += TAU;
  return a;
}

function snapAngleToStep(rad: number, stepRad: number, thresholdRad: number): number {
  const nearest = Math.round(rad / stepRad) * stepRad;
  return Math.abs(normalizeAngle(rad - nearest)) <= thresholdRad ? normalizeAngle(nearest) : normalizeAngle(rad);
}

function computePathLength(pts: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += dist(pts[i - 1], pts[i]);
  }
  return total;
}

function computePointsBounds(pts: readonly Point[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function computeCentroid(pts: readonly Point[]): Point {
  if (pts.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / pts.length, y: sy / pts.length };
}

function dedupePoints(pts: readonly Point[], minStep = 0.5): Point[] {
  if (pts.length <= 1) return pts.map((p) => ({ x: p.x, y: p.y }));
  const out: Point[] = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 1; i < pts.length - 1; i++) {
    if (dist(pts[i], out[out.length - 1]) >= minStep) {
      out.push({ x: pts[i].x, y: pts[i].y });
    }
  }
  const last = pts[pts.length - 1];
  if (dist(last, out[out.length - 1]) >= 1e-3 || out.length === 1) {
    out.push({ x: last.x, y: last.y });
  }
  return out;
}

/**
 * Resamples a polyline to uniform arc-length spacing.
 */
function resamplePolyline(pts: readonly Point[], targetCount: number): Point[] {
  const count = Math.max(2, targetCount);
  const totalLen = computePathLength(pts);
  if (totalLen <= 1e-6) return pts.map((p) => ({ x: p.x, y: p.y }));

  const step = totalLen / (count - 1);
  const out: Point[] = [{ x: pts[0].x, y: pts[0].y }];
  let accum = 0;
  let i = 1;
  let prev: Point = { x: pts[0].x, y: pts[0].y };

  while (i < pts.length && out.length < count - 1) {
    const curr = pts[i];
    const segLen = dist(prev, curr);
    if (segLen <= 1e-9) {
      i++;
      continue;
    }
    if (accum + segLen >= step) {
      const t = (step - accum) / segLen;
      const nextPt: Point = {
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
      };
      out.push(nextPt);
      prev = nextPt;
      accum = 0;
    } else {
      accum += segLen;
      prev = curr;
      i++;
    }
  }

  const last = pts[pts.length - 1];
  while (out.length < count) {
    out.push({ x: last.x, y: last.y });
  }
  return out;
}

function perpendicularDistanceToLine(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-9) return dist(p, a);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}

function computePolygonSignedArea(poly: readonly Point[]): number {
  let sum = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function computeConvexHull(pts: readonly Point[]): Point[] {
  if (pts.length < 3) return [...pts];
  const sorted = [...pts].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function douglasPeucker(pts: readonly Point[], epsilon: number): Point[] {
  if (pts.length <= 2) return pts.map((p) => ({ x: p.x, y: p.y }));
  let maxDist = -1;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDistance(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = douglasPeucker(pts.slice(0, maxIdx + 1), epsilon);
    const right = douglasPeucker(pts.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [{ x: first.x, y: first.y }, { x: last.x, y: last.y }];
}

function distanceToClosedPolygonEdges(p: Point, verts: readonly Point[]): number {
  let best = Infinity;
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const d = pointToSegmentDistance(p, verts[i], verts[(i + 1) % n]);
    if (d < best) best = d;
  }
  return best;
}

function computePolygonFitErrors(
  samples: readonly Point[],
  idealVerts: readonly Point[],
  scaleRef: number,
): { rms: number; max: number } {
  if (samples.length === 0 || scaleRef <= 1e-6) {
    return { rms: Infinity, max: Infinity };
  }
  let sumSq = 0;
  let maxD = 0;
  for (const p of samples) {
    const d = distanceToClosedPolygonEdges(p, idealVerts);
    sumSq += d * d;
    if (d > maxD) maxD = d;
  }
  return {
    rms: Math.sqrt(sumSq / samples.length) / scaleRef,
    max: maxD / scaleRef,
  };
}

function makeShapeVerts(
  center: Point,
  width: number,
  height: number,
  rotation: number,
  localVerts: readonly Point[],
): Point[] {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return localVerts.map((v) => {
    const lx = v.x - hw;
    const ly = v.y - hh;
    return {
      x: center.x + lx * cos - ly * sin,
      y: center.y + lx * sin + ly * cos,
    };
  });
}

function interiorAngle(prev: Point, curr: Point, next: Point): number {
  const ux = prev.x - curr.x;
  const uy = prev.y - curr.y;
  const vx = next.x - curr.x;
  const vy = next.y - curr.y;
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu <= 1e-6 || lv <= 1e-6) return Math.PI;
  const cos = clamp((ux * vx + uy * vy) / (lu * lv), -1, 1);
  return Math.acos(cos);
}

function simplifyClosedPolygon(
  loopPts: readonly Point[],
  centroid: Point,
  bboxDiag: number,
  invZoom: number,
): Point[] {
  // Rotate loop to start at the point furthest from centroid to prevent fake mid-edge corners
  let farIdx = 0;
  let farDist = -1;
  for (let i = 0; i < loopPts.length; i++) {
    const d = dist(loopPts[i], centroid);
    if (d > farDist) {
      farDist = d;
      farIdx = i;
    }
  }
  const rotated: Point[] = [];
  for (let i = 0; i < loopPts.length; i++) {
    rotated.push(loopPts[(farIdx + i) % loopPts.length]);
  }
  rotated.push({ x: rotated[0].x, y: rotated[0].y });

  const loopBounds = computePointsBounds(loopPts);
  const minDim = Math.min(loopBounds.width, loopBounds.height);
  const epsilon = Math.max(
    3 * invZoom,
    Math.min(0.045 * bboxDiag, 0.28 * Math.max(8 * invZoom, minDim)),
  );
  const rawVerts = douglasPeucker(rotated, epsilon);
  const verts = rawVerts.slice(0, -1); // remove duplicate closing vertex

  // Iteratively merge overly close vertices and nearly-collinear vertices
  const minEdge = Math.max(
    6 * invZoom,
    Math.min(0.12 * bboxDiag, 0.35 * Math.max(8 * invZoom, minDim)),
  );
  const minTurnRad = 22 * DEG;
  let changed = true;
  while (changed && verts.length > 3) {
    changed = false;
    // Merge short edges
    for (let i = 0; i < verts.length; i++) {
      const nextIdx = (i + 1) % verts.length;
      if (dist(verts[i], verts[nextIdx]) < minEdge) {
        const merged: Point = {
          x: (verts[i].x + verts[nextIdx].x) * 0.5,
          y: (verts[i].y + verts[nextIdx].y) * 0.5,
        };
        verts[i] = merged;
        verts.splice(nextIdx, 1);
        changed = true;
        break;
      }
    }
    if (changed || verts.length <= 3) continue;

    // Remove nearly collinear vertices (exterior turn < minTurnRad => interior > 180 - minTurnRad)
    let flatIdx = -1;
    let smallestTurn = Infinity;
    for (let i = 0; i < verts.length; i++) {
      const prev = verts[(i - 1 + verts.length) % verts.length];
      const curr = verts[i];
      const next = verts[(i + 1) % verts.length];
      const turn = Math.PI - interiorAngle(prev, curr, next);
      if (turn < minTurnRad && turn < smallestTurn) {
        smallestTurn = turn;
        flatIdx = i;
      }
    }
    if (flatIdx >= 0) {
      verts.splice(flatIdx, 1);
      changed = true;
    }
  }

  // Ensure consistent CCW winding
  if (verts.length >= 3 && computePolygonSignedArea(verts) < 0) {
    verts.reverse();
  }
  return verts;
}

// ---------------------------------------------------------------------------
// Object Builders & Paper Clamping
// ---------------------------------------------------------------------------

function clampPoint(p: Point, bounds: Bounds): Point {
  return {
    x: clamp(p.x, bounds.x, bounds.x + bounds.width),
    y: clamp(p.y, bounds.y, bounds.y + bounds.height),
  };
}

function clampShapeToBounds(
  center: Point,
  width: number,
  height: number,
  rotation: number,
  bounds: Bounds,
): { x: number; y: number; width: number; height: number } {
  const absCos = Math.abs(Math.cos(rotation));
  const absSin = Math.abs(Math.sin(rotation));
  let w = Math.max(4, width);
  let h = Math.max(4, height);
  let rotHalfW = (w * absCos + h * absSin) * 0.5;
  let rotHalfH = (w * absSin + h * absCos) * 0.5;

  // Shrink uniformly if rotated extent exceeds bounds
  const scaleX = rotHalfW * 2 > bounds.width ? Math.max(0.01, bounds.width / (rotHalfW * 2)) : 1;
  const scaleY = rotHalfH * 2 > bounds.height ? Math.max(0.01, bounds.height / (rotHalfH * 2)) : 1;
  const scale = Math.min(scaleX, scaleY);
  if (scale < 1) {
    w = Math.max(4, w * scale);
    h = Math.max(4, h * scale);
    rotHalfW = (w * absCos + h * absSin) * 0.5;
    rotHalfH = (w * absSin + h * absCos) * 0.5;
  }

  const minCx = bounds.x + rotHalfW;
  const maxCx = bounds.x + bounds.width - rotHalfW;
  const minCy = bounds.y + rotHalfH;
  const maxCy = bounds.y + bounds.height - rotHalfH;

  const cx = minCx <= maxCx ? clamp(center.x, minCx, maxCx) : bounds.x + bounds.width * 0.5;
  const cy = minCy <= maxCy ? clamp(center.y, minCy, maxCy) : bounds.y + bounds.height * 0.5;

  return { x: cx - w * 0.5, y: cy - h * 0.5, width: w, height: h };
}

function buildLineOrArrowObject(
  type: 'line' | 'arrow',
  startWorld: Point,
  endWorld: Point,
  style: ShapeRecognitionStyle,
): LineObject | ArrowObject {
  const s = style.clampBounds ? clampPoint(startWorld, style.clampBounds) : startWorld;
  const e = style.clampBounds ? clampPoint(endWorld, style.clampBounds) : endWorld;
  const minX = Math.min(s.x, e.x);
  const minY = Math.min(s.y, e.y);
  const now = new Date().toISOString();
  const base = {
    id: createId(),
    x: minX,
    y: minY,
    width: Math.max(1, Math.abs(e.x - s.x)),
    height: Math.max(1, Math.abs(e.y - s.y)),
    rotation: 0,
    zIndex: style.zIndex,
    layerId: style.layerId ?? 'layer-default',
    locked: false,
    visible: true,
    opacity: clamp(style.opacity, 0.05, 1),
    createdAt: now,
    updatedAt: now,
    startPoint: { x: s.x - minX, y: s.y - minY },
    endPoint: { x: e.x - minX, y: e.y - minY },
    stroke: style.color,
    strokeWidth: clamp(style.strokeWidth, 1, 24),
    strokeStyle: 'solid' as const,
    startArrowhead: 'none' as ArrowheadStyle,
    endArrowhead:
      type === 'arrow'
        ? style.endArrowhead && style.endArrowhead !== 'none'
          ? style.endArrowhead
          : ('filled-arrow' as ArrowheadStyle)
        : ('none' as ArrowheadStyle),
    metadata: { drawnShape: true },
  };
  return type === 'arrow'
    ? ({ ...base, type: 'arrow' } as ArrowObject)
    : ({ ...base, type: 'line' } as LineObject);
}

function buildShapeObject(
  shapeKind: ShapeObject['shapeKind'],
  center: Point,
  width: number,
  height: number,
  rotation: number,
  style: ShapeRecognitionStyle,
  extra?: { cornerRadius?: number; polygonSides?: number },
): ShapeObject {
  const normalizedRot = normalizeAngle(rotation);
  const geom = style.clampBounds
    ? clampShapeToBounds(center, width, height, normalizedRot, style.clampBounds)
    : {
        x: center.x - width * 0.5,
        y: center.y - height * 0.5,
        width: Math.max(4, width),
        height: Math.max(4, height),
      };
  const now = new Date().toISOString();
  return {
    id: createId(),
    type: 'shape',
    shapeKind,
    ...(extra?.polygonSides !== undefined ? { polygonSides: extra.polygonSides } : {}),
    x: geom.x,
    y: geom.y,
    width: geom.width,
    height: geom.height,
    rotation: normalizedRot,
    zIndex: style.zIndex,
    layerId: style.layerId ?? 'layer-default',
    locked: false,
    visible: true,
    opacity: clamp(style.opacity, 0.05, 1),
    createdAt: now,
    updatedAt: now,
    fill: 'transparent',
    stroke: style.color,
    strokeWidth: clamp(style.strokeWidth, 1, 24),
    strokeStyle: 'solid',
    cornerRadius: extra?.cornerRadius ?? 0,
    metadata: { drawnShape: true },
  };
}

// ---------------------------------------------------------------------------
// Open Stroke Recognizers (Line & Arrow)
// ---------------------------------------------------------------------------

function tryRecognizeLine(
  samples: readonly Point[],
  style: ShapeRecognitionStyle,
  invZoom: number,
): RecognizedShapeResult | null {
  const start = samples[0];
  const end = samples[samples.length - 1];
  const chordLen = dist(start, end);
  if (chordLen < 36 * invZoom) return null;

  const pathLen = computePathLength(samples);
  if (chordLen / Math.max(1e-6, pathLen) < 0.94) return null;

  let maxDev = 0;
  let sumSq = 0;
  for (const p of samples) {
    const d = perpendicularDistanceToLine(p, start, end);
    if (d > maxDev) maxDev = d;
    sumSq += d * d;
  }
  const rmsDev = Math.sqrt(sumSq / samples.length);

  if (maxDev > Math.max(6 * invZoom, 0.055 * chordLen)) return null;
  if (rmsDev > Math.max(3.5 * invZoom, 0.03 * chordLen)) return null;

  const rawAngle = Math.atan2(end.y - start.y, end.x - start.x);
  const snappedAngle = snapAngleToStep(rawAngle, Math.PI / 4, 6 * DEG);
  const mid: Point = { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 };
  const half = chordLen * 0.5;
  const sOut: Point = {
    x: mid.x - Math.cos(snappedAngle) * half,
    y: mid.y - Math.sin(snappedAngle) * half,
  };
  const eOut: Point = {
    x: mid.x + Math.cos(snappedAngle) * half,
    y: mid.y + Math.sin(snappedAngle) * half,
  };

  const confidence = clamp(1 - rmsDev / Math.max(1, 0.06 * chordLen), 0.5, 1);
  return {
    kind: 'line',
    label: SHAPE_LABELS.line,
    confidence,
    object: buildLineOrArrowObject('line', sOut, eOut, style),
  };
}

function tryRecognizeArrow(
  samples: readonly Point[],
  style: ShapeRecognitionStyle,
  invZoom: number,
): RecognizedShapeResult | null {
  const m = samples.length;
  if (m < 10) return null;

  const start = samples[0];
  const minK = Math.floor(m * 0.35);
  const maxK = Math.floor(m * 0.92);
  if (maxK <= minK) return null;

  // Find the furthest shaft tip distance, then pick the FIRST occurrence near that max
  // so retraced two-barb arrows (shaft -> barb1 -> tip -> barb2) lock onto the first tip visit.
  let maxDist = -1;
  for (let i = minK; i <= maxK; i++) {
    const d = dist(start, samples[i]);
    if (d > maxDist) maxDist = d;
  }
  const tipTol = Math.max(3 * invZoom, 0.03 * maxDist);
  let bestK = -1;
  for (let i = minK; i <= maxK; i++) {
    const d = dist(start, samples[i]);
    if (d >= maxDist - tipTol) {
      bestK = i;
      // Advance to the peak within this local visit
      while (bestK + 1 <= maxK && dist(start, samples[bestK + 1]) > dist(start, samples[bestK])) {
        bestK++;
      }
      break;
    }
  }
  if (bestK < 2 || bestK >= m - 2) return null;

  const tip = samples[bestK];
  const shaftSamples = samples.slice(0, bestK + 1);
  const tailSamples = samples.slice(bestK);

  const shaftLen = dist(start, tip);
  if (shaftLen < 40 * invZoom) return null;

  const shaftPathLen = computePathLength(shaftSamples);
  if (shaftLen / Math.max(1e-6, shaftPathLen) < 0.92) return null;

  let maxShaftDev = 0;
  let sumSq = 0;
  for (const p of shaftSamples) {
    const d = perpendicularDistanceToLine(p, start, tip);
    if (d > maxShaftDev) maxShaftDev = d;
    sumSq += d * d;
  }
  const rmsShaftDev = Math.sqrt(sumSq / shaftSamples.length);
  if (maxShaftDev > Math.max(7 * invZoom, 0.065 * shaftLen)) return null;
  if (rmsShaftDev > Math.max(4 * invZoom, 0.035 * shaftLen)) return null;

  // Backward unit vector along shaft (pointing back from tip toward start)
  const dirX = (tip.x - start.x) / shaftLen;
  const dirY = (tip.y - start.y) / shaftLen;
  const backX = -dirX;
  const backY = -dirY;
  // Perpendicular normal
  const normX = -dirY;
  const normY = dirX;

  let matched = false;
  let arrowScore = 0.78;
  const minBarbLen = 10 * invZoom;

  // Case A: Single-barb tail (simplified tail has 1 segment B -> C)
  const tailLen = computePathLength(tailSamples);
  const tailEnd = tailSamples[tailSamples.length - 1];
  const barbLen = dist(tip, tailEnd);
  if (barbLen >= minBarbLen && barbLen <= 0.42 * shaftLen) {
    const vx = tailEnd.x - tip.x;
    const vy = tailEnd.y - tip.y;
    const cosAngle = clamp((vx * backX + vy * backY) / barbLen, -1, 1);
    const angleDeg = Math.acos(cosAngle) / DEG;
    if (angleDeg >= 15 && angleDeg <= 55) {
      let maxBarbDev = 0;
      for (const p of tailSamples) {
        const d = pointToSegmentDistance(p, tip, tailEnd);
        if (d > maxBarbDev) maxBarbDev = d;
      }
      if (maxBarbDev <= Math.max(5 * invZoom, 0.15 * barbLen) && tailLen <= barbLen * 1.35) {
        matched = true;
        arrowScore = clamp(0.85 - maxBarbDev / Math.max(10 * invZoom, barbLen * 2), 0.6, 0.95);
      }
    }
  }

  // Case B: Two-barb tail (extremes on opposite sides of shaft, both pointing behind tip)
  if (!matched && tailSamples.length >= 4) {
    let posBest: Point | null = null;
    let posMaxPerp = 0;
    let negBest: Point | null = null;
    let negMaxPerp = 0;

    for (let i = 1; i < tailSamples.length; i++) {
      const p = tailSamples[i];
      const rx = p.x - tip.x;
      const ry = p.y - tip.y;
      const perp = rx * normX + ry * normY;
      if (perp > posMaxPerp) {
        posMaxPerp = perp;
        posBest = p;
      }
      if (perp < -negMaxPerp) {
        negMaxPerp = -perp;
        negBest = p;
      }
    }

    if (posBest && negBest) {
      const pVecX = posBest.x - tip.x;
      const pVecY = posBest.y - tip.y;
      const nVecX = negBest.x - tip.x;
      const nVecY = negBest.y - tip.y;
      const pLen = Math.hypot(pVecX, pVecY);
      const nLen = Math.hypot(nVecX, nVecY);
      const pBack = pVecX * backX + pVecY * backY;
      const nBack = nVecX * backX + nVecY * backY;

      if (
        pBack > 0 &&
        nBack > 0 &&
        pLen >= minBarbLen &&
        nLen >= minBarbLen &&
        pLen <= 0.48 * shaftLen &&
        nLen <= 0.48 * shaftLen
      ) {
        const pAngleDeg = Math.acos(clamp(pBack / pLen, -1, 1)) / DEG;
        const nAngleDeg = Math.acos(clamp(nBack / nLen, -1, 1)) / DEG;
        const maxBarb = Math.max(pLen, nLen);
        const minBarb = Math.min(pLen, nLen);
        if (
          pAngleDeg >= 14 &&
          pAngleDeg <= 62 &&
          nAngleDeg >= 14 &&
          nAngleDeg <= 62 &&
          minBarb / maxBarb >= 0.45 &&
          tailLen <= 3.6 * maxBarb
        ) {
          matched = true;
          arrowScore = 0.88;
        }
      }
    }
  }

  if (!matched) return null;

  const rawAngle = Math.atan2(tip.y - start.y, tip.x - start.x);
  const snappedAngle = snapAngleToStep(rawAngle, Math.PI / 4, 6 * DEG);
  const eOut: Point = {
    x: start.x + Math.cos(snappedAngle) * shaftLen,
    y: start.y + Math.sin(snappedAngle) * shaftLen,
  };

  return {
    kind: 'arrow',
    label: SHAPE_LABELS.arrow,
    confidence: arrowScore,
    object: buildLineOrArrowObject('arrow', start, eOut, style),
  };
}

// ---------------------------------------------------------------------------
// Closed Loop Classification & Model Competition
// ---------------------------------------------------------------------------

function extractClosedLoop(
  samples: readonly Point[],
  bboxDiag: number,
  invZoom: number,
): Point[] | null {
  const m = samples.length;
  const totalLen = computePathLength(samples);
  if (totalLen < 1.85 * bboxDiag) return null;

  // 1. Direct end-to-end closure
  const endGap = dist(samples[0], samples[m - 1]);
  let loop: Point[] | null = null;
  if (endGap <= Math.max(24 * invZoom, 0.25 * bboxDiag)) {
    loop = samples.slice(0, m - 1);
  } else {
    // 2. Overshoot / self-intersection closure
    const iMax = Math.floor(m * 0.22);
    const jMin = Math.ceil(m * 0.78);
    let bestI = -1;
    let bestJ = -1;
    let bestD = Infinity;
    for (let i = 0; i <= iMax; i++) {
      for (let j = jMin; j < m; j++) {
        const d = dist(samples[i], samples[j]);
        if (d < bestD) {
          bestD = d;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestI >= 0 && bestJ > bestI && bestD <= Math.max(20 * invZoom, 0.2 * bboxDiag)) {
      const candidate = samples.slice(bestI, bestJ);
      const trimmedLen = computePathLength(candidate);
      if (trimmedLen >= 0.75 * totalLen && trimmedLen >= 1.85 * bboxDiag) {
        loop = candidate;
      }
    }
  }

  if (!loop || loop.length < 6) return null;

  // Verify simple convex-like loop: winding number ~1 and solidity >= 0.78
  const centroid = computeCentroid(loop);
  let totalAngle = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const angA = Math.atan2(a.y - centroid.y, a.x - centroid.x);
    const angB = Math.atan2(b.y - centroid.y, b.x - centroid.x);
    totalAngle += normalizeAngle(angB - angA);
  }
  const winding = Math.abs(totalAngle) / TAU;
  if (winding < 0.78 || winding > 1.35) return null;

  const loopArea = Math.abs(computePolygonSignedArea(loop));
  const hull = computeConvexHull(loop);
  const hullArea = Math.abs(computePolygonSignedArea(hull));
  if (hullArea <= 1e-3 || loopArea / hullArea < 0.78) return null;

  return loop;
}

interface CandidateFit {
  kind: RecognizedShapeKind;
  rms: number;
  max: number;
  tieBias: number; // smaller favors simpler canonical shapes (circle, rect, triangle)
  build: (style: ShapeRecognitionStyle) => ShapeObject;
}

function evaluateEllipseOrCircle(loop: readonly Point[], centroid: Point): CandidateFit {
  // 2x2 covariance matrix
  let cxx = 0;
  let cxy = 0;
  let cyy = 0;
  for (const p of loop) {
    const dx = p.x - centroid.x;
    const dy = p.y - centroid.y;
    cxx += dx * dx;
    cxy += dx * dy;
    cyy += dy * dy;
  }
  cxx /= loop.length;
  cxy /= loop.length;
  cyy /= loop.length;

  let theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  let cosT = Math.cos(theta);
  let sinT = Math.sin(theta);

  // Project onto principal axes to measure bounding semi-axes
  const project = (c: number, s: number) => {
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of loop) {
      const dx = p.x - centroid.x;
      const dy = p.y - centroid.y;
      const u = dx * c + dy * s;
      const v = -dx * s + dy * c;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    return {
      minU,
      maxU,
      minV,
      maxV,
      rx: Math.max(2, (maxU - minU) * 0.5),
      ry: Math.max(2, (maxV - minV) * 0.5),
      midU: (minU + maxU) * 0.5,
      midV: (minV + maxV) * 0.5,
    };
  };

  let proj = project(cosT, sinT);
  let center: Point = {
    x: centroid.x + proj.midU * cosT - proj.midV * sinT,
    y: centroid.y + proj.midU * sinT + proj.midV * cosT,
  };

  const aspect = Math.min(proj.rx, proj.ry) / Math.max(proj.rx, proj.ry);
  if (aspect >= 0.85) {
    // Circle fit
    let sumR = 0;
    for (const p of loop) sumR += dist(p, center);
    const r = Math.max(2, sumR / loop.length);
    let sumSq = 0;
    let maxErr = 0;
    for (const p of loop) {
      const d = Math.abs(dist(p, center) - r);
      sumSq += d * d;
      if (d > maxErr) maxErr = d;
    }
    return {
      kind: 'circle',
      rms: Math.sqrt(sumSq / loop.length) / r,
      max: maxErr / r,
      tieBias: 0,
      build: (style) => buildShapeObject('circle', center, r * 2, r * 2, 0, style),
    };
  }

  // Ellipse fit: snap orientation to 0 if within ±10° of horizontal or vertical
  const normTheta = normalizeAngle(theta);
  const absTheta = Math.abs(normTheta);
  let rx = proj.rx;
  let ry = proj.ry;
  let finalTheta = normTheta;
  if (absTheta <= 10 * DEG || Math.abs(absTheta - Math.PI) <= 10 * DEG) {
    finalTheta = 0;
    proj = project(1, 0);
    rx = proj.rx;
    ry = proj.ry;
    center = { x: centroid.x + proj.midU, y: centroid.y + proj.midV };
  } else if (Math.abs(absTheta - Math.PI * 0.5) <= 10 * DEG) {
    finalTheta = 0;
    proj = project(1, 0);
    rx = proj.rx;
    ry = proj.ry;
    center = { x: centroid.x + proj.midU, y: centroid.y + proj.midV };
  }

  // Approximate radial distance to ellipse boundary
  cosT = Math.cos(finalTheta);
  sinT = Math.sin(finalTheta);
  const meanR = (rx + ry) * 0.5;
  let sumSq = 0;
  let maxErr = 0;
  for (const p of loop) {
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    const u = dx * cosT + dy * sinT;
    const v = -dx * sinT + dy * cosT;
    const ang = Math.atan2(v / ry, u / rx);
    const ex = rx * Math.cos(ang);
    const ey = ry * Math.sin(ang);
    const d = Math.hypot(u - ex, v - ey);
    sumSq += d * d;
    if (d > maxErr) maxErr = d;
  }

  return {
    kind: 'ellipse',
    rms: Math.sqrt(sumSq / loop.length) / meanR,
    max: maxErr / meanR,
    tieBias: 0.004,
    build: (style) => buildShapeObject('ellipse', center, rx * 2, ry * 2, finalTheta, style),
  };
}

function evaluateTriangle(loop: readonly Point[], verts: readonly Point[]): CandidateFit | null {
  if (verts.length !== 3) return null;
  const sides = [dist(verts[0], verts[1]), dist(verts[1], verts[2]), dist(verts[2], verts[0])];
  const maxSide = Math.max(...sides);
  const minSide = Math.min(...sides);
  if (minSide < 0.22 * maxSide) return null;

  for (let i = 0; i < 3; i++) {
    const ang = interiorAngle(verts[(i + 2) % 3], verts[i], verts[(i + 1) % 3]) / DEG;
    if (ang < 20 || ang > 140) return null;
  }

  // Try each vertex as the apex of Tessera's isosceles triangle: (w/2, 0), (w, h), (0, h)
  let best: {
    center: Point;
    width: number;
    height: number;
    rotation: number;
    rms: number;
    max: number;
    axisAligned: boolean;
  } | null = null;

  for (let a = 0; a < 3; a++) {
    const apex = verts[a];
    const b1 = verts[(a + 1) % 3];
    const b2 = verts[(a + 2) % 3];
    const baseMid: Point = { x: (b1.x + b2.x) * 0.5, y: (b1.y + b2.y) * 0.5 };
    const bdx = b2.x - b1.x;
    const bdy = b2.y - b1.y;
    const width = Math.max(8, Math.hypot(bdx, bdy));
    const ux = bdx / Math.max(1e-6, width);
    const uy = bdy / Math.max(1e-6, width);
    // Perpendicular unit normal pointing from base toward apex
    let nx = -uy;
    let ny = ux;
    const toApexX = apex.x - baseMid.x;
    const toApexY = apex.y - baseMid.y;
    if (toApexX * nx + toApexY * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const height = Math.max(8, toApexX * nx + toApexY * ny);
    // Local +Y points from apex toward base (direction -n)
    const rawRot = Math.atan2(-ny, -nx) - Math.PI * 0.5;
    const snappedRot = snapAngleToStep(rawRot, Math.PI * 0.5, 12 * DEG);
    const center: Point = {
      x: baseMid.x + nx * height * 0.5,
      y: baseMid.y + ny * height * 0.5,
    };

    const idealLocal: Point[] = [
      { x: width * 0.5, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ];
    const idealWorld = makeShapeVerts(center, width, height, snappedRot, idealLocal);
    const scaleRef = Math.max(1, (width + height) * 0.25);
    const errs = computePolygonFitErrors(loop, idealWorld, scaleRef);

    if (errs.rms > 0.105 || errs.max > 0.24) continue;

    // Always prefer valid axis-aligned bases (0, ±90°, ±180°) over slanted ones,
    // and break ties among axis-aligned bases in favor of upright rotation 0.
    const axisAligned = Math.abs(Math.sin(snappedRot * 2)) < 1e-3;
    const candidate = {
      center,
      width,
      height,
      rotation: snappedRot,
      rms: errs.rms,
      max: errs.max,
      axisAligned,
    };
    if (!best) {
      best = candidate;
    } else if (candidate.axisAligned && !best.axisAligned) {
      best = candidate;
    } else if (candidate.axisAligned === best.axisAligned) {
      const score = candidate.rms + (Math.abs(candidate.rotation) < 1e-3 ? 0 : 0.004);
      const bestScore = best.rms + (Math.abs(best.rotation) < 1e-3 ? 0 : 0.004);
      if (score < bestScore) {
        best = candidate;
      }
    }
  }

  if (!best) return null;

  const chosen = best;
  return {
    kind: 'triangle',
    rms: chosen.rms,
    max: chosen.max,
    tieBias: 0,
    build: (style) =>
      buildShapeObject('triangle', chosen.center, chosen.width, chosen.height, chosen.rotation, style),
  };
}

function evaluateQuad(loop: readonly Point[], verts: readonly Point[]): CandidateFit | null {
  if (verts.length !== 4) return null;

  // --- Diamond candidate ---
  let diamondFit: CandidateFit | null = null;
  let diagAxisAligned = false;
  {
    const d1x = verts[2].x - verts[0].x;
    const d1y = verts[2].y - verts[0].y;
    const d2x = verts[3].x - verts[1].x;
    const d2y = verts[3].y - verts[1].y;
    const l1 = Math.hypot(d1x, d1y);
    const l2 = Math.hypot(d2x, d2y);
    if (l1 > 10 && l2 > 10) {
      const diagAngle = Math.acos(clamp(Math.abs(d1x * d2x + d1y * d2y) / (l1 * l2), 0, 1)) / DEG;
      if (diagAngle >= 70 && diagAngle <= 110) {
        const center = computeCentroid(verts);
        const a1 = Math.abs(Math.cos(Math.atan2(d1y, d1x)));
        const a2 = Math.abs(Math.cos(Math.atan2(d2y, d2x)));
        const horizDiag = a1 >= a2 ? { x: d1x, y: d1y, len: l1 } : { x: d2x, y: d2y, len: l2 };
        const vertLen = a1 >= a2 ? l2 : l1;
        const rawAngle = Math.atan2(horizDiag.y, horizDiag.x);
        const folded = normalizeAngle(rawAngle > Math.PI * 0.5 ? rawAngle - Math.PI : rawAngle < -Math.PI * 0.5 ? rawAngle + Math.PI : rawAngle);
        const snappedRot = Math.abs(folded) <= 12 * DEG ? 0 : folded;
        diagAxisAligned = Math.abs(folded) <= 15 * DEG;

        const w = horizDiag.len;
        const h = vertLen;
        const idealWorld = makeShapeVerts(center, w, h, snappedRot, [
          { x: w * 0.5, y: 0 },
          { x: w, y: h * 0.5 },
          { x: w * 0.5, y: h },
          { x: 0, y: h * 0.5 },
        ]);
        const scaleRef = Math.max(1, (w + h) * 0.25);
        const errs = computePolygonFitErrors(loop, idealWorld, scaleRef);
        diamondFit = {
          kind: 'diamond',
          rms: errs.rms,
          max: errs.max,
          tieBias: 0.004,
          build: (style) => buildShapeObject('diamond', center, w, h, snappedRot, style),
        };
      }
    }
  }

  // --- Rectangle / Rounded Rectangle candidate ---
  let rectFit: CandidateFit | null = null;
  let edgeAxisAligned = false;
  {
    let anglesOk = true;
    for (let i = 0; i < 4; i++) {
      const ang = interiorAngle(verts[(i + 3) % 4], verts[i], verts[(i + 1) % 4]) / DEG;
      if (ang < 66 || ang > 114) {
        anglesOk = false;
        break;
      }
    }

    if (anglesOk) {
      // Edge-weighted dominant angle mod PI/2
      let sx = 0;
      let sy = 0;
      for (let i = 0; i < 4; i++) {
        const a = verts[i];
        const b = verts[(i + 1) % 4];
        const len = dist(a, b);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        // Multiply by 4 so angles separated by PI/2 align in the same direction
        sx += len * Math.cos(ang * 4);
        sy += len * Math.sin(ang * 4);
      }
      const domTheta = Math.atan2(sy, sx) * 0.25; // in [-PI/4, PI/4]
      edgeAxisAligned = Math.abs(domTheta) <= 15 * DEG;
      const theta = Math.abs(domTheta) <= 12 * DEG ? 0 : domTheta;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const c0 = computeCentroid(loop);
      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (const p of loop) {
        const dx = p.x - c0.x;
        const dy = p.y - c0.y;
        const u = dx * cosT + dy * sinT;
        const v = -dx * sinT + dy * cosT;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      const w = Math.max(8, maxU - minU);
      const h = Math.max(8, maxV - minV);
      const midU = (minU + maxU) * 0.5;
      const midV = (minV + maxV) * 0.5;
      const center: Point = {
        x: c0.x + midU * cosT - midV * sinT,
        y: c0.y + midU * sinT + midV * cosT,
      };
      const idealCorners = makeShapeVerts(center, w, h, theta, [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ]);
      const scaleRef = Math.max(1, (w + h) * 0.25);
      const errs = computePolygonFitErrors(loop, idealCorners, scaleRef);

      // Measure average inset from the 4 ideal corners to detect rounded-rectangle
      let sumCornerGap = 0;
      for (const corner of idealCorners) {
        let minD = Infinity;
        for (const p of loop) {
          const d = dist(p, corner);
          if (d < minD) minD = d;
        }
        sumCornerGap += minD;
      }
      const avgCornerGap = sumCornerGap * 0.25;
      const minSide = Math.min(w, h);
      const isRounded = avgCornerGap >= 0.06 * minSide && avgCornerGap <= 0.24 * minSide;
      const cornerRadius = isRounded
        ? clamp(Math.round(avgCornerGap * 1.8), 6, Math.round(minSide * 0.25))
        : 0;

      rectFit = {
        kind: isRounded ? 'rounded-rectangle' : 'rectangle',
        rms: errs.rms,
        max: errs.max,
        tieBias: 0,
        build: (style) =>
          buildShapeObject(
            isRounded ? 'rounded-rectangle' : 'rectangle',
            center,
            w,
            h,
            theta,
            style,
            { cornerRadius },
          ),
      };
    }
  }

  if (rectFit && diamondFit) {
    if (edgeAxisAligned && !diagAxisAligned) return rectFit;
    if (diagAxisAligned && !edgeAxisAligned) return diamondFit;
    return rectFit.rms <= diamondFit.rms ? rectFit : diamondFit;
  }
  return rectFit ?? diamondFit;
}

function evaluateRegularPolygon(
  loop: readonly Point[],
  verts: readonly Point[],
  ellipseRms: number,
): CandidateFit | null {
  const k = verts.length;
  if (k !== 5 && k !== 6) return null;

  // Require genuine sharp corners so circles are never misclassified as pentagons/hexagons
  for (let i = 0; i < k; i++) {
    const turn = Math.PI - interiorAngle(verts[(i - 1 + k) % k], verts[i], verts[(i + 1) % k]);
    if (turn < 30 * DEG) return null;
  }

  const center = computeCentroid(verts);
  let sumR = 0;
  for (const v of verts) sumR += dist(v, center);
  const radius = Math.max(8, sumR / k);

  // Average rotational offset relative to Tessera's vertex layout: -PI/2 + (i/k)*2PI
  let sx = 0;
  let sy = 0;
  for (const v of verts) {
    const a = Math.atan2(v.y - center.y, v.x - center.x) + Math.PI * 0.5;
    sx += Math.cos(a * k);
    sy += Math.sin(a * k);
  }
  const rawOffset = Math.atan2(sy, sx) / k; // in [-PI/k, PI/k]
  const snappedRot = Math.abs(rawOffset) <= 12 * DEG ? 0 : rawOffset;

  const idealWorld: Point[] = [];
  for (let i = 0; i < k; i++) {
    const ang = -Math.PI * 0.5 + (i / k) * TAU + snappedRot;
    idealWorld.push({
      x: center.x + Math.cos(ang) * radius,
      y: center.y + Math.sin(ang) * radius,
    });
  }

  // Test small refined angle offset just in case vertices were rotated by one step
  const errs = computePolygonFitErrors(loop, idealWorld, radius);
  if (errs.rms > 0.085 || errs.max > 0.22) return null;
  if (errs.rms >= ellipseRms * 0.72) return null;

  // Also ensure the polygon points themselves lie near the regular vertices (no warped irregular blobs)
  let maxVertRatio = 0;
  for (const v of verts) {
    const rRatio = Math.abs(dist(v, center) - radius) / radius;
    if (rRatio > maxVertRatio) maxVertRatio = rRatio;
  }
  if (maxVertRatio > 0.28) return null;

  const side = radius * 2;
  const kind: RecognizedShapeKind = k === 5 ? 'pentagon' : 'hexagon';

  return {
    kind,
    rms: errs.rms,
    max: errs.max,
    tieBias: 0.008,
    build: (style) =>
      buildShapeObject('polygon', center, side, side, snappedRot, style, { polygonSides: k }),
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Attempts to recognize a geometric shape, straight line, or arrow from a
 * freehand world-space polyline. Returns `null` when the stroke does not
 * confidently match any supported geometric primitive.
 */
export function recognizeShapeFromPoints(
  worldPoints: readonly Point[],
  style: ShapeRecognitionStyle,
): RecognizedShapeResult | null {
  if (!worldPoints || worldPoints.length < MIN_POINTS) return null;

  const invZoom = 1 / clamp(style.zoom ?? 1, 0.2, 8);
  const deduped = dedupePoints(worldPoints, 0.5 * invZoom);
  if (deduped.length < MIN_POINTS) return null;

  const rawLen = computePathLength(deduped);
  if (rawLen < MIN_PATH_LENGTH * invZoom) return null;

  const rawBounds = computePointsBounds(deduped);
  const bboxDiag = Math.hypot(rawBounds.width, rawBounds.height);
  if (bboxDiag < MIN_BBOX_DIAG * invZoom) return null;

  const targetCount = Math.round(clamp(rawLen / Math.max(2 * invZoom, rawLen / 96), 32, 96));
  const samples = resamplePolyline(deduped, targetCount);

  // 1. Check closed loop first
  const loop = extractClosedLoop(samples, bboxDiag, invZoom);
  if (loop) {
    const centroid = computeCentroid(loop);
    const ellipseFit = evaluateEllipseOrCircle(loop, centroid);
    const polyVerts = simplifyClosedPolygon(loop, centroid, bboxDiag, invZoom);

    const candidates: CandidateFit[] = [ellipseFit];
    if (polyVerts.length === 3) {
      const tri = evaluateTriangle(loop, polyVerts);
      if (tri) candidates.push(tri);
    } else if (polyVerts.length === 4) {
      const quad = evaluateQuad(loop, polyVerts);
      if (quad) candidates.push(quad);
    } else if (polyVerts.length === 5 || polyVerts.length === 6) {
      const poly = evaluateRegularPolygon(loop, polyVerts, ellipseFit.rms);
      if (poly) candidates.push(poly);
    }

    // Filter acceptable fits and pick best score
    const valid = candidates.filter((c) => c.rms <= 0.105 && c.max <= 0.25);
    if (valid.length > 0) {
      valid.sort((a, b) => a.rms + a.tieBias - (b.rms + b.tieBias));
      const winner = valid[0];
      const confidence = clamp(1 - winner.rms / 0.15, 0.45, 0.99);
      return {
        kind: winner.kind,
        label: SHAPE_LABELS[winner.kind],
        confidence,
        object: winner.build(style),
      };
    }
    return null;
  }

  // 2. Open stroke: straight line or single-stroke arrow
  const arrow = tryRecognizeArrow(samples, style, invZoom);
  if (arrow) return arrow;

  const line = tryRecognizeLine(samples, style, invZoom);
  if (line) return line;

  return null;
}

/**
 * Attempts to recognize a geometric shape, line, or arrow from an existing
 * `InkObject` (transforming its local points to world space).
 */
export function recognizeShapeFromInkObject(
  ink: InkObject,
  options?: { endArrowhead?: ArrowheadStyle; clampBounds?: Bounds },
): RecognizedShapeResult | null {
  if (!ink || ink.type !== 'ink' || ink.points.length < MIN_POINTS) return null;
  const worldPoints = ink.points.map((p) => localToWorldPoint(p, ink));
  return recognizeShapeFromPoints(worldPoints, {
    color: ink.color,
    strokeWidth: ink.maxWidth,
    opacity: ink.opacity,
    zIndex: ink.zIndex,
    layerId: ink.layerId,
    endArrowhead: options?.endArrowhead,
    clampBounds: options?.clampBounds,
  });
}
