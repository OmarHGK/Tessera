/**
 * Tessera Spatial Hit-Testing, Marquee, Lasso & Stroke Eraser Engine
 *
 * Uses RBush SpatialIndex for O(log n) candidate filtering before running
 * exact per-object geometric intersection checks across all 10 CanvasObject types.
 */

import type {
  ArrowObject,
  BoardDocument,
  Bounds,
  CanvasObject,
  ConnectorObject,
  ContainerObject,
  InkObject,
  LineObject,
  Point,
  ShapeObject,
} from '../types/document';
import { computeConnectorRoute } from './connectors';
import {
  boundsIntersect,
  expandBounds,
  getObjectWorldAABB,
  getRotatedRectCorners,
  localToWorldPoint,
  normalizeBounds,
  pointInBounds,
  pointInPolygon,
  pointToSegmentDistance,
  polygonBounds,
  polygonIntersectsBounds,
  polylineIntersectsPolygon,
  polylineIntersectsSegment,
  worldToLocalPoint,
} from './geometry';
import type { SpatialIndex } from './spatialIndex';
import type { HitTestOptions } from './types';

function isVisibleFill(fill: string | null | undefined): boolean {
  if (!fill) return false;
  const f = fill.trim().toLowerCase();
  return f !== '' && f !== 'none' && f !== 'transparent';
}

function isObjectInteractive(
  obj: CanvasObject,
  doc: BoardDocument,
  options?: HitTestOptions,
): boolean {
  if (!options?.includeHidden && !obj.visible) return false;
  if (!options?.includeLocked && obj.locked) return false;
  if (options?.excludeIds?.has(obj.id)) return false;

  if (obj.layerId && doc.layers.length > 0) {
    const layer = doc.layers.find((l) => l.id === obj.layerId);
    if (layer) {
      if (!options?.includeHidden && !layer.visible) return false;
      if (!options?.includeLocked && layer.locked) return false;
    }
  }
  return true;
}

function resolveGroupOwner(
  obj: CanvasObject,
  doc: BoardDocument,
  resolveGroup: boolean,
): CanvasObject {
  if (!resolveGroup || !obj.groupId) return obj;
  let current: CanvasObject = obj;
  const visited = new Set<string>([obj.id]);
  while (current.groupId && !visited.has(current.groupId)) {
    const parent = doc.objects[current.groupId];
    if (!parent || parent.type !== 'group') break;
    visited.add(parent.id);
    current = parent;
  }
  return current;
}

function sampleLinePointsWorld(obj: LineObject | ArrowObject): Point[] {
  const s = localToWorldPoint(obj.startPoint, obj);
  const e = localToWorldPoint(obj.endPoint, obj);
  if (!obj.controlPoint) {
    return [s, e];
  }
  const c = localToWorldPoint(obj.controlPoint, obj);
  const pts: Point[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push({
      x: mt * mt * s.x + 2 * mt * t * c.x + t * t * e.x,
      y: mt * mt * s.y + 2 * mt * t * c.y + t * t * e.y,
    });
  }
  return pts;
}

function inkPointsWorld(obj: InkObject): Point[] {
  return obj.points.map((p) => localToWorldPoint({ x: p.x, y: p.y }, obj));
}

function hitTestShapeLocal(
  obj: ShapeObject,
  localPt: Point,
  tol: number,
): boolean {
  const w = obj.width;
  const h = obj.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const hasFill = isVisibleFill(obj.fill) || Boolean(obj.label?.text);
  const strokeTol = Math.max(tol, obj.strokeWidth * 0.5 + tol * 0.75);

  if (localPt.x < -strokeTol || localPt.x > w + strokeTol || localPt.y < -strokeTol || localPt.y > h + strokeTol) {
    return false;
  }

  switch (obj.shapeKind) {
    case 'circle': {
      const r = Math.min(w, h) * 0.5;
      const dist = Math.hypot(localPt.x - cx, localPt.y - cy);
      return hasFill ? dist <= r + strokeTol : Math.abs(dist - r) <= strokeTol;
    }

    case 'ellipse': {
      const rx = Math.max(1, cx);
      const ry = Math.max(1, cy);
      const norm = Math.hypot((localPt.x - cx) / rx, (localPt.y - cy) / ry);
      if (hasFill) return norm <= 1 + strokeTol / Math.min(rx, ry);
      return Math.abs(norm - 1) * Math.min(rx, ry) <= strokeTol;
    }

    case 'diamond': {
      const verts: Point[] = [
        { x: cx, y: 0 },
        { x: w, y: cy },
        { x: cx, y: h },
        { x: 0, y: cy },
      ];
      if (hasFill && pointInPolygon(localPt, verts)) return true;
      return isNearPolygonEdges(localPt, verts, strokeTol);
    }

    case 'triangle': {
      const verts: Point[] = [
        { x: cx, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ];
      if (hasFill && pointInPolygon(localPt, verts)) return true;
      return isNearPolygonEdges(localPt, verts, strokeTol);
    }

    case 'polygon': {
      const sides = Math.max(3, Math.min(24, Math.floor(obj.polygonSides ?? 6)));
      const verts: Point[] = [];
      for (let i = 0; i < sides; i++) {
        const angle = -Math.PI * 0.5 + (i / sides) * Math.PI * 2;
        verts.push({ x: cx + Math.cos(angle) * cx, y: cy + Math.sin(angle) * cy });
      }
      if (hasFill && pointInPolygon(localPt, verts)) return true;
      return isNearPolygonEdges(localPt, verts, strokeTol);
    }

    case 'rectangle':
    case 'rounded-rectangle':
    default: {
      if (hasFill) {
        return true;
      }
      const verts: Point[] = [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ];
      return isNearPolygonEdges(localPt, verts, strokeTol);
    }
  }
}

function isNearPolygonEdges(
  pt: Point,
  verts: readonly Point[],
  tol: number,
): boolean {
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    if (pointToSegmentDistance(pt, a, b) <= tol) {
      return true;
    }
  }
  return false;
}

export function hitTestObjectAtPoint(
  obj: CanvasObject,
  doc: BoardDocument,
  worldPoint: Point,
  toleranceWorld: number,
): boolean {
  if (obj.type === 'group') return false;

  switch (obj.type) {
    case 'ink': {
      const localPt = worldToLocalPoint(worldPoint, obj);
      const hitRadius = Math.max(toleranceWorld, obj.maxWidth * 0.55 + toleranceWorld * 0.5);
      const pts = obj.points;
      if (pts.length === 0) return false;
      if (pts.length === 1) {
        return Math.hypot(localPt.x - pts[0].x, localPt.y - pts[0].y) <= hitRadius;
      }
      for (let i = 0; i < pts.length - 1; i++) {
        if (pointToSegmentDistance(localPt, pts[i], pts[i + 1]) <= hitRadius) {
          return true;
        }
      }
      return false;
    }

    case 'line':
    case 'arrow': {
      const pts = sampleLinePointsWorld(obj);
      const hitRadius = Math.max(toleranceWorld, obj.strokeWidth * 0.5 + toleranceWorld);
      for (let i = 0; i < pts.length - 1; i++) {
        if (pointToSegmentDistance(worldPoint, pts[i], pts[i + 1]) <= hitRadius) {
          return true;
        }
      }
      return false;
    }

    case 'connector': {
      const route = computeConnectorRoute(obj, doc.objects);
      const hitRadius = Math.max(toleranceWorld, obj.strokeWidth * 0.5 + toleranceWorld);
      for (let i = 0; i < route.points.length - 1; i++) {
        if (pointToSegmentDistance(worldPoint, route.points[i], route.points[i + 1]) <= hitRadius) {
          return true;
        }
      }
      if (obj.label?.text) {
        const lp = route.labelPosition;
        if (
          Math.abs(worldPoint.x - lp.x) <= 48 &&
          Math.abs(worldPoint.y - lp.y) <= 16
        ) {
          return true;
        }
      }
      return false;
    }

    case 'shape': {
      const localPt = worldToLocalPoint(worldPoint, obj);
      return hitTestShapeLocal(obj, localPt, toleranceWorld);
    }

    case 'container': {
      const localPt = worldToLocalPoint(worldPoint, obj);
      const h = obj.collapsed ? 36 : obj.height;
      return (
        localPt.x >= -toleranceWorld &&
        localPt.x <= obj.width + toleranceWorld &&
        localPt.y >= -toleranceWorld &&
        localPt.y <= h + toleranceWorld
      );
    }

    case 'node':
    case 'text':
    case 'image':
    default: {
      const localPt = worldToLocalPoint(worldPoint, obj);
      return (
        localPt.x >= -toleranceWorld &&
        localPt.x <= obj.width + toleranceWorld &&
        localPt.y >= -toleranceWorld &&
        localPt.y <= obj.height + toleranceWorld
      );
    }
  }
}

function isContainerHeaderOrBorderHit(
  obj: ContainerObject,
  worldPoint: Point,
  tol: number,
): boolean {
  const localPt = worldToLocalPoint(worldPoint, obj);
  const h = obj.collapsed ? 36 : obj.height;
  const headerH = Math.min(34, h);
  if (
    localPt.x >= -tol &&
    localPt.x <= obj.width + tol &&
    localPt.y >= -tol &&
    localPt.y <= headerH + tol
  ) {
    return true;
  }
  const edgeTol = Math.max(tol, (obj.strokeWidth ?? 1.5) * 0.5 + tol);
  const nearLeft = Math.abs(localPt.x) <= edgeTol;
  const nearRight = Math.abs(localPt.x - obj.width) <= edgeTol;
  const nearTop = Math.abs(localPt.y) <= edgeTol;
  const nearBottom = Math.abs(localPt.y - h) <= edgeTol;
  return (
    ((nearLeft || nearRight) && localPt.y >= -edgeTol && localPt.y <= h + edgeTol) ||
    ((nearTop || nearBottom) && localPt.x >= -edgeTol && localPt.x <= obj.width + edgeTol)
  );
}

/**
 * Returns the topmost interactive `CanvasObject` hit at `worldPoint`, using
 * `SpatialIndex` for O(log n) candidate lookup.
 * Non-container objects take priority over a container's interior so framing
 * existing objects never blocks selecting them, while container headers,
 * borders, and empty interior remain directly clickable.
 */
export function hitTestPoint(
  doc: BoardDocument,
  spatialIndex: SpatialIndex,
  worldPoint: Point,
  zoom: number,
  options?: HitTestOptions,
): CanvasObject | null {
  const safeZoom = zoom > 0 ? zoom : 1;
  const tolWorld = (options?.tolerancePx ?? 6) / safeZoom;
  const resolveGroup = options?.resolveGroup ?? true;

  const candidateIds = spatialIndex.queryPoint(worldPoint, tolWorld + 6);
  if (candidateIds.length === 0) return null;

  const orderIndex = new Map<string, number>();
  for (let i = 0; i < doc.objectOrder.length; i++) {
    orderIndex.set(doc.objectOrder[i], i);
  }

  // Sort topmost first
  candidateIds.sort((a, b) => (orderIndex.get(b) ?? -1) - (orderIndex.get(a) ?? -1));

  let containerInteriorFallback: CanvasObject | null = null;

  for (const id of candidateIds) {
    const obj = doc.objects[id];
    if (!obj || obj.type === 'group') continue;
    if (!isObjectInteractive(obj, doc, options)) continue;
    if (hitTestObjectAtPoint(obj, doc, worldPoint, tolWorld)) {
      const owner = resolveGroupOwner(obj, doc, resolveGroup);
      if (owner.id !== obj.id && !isObjectInteractive(owner, doc, options)) {
        continue;
      }
      if (
        obj.type === 'container' &&
        owner.id === obj.id &&
        !isContainerHeaderOrBorderHit(obj, worldPoint, tolWorld)
      ) {
        if (!containerInteriorFallback) {
          containerInteriorFallback = owner;
        }
        continue;
      }
      return owner;
    }
  }

  return containerInteriorFallback;
}

/**
 * Returns all interactive object IDs intersecting a rectangular marquee in world space.
 */
export function hitTestMarquee(
  doc: BoardDocument,
  spatialIndex: SpatialIndex,
  marqueeBounds: Bounds,
  options?: HitTestOptions,
): string[] {
  const resolveGroup = options?.resolveGroup ?? true;
  const candidates = spatialIndex.queryBounds(marqueeBounds);
  const selected = new Set<string>();

  for (const id of candidates) {
    const obj = doc.objects[id];
    if (!obj || obj.type === 'group') continue;
    if (!isObjectInteractive(obj, doc, options)) continue;

    let hit = false;
    if (obj.type === 'ink') {
      const pts = inkPointsWorld(obj);
      const poly: Point[] = [
        { x: marqueeBounds.x, y: marqueeBounds.y },
        { x: marqueeBounds.x + marqueeBounds.width, y: marqueeBounds.y },
        { x: marqueeBounds.x + marqueeBounds.width, y: marqueeBounds.y + marqueeBounds.height },
        { x: marqueeBounds.x, y: marqueeBounds.y + marqueeBounds.height },
      ];
      hit = polylineIntersectsPolygon(pts, poly);
    } else if (obj.type === 'line' || obj.type === 'arrow') {
      const poly: Point[] = [
        { x: marqueeBounds.x, y: marqueeBounds.y },
        { x: marqueeBounds.x + marqueeBounds.width, y: marqueeBounds.y },
        { x: marqueeBounds.x + marqueeBounds.width, y: marqueeBounds.y + marqueeBounds.height },
        { x: marqueeBounds.x, y: marqueeBounds.y + marqueeBounds.height },
      ];
      hit = polylineIntersectsPolygon(sampleLinePointsWorld(obj), poly);
    } else if (obj.type === 'connector') {
      const route = computeConnectorRoute(obj, doc.objects);
      const poly: Point[] = [
        { x: marqueeBounds.x, y: marqueeBounds.y },
        { x: marqueeBounds.x + marqueeBounds.width, y: marqueeBounds.y },
        { x: marqueeBounds.x + marqueeBounds.width, y: marqueeBounds.y + marqueeBounds.height },
        { x: marqueeBounds.x, y: marqueeBounds.y + marqueeBounds.height },
      ];
      hit = polylineIntersectsPolygon(route.points, poly);
    } else {
      hit = boundsIntersect(getObjectWorldAABB(obj, doc.objects), marqueeBounds);
    }

    if (hit) {
      const owner = resolveGroupOwner(obj, doc, resolveGroup);
      if (isObjectInteractive(owner, doc, options)) {
        selected.add(owner.id);
      }
    }
  }

  return [...selected];
}

/**
 * Returns all interactive object IDs enclosed by or intersecting a freeform
 * lasso polygon in world space (exact point-in-polygon + segment intersection).
 */
export function hitTestLasso(
  doc: BoardDocument,
  spatialIndex: SpatialIndex,
  lassoPolygon: readonly Point[],
  options?: HitTestOptions,
): string[] {
  if (lassoPolygon.length < 3) return [];
  const pBounds = polygonBounds(lassoPolygon);
  if (!pBounds) return [];

  const resolveGroup = options?.resolveGroup ?? true;
  const candidates = spatialIndex.queryBounds(pBounds);
  const selected = new Set<string>();

  for (const id of candidates) {
    const obj = doc.objects[id];
    if (!obj || obj.type === 'group') continue;
    if (!isObjectInteractive(obj, doc, options)) continue;

    let hit = false;
    if (obj.type === 'ink') {
      hit = polylineIntersectsPolygon(inkPointsWorld(obj), lassoPolygon);
    } else if (obj.type === 'line' || obj.type === 'arrow') {
      hit = polylineIntersectsPolygon(sampleLinePointsWorld(obj), lassoPolygon);
    } else if (obj.type === 'connector') {
      const route = computeConnectorRoute(obj, doc.objects);
      hit = polylineIntersectsPolygon(route.points, lassoPolygon);
    } else {
      const corners = getRotatedRectCorners(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
      const center = { x: obj.x + obj.width * 0.5, y: obj.y + obj.height * 0.5 };
      hit =
        pointInPolygon(center, lassoPolygon) ||
        corners.some((c) => pointInPolygon(c, lassoPolygon)) ||
        polylineIntersectsPolygon([...corners, corners[0]], lassoPolygon) ||
        polygonIntersectsBounds(lassoPolygon, getObjectWorldAABB(obj, doc.objects));
    }

    if (hit) {
      const owner = resolveGroupOwner(obj, doc, resolveGroup);
      if (isObjectInteractive(owner, doc, options)) {
        selected.add(owner.id);
      }
    }
  }

  return [...selected];
}

function buildShapeOutlineLocal(obj: ShapeObject): Point[] {
  const w = obj.width;
  const h = obj.height;
  const cx = w * 0.5;
  const cy = h * 0.5;

  switch (obj.shapeKind) {
    case 'circle': {
      const r = Math.min(w, h) * 0.5;
      const pts: Point[] = [];
      const segments = 36;
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      return pts;
    }

    case 'ellipse': {
      const rx = w * 0.5;
      const ry = h * 0.5;
      const pts: Point[] = [];
      const segments = 36;
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
      }
      return pts;
    }

    case 'diamond': {
      const top: Point = { x: cx, y: 0 };
      return [top, { x: w, y: cy }, { x: cx, y: h }, { x: 0, y: cy }, top];
    }

    case 'triangle': {
      const top: Point = { x: cx, y: 0 };
      return [top, { x: w, y: h }, { x: 0, y: h }, top];
    }

    case 'polygon': {
      const sides = Math.max(3, Math.min(24, Math.floor(obj.polygonSides ?? 6)));
      const pts: Point[] = [];
      for (let i = 0; i < sides; i++) {
        const angle = -Math.PI * 0.5 + (i / sides) * Math.PI * 2;
        pts.push({ x: cx + Math.cos(angle) * cx, y: cy + Math.sin(angle) * cy });
      }
      pts.push(pts[0]);
      return pts;
    }

    case 'rectangle':
    case 'rounded-rectangle':
    default: {
      const tl: Point = { x: 0, y: 0 };
      return [tl, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }, tl];
    }
  }
}

/**
 * Finds all erasable object IDs intersected by an eraser swipe segment `[from, to]`
 * with world-space hit radius `radius`. Respects `eraseInkOnly` (erasing freehand
 * ink plus drawn figures, lines, and arrows while protecting filled shapes, text,
 * images, nodes, and containers) and skips locked objects.
 */
export function hitTestEraserSegment(
  doc: BoardDocument,
  spatialIndex: SpatialIndex,
  from: Point,
  to: Point,
  radius: number,
  eraseInkOnly: boolean,
): string[] {
  const searchBounds = expandBounds(normalizeBounds(from, to), Math.max(2, radius) + 6);
  const candidates = spatialIndex.queryBounds(searchBounds);
  const hits: string[] = [];

  for (const id of candidates) {
    const obj = doc.objects[id];
    if (!obj || obj.type === 'group') continue;
    if (!isObjectInteractive(obj, doc, { includeLocked: false, includeHidden: false })) {
      continue;
    }
    const isInkOrDrawnFigure =
      obj.type === 'ink' ||
      obj.metadata?.drawnShape === true ||
      obj.type === 'line' ||
      obj.type === 'arrow' ||
      (obj.type === 'shape' && !isVisibleFill(obj.fill) && !obj.label?.text);
    if (eraseInkOnly && !isInkOrDrawnFigure) continue;

    if (obj.type === 'ink') {
      const pts = inkPointsWorld(obj);
      const hitRadius = radius + obj.maxWidth * 0.45;
      if (polylineIntersectsSegment(pts, from, to, hitRadius)) {
        hits.push(id);
      }
    } else if (obj.type === 'line' || obj.type === 'arrow') {
      const pts = sampleLinePointsWorld(obj);
      if (polylineIntersectsSegment(pts, from, to, radius + obj.strokeWidth * 0.5)) {
        hits.push(id);
      }
    } else if (obj.type === 'connector') {
      const route = computeConnectorRoute(obj, doc.objects);
      if (polylineIntersectsSegment(route.points, from, to, radius + obj.strokeWidth * 0.5)) {
        hits.push(id);
      }
    } else if (obj.type === 'shape') {
      const localFrom = worldToLocalPoint(from, obj);
      const localTo = worldToLocalPoint(to, obj);
      const strokeRadius = radius + obj.strokeWidth * 0.5;
      const hasFill = isVisibleFill(obj.fill) || Boolean(obj.label?.text);
      if (
        hasFill &&
        (hitTestShapeLocal(obj, localFrom, strokeRadius) ||
          hitTestShapeLocal(obj, localTo, strokeRadius))
      ) {
        hits.push(id);
      } else if (
        polylineIntersectsSegment(buildShapeOutlineLocal(obj), localFrom, localTo, strokeRadius)
      ) {
        hits.push(id);
      }
    } else {
      const corners = getRotatedRectCorners(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
      const localFrom = worldToLocalPoint(from, obj);
      const localTo = worldToLocalPoint(to, obj);
      const localRect: Bounds = { x: 0, y: 0, width: obj.width, height: obj.height };
      const inside =
        pointInBounds(localFrom, localRect, radius) ||
        pointInBounds(localTo, localRect, radius);
      if (
        inside ||
        polylineIntersectsSegment([...corners, corners[0]], from, to, radius)
      ) {
        hits.push(id);
      }
    }
  }

  return hits;
}

// ---------------------------------------------------------------------------
// Selection Handle Geometry & Hit-Testing (Resize, Rotate, Connector Endpoints)
// ---------------------------------------------------------------------------

export type ResizeHandleDirection = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export type SelectionHandleHit =
  | { kind: 'resize'; direction: ResizeHandleDirection; point: Point }
  | { kind: 'rotate'; point: Point }
  | { kind: 'connector-source'; connectorId: string; point: Point }
  | { kind: 'connector-target'; connectorId: string; point: Point }
  | { kind: 'connector-waypoint'; connectorId: string; index: number; point: Point };

export function getSelectionHandlePositions(
  bounds: Bounds,
  rotation: number,
  zoom: number,
): {
  corners: Record<ResizeHandleDirection, Point>;
  rotateHandle: Point;
  center: Point;
} {
  const safeZoom = zoom > 0 ? zoom : 1;
  const cx = bounds.x + bounds.width * 0.5;
  const cy = bounds.y + bounds.height * 0.5;
  const center: Point = { x: cx, y: cy };

  const toWorld = (lx: number, ly: number): Point =>
    localToWorldPoint(
      { x: lx, y: ly },
      { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, rotation },
    );

  const rotateOffset = 26 / safeZoom;

  return {
    center,
    corners: {
      nw: toWorld(0, 0),
      n: toWorld(bounds.width * 0.5, 0),
      ne: toWorld(bounds.width, 0),
      e: toWorld(bounds.width, bounds.height * 0.5),
      se: toWorld(bounds.width, bounds.height),
      s: toWorld(bounds.width * 0.5, bounds.height),
      sw: toWorld(0, bounds.height),
      w: toWorld(0, bounds.height * 0.5),
    },
    rotateHandle: toWorld(bounds.width * 0.5, -rotateOffset),
  };
}

export function hitTestSelectionHandles(
  doc: BoardDocument,
  selectedIds: readonly string[],
  worldPoint: Point,
  zoom: number,
  selectionBounds: Bounds | null,
  singleRotation: number,
): SelectionHandleHit | null {
  const safeZoom = zoom > 0 ? zoom : 1;
  const handleHitRadius = 9 / safeZoom;

  // Single selected connector -> endpoint & waypoint handles
  if (selectedIds.length === 1) {
    const single = doc.objects[selectedIds[0]];
    if (single && single.type === 'connector' && !single.locked) {
      const route = computeConnectorRoute(single as ConnectorObject, doc.objects);
      if (Math.hypot(worldPoint.x - route.start.x, worldPoint.y - route.start.y) <= handleHitRadius * 1.2) {
        return { kind: 'connector-source', connectorId: single.id, point: route.start };
      }
      if (Math.hypot(worldPoint.x - route.end.x, worldPoint.y - route.end.y) <= handleHitRadius * 1.2) {
        return { kind: 'connector-target', connectorId: single.id, point: route.end };
      }
      if (single.waypoints) {
        for (let i = 0; i < single.waypoints.length; i++) {
          const wp = single.waypoints[i];
          if (Math.hypot(worldPoint.x - wp.x, worldPoint.y - wp.y) <= handleHitRadius * 1.15) {
            return { kind: 'connector-waypoint', connectorId: single.id, index: i, point: wp };
          }
        }
      }
      return null;
    }
  }

  if (!selectionBounds) return null;

  const { corners, rotateHandle } = getSelectionHandlePositions(
    selectionBounds,
    singleRotation,
    safeZoom,
  );

  if (Math.hypot(worldPoint.x - rotateHandle.x, worldPoint.y - rotateHandle.y) <= handleHitRadius * 1.2) {
    return { kind: 'rotate', point: rotateHandle };
  }

  const dirs: ResizeHandleDirection[] = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'];
  for (const dir of dirs) {
    const pt = corners[dir];
    if (Math.hypot(worldPoint.x - pt.x, worldPoint.y - pt.y) <= handleHitRadius) {
      return { kind: 'resize', direction: dir, point: pt };
    }
  }

  return null;
}
