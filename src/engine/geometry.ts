/**
 * Tessera Canvas Geometry, Bounds & Spatial Math Utilities
 */

import type {
  BoardDocument,
  Bounds,
  CanvasObject,
  Point,
} from '../types/document';

export interface SnapGuide {
  orientation: 'vertical' | 'horizontal';
  /** World X (if vertical) or World Y (if horizontal). */
  position: number;
  /** Span start along the perpendicular axis. */
  start: number;
  /** Span end along the perpendicular axis. */
  end: number;
}

export interface SmartSnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

export function normalizeBounds(a: Point, b: Point): Bounds {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

export function expandBounds(bounds: Bounds, pad: number): Bounds {
  return {
    x: bounds.x - pad,
    y: bounds.y - pad,
    width: Math.max(0, bounds.width + pad * 2),
    height: Math.max(0, bounds.height + pad * 2),
  };
}

export function unionBounds(
  list: readonly (Bounds | null | undefined)[],
): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const b of list) {
    if (!b) continue;
    if (
      !Number.isFinite(b.x) ||
      !Number.isFinite(b.y) ||
      !Number.isFinite(b.width) ||
      !Number.isFinite(b.height)
    ) {
      continue;
    }
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }

  if (!Number.isFinite(minX)) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return !(
    a.x + a.width < b.x ||
    b.x + b.width < a.x ||
    a.y + a.height < b.y ||
    b.y + b.height < a.y
  );
}

export function pointInBounds(
  point: Point,
  bounds: Bounds,
  tolerance = 0,
): boolean {
  return (
    point.x >= bounds.x - tolerance &&
    point.x <= bounds.x + bounds.width + tolerance &&
    point.y >= bounds.y - tolerance &&
    point.y <= bounds.y + bounds.height + tolerance
  );
}

export function rotatePoint(
  point: Point,
  center: Point,
  angleRad: number,
): Point {
  if (angleRad === 0) {
    return { x: point.x, y: point.y };
  }
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

export function worldToLocalPoint(
  worldPoint: Point,
  obj: Pick<CanvasObject, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
): Point {
  const cx = obj.x + obj.width / 2;
  const cy = obj.y + obj.height / 2;
  const unrotated =
    obj.rotation !== 0 ? rotatePoint(worldPoint, { x: cx, y: cy }, -obj.rotation) : worldPoint;
  return {
    x: unrotated.x - obj.x,
    y: unrotated.y - obj.y,
  };
}

export function localToWorldPoint(
  localPoint: Point,
  obj: Pick<CanvasObject, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
): Point {
  const worldUnrotated = {
    x: obj.x + localPoint.x,
    y: obj.y + localPoint.y,
  };
  if (obj.rotation === 0) {
    return worldUnrotated;
  }
  const cx = obj.x + obj.width / 2;
  const cy = obj.y + obj.height / 2;
  return rotatePoint(worldUnrotated, { x: cx, y: cy }, obj.rotation);
}

export function getRotatedRectCorners(
  bounds: Bounds,
  rotation: number,
): [Point, Point, Point, Point] {
  const tl: Point = { x: bounds.x, y: bounds.y };
  const tr: Point = { x: bounds.x + bounds.width, y: bounds.y };
  const br: Point = { x: bounds.x + bounds.width, y: bounds.y + bounds.height };
  const bl: Point = { x: bounds.x, y: bounds.y + bounds.height };

  if (rotation === 0) {
    return [tl, tr, br, bl];
  }
  const center: Point = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  return [
    rotatePoint(tl, center, rotation),
    rotatePoint(tr, center, rotation),
    rotatePoint(br, center, rotation),
    rotatePoint(bl, center, rotation),
  ];
}

export function getRotatedAABB(bounds: Bounds, rotation: number): Bounds {
  if (rotation === 0) {
    return { ...bounds };
  }
  const corners = getRotatedRectCorners(bounds, rotation);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.x > maxX) maxX = c.x;
    if (c.y > maxY) maxY = c.y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Computes a tight world-space axis-aligned bounding box for any CanvasObject,
 * including rotation expansion and stroke/arrowhead padding so spatial indexing
 * and viewport culling never clip edges.
 */
export function getObjectWorldAABB(
  obj: CanvasObject,
  allObjects?: Record<string, CanvasObject>,
): Bounds {
  switch (obj.type) {
    case 'ink': {
      const base = getRotatedAABB(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
      const pad = Math.max(2, obj.maxWidth * 0.75);
      return expandBounds(base, pad);
    }

    case 'line':
    case 'arrow': {
      const pts: Point[] = [
        localToWorldPoint(obj.startPoint, obj),
        localToWorldPoint(obj.endPoint, obj),
      ];
      if (obj.controlPoint) {
        pts.push(localToWorldPoint(obj.controlPoint, obj));
      }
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
      const pad = Math.max(8, obj.strokeWidth * 3.5);
      return {
        x: minX - pad,
        y: minY - pad,
        width: Math.max(0, maxX - minX) + pad * 2,
        height: Math.max(0, maxY - minY) + pad * 2,
      };
    }

    case 'connector': {
      const pts: Point[] = [obj.source.point, obj.target.point];
      if (obj.waypoints) {
        for (const wp of obj.waypoints) {
          pts.push(wp);
        }
      }
      if (allObjects) {
        const srcObj = obj.source.objectId ? allObjects[obj.source.objectId] : undefined;
        if (srcObj) {
          pts.push({ x: srcObj.x + srcObj.width / 2, y: srcObj.y + srcObj.height / 2 });
        }
        const dstObj = obj.target.objectId ? allObjects[obj.target.objectId] : undefined;
        if (dstObj) {
          pts.push({ x: dstObj.x + dstObj.width / 2, y: dstObj.y + dstObj.height / 2 });
        }
      }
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
      if (obj.width > 0 || obj.height > 0) {
        minX = Math.min(minX, obj.x);
        minY = Math.min(minY, obj.y);
        maxX = Math.max(maxX, obj.x + obj.width);
        maxY = Math.max(maxY, obj.y + obj.height);
      }
      // Elbow/curved connectors can extend slightly outside endpoint box for stubs/handles.
      const pad = Math.max(36, obj.strokeWidth * 4);
      return {
        x: minX - pad,
        y: minY - pad,
        width: Math.max(0, maxX - minX) + pad * 2,
        height: Math.max(0, maxY - minY) + pad * 2,
      };
    }

    case 'group': {
      if (allObjects && obj.childIds.length > 0) {
        const childBounds: Bounds[] = [];
        for (const childId of obj.childIds) {
          const child = allObjects[childId];
          if (child && child.id !== obj.id) {
            childBounds.push(getObjectWorldAABB(child, allObjects));
          }
        }
        const merged = unionBounds(childBounds);
        if (merged) {
          return merged;
        }
      }
      return getRotatedAABB(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
    }

    case 'shape': {
      const base = getRotatedAABB(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
      return expandBounds(base, obj.strokeWidth * 0.5 + 1);
    }

    case 'node': {
      const base = getRotatedAABB(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
      return expandBounds(base, (obj.strokeWidth ?? 1.5) * 0.5 + 2);
    }

    case 'container': {
      const base = getRotatedAABB(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
      return expandBounds(base, (obj.strokeWidth ?? 1.5) * 0.5 + 4);
    }

    case 'text':
    case 'image':
    default: {
      return getRotatedAABB(
        { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
        obj.rotation,
      );
    }
  }
}

export function computeObjectsBounds(
  objects: readonly CanvasObject[],
  allObjects?: Record<string, CanvasObject>,
  padding = 0,
): Bounds | null {
  const boxes: Bounds[] = [];
  for (const obj of objects) {
    if (!obj.visible) continue;
    if (obj.type === 'group') continue;
    boxes.push(getObjectWorldAABB(obj, allObjects));
  }
  const merged = unionBounds(boxes);
  if (!merged) return null;
  return padding !== 0 ? expandBounds(merged, padding) : merged;
}

export function computeDocumentBounds(
  doc: BoardDocument,
  padding = 0,
): Bounds | null {
  const visibleLayers = new Set(
    doc.layers.filter((l) => l.visible).map((l) => l.id),
  );
  const defaultLayerVisible = doc.layers.length === 0 || doc.layers.some((l) => l.visible);

  const boxes: Bounds[] = [];
  const ids =
    doc.objectOrder.length > 0 ? doc.objectOrder : Object.keys(doc.objects);
  for (const id of ids) {
    const obj = doc.objects[id];
    if (!obj || !obj.visible || obj.type === 'group') continue;
    if (obj.layerId && doc.layers.length > 0 && !visibleLayers.has(obj.layerId)) {
      continue;
    }
    if (!obj.layerId && !defaultLayerVisible) {
      continue;
    }
    boxes.push(getObjectWorldAABB(obj, doc.objects));
  }
  const merged = unionBounds(boxes);
  if (!merged) return null;
  return padding !== 0 ? expandBounds(merged, padding) : merged;
}

export function computeSelectionBounds(
  doc: BoardDocument,
  selectedIds: readonly string[],
  padding = 0,
): Bounds | null {
  const boxes: Bounds[] = [];
  for (const id of selectedIds) {
    const obj = doc.objects[id];
    if (!obj) continue;
    boxes.push(getObjectWorldAABB(obj, doc.objects));
  }
  const merged = unionBounds(boxes);
  if (!merged) return null;
  return padding !== 0 ? expandBounds(merged, padding) : merged;
}

export function pointToSegmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

function orientation(a: Point, b: Point, c: Point): number {
  const val = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  if (Math.abs(val) < 1e-10) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(a: Point, b: Point, c: Point): boolean {
  return (
    b.x <= Math.max(a.x, c.x) + 1e-9 &&
    b.x >= Math.min(a.x, c.x) - 1e-9 &&
    b.y <= Math.max(a.y, c.y) + 1e-9 &&
    b.y >= Math.min(a.y, c.y) - 1e-9
  );
}

export function segmentsIntersect(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): boolean {
  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a1, b1, a2)) return true;
  if (o2 === 0 && onSegment(a1, b2, a2)) return true;
  if (o3 === 0 && onSegment(b1, a1, b2)) return true;
  if (o4 === 0 && onSegment(b1, a2, b2)) return true;
  return false;
}

/**
 * Ray-casting point-in-polygon test. Works for arbitrary simple & self-crossing
 * closed freeform polygons (used by Lasso selection).
 */
export function pointInPolygon(
  point: Point,
  polygon: readonly Point[],
): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonBounds(polygon: readonly Point[]): Bounds | null {
  if (polygon.length === 0) return null;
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

export function polygonIntersectsBounds(
  polygon: readonly Point[],
  bounds: Bounds,
): boolean {
  if (polygon.length < 3) return false;
  const pBounds = polygonBounds(polygon);
  if (!pBounds || !boundsIntersect(pBounds, bounds)) {
    return false;
  }

  const rectCorners: Point[] = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ];

  // Any rect corner or center inside polygon
  for (const c of rectCorners) {
    if (pointInPolygon(c, polygon)) return true;
  }
  if (
    pointInPolygon(
      { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
      polygon,
    )
  ) {
    return true;
  }

  // Any polygon vertex inside rect
  for (const p of polygon) {
    if (pointInBounds(p, bounds)) return true;
  }

  // Any edge intersection
  const rectEdges: Array<[Point, Point]> = [
    [rectCorners[0], rectCorners[1]],
    [rectCorners[1], rectCorners[2]],
    [rectCorners[2], rectCorners[3]],
    [rectCorners[3], rectCorners[0]],
  ];
  for (let i = 0; i < polygon.length; i++) {
    const p1 = polygon[i];
    const p2 = polygon[(i + 1) % polygon.length];
    for (const [r1, r2] of rectEdges) {
      if (segmentsIntersect(p1, p2, r1, r2)) {
        return true;
      }
    }
  }
  return false;
}

export function polylineIntersectsPolygon(
  polyline: readonly Point[],
  polygon: readonly Point[],
): boolean {
  if (polyline.length === 0 || polygon.length < 3) return false;
  for (const pt of polyline) {
    if (pointInPolygon(pt, polygon)) return true;
  }
  for (let i = 0; i < polyline.length - 1; i++) {
    const a1 = polyline[i];
    const a2 = polyline[i + 1];
    for (let j = 0; j < polygon.length; j++) {
      const b1 = polygon[j];
      const b2 = polygon[(j + 1) % polygon.length];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

export function polylineIntersectsSegment(
  polyline: readonly Point[],
  segStart: Point,
  segEnd: Point,
  radius: number,
): boolean {
  if (polyline.length === 0) return false;
  if (polyline.length === 1) {
    return pointToSegmentDistance(polyline[0], segStart, segEnd) <= radius;
  }
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    if (segmentsIntersect(a, b, segStart, segEnd)) return true;
    if (
      pointToSegmentDistance(a, segStart, segEnd) <= radius ||
      pointToSegmentDistance(b, segStart, segEnd) <= radius ||
      pointToSegmentDistance(segStart, a, b) <= radius ||
      pointToSegmentDistance(segEnd, a, b) <= radius
    ) {
      return true;
    }
  }
  return false;
}

export function snapValue(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return value;
  return Math.round(value / step) * step;
}

/**
 * Computes smart alignment snap offsets & visual guide lines for a moving
 * bounding box against a set of candidate neighbor bounding boxes.
 */
export function computeSmartSnap(
  movingBounds: Bounds,
  candidates: readonly Bounds[],
  thresholdWorld: number,
): SmartSnapResult {
  const mLeft = movingBounds.x;
  const mRight = movingBounds.x + movingBounds.width;
  const mCenterX = movingBounds.x + movingBounds.width / 2;
  const mTop = movingBounds.y;
  const mBottom = movingBounds.y + movingBounds.height;
  const mCenterY = movingBounds.y + movingBounds.height / 2;

  const movingXs = [mLeft, mCenterX, mRight];
  const movingYs = [mTop, mCenterY, mBottom];

  let bestDx: number | null = null;
  let bestDistX = thresholdWorld + 1e-6;
  let bestXGuide: SnapGuide | null = null;

  let bestDy: number | null = null;
  let bestDistY = thresholdWorld + 1e-6;
  let bestYGuide: SnapGuide | null = null;

  for (const c of candidates) {
    const cXs = [c.x, c.x + c.width / 2, c.x + c.width];
    const cYs = [c.y, c.y + c.height / 2, c.y + c.height];

    for (const mx of movingXs) {
      for (const cx of cXs) {
        const diff = cx - mx;
        const dist = Math.abs(diff);
        if (dist < bestDistX) {
          bestDistX = dist;
          bestDx = diff;
          bestXGuide = {
            orientation: 'vertical',
            position: cx,
            start: Math.min(mTop, c.y) - 16,
            end: Math.max(mBottom, c.y + c.height) + 16,
          };
        }
      }
    }

    for (const my of movingYs) {
      for (const cy of cYs) {
        const diff = cy - my;
        const dist = Math.abs(diff);
        if (dist < bestDistY) {
          bestDistY = dist;
          bestDy = diff;
          bestYGuide = {
            orientation: 'horizontal',
            position: cy,
            start: Math.min(mLeft, c.x) - 16,
            end: Math.max(mRight, c.x + c.width) + 16,
          };
        }
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (bestXGuide && bestDx !== null) {
    guides.push({
      ...bestXGuide,
      start: Math.min(mTop + (bestDy ?? 0), bestXGuide.start),
      end: Math.max(mBottom + (bestDy ?? 0), bestXGuide.end),
    });
  }
  if (bestYGuide && bestDy !== null) {
    guides.push({
      ...bestYGuide,
      start: Math.min(mLeft + (bestDx ?? 0), bestYGuide.start),
      end: Math.max(mRight + (bestDx ?? 0), bestYGuide.end),
    });
  }

  return {
    dx: bestDx ?? 0,
    dy: bestDy ?? 0,
    guides,
  };
}
