/**
 * Tessera Layer 3 Interactive Overlay Renderer
 *
 * Renders low-latency transient visuals on the desynchronized overlay canvas:
 * - Active live pen stroke
 * - Draft shape / line / arrow / connector / node / container preview
 * - Selection bounding boxes, 8 crisp resize handles & rotation stem
 * - Connector endpoint & waypoint handles + hovered object anchor ports
 * - Smart alignment snap guides
 * - Marquee rectangle, lasso polygon, and eraser trail + radius ring
 */

import type {
  BoardDocument,
  Bounds,
  Camera,
  CanvasObject,
  ConnectorObject,
  InkPoint,
  Point,
} from '../types/document';
import type { LaserSettings, PenToolSettings } from '../types/tools';
import { worldToScreen } from './camera';
import { computeConnectorRoute, getObjectAnchorPorts } from './connectors';
import {
  getObjectWorldAABB,
  getRotatedRectCorners,
  type SnapGuide,
} from './geometry';
import {
  getSelectionHandlePositions,
  type ResizeHandleDirection,
} from './hitTest';
import { renderObjectToCanvas } from './renderers/objectRenderer';
import { isDarkColor, renderLiveStrokeToCanvas } from './strokes/strokeRenderer';
import type {
  AnchorPortPosition,
  AssetImageResolver,
  ViewportSize,
} from './types';

export interface OverlayRenderState {
  doc: BoardDocument;
  camera: Camera;
  viewport: ViewportSize;
  selectedIds: readonly string[];
  selectionBounds: Bounds | null;
  singleSelectionRotation: number;
  hoverObjectId: string | null;
  liveStrokePoints: readonly InkPoint[];
  liveStrokePen: PenToolSettings | null;
  detectedShapePreview?: { object: CanvasObject; label: string } | null;
  draftObject: CanvasObject | null;
  marqueeBounds: Bounds | null;
  lassoPoints: readonly Point[];
  eraserTrail: readonly { x: number; y: number; timestamp: number }[];
  eraserCursorWorld: Point | null;
  eraserRadiusWorld: number;
  laserTrail?: readonly { x: number; y: number; timestamp: number; strokeId: number }[];
  laserCursorWorld?: Point | null;
  laserSettings?: LaserSettings;
  snapGuides: readonly SnapGuide[];
  portHighlightObjectId: string | null;
  snappedPort: { objectId: string; port: AnchorPortPosition } | null;
  resolveImage?: AssetImageResolver;
}

const ACCENT_STROKE = '#2563EB';
const ACCENT_FILL = 'rgba(37, 99, 235, 0.08)';
const GUIDE_STROKE = '#E11D48';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
    }
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
    }
  }
  return `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
}

function drawSelectionBox(
  ctx: CanvasRenderingContext2D,
  bounds: Bounds,
  rotation: number,
  camera: Camera,
  viewport: ViewportSize,
  locked: boolean,
): void {
  const cornersWorld = getRotatedRectCorners(bounds, rotation);
  const cornersScreen = cornersWorld.map((p) => worldToScreen(p, camera, viewport));

  ctx.save();
  ctx.strokeStyle = locked ? '#94A3B8' : ACCENT_STROKE;
  ctx.lineWidth = 1.5;
  if (locked) {
    ctx.setLineDash([5, 4]);
  }
  ctx.beginPath();
  ctx.moveTo(cornersScreen[0].x, cornersScreen[0].y);
  ctx.lineTo(cornersScreen[1].x, cornersScreen[1].y);
  ctx.lineTo(cornersScreen[2].x, cornersScreen[2].y);
  ctx.lineTo(cornersScreen[3].x, cornersScreen[3].y);
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);

  if (!locked) {
    const { corners, rotateHandle } = getSelectionHandlePositions(
      bounds,
      rotation,
      camera.zoom,
    );

    // Rotation stem & handle
    const topMidScreen = worldToScreen(corners.n, camera, viewport);
    const rotScreen = worldToScreen(rotateHandle, camera, viewport);
    ctx.strokeStyle = ACCENT_STROKE;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(topMidScreen.x, topMidScreen.y);
    ctx.lineTo(rotScreen.x, rotScreen.y);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(rotScreen.x, rotScreen.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 8 resize handles
    const dirs: ResizeHandleDirection[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    const half = 3.5;
    for (const dir of dirs) {
      const pt = worldToScreen(corners[dir], camera, viewport);
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = ACCENT_STROKE;
      ctx.lineWidth = 1.5;
      ctx.fillRect(pt.x - half, pt.y - half, half * 2, half * 2);
      ctx.strokeRect(pt.x - half, pt.y - half, half * 2, half * 2);
    }
  }

  ctx.restore();
}

function drawConnectorSelectionHandles(
  ctx: CanvasRenderingContext2D,
  connector: ConnectorObject,
  doc: BoardDocument,
  camera: Camera,
  viewport: ViewportSize,
): void {
  const route = computeConnectorRoute(connector, doc.objects);
  const startS = worldToScreen(route.start, camera, viewport);
  const endS = worldToScreen(route.end, camera, viewport);

  ctx.save();
  // Endpoint handles (filled accent if bound to an object, hollow white if free)
  const drawEndpoint = (pt: Point, bound: boolean): void => {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = bound ? ACCENT_STROKE : '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = bound ? '#FFFFFF' : ACCENT_STROKE;
    ctx.lineWidth = 2;
    ctx.stroke();
    if (bound) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 7.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  };

  drawEndpoint(startS, Boolean(connector.source.objectId));
  drawEndpoint(endS, Boolean(connector.target.objectId));

  // Waypoint handles
  if (connector.waypoints) {
    for (const wp of connector.waypoints) {
      const wpS = worldToScreen(wp, camera, viewport);
      ctx.beginPath();
      ctx.arc(wpS.x, wpS.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = ACCENT_STROKE;
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawAnchorPorts(
  ctx: CanvasRenderingContext2D,
  obj: CanvasObject,
  camera: Camera,
  viewport: ViewportSize,
  snappedPortId: string | null,
): void {
  const ports = getObjectAnchorPorts(obj);
  if (ports.length === 0) return;

  ctx.save();
  for (const port of ports) {
    const s = worldToScreen(port.point, camera, viewport);
    const isSnapped = snappedPortId === port.id;
    ctx.beginPath();
    ctx.arc(s.x, s.y, isSnapped ? 6.5 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = isSnapped ? ACCENT_STROKE : '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = ACCENT_STROKE;
    ctx.lineWidth = isSnapped ? 2 : 1.5;
    ctx.stroke();

    if (isSnapped) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, 10, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.32)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function renderInteractiveOverlay(
  ctx: CanvasRenderingContext2D,
  state: OverlayRenderState,
): void {
  const { doc, camera, viewport } = state;
  if (viewport.width <= 0 || viewport.height <= 0) return;

  ctx.clearRect(0, 0, viewport.width, viewport.height);

  // 1. Live in-progress pen stroke (dimmed subtly when snapped shape preview is active)
  if (state.liveStrokePoints.length > 0 && state.liveStrokePen) {
    if (state.detectedShapePreview) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      renderLiveStrokeToCanvas(
        ctx,
        state.liveStrokePoints,
        state.liveStrokePen,
        camera,
        viewport,
        doc.background.backgroundColor,
      );
      ctx.restore();
    } else {
      renderLiveStrokeToCanvas(
        ctx,
        state.liveStrokePoints,
        state.liveStrokePen,
        camera,
        viewport,
        doc.background.backgroundColor,
      );
    }
  }

  // 1b. Snapped shape detection preview & label badge
  if (state.detectedShapePreview) {
    const { object: previewObj, label } = state.detectedShapePreview;
    ctx.save();
    ctx.translate(viewport.width * 0.5, viewport.height * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    renderObjectToCanvas(ctx, previewObj, {
      objects: doc.objects,
      backgroundColor: doc.background.backgroundColor,
      resolveImage: state.resolveImage,
      quality: 'high',
    });
    ctx.restore();

    // Screen-space pill badge slightly above the detected object's top-center
    const aabb = getObjectWorldAABB(previewObj, doc.objects);
    const anchorS = worldToScreen(
      { x: aabb.x + aabb.width * 0.5, y: aabb.y },
      camera,
      viewport,
    );
    const darkSurface = isDarkColor(doc.background.backgroundColor);
    ctx.save();
    ctx.font = '500 11px Inter, sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 16;
    const pillH = 22;
    const pillX = Math.max(8, Math.min(viewport.width - pillW - 8, anchorS.x - pillW * 0.5));
    const pillY = Math.max(8, Math.min(viewport.height - pillH - 8, anchorS.y - pillH - 10));

    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(pillX, pillY, pillW, pillH, 11);
    } else {
      const r = 11;
      ctx.moveTo(pillX + r, pillY);
      ctx.lineTo(pillX + pillW - r, pillY);
      ctx.arcTo(pillX + pillW, pillY, pillX + pillW, pillY + r, r);
      ctx.lineTo(pillX + pillW, pillY + pillH - r);
      ctx.arcTo(pillX + pillW, pillY + pillH, pillX + pillW - r, pillY + pillH, r);
      ctx.lineTo(pillX + r, pillY + pillH);
      ctx.arcTo(pillX, pillY + pillH, pillX, pillY + pillH - r, r);
      ctx.lineTo(pillX, pillY + r);
      ctx.arcTo(pillX, pillY, pillX + r, pillY, r);
      ctx.closePath();
    }
    ctx.fillStyle = darkSurface ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.strokeStyle = darkSurface ? 'rgba(96, 165, 250, 0.65)' : 'rgba(37, 99, 235, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = darkSurface ? '#93C5FD' : '#2563EB';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
    ctx.restore();
  }

  // 2. Draft creation object preview
  if (state.draftObject) {
    ctx.save();
    ctx.translate(viewport.width * 0.5, viewport.height * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    renderObjectToCanvas(ctx, state.draftObject, {
      objects: doc.objects,
      backgroundColor: doc.background.backgroundColor,
      resolveImage: state.resolveImage,
      quality: 'high',
    });
    ctx.restore();
  }

  // 3. Hover subtle outline (when not selected)
  if (
    state.hoverObjectId &&
    !state.selectedIds.includes(state.hoverObjectId) &&
    doc.objects[state.hoverObjectId]
  ) {
    const hoverObj = doc.objects[state.hoverObjectId];
    if (hoverObj.visible && hoverObj.type !== 'connector') {
      const box =
        hoverObj.type === 'group'
          ? getObjectWorldAABB(hoverObj, doc.objects)
          : { x: hoverObj.x, y: hoverObj.y, width: hoverObj.width, height: hoverObj.height };
      const rot = hoverObj.type === 'group' ? 0 : hoverObj.rotation;
      const corners = getRotatedRectCorners(box, rot).map((p) =>
        worldToScreen(p, camera, viewport),
      );
      ctx.save();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.42)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      ctx.lineTo(corners[1].x, corners[1].y);
      ctx.lineTo(corners[2].x, corners[2].y);
      ctx.lineTo(corners[3].x, corners[3].y);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  // 4. Selection bounding box & handles
  if (state.selectedIds.length === 1) {
    const single = doc.objects[state.selectedIds[0]];
    if (single) {
      if (single.type === 'connector') {
        drawConnectorSelectionHandles(ctx, single, doc, camera, viewport);
      } else if (state.selectionBounds) {
        drawSelectionBox(
          ctx,
          state.selectionBounds,
          state.singleSelectionRotation,
          camera,
          viewport,
          single.locked,
        );
      }
    }
  } else if (state.selectedIds.length > 1 && state.selectionBounds) {
    // Draw subtle individual frames for multi-selected objects
    ctx.save();
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.35)';
    ctx.lineWidth = 1;
    for (const id of state.selectedIds) {
      const obj = doc.objects[id];
      if (!obj || obj.type === 'connector') continue;
      const aabb = getObjectWorldAABB(obj, doc.objects);
      const tl = worldToScreen({ x: aabb.x, y: aabb.y }, camera, viewport);
      const br = worldToScreen(
        { x: aabb.x + aabb.width, y: aabb.y + aabb.height },
        camera,
        viewport,
      );
      ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    }
    ctx.restore();

    const allLocked = state.selectedIds.every((id) => doc.objects[id]?.locked);
    drawSelectionBox(ctx, state.selectionBounds, 0, camera, viewport, allLocked);
  }

  // 5. Connector anchor port highlights
  if (state.portHighlightObjectId && doc.objects[state.portHighlightObjectId]) {
    const snappedId =
      state.snappedPort?.objectId === state.portHighlightObjectId
        ? state.snappedPort.port.id
        : null;
    drawAnchorPorts(
      ctx,
      doc.objects[state.portHighlightObjectId],
      camera,
      viewport,
      snappedId,
    );
  } else if (state.snappedPort && doc.objects[state.snappedPort.objectId]) {
    drawAnchorPorts(
      ctx,
      doc.objects[state.snappedPort.objectId],
      camera,
      viewport,
      state.snappedPort.port.id,
    );
  }

  // 6. Smart alignment snap guides
  if (state.snapGuides.length > 0) {
    ctx.save();
    ctx.strokeStyle = GUIDE_STROKE;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (const guide of state.snapGuides) {
      if (guide.orientation === 'vertical') {
        const p1 = worldToScreen({ x: guide.position, y: guide.start }, camera, viewport);
        const p2 = worldToScreen({ x: guide.position, y: guide.end }, camera, viewport);
        ctx.moveTo(Math.round(p1.x) + 0.5, p1.y);
        ctx.lineTo(Math.round(p2.x) + 0.5, p2.y);
      } else {
        const p1 = worldToScreen({ x: guide.start, y: guide.position }, camera, viewport);
        const p2 = worldToScreen({ x: guide.end, y: guide.position }, camera, viewport);
        ctx.moveTo(p1.x, Math.round(p1.y) + 0.5);
        ctx.lineTo(p2.x, Math.round(p2.y) + 0.5);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // 7. Marquee selection box
  if (state.marqueeBounds) {
    const tl = worldToScreen(
      { x: state.marqueeBounds.x, y: state.marqueeBounds.y },
      camera,
      viewport,
    );
    const br = worldToScreen(
      {
        x: state.marqueeBounds.x + state.marqueeBounds.width,
        y: state.marqueeBounds.y + state.marqueeBounds.height,
      },
      camera,
      viewport,
    );
    ctx.save();
    ctx.fillStyle = ACCENT_FILL;
    ctx.strokeStyle = ACCENT_STROKE;
    ctx.lineWidth = 1.25;
    ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.restore();
  }

  // 8. Lasso freeform polygon
  if (state.lassoPoints.length >= 2) {
    ctx.save();
    ctx.beginPath();
    const first = worldToScreen(state.lassoPoints[0], camera, viewport);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < state.lassoPoints.length; i++) {
      const pt = worldToScreen(state.lassoPoints[i], camera, viewport);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.closePath();
    ctx.fillStyle = ACCENT_FILL;
    ctx.fill();
    ctx.strokeStyle = ACCENT_STROKE;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
  }

  // 9. Eraser trail & cursor ring
  if (state.eraserTrail.length >= 2) {
    const now = performance.now();
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < state.eraserTrail.length; i++) {
      const a = state.eraserTrail[i - 1];
      const b = state.eraserTrail[i];
      const age = Math.max(0, now - b.timestamp);
      const alpha = Math.max(0, 1 - age / 280) * 0.45;
      if (alpha <= 0.01) continue;
      const sa = worldToScreen(a, camera, viewport);
      const sb = worldToScreen(b, camera, viewport);
      ctx.strokeStyle = `rgba(225, 29, 72, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(3, state.eraserRadiusWorld * camera.zoom * 1.15);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (state.eraserCursorWorld) {
    const c = worldToScreen(state.eraserCursorWorld, camera, viewport);
    const r = Math.max(5, state.eraserRadiusWorld * camera.zoom);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(225, 29, 72, 0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.72)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  }

  // 10. Fading Laser Pointer trail & cursor dot
  if (state.laserTrail && state.laserTrail.length >= 2 && state.laserSettings) {
    const { color, size, fadeDurationMs } = state.laserSettings;
    const fadeMs = Math.max(200, fadeDurationMs);
    const now = performance.now();
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < state.laserTrail.length; i++) {
      const a = state.laserTrail[i - 1];
      const b = state.laserTrail[i];
      if (a.strokeId !== b.strokeId) continue;
      const age = Math.max(0, now - b.timestamp);
      const t = Math.max(0, 1 - age / fadeMs);
      if (t <= 0.01) continue;
      const sa = worldToScreen(a, camera, viewport);
      const sb = worldToScreen(b, camera, viewport);
      // Soft outer glow
      ctx.strokeStyle = hexToRgba(color, t * 0.35);
      ctx.lineWidth = Math.max(2, size * 2.4 * t);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
      ctx.stroke();
      // Bright core
      ctx.strokeStyle = `rgba(255, 255, 255, ${(t * 0.95).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.2, size * 0.85 * t);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (state.laserCursorWorld && state.laserSettings) {
    const { color, size } = state.laserSettings;
    const c = worldToScreen(state.laserCursorWorld, camera, viewport);
    const outerR = Math.max(6, size * 1.65);
    const innerR = Math.max(2.5, size * 0.55);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c.x, c.y, outerR, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(color, 0.28);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c.x, c.y, innerR + 1.5, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(color, 0.9);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c.x, c.y, Math.max(1.5, innerR * 0.72), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.fill();
    ctx.restore();
  }
}
