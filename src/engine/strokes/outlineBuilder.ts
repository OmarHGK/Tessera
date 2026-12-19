/**
 * Tessera 7-Pen Variable-Width Stroke Outline Builder
 *
 * Converts preserved vector `InkObject` point streams into single closed
 * outline polygons for crisp Canvas 2D rendering and true vector SVG/PDF export.
 *
 * Pen Models:
 * 1. `ballpoint`          - crisp isotropic nib, tight pressure modulation, clean tapered caps
 * 2. `fountain`           - anisotropic calligraphic nib modulated by nibAngle + tiltX/Y
 * 3. `pencil`             - tilt-responsive shading width + graphite opacity modulation
 * 4. `mechanical-pencil`  - constant fine technical lead width + subtle pressure opacity
 * 5. `marker`             - semi-opaque chisel felt-tip single closed polygon (no overlap darkening)
 * 6. `highlighter`        - wide flat chisel single closed polygon (no overlap darkening)
 * 7. `brush`              - expressive high-dynamic-range pressure + velocity + tilt tapered ribbon
 */

import type {
  Bounds,
  InkObject,
  InkPoint,
  InkToolPreset,
  Point,
  StrokeTaper,
} from '../../types/document';
import type { PenToolSettings } from '../../types/tools';
import { createId } from '../../utils/documentFactory';
import { localToWorldPoint } from '../geometry';
import type {
  StrokeOutlineOptions,
  StrokeOutlineResult,
  StrokeSample,
} from '../types';
import {
  computePointerVelocity,
  evaluatePressureCurve,
  interpolateSplinePoints,
  smoothInkPoints,
} from './pressure';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function computeTaperMultiplier(
  distFromStart: number,
  distFromEnd: number,
  totalLength: number,
  taper: StrokeTaper,
): number {
  const ease = (u: number): number => {
    const c = clamp(u, 0, 1);
    return taper.easing === 'linear' ? c : 1 - Math.pow(1 - c, 2.2);
  };

  let mul = 1;
  if (taper.start > 0 && totalLength > 0) {
    const startZone = Math.min(totalLength * 0.45, Math.max(4, totalLength * taper.start * 0.45));
    if (distFromStart < startZone) {
      mul = Math.min(mul, 0.12 + 0.88 * ease(distFromStart / startZone));
    }
  }
  if (taper.end > 0 && totalLength > 0) {
    const endZone = Math.min(totalLength * 0.45, Math.max(4, totalLength * taper.end * 0.45));
    if (distFromEnd < endZone) {
      mul = Math.min(mul, 0.12 + 0.88 * ease(distFromEnd / endZone));
    }
  }
  return mul;
}

function buildDotPolygon(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  segments: number,
  chisel: boolean,
): Point[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  if (chisel) {
    const corners: Point[] = [
      { x: -rx, y: -ry },
      { x: rx, y: -ry },
      { x: rx, y: ry },
      { x: -rx, y: ry },
    ];
    return corners.map((c) => ({
      x: cx + c.x * cos - c.y * sin,
      y: cy + c.x * sin + c.y * cos,
    }));
  }

  const pts: Point[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const lx = Math.cos(theta) * rx;
    const ly = Math.sin(theta) * ry;
    pts.push({
      x: cx + lx * cos - ly * sin,
      y: cy + lx * sin + ly * cos,
    });
  }
  return pts;
}

function buildRoundedCap(
  center: Point,
  from: Point,
  to: Point,
  radius: number,
  segments = 6,
): Point[] {
  if (radius < 0.25) return [];
  const startAngle = Math.atan2(from.y - center.y, from.x - center.x);
  let endAngle = Math.atan2(to.y - center.y, to.x - center.x);
  let delta = endAngle - startAngle;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  // Ensure semicircle sweeps outward (around pi radians)
  if (Math.abs(delta) < 1e-3) {
    delta = Math.PI;
  }
  const cap: Point[] = [];
  for (let i = 1; i < segments; i++) {
    const a = startAngle + (delta * i) / segments;
    cap.push({
      x: center.x + Math.cos(a) * radius,
      y: center.y + Math.sin(a) * radius,
    });
  }
  return cap;
}

function computeSampleWidthAndOpacity(
  preset: InkToolPreset,
  minW: number,
  maxW: number,
  pressure: number,
  tiltX: number,
  tiltY: number,
  velocity: number,
  tangentAngle: number,
  nibAngle: number,
  taperMul: number,
): { width: number; opacity: number; tiltMagnitude: number } {
  const tiltRad = Math.hypot(tiltX, tiltY);
  const tiltMagnitude = clamp(tiltRad / 65, 0, 1);
  const tiltAngle = tiltRad > 4 ? Math.atan2(tiltY, tiltX) : nibAngle;

  const baseW = minW + (maxW - minW) * pressure;

  switch (preset) {
    case 'ballpoint': {
      // Crisp, disciplined pressure range with slight velocity sharpening
      const velFactor = 1 - clamp(velocity * 0.04, 0, 0.14);
      const width = Math.max(0.4, baseW * velFactor * taperMul);
      const opacity = 0.86 + 0.14 * pressure;
      return { width, opacity, tiltMagnitude };
    }

    case 'fountain': {
      // Anisotropic calligraphic elliptical nib: thin along nibAngle, broad across it
      const effectiveNibAngle = nibAngle + (tiltMagnitude > 0.15 ? (tiltAngle - nibAngle) * 0.25 : 0);
      const majorW = baseW * (1 + tiltMagnitude * 0.18);
      const minorW = Math.max(0.35, majorW * 0.22);
      const relAngle = tangentAngle - effectiveNibAngle;
      const sinA = Math.sin(relAngle);
      const cosA = Math.cos(relAngle);
      const calligraphicW = Math.hypot(majorW * sinA, minorW * cosA);
      const width = Math.max(0.35, calligraphicW * taperMul);
      const opacity = 0.9 + 0.1 * pressure;
      return { width, opacity, tiltMagnitude };
    }

    case 'pencil': {
      // Graphite pencil widens substantially when tilted for shading; pressure controls tooth darkness
      const tiltShading = 1 + tiltMagnitude * 1.45;
      const width = Math.max(0.5, baseW * tiltShading * taperMul);
      const tiltFade = 1 - tiltMagnitude * 0.26;
      const opacity = clamp((0.36 + 0.64 * pressure) * tiltFade, 0.2, 1);
      return { width, opacity, tiltMagnitude };
    }

    case 'mechanical-pencil': {
      // Constant crisp technical drafting width; pressure subtly darkens graphite
      const tightMin = Math.max(minW, maxW * 0.82);
      const width = Math.max(0.35, (tightMin + (maxW - tightMin) * pressure) * (0.65 + 0.35 * taperMul));
      const opacity = clamp(0.54 + 0.46 * pressure, 0.35, 1);
      return { width, opacity, tiltMagnitude };
    }

    case 'marker': {
      // Chisel felt-tip with slight directional flattening, consistent saturation
      const relAngle = tangentAngle - nibAngle;
      const majorW = baseW * (1 + tiltMagnitude * 0.22);
      const minorW = majorW * 0.52;
      const chiselW = Math.hypot(majorW * Math.sin(relAngle), minorW * Math.cos(relAngle));
      const width = Math.max(1.0, chiselW * (0.75 + 0.25 * taperMul));
      return { width, opacity: 1, tiltMagnitude };
    }

    case 'highlighter': {
      // Wide uniform translucent chisel nib — zero wobble, clean uniform highlight ribbon
      const relAngle = tangentAngle - (nibAngle || 0);
      const flatFactor = 0.82 + 0.18 * Math.abs(Math.sin(relAngle + Math.PI / 4));
      const width = Math.max(4, maxW * flatFactor);
      return { width, opacity: 1, tiltMagnitude };
    }

    case 'brush': {
      // Expressive high-dynamic-range calligraphic ink brush: strong pressure + velocity + tilt response
      const velThinning = 1 / (1 + clamp(velocity, 0, 4) * 0.32);
      const tiltBoost = 1 + tiltMagnitude * 0.55;
      const width = Math.max(0.35, baseW * velThinning * tiltBoost * taperMul);
      const opacity = clamp(0.76 + 0.24 * pressure, 0.5, 1);
      return { width, opacity, tiltMagnitude };
    }
  }
}

function dedupeNearbyPoints(points: readonly InkPoint[], minDist = 0.25): InkPoint[] {
  if (points.length <= 2) return points.map((p) => ({ ...p }));
  const out: InkPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1];
    const curr = points[i];
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) >= minDist) {
      out.push(curr);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

function computePolygonBounds(polygon: readonly Point[]): Bounds {
  if (polygon.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of polygon) {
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

/**
 * Generates the complete variable-width stroke outline polygon, per-sample
 * metadata, and local bounds for any `InkObject`.
 */
export function buildStrokeOutlineDetailed(
  stroke: InkObject,
  options?: StrokeOutlineOptions,
): StrokeOutlineResult {
  const resolution = Math.max(0.25, options?.resolution ?? 1);
  const rawPts = stroke.points;

  if (!rawPts || rawPts.length === 0) {
    return {
      polygon: [],
      samples: [],
      localBounds: { x: 0, y: 0, width: 0, height: 0 },
    };
  }

  const minW = Math.max(0.25, stroke.minWidth);
  const maxW = Math.max(minW, stroke.maxWidth);
  const nibAngle = stroke.nibAngle ?? (stroke.toolPreset === 'fountain' ? Math.PI / 4 : 0);
  const isChisel = stroke.toolPreset === 'highlighter' || stroke.toolPreset === 'marker';

  const applyWorldSpace = (pts: Point[]): Point[] => {
    if (!options?.worldSpace) return pts;
    return pts.map((p) => localToWorldPoint(p, stroke));
  };

  // Single point / near-zero movement tap -> crisp nib dot
  let totalRawDist = 0;
  for (let i = 1; i < rawPts.length; i++) {
    totalRawDist += Math.hypot(rawPts[i].x - rawPts[i - 1].x, rawPts[i].y - rawPts[i - 1].y);
  }
  if (rawPts.length === 1 || totalRawDist < 0.35) {
    const p = rawPts[0];
    const mappedP = evaluatePressureCurve(p.pressure, stroke.pressureCurve);
    const { width, opacity, tiltMagnitude } = computeSampleWidthAndOpacity(
      stroke.toolPreset,
      minW,
      maxW,
      mappedP,
      p.tiltX,
      p.tiltY,
      0,
      0,
      nibAngle,
      1,
    );
    const rx = width * 0.5;
    const ry =
      stroke.toolPreset === 'fountain'
        ? Math.max(0.3, rx * 0.35)
        : stroke.toolPreset === 'highlighter'
          ? Math.max(1.5, rx * 0.25)
          : stroke.toolPreset === 'marker'
            ? Math.max(0.8, rx * 0.55)
            : rx;
    const localPoly = buildDotPolygon(p.x, p.y, rx, ry, nibAngle, 14, isChisel);
    const localBounds = computePolygonBounds(localPoly);
    return {
      polygon: applyWorldSpace(localPoly),
      samples: [
        {
          x: p.x,
          y: p.y,
          width,
          opacity,
          angle: nibAngle,
          pressure: mappedP,
          tiltMagnitude,
          velocity: 0,
        },
      ],
      localBounds,
    };
  }

  // Smooth & spline-subdivide centerline
  const deduped = dedupeNearbyPoints(rawPts, 0.3);
  const smoothed = smoothInkPoints(deduped, stroke.smoothing, stroke.streamline ?? 0);
  const spacing = Math.max(0.75, Math.min(3.5, maxW * 0.32) / resolution);
  const centerline = interpolateSplinePoints(smoothed, spacing);

  const m = centerline.length;
  const cumLen = new Float64Array(m);
  for (let i = 1; i < m; i++) {
    cumLen[i] =
      cumLen[i - 1] +
      Math.hypot(
        centerline[i].x - centerline[i - 1].x,
        centerline[i].y - centerline[i - 1].y,
      );
  }
  const totalLen = cumLen[m - 1];

  const samples: StrokeSample[] = [];
  const leftRail: Point[] = [];
  const rightRail: Point[] = [];

  let smoothedVel = 0;

  for (let i = 0; i < m; i++) {
    const pt = centerline[i];
    const prev = centerline[Math.max(0, i - 1)];
    const next = centerline[Math.min(m - 1, i + 1)];

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    if (tLen > 1e-6) {
      tx /= tLen;
      ty /= tLen;
    } else if (i > 0) {
      const a = samples[i - 1].angle;
      tx = Math.cos(a);
      ty = Math.sin(a);
    } else {
      tx = 1;
      ty = 0;
    }
    const tangentAngle = Math.atan2(ty, tx);

    // Outward normal perpendicular to tangent
    const nx = -ty;
    const ny = tx;

    const rawVel = i === 0 ? 0 : computePointerVelocity(centerline[i - 1], pt);
    smoothedVel = i === 0 ? rawVel : smoothedVel * 0.72 + rawVel * 0.28;

    const mappedPressure = evaluatePressureCurve(pt.pressure, stroke.pressureCurve);
    const taperMul = computeTaperMultiplier(
      cumLen[i],
      totalLen - cumLen[i],
      totalLen,
      stroke.taper,
    );

    const { width, opacity, tiltMagnitude } = computeSampleWidthAndOpacity(
      stroke.toolPreset,
      minW,
      maxW,
      mappedPressure,
      pt.tiltX,
      pt.tiltY,
      smoothedVel,
      tangentAngle,
      nibAngle,
      taperMul,
    );

    const halfW = width * 0.5;
    samples.push({
      x: pt.x,
      y: pt.y,
      width,
      opacity,
      angle: tangentAngle,
      pressure: mappedPressure,
      tiltMagnitude,
      velocity: smoothedVel,
    });

    leftRail.push({
      x: pt.x + nx * halfW,
      y: pt.y + ny * halfW,
    });
    rightRail.push({
      x: pt.x - nx * halfW,
      y: pt.y - ny * halfW,
    });
  }

  // Assemble single closed polygon: left rail -> end cap -> reversed right rail -> start cap
  const polygonLocal: Point[] = [];
  for (let i = 0; i < leftRail.length; i++) {
    polygonLocal.push(leftRail[i]);
  }

  const endSample = samples[samples.length - 1];
  const startSample = samples[0];

  if (!isChisel) {
    const endCap = buildRoundedCap(
      { x: endSample.x, y: endSample.y },
      leftRail[leftRail.length - 1],
      rightRail[rightRail.length - 1],
      endSample.width * 0.5,
      6,
    );
    for (const c of endCap) polygonLocal.push(c);
  }

  for (let i = rightRail.length - 1; i >= 0; i--) {
    polygonLocal.push(rightRail[i]);
  }

  if (!isChisel) {
    const startCap = buildRoundedCap(
      { x: startSample.x, y: startSample.y },
      rightRail[0],
      leftRail[0],
      startSample.width * 0.5,
      6,
    );
    for (const c of startCap) polygonLocal.push(c);
  }

  const localBounds = computePolygonBounds(polygonLocal);

  return {
    polygon: applyWorldSpace(polygonLocal),
    samples,
    localBounds,
  };
}

/**
 * Builds a single closed variable-width outline polygon for an `InkObject`.
 * Used by Canvas 2D stroke rendering and vector SVG/PDF exporters so all
 * outputs match identically.
 */
export function buildStrokeOutlinePolygon(
  stroke: InkObject,
  options?: StrokeOutlineOptions,
): Point[] {
  return buildStrokeOutlineDetailed(stroke, options).polygon;
}

/**
 * Normalizes a captured stream of world-space stylus `InkPoint`s into a valid
 * Schema v1 `InkObject` whose `points` are stored in local coordinates relative
 * to `(x, y)` with accurate bounding box `(width, height)`.
 */
export function createInkObjectFromPoints(
  worldPoints: readonly InkPoint[],
  pen: PenToolSettings,
  zIndex: number,
  layerId = 'layer-default',
): InkObject {
  const now = new Date().toISOString();
  const safePoints =
    worldPoints.length > 0
      ? worldPoints
      : [{ x: 0, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 0 }];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const t0 = safePoints[0].timestamp;

  for (const p of safePoints) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const localPoints: InkPoint[] = safePoints.map((p) => ({
    x: p.x - minX,
    y: p.y - minY,
    pressure: pen.pressureEnabled ? p.pressure : 0.5,
    tiltX: pen.tiltEnabled ? p.tiltX : 0,
    tiltY: pen.tiltEnabled ? p.tiltY : 0,
    timestamp: Math.max(0, p.timestamp - t0),
  }));

  const maxWidth = Math.max(0.5, pen.size);
  const minWidth = Math.max(0.25, maxWidth * clamp(pen.minWidthRatio, 0.05, 1));

  return {
    id: createId(),
    type: 'ink',
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    rotation: 0,
    zIndex,
    layerId,
    locked: false,
    visible: true,
    opacity: clamp(pen.opacity, 0.05, 1),
    createdAt: now,
    updatedAt: now,
    points: localPoints,
    toolPreset: pen.tool,
    color: pen.color,
    minWidth,
    maxWidth,
    smoothing: pen.smoothing,
    streamline: pen.streamline,
    pressureCurve: {
      ...pen.pressureCurve,
      points: pen.pressureCurve.points
        ? ([
            { ...pen.pressureCurve.points[0] },
            { ...pen.pressureCurve.points[1] },
            { ...pen.pressureCurve.points[2] },
            { ...pen.pressureCurve.points[3] },
          ] as [Point, Point, Point, Point])
        : undefined,
    },
    taper: { ...pen.taper },
    blendMode: pen.blendMode,
    nibAngle: pen.nibAngle,
    textureIntensity: pen.textureIntensity,
  };
}
