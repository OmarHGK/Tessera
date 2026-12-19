/**
 * Tessera Spatial Index (RBush R-Tree)
 *
 * Indexes every CanvasObject's world-space AABB for O(log n) viewport culling,
 * pointer hit-testing, marquee selection, lasso candidate filtering, and
 * stroke-eraser queries across 10,000+ strokes.
 */

import RBush from 'rbush';
import type {
  BoardDocument,
  Bounds,
  Camera,
  CanvasObject,
  Point,
} from '../types/document';
import { getViewportWorldBounds } from './camera';
import { expandBounds, getObjectWorldAABB } from './geometry';
import type { ViewportSize } from './types';

export interface SpatialItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  id: string;
}

function boundsToSpatialItem(id: string, bounds: Bounds): SpatialItem {
  return {
    minX: bounds.x,
    minY: bounds.y,
    maxX: bounds.x + bounds.width,
    maxY: bounds.y + bounds.height,
    id,
  };
}

export class SpatialIndex {
  private readonly tree = new RBush<SpatialItem>(16);
  private readonly itemsById = new Map<string, SpatialItem>();

  /** Bulk-rebuilds the entire R-tree in O(n log n) via STR packing. */
  rebuild(doc: BoardDocument): void {
    this.tree.clear();
    this.itemsById.clear();

    const items: SpatialItem[] = [];
    for (const id of Object.keys(doc.objects)) {
      const obj = doc.objects[id];
      if (!obj) continue;
      const aabb = getObjectWorldAABB(obj, doc.objects);
      const item = boundsToSpatialItem(id, aabb);
      this.itemsById.set(id, item);
      items.push(item);
    }

    if (items.length > 0) {
      this.tree.load(items);
    }
  }

  /** Inserts or updates a single object's bounding box in O(log n). */
  upsert(obj: CanvasObject, allObjects?: Record<string, CanvasObject>): void {
    const existing = this.itemsById.get(obj.id);
    if (existing) {
      this.tree.remove(existing, (a, b) => a.id === b.id);
    }
    const aabb = getObjectWorldAABB(obj, allObjects);
    const item = boundsToSpatialItem(obj.id, aabb);
    this.itemsById.set(obj.id, item);
    this.tree.insert(item);
  }

  /** Removes an object by ID in O(log n). */
  remove(id: string): void {
    const existing = this.itemsById.get(id);
    if (!existing) return;
    this.tree.remove(existing, (a, b) => a.id === b.id);
    this.itemsById.delete(id);
  }

  /** Returns all object IDs whose world AABB intersects `bounds`. */
  queryBounds(bounds: Bounds): string[] {
    const results = this.tree.search({
      minX: bounds.x,
      minY: bounds.y,
      maxX: bounds.x + bounds.width,
      maxY: bounds.y + bounds.height,
    });
    return results.map((item) => item.id);
  }

  /** Returns all object IDs whose world AABB is within `tolerance` of `point`. */
  queryPoint(point: Point, tolerance = 0): string[] {
    const tol = Math.max(0, tolerance);
    const results = this.tree.search({
      minX: point.x - tol,
      minY: point.y - tol,
      maxX: point.x + tol,
      maxY: point.y + tol,
    });
    return results.map((item) => item.id);
  }

  /** Returns all object IDs intersecting the visible viewport (with optional screen-px margin). */
  queryViewport(
    camera: Camera,
    viewport: ViewportSize,
    marginPx = 48,
  ): string[] {
    const safeZoom = camera.zoom > 0 ? camera.zoom : 1;
    const worldBounds = expandBounds(
      getViewportWorldBounds(camera, viewport),
      marginPx / safeZoom,
    );
    return this.queryBounds(worldBounds);
  }

  /** Returns the indexed world AABB for a specific object ID, if present. */
  getBounds(id: string): Bounds | null {
    const item = this.itemsById.get(id);
    if (!item) return null;
    return {
      x: item.minX,
      y: item.minY,
      width: item.maxX - item.minX,
      height: item.maxY - item.minY,
    };
  }

  size(): number {
    return this.itemsById.size;
  }

  clear(): void {
    this.tree.clear();
    this.itemsById.clear();
  }
}
