/**
 * Tessera Canvas Camera & World Coordinate Math
 *
 * Convention (from src/types/document.ts):
 * - World space: right-handed 2D logical pixels (+X right, +Y down) at zoom 1.0.
 * - Camera `{ x, y, zoom }`: `(x, y)` is the world coordinate anchored at the
 *   exact center of the viewport, so resizing panels never causes visual jumps.
 */

import type { Bounds, Camera, Point } from '../types/document';
import type { CameraLimits, ViewportSize } from './types';

export const DEFAULT_MIN_ZOOM = 0.05;
export const DEFAULT_MAX_ZOOM = 16.0;

export const DEFAULT_CAMERA_LIMITS: CameraLimits = {
  minZoom: DEFAULT_MIN_ZOOM,
  maxZoom: DEFAULT_MAX_ZOOM,
};

export function clampZoom(
  zoom: number,
  limits?: Partial<CameraLimits>,
): number {
  const minZoom = limits?.minZoom ?? DEFAULT_MIN_ZOOM;
  const maxZoom = limits?.maxZoom ?? DEFAULT_MAX_ZOOM;
  if (!Number.isFinite(zoom) || zoom <= 0) {
    return Math.max(minZoom, Math.min(maxZoom, 1));
  }
  return Math.max(minZoom, Math.min(maxZoom, zoom));
}

export function screenToWorld(
  screenPoint: Point,
  camera: Camera,
  viewport: ViewportSize,
): Point {
  const safeZoom = camera.zoom > 0 ? camera.zoom : 1;
  return {
    x: (screenPoint.x - viewport.width / 2) / safeZoom + camera.x,
    y: (screenPoint.y - viewport.height / 2) / safeZoom + camera.y,
  };
}

export function worldToScreen(
  worldPoint: Point,
  camera: Camera,
  viewport: ViewportSize,
): Point {
  return {
    x: (worldPoint.x - camera.x) * camera.zoom + viewport.width / 2,
    y: (worldPoint.y - camera.y) * camera.zoom + viewport.height / 2,
  };
}

export function getViewportWorldBounds(
  camera: Camera,
  viewport: ViewportSize,
): Bounds {
  const safeZoom = camera.zoom > 0 ? camera.zoom : 1;
  const halfW = viewport.width / (2 * safeZoom);
  const halfH = viewport.height / (2 * safeZoom);
  return {
    x: camera.x - halfW,
    y: camera.y - halfH,
    width: halfW * 2,
    height: halfH * 2,
  };
}

/**
 * Zooms the camera to `nextZoom` while keeping the world point currently under
 * `screenPoint` stationary at the same screen coordinate.
 */
export function zoomAtScreenPoint(
  camera: Camera,
  screenPoint: Point,
  nextZoom: number,
  viewport: ViewportSize,
  limits?: Partial<CameraLimits>,
): Camera {
  const clampedZoom = clampZoom(nextZoom, limits);
  const anchorWorld = screenToWorld(screenPoint, camera, viewport);
  return {
    x: anchorWorld.x - (screenPoint.x - viewport.width / 2) / clampedZoom,
    y: anchorWorld.y - (screenPoint.y - viewport.height / 2) / clampedZoom,
    zoom: clampedZoom,
  };
}

/**
 * Pans the camera so rendered canvas content shifts by `(dxScreen, dyScreen)`
 * screen pixels (e.g. pointer drag delta).
 */
export function panCameraByScreenDelta(
  camera: Camera,
  dxScreen: number,
  dyScreen: number,
): Camera {
  const safeZoom = camera.zoom > 0 ? camera.zoom : 1;
  return {
    x: camera.x - dxScreen / safeZoom,
    y: camera.y - dyScreen / safeZoom,
    zoom: camera.zoom,
  };
}

/**
 * Computes a center-anchored camera framing `bounds` inside `viewport` with
 * optional screen-pixel padding on all sides.
 */
export function fitBoundsToViewport(
  bounds: Bounds,
  viewport: ViewportSize,
  paddingPx = 64,
  limits?: Partial<CameraLimits>,
): Camera {
  const availW = Math.max(1, viewport.width - paddingPx * 2);
  const availH = Math.max(1, viewport.height - paddingPx * 2);
  const bw = Math.max(1, bounds.width);
  const bh = Math.max(1, bounds.height);
  const zoom = clampZoom(Math.min(availW / bw, availH / bh), limits);
  return {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
    zoom,
  };
}

/** Alias for `fitBoundsToViewport`. */
export const fitBounds = fitBoundsToViewport;

export function resetCamera(): Camera {
  return { x: 0, y: 0, zoom: 1 };
}

/** Alias for `resetCamera`. */
export const resetView = resetCamera;

export function isCameraEqual(
  a: Camera,
  b: Camera,
  epsilon = 1e-4,
): boolean {
  return (
    Math.abs(a.x - b.x) <= epsilon &&
    Math.abs(a.y - b.y) <= epsilon &&
    Math.abs(a.zoom - b.zoom) <= epsilon
  );
}
