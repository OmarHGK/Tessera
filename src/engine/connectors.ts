/**
 * Tessera Connector Port Binding & Dynamic Routing Engine
 *
 * Supports attaching connectors to explicit object/node ports (`top`, `right`,
 * `bottom`, `left`, `center`, `auto`, or custom `NodePort.id`) or free world
 * coordinates, and computes live `straight`, `elbow` (orthogonal Manhattan),
 * and `curved` (cubic Bezier) routes with tangent arrowhead angles & labels.
 */

import type {
  Bounds,
  CanvasObject,
  ConnectorEndpoint,
  ConnectorObject,
  Point,
  PortSide,
} from '../types/document';
import { expandBounds, getObjectWorldAABB, localToWorldPoint, pointInBounds, rotatePoint } from './geometry';
import type { AnchorPortPosition, ConnectorRouteResult } from './types';

function sideNormal(side: PortSide): Point {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
    case 'center':
    default:
      return { x: 0, y: 0 };
  }
}

function localPortCoords(
  side: PortSide,
  offset: number,
  width: number,
  height: number,
): Point {
  const t = Math.max(0, Math.min(1, offset));
  switch (side) {
    case 'top':
      return { x: width * t, y: 0 };
    case 'right':
      return { x: width, y: height * t };
    case 'bottom':
      return { x: width * t, y: height };
    case 'left':
      return { x: 0, y: height * t };
    case 'center':
    default:
      return { x: width * 0.5, y: height * 0.5 };
  }
}

function isAttachableObject(obj: CanvasObject): boolean {
  return (
    obj.type === 'node' ||
    obj.type === 'shape' ||
    obj.type === 'text' ||
    obj.type === 'image' ||
    obj.type === 'container'
  );
}

/**
 * Returns all world-space anchor ports (position + rotated outward unit normal)
 * for any attachable CanvasObject.
 */
export function getObjectAnchorPorts(obj: CanvasObject): AnchorPortPosition[] {
  if (!isAttachableObject(obj)) {
    return [];
  }

  const portDefs: Array<{ id: string; side: PortSide; offset: number }> =
    obj.type === 'node' && obj.ports.length > 0
      ? obj.ports.map((p) => ({ id: p.id, side: p.side, offset: p.offset }))
      : [
          { id: 'top', side: 'top', offset: 0.5 },
          { id: 'right', side: 'right', offset: 0.5 },
          { id: 'bottom', side: 'bottom', offset: 0.5 },
          { id: 'left', side: 'left', offset: 0.5 },
        ];

  const origin: Point = { x: 0, y: 0 };
  return portDefs.map((p) => {
    const localPt = localPortCoords(p.side, p.offset, obj.width, obj.height);
    const worldPt = localToWorldPoint(localPt, obj);
    const rawNormal = sideNormal(p.side);
    const normal =
      obj.rotation !== 0 ? rotatePoint(rawNormal, origin, obj.rotation) : rawNormal;
    return {
      id: p.id,
      side: p.side,
      point: worldPt,
      normal,
    };
  });
}

function getObjectCenter(obj: CanvasObject): Point {
  return {
    x: obj.x + obj.width * 0.5,
    y: obj.y + obj.height * 0.5,
  };
}

function inferNearestSide(from: Point, to: Point): PortSide {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'right' : 'left';
  }
  return dy >= 0 ? 'bottom' : 'top';
}

/**
 * Resolves a connector endpoint to its current world coordinate & semantic port side.
 */
export function resolveEndpointWorldPosition(
  endpoint: ConnectorEndpoint,
  objects: Record<string, CanvasObject>,
  oppositePoint?: Point,
): { point: Point; side: PortSide; normal: Point } {
  if (!endpoint.objectId) {
    const side = (endpoint.port as PortSide | undefined) ?? 'center';
    return {
      point: { x: endpoint.point.x, y: endpoint.point.y },
      side,
      normal: sideNormal(side),
    };
  }

  const target = objects[endpoint.objectId];
  if (!target) {
    return {
      point: { x: endpoint.point.x, y: endpoint.point.y },
      side: 'center',
      normal: { x: 0, y: 0 },
    };
  }

  if (endpoint.port === 'center') {
    const center = getObjectCenter(target);
    const side = oppositePoint ? inferNearestSide(center, oppositePoint) : 'center';
    return {
      point: center,
      side: 'center',
      normal: sideNormal(side),
    };
  }

  const ports = getObjectAnchorPorts(target);
  if (ports.length === 0) {
    return {
      point: getObjectCenter(target),
      side: 'center',
      normal: { x: 0, y: 0 },
    };
  }

  if (endpoint.port && endpoint.port !== 'auto') {
    const byId = ports.find((p) => p.id === endpoint.port);
    if (byId) {
      return { point: byId.point, side: byId.side, normal: byId.normal };
    }
    const bySide = ports.find((p) => p.side === endpoint.port);
    if (bySide) {
      return { point: bySide.point, side: bySide.side, normal: bySide.normal };
    }
  }

  // 'auto' or unspecified: pick port closest to oppositePoint (or cached point)
  const ref = oppositePoint ?? endpoint.point;
  let best = ports[0];
  let bestDist = Infinity;
  for (const p of ports) {
    const d = Math.hypot(p.point.x - ref.x, p.point.y - ref.y);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return { point: best.point, side: best.side, normal: best.normal };
}

/**
 * Finds the nearest object anchor port within `maxDistance` (world units) of `worldPoint`.
 */
export function findNearestAnchorPort(
  worldPoint: Point,
  objects: Record<string, CanvasObject>,
  objectOrder: readonly string[],
  excludeIds?: ReadonlySet<string>,
  maxDistance = 24,
): { objectId: string; port: AnchorPortPosition; distance: number } | null {
  let best: { objectId: string; port: AnchorPortPosition; distance: number } | null = null;
  let bestDist = maxDistance;

  for (let i = objectOrder.length - 1; i >= 0; i--) {
    const id = objectOrder[i];
    if (excludeIds?.has(id)) continue;
    const obj = objects[id];
    if (!obj || !obj.visible || !isAttachableObject(obj)) continue;

    const aabb = expandBounds(getObjectWorldAABB(obj, objects), maxDistance + 4);
    if (!pointInBounds(worldPoint, aabb)) continue;

    const ports = getObjectAnchorPorts(obj);
    for (const port of ports) {
      const dist = Math.hypot(port.point.x - worldPoint.x, port.point.y - worldPoint.y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = { objectId: id, port, distance: dist };
      }
    }
  }

  return best;
}

function dedupePolyline(points: readonly Point[]): Point[] {
  if (points.length <= 1) return points.map((p) => ({ ...p }));
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = out[out.length - 1];
    const curr = points[i];
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > 0.5) {
      out.push(curr);
    }
  }
  // Remove redundant collinear interior vertices
  if (out.length <= 2) return out;
  const cleaned: Point[] = [out[0]];
  for (let i = 1; i < out.length - 1; i++) {
    const a = cleaned[cleaned.length - 1];
    const b = out[i];
    const c = out[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) > 1e-2) {
      cleaned.push(b);
    }
  }
  cleaned.push(out[out.length - 1]);
  return cleaned;
}

function polylineMidpoint(points: readonly Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return { ...points[0] };

  let total = 0;
  const segLens: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    segLens.push(len);
    total += len;
  }
  if (total < 1e-6) return { ...points[0] };

  const half = total * 0.5;
  let accum = 0;
  for (let i = 0; i < segLens.length; i++) {
    if (accum + segLens[i] >= half) {
      const t = segLens[i] > 1e-6 ? (half - accum) / segLens[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        y: points[i].y + (points[i + 1].y - points[i].y) * t,
      };
    }
    accum += segLens[i];
  }
  return { ...points[points.length - 1] };
}

function pointsToBounds(points: readonly Point[]): Bounds {
  if (points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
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

function evalCubicBezier(
  p0: Point,
  c1: Point,
  c2: Point,
  p3: Point,
  t: number,
): Point {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function buildElbowPoints(
  start: Point,
  end: Point,
  startSide: PortSide,
  endSide: PortSide,
  startNormal: Point,
  endNormal: Point,
  waypoints?: readonly Point[],
): Point[] {
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const stub = Math.min(28, Math.max(12, dist * 0.2));

  const sOut: Point =
    startSide === 'center'
      ? start
      : { x: start.x + startNormal.x * stub, y: start.y + startNormal.y * stub };
  const eOut: Point =
    endSide === 'center'
      ? end
      : { x: end.x + endNormal.x * stub, y: end.y + endNormal.y * stub };

  if (waypoints && waypoints.length > 0) {
    const raw: Point[] = [start];
    if (startSide !== 'center') raw.push(sOut);
    let prev = raw[raw.length - 1];
    let horizontalFirst = startSide === 'left' || startSide === 'right';
    for (const wp of waypoints) {
      if (horizontalFirst) {
        raw.push({ x: wp.x, y: prev.y });
      } else {
        raw.push({ x: prev.x, y: wp.y });
      }
      raw.push({ x: wp.x, y: wp.y });
      prev = wp;
      horizontalFirst = !horizontalFirst;
    }
    if (endSide === 'left' || endSide === 'right') {
      raw.push({ x: prev.x, y: eOut.y });
    } else {
      raw.push({ x: eOut.x, y: prev.y });
    }
    if (endSide !== 'center') raw.push(eOut);
    raw.push(end);
    return dedupePolyline(raw);
  }

  const sHoriz =
    startSide === 'left' ||
    startSide === 'right' ||
    (startSide === 'center' && Math.abs(end.x - start.x) >= Math.abs(end.y - start.y));
  const eHoriz =
    endSide === 'left' ||
    endSide === 'right' ||
    (endSide === 'center' && Math.abs(end.x - start.x) >= Math.abs(end.y - start.y));

  const pts: Point[] = [start];
  if (startSide !== 'center') pts.push(sOut);

  if (sHoriz && eHoriz) {
    // Both horizontal ports -> check if facing each other or same direction
    const forward = (eOut.x - sOut.x) * (startNormal.x || 1) >= 0;
    if (forward) {
      const midX = (sOut.x + eOut.x) * 0.5;
      pts.push({ x: midX, y: sOut.y }, { x: midX, y: eOut.y });
    } else {
      const midY = (sOut.y + eOut.y) * 0.5;
      pts.push({ x: sOut.x, y: midY }, { x: eOut.x, y: midY });
    }
  } else if (!sHoriz && !eHoriz) {
    // Both vertical ports
    const forward = (eOut.y - sOut.y) * (startNormal.y || 1) >= 0;
    if (forward) {
      const midY = (sOut.y + eOut.y) * 0.5;
      pts.push({ x: sOut.x, y: midY }, { x: eOut.x, y: midY });
    } else {
      const midX = (sOut.x + eOut.x) * 0.5;
      pts.push({ x: midX, y: sOut.y }, { x: midX, y: eOut.y });
    }
  } else if (sHoriz && !eHoriz) {
    // Start horizontal, end vertical -> clean L corner or 3-segment bend
    const forwardX = (eOut.x - sOut.x) * (startNormal.x || 1) >= 0;
    const forwardY = (sOut.y - eOut.y) * (endNormal.y || 1) >= 0;
    if (forwardX && forwardY) {
      pts.push({ x: eOut.x, y: sOut.y });
    } else {
      const midX = (sOut.x + eOut.x) * 0.5;
      pts.push({ x: midX, y: sOut.y }, { x: midX, y: eOut.y });
    }
  } else {
    // Start vertical, end horizontal
    const forwardY = (eOut.y - sOut.y) * (startNormal.y || 1) >= 0;
    const forwardX = (sOut.x - eOut.x) * (endNormal.x || 1) >= 0;
    if (forwardY && forwardX) {
      pts.push({ x: sOut.x, y: eOut.y });
    } else {
      const midY = (sOut.y + eOut.y) * 0.5;
      pts.push({ x: sOut.x, y: midY }, { x: eOut.x, y: midY });
    }
  }

  if (endSide !== 'center') pts.push(eOut);
  pts.push(end);
  return dedupePolyline(pts);
}

function buildCurvedSegments(
  start: Point,
  end: Point,
  startSide: PortSide,
  endSide: PortSide,
  startNormal: Point,
  endNormal: Point,
  waypoints?: readonly Point[],
): Array<[Point, Point, Point, Point]> {
  if (waypoints && waypoints.length > 0) {
    const chain = [start, ...waypoints, end];
    const segments: Array<[Point, Point, Point, Point]> = [];
    for (let i = 0; i < chain.length - 1; i++) {
      const p0 = chain[Math.max(0, i - 1)];
      const p1 = chain[i];
      const p2 = chain[i + 1];
      const p3 = chain[Math.min(chain.length - 1, i + 2)];
      const c1: Point = {
        x: p1.x + (p2.x - p0.x) / 6,
        y: p1.y + (p2.y - p0.y) / 6,
      };
      const c2: Point = {
        x: p2.x - (p3.x - p1.x) / 6,
        y: p2.y - (p3.y - p1.y) / 6,
      };
      segments.push([p1, c1, c2, p2]);
    }
    return segments;
  }

  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const handle = Math.max(28, Math.min(180, dist * 0.42));

  let sDir = startNormal;
  let eDir = endNormal;

  if (startSide === 'center' || (sDir.x === 0 && sDir.y === 0)) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    sDir =
      Math.abs(dx) >= Math.abs(dy)
        ? { x: dx >= 0 ? 1 : -1, y: 0 }
        : { x: 0, y: dy >= 0 ? 1 : -1 };
  }
  if (endSide === 'center' || (eDir.x === 0 && eDir.y === 0)) {
    const dx = start.x - end.x;
    const dy = start.y - end.y;
    eDir =
      Math.abs(dx) >= Math.abs(dy)
        ? { x: dx >= 0 ? 1 : -1, y: 0 }
        : { x: 0, y: dy >= 0 ? 1 : -1 };
  }

  const c1: Point = {
    x: start.x + sDir.x * handle,
    y: start.y + sDir.y * handle,
  };
  const c2: Point = {
    x: end.x + eDir.x * handle,
    y: end.y + eDir.y * handle,
  };

  return [[start, c1, c2, end]];
}

/**
 * Computes the complete world-space route, arrowhead tangent angles, midpoint
 * label position, and tight bounding box for a `ConnectorObject`.
 */
export function computeConnectorRoute(
  connector: ConnectorObject,
  objects: Record<string, CanvasObject>,
): ConnectorRouteResult {
  const dstObj = connector.target.objectId
    ? objects[connector.target.objectId]
    : undefined;

  // Estimate opposite anchors so `'auto'` ports pick opposing faces cleanly
  const roughDst = dstObj ? getObjectCenter(dstObj) : connector.target.point;
  const resolvedStart = resolveEndpointWorldPosition(
    connector.source,
    objects,
    roughDst,
  );
  const resolvedEnd = resolveEndpointWorldPosition(
    connector.target,
    objects,
    resolvedStart.point,
  );

  // Re-resolve start against resolvedEnd when source is auto and target had explicit port
  const finalStart =
    !connector.source.port || connector.source.port === 'auto'
      ? resolveEndpointWorldPosition(connector.source, objects, resolvedEnd.point)
      : resolvedStart;

  const start = finalStart.point;
  const end = resolvedEnd.point;
  const startSide = finalStart.side;
  const endSide = resolvedEnd.side;

  if (connector.connectorStyle === 'curved') {
    const bezierSegments = buildCurvedSegments(
      start,
      end,
      startSide,
      endSide,
      finalStart.normal,
      resolvedEnd.normal,
      connector.waypoints,
    );

    const sampled: Point[] = [];
    const stepsPerSeg = 24;
    for (let s = 0; s < bezierSegments.length; s++) {
      const [p0, c1, c2, p3] = bezierSegments[s];
      const startStep = s === 0 ? 0 : 1;
      for (let i = startStep; i <= stepsPerSeg; i++) {
        sampled.push(evalCubicBezier(p0, c1, c2, p3, i / stepsPerSeg));
      }
    }

    const firstSeg = bezierSegments[0];
    const lastSeg = bezierSegments[bezierSegments.length - 1];
    // Tangent at t=0 points toward c1 (so start arrowhead points opposite: p0 - c1)
    const sDx = firstSeg[0].x - firstSeg[1].x;
    const sDy = firstSeg[0].y - firstSeg[1].y;
    const startAngle =
      Math.hypot(sDx, sDy) > 1e-4
        ? Math.atan2(sDy, sDx)
        : Math.atan2(start.y - end.y, start.x - end.x);

    const eDx = lastSeg[3].x - lastSeg[2].x;
    const eDy = lastSeg[3].y - lastSeg[2].y;
    const endAngle =
      Math.hypot(eDx, eDy) > 1e-4
        ? Math.atan2(eDy, eDx)
        : Math.atan2(end.y - start.y, end.x - start.x);

    return {
      style: 'curved',
      start,
      end,
      startSide,
      endSide,
      points: sampled,
      bezierSegments,
      startAngle,
      endAngle,
      labelPosition: polylineMidpoint(sampled),
      bounds: pointsToBounds(sampled),
    };
  }

  if (connector.connectorStyle === 'elbow') {
    const points = buildElbowPoints(
      start,
      end,
      startSide,
      endSide,
      finalStart.normal,
      resolvedEnd.normal,
      connector.waypoints,
    );
    const n = points.length;
    const startAngle =
      n >= 2
        ? Math.atan2(points[0].y - points[1].y, points[0].x - points[1].x)
        : Math.PI;
    const endAngle =
      n >= 2
        ? Math.atan2(points[n - 1].y - points[n - 2].y, points[n - 1].x - points[n - 2].x)
        : 0;

    return {
      style: 'elbow',
      start,
      end,
      startSide,
      endSide,
      points,
      startAngle,
      endAngle,
      labelPosition: polylineMidpoint(points),
      bounds: pointsToBounds(points),
    };
  }

  // 'straight'
  const rawPts = [start, ...(connector.waypoints ?? []), end];
  const points = dedupePolyline(rawPts);
  const n = points.length;
  const startAngle =
    n >= 2
      ? Math.atan2(points[0].y - points[1].y, points[0].x - points[1].x)
      : Math.PI;
  const endAngle =
    n >= 2
      ? Math.atan2(points[n - 1].y - points[n - 2].y, points[n - 1].x - points[n - 2].x)
      : 0;

  return {
    style: 'straight',
    start,
    end,
    startSide,
    endSide,
    points,
    startAngle,
    endAngle,
    labelPosition: polylineMidpoint(points),
    bounds: pointsToBounds(points),
  };
}

/**
 * Recomputes cached endpoint coordinates and bounding boxes for every
 * `ConnectorObject` bound to any object ID in `movedObjectIds`.
 * Returns a map of only the updated connectors.
 */
export function syncBoundConnectors(
  objects: Record<string, CanvasObject>,
  movedObjectIds: ReadonlySet<string>,
  now = new Date().toISOString(),
): Record<string, ConnectorObject> {
  const updated: Record<string, ConnectorObject> = {};
  for (const id of Object.keys(objects)) {
    const obj = objects[id];
    if (!obj || obj.type !== 'connector') continue;
    const boundSrc = obj.source.objectId && movedObjectIds.has(obj.source.objectId);
    const boundDst = obj.target.objectId && movedObjectIds.has(obj.target.objectId);
    if (!boundSrc && !boundDst) continue;

    const route = computeConnectorRoute(obj, objects);
    updated[id] = {
      ...obj,
      x: route.bounds.x,
      y: route.bounds.y,
      width: Math.max(1, route.bounds.width),
      height: Math.max(1, route.bounds.height),
      source: {
        ...obj.source,
        point: route.start,
      },
      target: {
        ...obj.target,
        point: route.end,
      },
      updatedAt: now,
    };
  }
  return updated;
}
