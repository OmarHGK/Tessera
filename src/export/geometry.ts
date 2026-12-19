/**
 * Shared Vector Geometry, Ink Outlines, Routing & Background Projection
 *
 * Single source of truth consumed by SVG, PDF, and Canvas 2D exporters so
 * vector paths, variable-width pen strokes, shapes, diagram nodes, routed
 * connectors, arrowheads, wrapped text, and grid surfaces stay consistent.
 */

import type {
  ArrowheadStyle,
  ArrowObject,
  BoardBackground,
  BoardDocument,
  Bounds,
  CanvasObject,
  ConnectorEndpoint,
  ConnectorObject,
  DiagramNodeObject,
  InkObject,
  InkPoint,
  LineObject,
  Point,
  PortSide,
  PressureCurve,
  ShapeObject,
  StrokeStyle,
} from '../types/document';

// ---------------------------------------------------------------------------
// Neutral 2D Path Command IR
// ---------------------------------------------------------------------------

export type PathCommand =
  | { type: 'M'; x: number; y: number }
  | { type: 'L'; x: number; y: number }
  | {
      type: 'C';
      cp1x: number;
      cp1y: number;
      cp2x: number;
      cp2y: number;
      x: number;
      y: number;
    }
  | { type: 'Q'; cpx: number; cpy: number; x: number; y: number }
  | { type: 'Z' };

export function formatNum(n: number, precision = 2): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Number(n.toFixed(precision));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function pathCommandsToSvgD(commands: readonly PathCommand[]): string {
  const parts: string[] = [];
  for (const cmd of commands) {
    switch (cmd.type) {
      case 'M':
        parts.push(`M${formatNum(cmd.x)} ${formatNum(cmd.y)}`);
        break;
      case 'L':
        parts.push(`L${formatNum(cmd.x)} ${formatNum(cmd.y)}`);
        break;
      case 'C':
        parts.push(
          `C${formatNum(cmd.cp1x)} ${formatNum(cmd.cp1y)} ${formatNum(cmd.cp2x)} ${formatNum(cmd.cp2y)} ${formatNum(cmd.x)} ${formatNum(cmd.y)}`,
        );
        break;
      case 'Q':
        parts.push(
          `Q${formatNum(cmd.cpx)} ${formatNum(cmd.cpy)} ${formatNum(cmd.x)} ${formatNum(cmd.y)}`,
        );
        break;
      case 'Z':
        parts.push('Z');
        break;
    }
  }
  return parts.join(' ');
}

export function polygonToPathCommands(
  points: readonly Point[],
  closed = true,
): PathCommand[] {
  if (points.length === 0) return [];
  const cmds: PathCommand[] = [{ type: 'M', x: points[0].x, y: points[0].y }];
  for (let i = 1; i < points.length; i++) {
    cmds.push({ type: 'L', x: points[i].x, y: points[i].y });
  }
  if (closed) cmds.push({ type: 'Z' });
  return cmds;
}

export function getDashArray(style: StrokeStyle | undefined, strokeWidth: number): number[] {
  const w = Math.max(1, strokeWidth);
  switch (style) {
    case 'dashed':
      return [Math.max(6, w * 3.5), Math.max(4, w * 2.2)];
    case 'dotted':
      return [Math.max(1.2, w * 1.1), Math.max(3.2, w * 2.4)];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Object Filtering & Render Ordering
// ---------------------------------------------------------------------------

export interface RenderableObjectEntry {
  object: CanvasObject;
  effectiveOpacity: number;
}

/**
 * Expands a selection set to recursively include children of selected
 * GroupObject and ContainerObject instances.
 */
export function expandSelectedObjectIds(
  doc: BoardDocument,
  selectedIds: readonly string[],
): Set<string> {
  const expanded = new Set<string>();
  const queue = [...selectedIds];

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (expanded.has(id)) continue;
    const obj = doc.objects[id];
    if (!obj) continue;
    expanded.add(id);
    if (obj.type === 'group' || obj.type === 'container') {
      for (const childId of obj.childIds) {
        if (!expanded.has(childId)) queue.push(childId);
      }
    }
  }

  return expanded;
}

/**
 * Returns visible renderable objects in bottom-to-top render order,
 * respecting layer visibility/opacity and optional selection filters.
 */
export function getRenderableObjects(
  doc: BoardDocument,
  selectedIds?: readonly string[],
): RenderableObjectEntry[] {
  const layerMap = new Map(doc.layers.map((layer) => [layer.id, layer]));
  const filterSet =
    selectedIds && selectedIds.length > 0
      ? expandSelectedObjectIds(doc, selectedIds)
      : null;

  const seen = new Set<string>();
  const orderedIds: string[] = [];

  for (const id of doc.objectOrder) {
    if (!seen.has(id) && doc.objects[id]) {
      seen.add(id);
      orderedIds.push(id);
    }
  }
  for (const id of Object.keys(doc.objects)) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  const result: RenderableObjectEntry[] = [];
  for (const id of orderedIds) {
    if (filterSet && !filterSet.has(id)) continue;
    const obj = doc.objects[id];
    if (!obj || !obj.visible || obj.type === 'group') continue;

    let layerOpacity = 1;
    if (obj.layerId) {
      const layer = layerMap.get(obj.layerId);
      if (layer) {
        if (!layer.visible) continue;
        layerOpacity = layer.opacity;
      }
    }

    const effectiveOpacity = Math.max(0, Math.min(1, obj.opacity * layerOpacity));
    if (effectiveOpacity <= 0.001) continue;

    result.push({ object: obj, effectiveOpacity });
  }

  return result;
}

// ---------------------------------------------------------------------------
// Variable-Width Ink Stroke Outline Builder (All 7 Pen Models)
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function evaluatePressureCurve(
  rawPressure: number,
  curve: PressureCurve,
): number {
  const p = clamp(Number.isFinite(rawPressure) ? rawPressure : 0.5, 0, 1);
  let evaluated = p;

  if (curve.mode === 'bezier' && curve.points && curve.points.length === 4) {
    const [p0, p1, p2, p3] = curve.points;
    const u = 1 - p;
    evaluated =
      u * u * u * p0.y +
      3 * u * u * p * p1.y +
      3 * u * p * p * p2.y +
      p * p * p * p3.y;
  } else {
    const gamma = clamp(curve.gamma || 1, 0.1, 5);
    evaluated = Math.pow(p, gamma);
  }

  const minP = clamp(curve.minPressure ?? 0, 0, 1);
  const maxP = clamp(curve.maxPressure ?? 1, minP, 1);
  return minP + clamp(evaluated, 0, 1) * (maxP - minP);
}

interface SampledInkPoint {
  x: number;
  y: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  dist: number;
  velocity: number;
}

function resampleInkPoints(
  points: readonly InkPoint[],
  smoothing: number,
): SampledInkPoint[] {
  if (points.length === 0) return [];

  // Deduplicate identical consecutive points
  const filtered: InkPoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = filtered[filtered.length - 1];
    const curr = points[i];
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    if (dx * dx + dy * dy > 0.04 || i === points.length - 1) {
      filtered.push(curr);
    }
  }

  if (filtered.length === 1) {
    const p = filtered[0];
    return [
      {
        x: p.x,
        y: p.y,
        pressure: p.pressure,
        tiltX: p.tiltX,
        tiltY: p.tiltY,
        dist: 0,
        velocity: 0,
      },
    ];
  }

  // Optional exponential streamline smoothing on coordinates
  const smoothFactor = clamp(smoothing, 0, 0.85) * 0.45;
  const smoothed: InkPoint[] = filtered.map((p, idx) => {
    if (idx === 0 || idx === filtered.length - 1 || smoothFactor <= 0.01) {
      return p;
    }
    const prev = filtered[idx - 1];
    const next = filtered[idx + 1];
    return {
      ...p,
      x: p.x * (1 - smoothFactor) + ((prev.x + next.x) * 0.5) * smoothFactor,
      y: p.y * (1 - smoothFactor) + ((prev.y + next.y) * 0.5) * smoothFactor,
    };
  });

  // Catmull-Rom subdivision for silky curves
  const subdivided: SampledInkPoint[] = [];
  let totalDist = 0;

  const pushPoint = (
    x: number,
    y: number,
    pressure: number,
    tiltX: number,
    tiltY: number,
    velocity: number,
  ) => {
    if (subdivided.length > 0) {
      const last = subdivided[subdivided.length - 1];
      totalDist += Math.hypot(x - last.x, y - last.y);
    }
    subdivided.push({ x, y, pressure, tiltX, tiltY, dist: totalDist, velocity });
  };

  for (let i = 0; i < smoothed.length - 1; i++) {
    const p0 = smoothed[Math.max(0, i - 1)];
    const p1 = smoothed[i];
    const p2 = smoothed[i + 1];
    const p3 = smoothed[Math.min(smoothed.length - 1, i + 2)];

    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const dt = Math.max(1, Math.abs(p2.timestamp - p1.timestamp));
    const velocity = segLen / dt;
    const steps = smoothed.length > 2 ? clamp(Math.ceil(segLen / 4), 1, 6) : 1;

    for (let s = 0; s < steps; s++) {
      if (i > 0 && s === 0) continue;
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;

      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      const pressure = p1.pressure + (p2.pressure - p1.pressure) * t;
      const tiltX = p1.tiltX + (p2.tiltX - p1.tiltX) * t;
      const tiltY = p1.tiltY + (p2.tiltY - p1.tiltY) * t;

      pushPoint(x, y, pressure, tiltX, tiltY, velocity);
    }
  }

  const last = smoothed[smoothed.length - 1];
  const prev = smoothed[smoothed.length - 2];
  const lastVel =
    Math.hypot(last.x - prev.x, last.y - prev.y) /
    Math.max(1, Math.abs(last.timestamp - prev.timestamp));
  pushPoint(last.x, last.y, last.pressure, last.tiltX, last.tiltY, lastVel);

  return subdivided;
}

function buildDotPolygon(cx: number, cy: number, rx: number, ry: number, angle = 0): Point[] {
  const segments = 14;
  const pts: Point[] = [];
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const lx = Math.cos(theta) * rx;
    const ly = Math.sin(theta) * ry;
    pts.push({
      x: cx + lx * cosA - ly * sinA,
      y: cy + lx * sinA + ly * cosA,
    });
  }
  return pts;
}

/**
 * Computes a closed variable-width outline polygon in LOCAL coordinates
 * (relative to `(obj.x, obj.y)`) for any of the 7 Tessera pen models.
 */
export function buildInkOutlinePolygonLocal(obj: InkObject): Point[] {
  const samples = resampleInkPoints(obj.points, obj.smoothing);
  if (samples.length === 0) return [];

  const minW = Math.max(0.4, obj.minWidth);
  const maxW = Math.max(minW, obj.maxWidth);
  const totalLen = samples[samples.length - 1].dist;

  // Single point / zero-length dot
  if (samples.length === 1 || totalLen < 0.25) {
    const s = samples[0];
    const p = evaluatePressureCurve(s.pressure, obj.pressureCurve);
    const radius = (minW + (maxW - minW) * p) * 0.5;
    if (obj.toolPreset === 'fountain' || obj.toolPreset === 'highlighter' || obj.toolPreset === 'marker') {
      const nibAngle = obj.nibAngle ?? Math.PI / 4;
      return buildDotPolygon(s.x, s.y, radius, Math.max(0.4, radius * 0.35), nibAngle);
    }
    return buildDotPolygon(s.x, s.y, radius, radius);
  }

  const startTaperDist = clamp(obj.taper.start, 0, 0.5) * totalLen;
  const endTaperDist = clamp(obj.taper.end, 0, 0.5) * totalLen;
  const nibAngle = obj.nibAngle ?? Math.PI / 4;

  const leftEdge: Point[] = [];
  const rightEdge: Point[] = [];

  for (let i = 0; i < samples.length; i++) {
    const curr = samples[i];
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty) || 1;
    tx /= tLen;
    ty /= tLen;

    // Perpendicular unit normal
    const nx = -ty;
    const ny = tx;

    const p = evaluatePressureCurve(curr.pressure, obj.pressureCurve);
    let width = minW + (maxW - minW) * p;

    // Pen-specific modulation
    const tiltMag = clamp(Math.hypot(curr.tiltX, curr.tiltY) / 90, 0, 1);

    switch (obj.toolPreset) {
      case 'fountain': {
        const strokeAngle = Math.atan2(ty, tx);
        const tiltShift = (curr.tiltX * Math.PI) / 360;
        const angleDiff = strokeAngle - (nibAngle + tiltShift);
        const nibFactor = 0.28 + 0.72 * Math.abs(Math.sin(angleDiff));
        width = (minW * 0.6 + (maxW - minW * 0.6) * p) * nibFactor;
        break;
      }
      case 'pencil': {
        width *= 1 + tiltMag * 0.45;
        break;
      }
      case 'mechanical-pencil': {
        width = minW + (maxW - minW) * (0.35 + p * 0.35);
        break;
      }
      case 'marker': {
        width = minW + (maxW - minW) * (0.65 + p * 0.35);
        break;
      }
      case 'highlighter': {
        width = maxW;
        break;
      }
      case 'brush': {
        const velFactor = clamp(1 - curr.velocity * 0.18, 0.55, 1.15);
        width = (minW * 0.4 + (maxW - minW * 0.4) * p) * velFactor * (1 + tiltMag * 0.3);
        break;
      }
      case 'ballpoint':
      default: {
        width = minW + (maxW - minW) * (0.2 + p * 0.8);
        break;
      }
    }

    // Taper factor
    let taperScale = 1;
    if (startTaperDist > 0.01 && curr.dist < startTaperDist) {
      const ratio = clamp(curr.dist / startTaperDist, 0, 1);
      taperScale = Math.min(
        taperScale,
        obj.taper.easing === 'ease-out' ? 1 - Math.pow(1 - ratio, 2) : ratio,
      );
    }
    const distFromEnd = totalLen - curr.dist;
    if (endTaperDist > 0.01 && distFromEnd < endTaperDist) {
      const ratio = clamp(distFromEnd / endTaperDist, 0, 1);
      taperScale = Math.min(
        taperScale,
        obj.taper.easing === 'ease-out' ? 1 - Math.pow(1 - ratio, 2) : ratio,
      );
    }

    const halfW = Math.max(0.25, width * 0.5 * Math.max(0.12, taperScale));

    // Chisel / flat tip projection for highlighter & marker
    if (obj.toolPreset === 'highlighter') {
      const cx = Math.cos(nibAngle) * halfW;
      const cy = Math.sin(nibAngle) * halfW;
      // Pick orientation consistently with normal
      const dot = cx * nx + cy * ny;
      const sign = dot >= 0 ? 1 : -1;
      leftEdge.push({ x: curr.x + cx * sign, y: curr.y + cy * sign });
      rightEdge.push({ x: curr.x - cx * sign, y: curr.y - cy * sign });
    } else {
      leftEdge.push({ x: curr.x + nx * halfW, y: curr.y + ny * halfW });
      rightEdge.push({ x: curr.x - nx * halfW, y: curr.y - ny * halfW });
    }
  }

  // Build rounded end cap for non-highlighter tools
  const polygon: Point[] = [...leftEdge];
  const isFlatCap = obj.toolPreset === 'highlighter';

  if (!isFlatCap && samples.length >= 2) {
    const lastSample = samples[samples.length - 1];
    const lastL = leftEdge[leftEdge.length - 1];
    const lastR = rightEdge[rightEdge.length - 1];
    const capR = Math.hypot(lastL.x - lastSample.x, lastL.y - lastSample.y);
    const startAng = Math.atan2(lastL.y - lastSample.y, lastL.x - lastSample.x);
    const endAng = Math.atan2(lastR.y - lastSample.y, lastR.x - lastSample.x);
    let delta = endAng - startAng;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const capSteps = 4;
    for (let k = 1; k < capSteps; k++) {
      const a = startAng + (delta * k) / capSteps;
      polygon.push({
        x: lastSample.x + Math.cos(a) * capR,
        y: lastSample.y + Math.sin(a) * capR,
      });
    }
  }

  for (let i = rightEdge.length - 1; i >= 0; i--) {
    polygon.push(rightEdge[i]);
  }

  if (!isFlatCap && samples.length >= 2) {
    const firstSample = samples[0];
    const firstR = rightEdge[0];
    const firstL = leftEdge[0];
    const capR = Math.hypot(firstR.x - firstSample.x, firstR.y - firstSample.y);
    const startAng = Math.atan2(firstR.y - firstSample.y, firstR.x - firstSample.x);
    const endAng = Math.atan2(firstL.y - firstSample.y, firstL.x - firstSample.x);
    let delta = endAng - startAng;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const capSteps = 4;
    for (let k = 1; k < capSteps; k++) {
      const a = startAng + (delta * k) / capSteps;
      polygon.push({
        x: firstSample.x + Math.cos(a) * capR,
        y: firstSample.y + Math.sin(a) * capR,
      });
    }
  }

  return polygon;
}

// ---------------------------------------------------------------------------
// Shape & Rounded-Rect Path Builders (Local Coordinates [0..w, 0..h])
// ---------------------------------------------------------------------------

const KAPPA = 0.5522847498307936;

export function buildRoundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): PathCommand[] {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (r < 0.01) {
    return [
      { type: 'M', x, y },
      { type: 'L', x: x + w, y },
      { type: 'L', x: x + w, y: y + h },
      { type: 'L', x, y: y + h },
      { type: 'Z' },
    ];
  }
  const c = r * KAPPA;
  return [
    { type: 'M', x: x + r, y },
    { type: 'L', x: x + w - r, y },
    { type: 'C', cp1x: x + w - r + c, cp1y: y, cp2x: x + w, cp2y: y + r - c, x: x + w, y: y + r },
    { type: 'L', x: x + w, y: y + h - r },
    {
      type: 'C',
      cp1x: x + w,
      cp1y: y + h - r + c,
      cp2x: x + w - r + c,
      cp2y: y + h,
      x: x + w - r,
      y: y + h,
    },
    { type: 'L', x: x + r, y: y + h },
    { type: 'C', cp1x: x + r - c, cp1y: y + h, cp2x: x, cp2y: y + h - r + c, x, y: y + h - r },
    { type: 'L', x, y: y + r },
    { type: 'C', cp1x: x, cp1y: y + r - c, cp2x: x + r - c, cp2y: y, x: x + r, y },
    { type: 'Z' },
  ];
}

export function buildEllipsePath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): PathCommand[] {
  const ox = rx * KAPPA;
  const oy = ry * KAPPA;
  return [
    { type: 'M', x: cx, y: cy - ry },
    { type: 'C', cp1x: cx + ox, cp1y: cy - ry, cp2x: cx + rx, cp2y: cy - oy, x: cx + rx, y: cy },
    { type: 'C', cp1x: cx + rx, cp1y: cy + oy, cp2x: cx + ox, cp2y: cy + ry, x: cx, y: cy + ry },
    { type: 'C', cp1x: cx - ox, cp1y: cy + ry, cp2x: cx - rx, cp2y: cy + oy, x: cx - rx, y: cy },
    { type: 'C', cp1x: cx - rx, cp1y: cy - oy, cp2x: cx - ox, cp2y: cy - ry, x: cx, y: cy - ry },
    { type: 'Z' },
  ];
}

export function buildRegularPolygonPoints(
  w: number,
  h: number,
  sides: number,
): Point[] {
  const n = Math.max(3, Math.round(sides));
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const pts: Point[] = [];
  for (let i = 0; i < n; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / n;
    pts.push({
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
    });
  }
  return pts;
}

export function buildShapePathCommands(obj: ShapeObject): PathCommand[] {
  const w = Math.max(1, obj.width);
  const h = Math.max(1, obj.height);

  switch (obj.shapeKind) {
    case 'rectangle':
      return buildRoundedRectPath(0, 0, w, h, 0);
    case 'rounded-rectangle':
      return buildRoundedRectPath(0, 0, w, h, obj.cornerRadius > 0 ? obj.cornerRadius : 10);
    case 'circle': {
      const r = Math.min(w, h) / 2;
      return buildEllipsePath(w / 2, h / 2, r, r);
    }
    case 'ellipse':
      return buildEllipsePath(w / 2, h / 2, w / 2, h / 2);
    case 'diamond':
      return polygonToPathCommands([
        { x: w / 2, y: 0 },
        { x: w, y: h / 2 },
        { x: w / 2, y: h },
        { x: 0, y: h / 2 },
      ]);
    case 'triangle':
      return polygonToPathCommands([
        { x: w / 2, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ]);
    case 'polygon':
      return polygonToPathCommands(buildRegularPolygonPoints(w, h, obj.polygonSides ?? 6));
  }
}

// ---------------------------------------------------------------------------
// Diagram Node Outlines (All 8 Node Kinds)
// ---------------------------------------------------------------------------

export interface NodeOutlineGeometry {
  bodyPath: PathCommand[];
  accentPaths?: PathCommand[][];
  headerBand?: { x: number; y: number; width: number; height: number; radius: number };
  foldTriangle?: PathCommand[];
  textInset: { x: number; y: number; width: number; height: number };
  centerText: boolean;
}

export function buildDiagramNodeGeometry(obj: DiagramNodeObject): NodeOutlineGeometry {
  const w = Math.max(24, obj.width);
  const h = Math.max(24, obj.height);
  const r = obj.cornerRadius ?? 8;

  switch (obj.nodeKind) {
    case 'decision':
      return {
        bodyPath: polygonToPathCommands([
          { x: w / 2, y: 0 },
          { x: w, y: h / 2 },
          { x: w / 2, y: h },
          { x: 0, y: h / 2 },
        ]),
        textInset: { x: w * 0.2, y: h * 0.24, width: w * 0.6, height: h * 0.52 },
        centerText: true,
      };
    case 'terminal':
      return {
        bodyPath: buildRoundedRectPath(0, 0, w, h, h / 2),
        textInset: { x: Math.min(20, w * 0.15), y: 8, width: Math.max(10, w - Math.min(40, w * 0.3)), height: Math.max(10, h - 16) },
        centerText: true,
      };
    case 'data': {
      const skew = Math.min(22, w * 0.14);
      return {
        bodyPath: polygonToPathCommands([
          { x: skew, y: 0 },
          { x: w, y: 0 },
          { x: w - skew, y: h },
          { x: 0, y: h },
        ]),
        textInset: { x: skew + 8, y: 10, width: Math.max(10, w - skew * 2 - 16), height: Math.max(10, h - 20) },
        centerText: true,
      };
    }
    case 'database': {
      const ry = Math.min(14, h * 0.18);
      const ox = (w / 2) * KAPPA;
      const oy = ry * KAPPA;
      const cx = w / 2;
      const bodyPath: PathCommand[] = [
        { type: 'M', x: 0, y: ry },
        { type: 'C', cp1x: 0, cp1y: ry - oy, cp2x: cx - ox, cp2y: 0, x: cx, y: 0 },
        { type: 'C', cp1x: cx + ox, cp1y: 0, cp2x: w, cp2y: ry - oy, x: w, y: ry },
        { type: 'L', x: w, y: h - ry },
        { type: 'C', cp1x: w, cp1y: h - ry + oy, cp2x: cx + ox, cp2y: h, x: cx, y: h },
        { type: 'C', cp1x: cx - ox, cp1y: h, cp2x: 0, cp2y: h - ry + oy, x: 0, y: h - ry },
        { type: 'Z' },
      ];
      const topRim: PathCommand[] = [
        { type: 'M', x: 0, y: ry },
        { type: 'C', cp1x: 0, cp1y: ry + oy, cp2x: cx - ox, cp2y: ry * 2, x: cx, y: ry * 2 },
        { type: 'C', cp1x: cx + ox, cp1y: ry * 2, cp2x: w, cp2y: ry + oy, x: w, y: ry },
      ];
      return {
        bodyPath,
        accentPaths: [topRim],
        textInset: { x: 12, y: ry * 2 + 6, width: Math.max(10, w - 24), height: Math.max(10, h - ry * 3 - 10) },
        centerText: true,
      };
    }
    case 'document': {
      const waveH = Math.min(14, h * 0.16);
      const baseY = h - waveH;
      const bodyPath: PathCommand[] = [
        { type: 'M', x: 0, y: 0 },
        { type: 'L', x: w, y: 0 },
        { type: 'L', x: w, y: baseY },
        {
          type: 'C',
          cp1x: w * 0.72,
          cp1y: baseY - waveH * 1.1,
          cp2x: w * 0.28,
          cp2y: h + waveH * 0.4,
          x: 0,
          y: baseY + waveH * 0.3,
        },
        { type: 'Z' },
      ];
      return {
        bodyPath,
        headerBand: { x: 0, y: 0, width: w, height: Math.min(8, h * 0.14), radius: 0 },
        textInset: { x: 12, y: 14, width: Math.max(10, w - 24), height: Math.max(10, baseY - 18) },
        centerText: false,
      };
    }
    case 'note': {
      const fold = Math.min(18, w * 0.2, h * 0.25);
      const bodyPath = polygonToPathCommands([
        { x: 0, y: 0 },
        { x: w - fold, y: 0 },
        { x: w, y: fold },
        { x: w, y: h },
        { x: 0, y: h },
      ]);
      const foldTriangle = polygonToPathCommands([
        { x: w - fold, y: 0 },
        { x: w - fold, y: fold },
        { x: w, y: fold },
      ]);
      return {
        bodyPath,
        foldTriangle,
        textInset: { x: 12, y: 12, width: Math.max(10, w - 24), height: Math.max(10, h - 22) },
        centerText: false,
      };
    }
    case 'card': {
      const headerH = Math.min(30, h * 0.34);
      return {
        bodyPath: buildRoundedRectPath(0, 0, w, h, r),
        headerBand: { x: 0, y: 0, width: w, height: headerH, radius: r },
        textInset: { x: 12, y: 8, width: Math.max(10, w - 24), height: Math.max(10, h - 16) },
        centerText: false,
      };
    }
    case 'process':
    default: {
      const headerH = Math.min(28, h * 0.32);
      return {
        bodyPath: buildRoundedRectPath(0, 0, w, h, r),
        headerBand: { x: 0, y: 0, width: w, height: headerH, radius: r },
        textInset: { x: 12, y: 8, width: Math.max(10, w - 24), height: Math.max(10, h - 16) },
        centerText: false,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Line, Arrow & Connector Routing + Arrowhead Geometry
// ---------------------------------------------------------------------------

export interface LineRouteGeometry {
  commands: PathCommand[];
  startPoint: Point;
  endPoint: Point;
  startAngle: number;
  endAngle: number;
  midPoint: Point;
}

export function computeLineGeometryLocal(obj: LineObject | ArrowObject): LineRouteGeometry {
  const s = obj.startPoint;
  const e = obj.endPoint;
  const c = obj.controlPoint;

  if (c) {
    const startAngle = Math.atan2(s.y - c.y, s.x - c.x);
    const endAngle = Math.atan2(e.y - c.y, e.x - c.x);
    const midPoint = {
      x: 0.25 * s.x + 0.5 * c.x + 0.25 * e.x,
      y: 0.25 * s.y + 0.5 * c.y + 0.25 * e.y,
    };
    return {
      commands: [
        { type: 'M', x: s.x, y: s.y },
        { type: 'Q', cpx: c.x, cpy: c.y, x: e.x, y: e.y },
      ],
      startPoint: s,
      endPoint: e,
      startAngle,
      endAngle,
      midPoint,
    };
  }

  const dx = e.x - s.x;
  const dy = e.y - s.y;
  const endAngle = Math.atan2(dy, dx);
  const startAngle = endAngle + Math.PI;
  return {
    commands: [
      { type: 'M', x: s.x, y: s.y },
      { type: 'L', x: e.x, y: e.y },
    ],
    startPoint: s,
    endPoint: e,
    startAngle,
    endAngle,
    midPoint: { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 },
  };
}

function rotateAround(point: Point, center: Point, angle: number): Point {
  if (Math.abs(angle) < 1e-6) return point;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

function sideNormal(side: PortSide | undefined): Point {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
    default:
      return { x: 0, y: 0 };
  }
}

export function resolveConnectorEndpoint(
  endpoint: ConnectorEndpoint,
  oppositeHint: Point,
  objects: Record<string, CanvasObject>,
): { point: Point; side?: PortSide } {
  if (!endpoint.objectId) {
    return { point: endpoint.point };
  }
  const target = objects[endpoint.objectId];
  if (!target) {
    return { point: endpoint.point };
  }

  const cx = target.x + target.width / 2;
  const cy = target.y + target.height / 2;
  const center = { x: cx, y: cy };

  let side: PortSide | undefined;
  let offset = 0.5;

  if (endpoint.port) {
    if (target.type === 'node') {
      const portDef = target.ports.find((p) => p.id === endpoint.port);
      if (portDef) {
        side = portDef.side;
        offset = portDef.offset;
      }
    }
    if (
      !side &&
      (endpoint.port === 'top' ||
        endpoint.port === 'right' ||
        endpoint.port === 'bottom' ||
        endpoint.port === 'left' ||
        endpoint.port === 'center')
    ) {
      side = endpoint.port;
    }
  }

  if (!side) {
    const dx = oppositeHint.x - cx;
    const dy = oppositeHint.y - cy;
    if (Math.abs(dx) * target.height >= Math.abs(dy) * target.width) {
      side = dx >= 0 ? 'right' : 'left';
    } else {
      side = dy >= 0 ? 'bottom' : 'top';
    }
  }

  let localPt: Point;
  switch (side) {
    case 'top':
      localPt = { x: target.x + target.width * offset, y: target.y };
      break;
    case 'right':
      localPt = { x: target.x + target.width, y: target.y + target.height * offset };
      break;
    case 'bottom':
      localPt = { x: target.x + target.width * offset, y: target.y + target.height };
      break;
    case 'left':
      localPt = { x: target.x, y: target.y + target.height * offset };
      break;
    case 'center':
    default:
      localPt = { x: cx, y: cy };
      break;
  }

  return {
    point: rotateAround(localPt, center, target.rotation),
    side,
  };
}

export interface ConnectorRouteResult {
  commands: PathCommand[];
  points: Point[];
  startPoint: Point;
  endPoint: Point;
  startAngle: number;
  endAngle: number;
  midPoint: Point;
}

export function computeConnectorRoute(
  conn: ConnectorObject,
  objects: Record<string, CanvasObject>,
): ConnectorRouteResult {
  const srcObj = conn.source.objectId ? objects[conn.source.objectId] : undefined;
  const tgtObj = conn.target.objectId ? objects[conn.target.objectId] : undefined;

  const tgtCenter = tgtObj
    ? { x: tgtObj.x + tgtObj.width / 2, y: tgtObj.y + tgtObj.height / 2 }
    : conn.target.point;
  const srcCenter = srcObj
    ? { x: srcObj.x + srcObj.width / 2, y: srcObj.y + srcObj.height / 2 }
    : conn.source.point;

  const src = resolveConnectorEndpoint(conn.source, tgtCenter, objects);
  const tgt = resolveConnectorEndpoint(conn.target, srcCenter, objects);
  const waypoints = conn.waypoints ?? [];

  if (conn.connectorStyle === 'curved' && waypoints.length === 0) {
    const dist = Math.hypot(tgt.point.x - src.point.x, tgt.point.y - src.point.y);
    const handle = clamp(dist * 0.38, 28, 160);
    const sn = sideNormal(src.side);
    const tn = sideNormal(tgt.side);

    const cp1 =
      sn.x !== 0 || sn.y !== 0
        ? { x: src.point.x + sn.x * handle, y: src.point.y + sn.y * handle }
        : { x: src.point.x + (tgt.point.x - src.point.x) * 0.4, y: src.point.y };
    const cp2 =
      tn.x !== 0 || tn.y !== 0
        ? { x: tgt.point.x + tn.x * handle, y: tgt.point.y + tn.y * handle }
        : { x: tgt.point.x - (tgt.point.x - src.point.x) * 0.4, y: tgt.point.y };

    const startAngle = Math.atan2(src.point.y - cp1.y, src.point.x - cp1.x);
    const endAngle = Math.atan2(tgt.point.y - cp2.y, tgt.point.x - cp2.x);
    const midPoint = {
      x: 0.125 * src.point.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * tgt.point.x,
      y: 0.125 * src.point.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * tgt.point.y,
    };

    return {
      commands: [
        { type: 'M', x: src.point.x, y: src.point.y },
        {
          type: 'C',
          cp1x: cp1.x,
          cp1y: cp1.y,
          cp2x: cp2.x,
          cp2y: cp2.y,
          x: tgt.point.x,
          y: tgt.point.y,
        },
      ],
      points: [src.point, cp1, cp2, tgt.point],
      startPoint: src.point,
      endPoint: tgt.point,
      startAngle,
      endAngle,
      midPoint,
    };
  }

  let polyPoints: Point[];
  if (conn.connectorStyle === 'elbow' && waypoints.length === 0) {
    const stub = 24;
    const sn = sideNormal(src.side);
    const tn = sideNormal(tgt.side);
    const p1 =
      sn.x !== 0 || sn.y !== 0
        ? { x: src.point.x + sn.x * stub, y: src.point.y + sn.y * stub }
        : src.point;
    const p2 =
      tn.x !== 0 || tn.y !== 0
        ? { x: tgt.point.x + tn.x * stub, y: tgt.point.y + tn.y * stub }
        : tgt.point;

    const horizontalStart =
      src.side === 'left' ||
      src.side === 'right' ||
      (!src.side && Math.abs(tgt.point.x - src.point.x) >= Math.abs(tgt.point.y - src.point.y));

    if (horizontalStart) {
      const midX = (p1.x + p2.x) / 2;
      polyPoints = [
        src.point,
        p1,
        { x: midX, y: p1.y },
        { x: midX, y: p2.y },
        p2,
        tgt.point,
      ];
    } else {
      const midY = (p1.y + p2.y) / 2;
      polyPoints = [
        src.point,
        p1,
        { x: p1.x, y: midY },
        { x: p2.x, y: midY },
        p2,
        tgt.point,
      ];
    }
  } else {
    polyPoints = [src.point, ...waypoints, tgt.point];
  }

  // Collapse consecutive near-identical points
  const cleaned: Point[] = [polyPoints[0]];
  for (let i = 1; i < polyPoints.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const curr = polyPoints[i];
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > 0.25 || i === polyPoints.length - 1) {
      cleaned.push(curr);
    }
  }
  if (cleaned.length < 2) {
    cleaned.push(tgt.point);
  }

  const commands = polygonToPathCommands(cleaned, false);
  const firstSeg = cleaned[1];
  const prevEnd = cleaned[cleaned.length - 2];
  const startAngle = Math.atan2(cleaned[0].y - firstSeg.y, cleaned[0].x - firstSeg.x);
  const endAngle = Math.atan2(
    cleaned[cleaned.length - 1].y - prevEnd.y,
    cleaned[cleaned.length - 1].x - prevEnd.x,
  );

  // Midpoint along polyline arc length
  let totalLen = 0;
  for (let i = 1; i < cleaned.length; i++) {
    totalLen += Math.hypot(cleaned[i].x - cleaned[i - 1].x, cleaned[i].y - cleaned[i - 1].y);
  }
  let midPoint = cleaned[0];
  let acc = 0;
  const half = totalLen / 2;
  for (let i = 1; i < cleaned.length; i++) {
    const segLen = Math.hypot(cleaned[i].x - cleaned[i - 1].x, cleaned[i].y - cleaned[i - 1].y);
    if (acc + segLen >= half && segLen > 0.001) {
      const t = (half - acc) / segLen;
      midPoint = {
        x: cleaned[i - 1].x + (cleaned[i].x - cleaned[i - 1].x) * t,
        y: cleaned[i - 1].y + (cleaned[i].y - cleaned[i - 1].y) * t,
      };
      break;
    }
    acc += segLen;
  }

  return {
    commands,
    points: cleaned,
    startPoint: cleaned[0],
    endPoint: cleaned[cleaned.length - 1],
    startAngle,
    endAngle,
    midPoint,
  };
}

export interface ArrowheadRenderData {
  commands: PathCommand[];
  filled: boolean;
  stroked: boolean;
}

/**
 * Builds vector geometry for an arrowhead pointing in direction `angleRad`
 * with its tip at `tip`.
 */
export function buildArrowheadGeometry(
  tip: Point,
  angleRad: number,
  style: ArrowheadStyle,
  strokeWidth: number,
): ArrowheadRenderData | null {
  if (style === 'none') return null;

  const size = Math.max(8, strokeWidth * 3.8);
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);

  const tx = (lx: number, ly: number): Point => ({
    x: tip.x + lx * cos - ly * sin,
    y: tip.y + lx * sin + ly * cos,
  });

  switch (style) {
    case 'arrow': {
      const p1 = tx(-size, -size * 0.45);
      const p2 = tx(-size, size * 0.45);
      return {
        commands: [
          { type: 'M', x: p1.x, y: p1.y },
          { type: 'L', x: tip.x, y: tip.y },
          { type: 'L', x: p2.x, y: p2.y },
        ],
        filled: false,
        stroked: true,
      };
    }
    case 'filled-arrow': {
      const p1 = tx(-size, -size * 0.45);
      const notch = tx(-size * 0.72, 0);
      const p2 = tx(-size, size * 0.45);
      return {
        commands: polygonToPathCommands([tip, p1, notch, p2], true),
        filled: true,
        stroked: false,
      };
    }
    case 'triangle': {
      const p1 = tx(-size, -size * 0.48);
      const p2 = tx(-size, size * 0.48);
      return {
        commands: polygonToPathCommands([tip, p1, p2], true),
        filled: true,
        stroked: false,
      };
    }
    case 'diamond': {
      const half = size * 0.55;
      const p1 = tx(-half, -half * 0.65);
      const back = tx(-half * 2, 0);
      const p2 = tx(-half, half * 0.65);
      return {
        commands: polygonToPathCommands([tip, p1, back, p2], true),
        filled: true,
        stroked: false,
      };
    }
    case 'circle': {
      const r = size * 0.34;
      const center = tx(-r, 0);
      return {
        commands: buildEllipsePath(center.x, center.y, r, r),
        filled: true,
        stroked: false,
      };
    }
    case 'bar': {
      const half = size * 0.55;
      const p1 = tx(0, -half);
      const p2 = tx(0, half);
      return {
        commands: [
          { type: 'M', x: p1.x, y: p1.y },
          { type: 'L', x: p2.x, y: p2.y },
        ],
        filled: false,
        stroked: true,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Background Vector Grid Primitives
// ---------------------------------------------------------------------------

export interface BackgroundLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  opacity: number;
  width: number;
}

export interface BackgroundDot {
  cx: number;
  cy: number;
  r: number;
  color: string;
  opacity: number;
}

export interface BackgroundPrimitives {
  lines: BackgroundLine[];
  dots: BackgroundDot[];
  paths: Array<{
    commands: PathCommand[];
    color: string;
    opacity: number;
    width: number;
  }>;
}

export function computeBackgroundPrimitives(
  bg: BoardBackground,
  bounds: Bounds,
): BackgroundPrimitives {
  const lines: BackgroundLine[] = [];
  const dots: BackgroundDot[] = [];
  const paths: BackgroundPrimitives['paths'] = [];

  const minX = bounds.x;
  const minY = bounds.y;
  const maxX = bounds.x + bounds.width;
  const maxY = bounds.y + bounds.height;

  const baseSpacing = Math.max(8, bg.gridSpacing || 24);
  const majorInterval = bg.majorGridInterval && bg.majorGridInterval > 1 ? bg.majorGridInterval : 0;
  const majorColor = bg.majorGridColor ?? bg.gridColor;
  const majorOpacity = bg.majorGridOpacity ?? Math.min(1, bg.gridOpacity * 1.55);
  const thickness = Math.max(0.4, bg.gridThickness || 1);

  if (bg.gridVisible && bg.type !== 'blank' && bg.type !== 'image') {
    // Safeguard line density for extreme huge bounds
    const maxDim = Math.max(bounds.width, bounds.height);
    let spacing = baseSpacing;
    if (bg.type === 'narrow-ruled') {
      spacing = Math.max(10, baseSpacing * 0.65);
    }
    const maxLinesPerAxis = 320;
    while (maxDim / spacing > maxLinesPerAxis) {
      spacing *= majorInterval > 1 ? majorInterval : 2;
    }

    switch (bg.type) {
      case 'ruled':
      case 'narrow-ruled': {
        const startY = Math.ceil(minY / spacing) * spacing;
        for (let y = startY; y <= maxY + 0.01; y += spacing) {
          lines.push({
            x1: minX,
            y1: y,
            x2: maxX,
            y2: y,
            color: bg.gridColor,
            opacity: bg.gridOpacity,
            width: thickness,
          });
        }
        break;
      }

      case 'graph':
      case 'engineering':
      case 'blueprint': {
        const effectiveMajor =
          majorInterval > 1
            ? majorInterval
            : bg.type === 'engineering' || bg.type === 'blueprint'
              ? 5
              : 0;

        const startIdxX = Math.ceil(minX / spacing);
        const endIdxX = Math.floor(maxX / spacing);
        for (let ix = startIdxX; ix <= endIdxX; ix++) {
          const x = ix * spacing;
          const isMajor = effectiveMajor > 1 && ((ix % effectiveMajor) + effectiveMajor) % effectiveMajor === 0;
          lines.push({
            x1: x,
            y1: minY,
            x2: x,
            y2: maxY,
            color: isMajor ? majorColor : bg.gridColor,
            opacity: isMajor ? majorOpacity : bg.gridOpacity,
            width: isMajor ? thickness * 1.4 : thickness,
          });
        }

        const startIdxY = Math.ceil(minY / spacing);
        const endIdxY = Math.floor(maxY / spacing);
        for (let iy = startIdxY; iy <= endIdxY; iy++) {
          const y = iy * spacing;
          const isMajor = effectiveMajor > 1 && ((iy % effectiveMajor) + effectiveMajor) % effectiveMajor === 0;
          lines.push({
            x1: minX,
            y1: y,
            x2: maxX,
            y2: y,
            color: isMajor ? majorColor : bg.gridColor,
            opacity: isMajor ? majorOpacity : bg.gridOpacity,
            width: isMajor ? thickness * 1.4 : thickness,
          });
        }
        break;
      }

      case 'dotted': {
        // Keep dot count bounded to avoid excessive SVG/PDF payload
        let dotSpacing = spacing;
        while ((bounds.width / dotSpacing) * (bounds.height / dotSpacing) > 12000) {
          dotSpacing *= 2;
        }
        const r = Math.max(0.75, thickness * 0.85);
        const startX = Math.ceil(minX / dotSpacing) * dotSpacing;
        const startY = Math.ceil(minY / dotSpacing) * dotSpacing;
        for (let y = startY; y <= maxY + 0.01; y += dotSpacing) {
          for (let x = startX; x <= maxX + 0.01; x += dotSpacing) {
            dots.push({
              cx: x,
              cy: y,
              r,
              color: bg.gridColor,
              opacity: bg.gridOpacity,
            });
          }
        }
        break;
      }

      case 'isometric': {
        const dx = spacing * Math.cos(Math.PI / 6); // spacing * sqrt(3)/2
        // Vertical lines
        const startIx = Math.ceil(minX / dx);
        const endIx = Math.floor(maxX / dx);
        for (let ix = startIx; ix <= endIx; ix++) {
          const x = ix * dx;
          lines.push({
            x1: x,
            y1: minY,
            x2: x,
            y2: maxY,
            color: bg.gridColor,
            opacity: bg.gridOpacity,
            width: thickness,
          });
        }
        // +30 deg and -30 deg diagonals: y = ±tan(30°)*x + c
        const slope = Math.tan(Math.PI / 6);
        const stepY = spacing;
        const cMinPos = minY - slope * maxX;
        const cMaxPos = maxY - slope * minX;
        for (let c = Math.floor(cMinPos / stepY) * stepY; c <= cMaxPos + stepY; c += stepY) {
          lines.push({
            x1: minX,
            y1: slope * minX + c,
            x2: maxX,
            y2: slope * maxX + c,
            color: bg.gridColor,
            opacity: bg.gridOpacity,
            width: thickness,
          });
        }
        const cMinNeg = minY + slope * minX;
        const cMaxNeg = maxY + slope * maxX;
        for (let c = Math.floor(cMinNeg / stepY) * stepY; c <= cMaxNeg + stepY; c += stepY) {
          lines.push({
            x1: minX,
            y1: -slope * minX + c,
            x2: maxX,
            y2: -slope * maxX + c,
            color: bg.gridColor,
            opacity: bg.gridOpacity,
            width: thickness,
          });
        }
        break;
      }

      case 'hexagonal': {
        let hexR = spacing;
        while ((bounds.width / (hexR * 1.5)) * (bounds.height / (hexR * 1.732)) > 4000) {
          hexR *= 2;
        }
        const hexH = Math.sqrt(3) * hexR;
        const colStep = 1.5 * hexR;
        const startCol = Math.floor((minX - hexR) / colStep);
        const endCol = Math.ceil((maxX + hexR) / colStep);
        const startRow = Math.floor((minY - hexH) / hexH);
        const endRow = Math.ceil((maxY + hexH) / hexH);

        const hexCommands: PathCommand[] = [];
        for (let col = startCol; col <= endCol; col++) {
          const cx = col * colStep;
          const yOffset = ((col % 2) + 2) % 2 === 1 ? hexH / 2 : 0;
          for (let row = startRow; row <= endRow; row++) {
            const cy = row * hexH + yOffset;
            for (let v = 0; v < 6; v++) {
              const angle = (Math.PI / 3) * v;
              const vx = cx + hexR * Math.cos(angle);
              const vy = cy + hexR * Math.sin(angle);
              hexCommands.push(
                v === 0 ? { type: 'M', x: vx, y: vy } : { type: 'L', x: vx, y: vy },
              );
            }
            hexCommands.push({ type: 'Z' });
          }
        }
        if (hexCommands.length > 0) {
          paths.push({
            commands: hexCommands,
            color: bg.gridColor,
            opacity: bg.gridOpacity,
            width: thickness,
          });
        }
        break;
      }
    }
  }

  // Margin guide
  if (bg.marginGuides) {
    const marginX = bg.marginOffset ?? -380;
    if (marginX >= minX && marginX <= maxX) {
      lines.push({
        x1: marginX,
        y1: minY,
        x2: marginX,
        y2: maxY,
        color: bg.marginColor || '#D47B7B',
        opacity: 0.6,
        width: Math.max(1.2, thickness * 1.3),
      });
    }
  }

  return { lines, dots, paths };
}

// ---------------------------------------------------------------------------
// Text Wrapping Utility
// ---------------------------------------------------------------------------

export function estimateTextWidth(
  text: string,
  fontSize: number,
  isMono = false,
): number {
  if (isMono) {
    return text.length * fontSize * 0.6;
  }
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('ilIj1.,:;\'|! '.includes(ch)) width += fontSize * 0.28;
    else if ('mwMW@%#'.includes(ch)) width += fontSize * 0.82;
    else if (ch >= 'A' && ch <= 'Z') width += fontSize * 0.66;
    else width += fontSize * 0.54;
  }
  return width;
}

export function isMonospaceFont(fontFamily: string | undefined): boolean {
  if (!fontFamily) return false;
  return /mono|courier|consolas|fira code|jetbrains/i.test(fontFamily);
}

export function wrapTextLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  measureWidth?: (str: string) => number,
  isMono = false,
): string[] {
  if (!text) return [''];
  const measure =
    measureWidth ?? ((s: string) => estimateTextWidth(s, fontSize, isMono));
  const limit = Math.max(fontSize * 1.5, maxWidth);
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';

    for (const token of words) {
      if (!token) continue;
      const candidate = current + token;
      if (current.length === 0) {
        if (measure(token) <= limit) {
          current = token;
        } else {
          // Break very long single word
          let chunk = '';
          for (const ch of token) {
            if (chunk.length > 0 && measure(chunk + ch) > limit) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      } else if (measure(candidate) <= limit) {
        current = candidate;
      } else {
        lines.push(current.trimEnd());
        current = token.trimStart();
      }
    }
    if (current.length > 0) {
      lines.push(current.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [''];
}
