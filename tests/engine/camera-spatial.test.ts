import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PEN_SETTINGS,
  type BoardDocument,
  type Camera,
  type InkObject,
  type ShapeObject,
} from '../../src/types';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';
import {
  SpatialIndex,
  clampZoom,
  computeDocumentBounds,
  computeSelectionBounds,
  createInkObjectFromPoints,
  fitBounds,
  getObjectWorldAABB,
  getViewportWorldBounds,
  panCameraByScreenDelta,
  resetView,
  screenToWorld,
  worldToScreen,
  zoomAtScreenPoint,
} from '../../src/engine';

describe('Camera & World Coordinate Math', () => {
  const viewport = { width: 1280, height: 720 };

  it('round-trips screen <-> world accurately across offsets and zoom levels', () => {
    const cameras: Camera[] = [
      { x: 0, y: 0, zoom: 1 },
      { x: 425.5, y: -312.25, zoom: 2.5 },
      { x: -1200, y: 880, zoom: 0.25 },
    ];
    const points = [
      { x: 0, y: 0 },
      { x: 640, y: 360 },
      { x: 1120.75, y: 95.5 },
    ];

    for (const cam of cameras) {
      for (const screenPt of points) {
        const worldPt = screenToWorld(screenPt, cam, viewport);
        const backToScreen = worldToScreen(worldPt, cam, viewport);
        expect(backToScreen.x).toBeCloseTo(screenPt.x, 6);
        expect(backToScreen.y).toBeCloseTo(screenPt.y, 6);
      }
    }
  });

  it('keeps camera world center anchored when viewport resizes', () => {
    const cam: Camera = { x: 150, y: -90, zoom: 1.5 };
    const smallVp = { width: 800, height: 600 };
    const wideVp = { width: 1600, height: 900 };

    const centerSmall = screenToWorld(
      { x: smallVp.width / 2, y: smallVp.height / 2 },
      cam,
      smallVp,
    );
    const centerWide = screenToWorld(
      { x: wideVp.width / 2, y: wideVp.height / 2 },
      cam,
      wideVp,
    );
    expect(centerSmall).toEqual({ x: 150, y: -90 });
    expect(centerWide).toEqual({ x: 150, y: -90 });
  });

  it('zoomAtScreenPoint keeps the world point under cursor stationary', () => {
    const cam: Camera = { x: 200, y: -120, zoom: 1.0 };
    const cursor = { x: 910, y: 215 };
    const worldBefore = screenToWorld(cursor, cam, viewport);

    const zoomedIn = zoomAtScreenPoint(cam, cursor, 3.2, viewport);
    const worldAfterIn = screenToWorld(cursor, zoomedIn, viewport);
    expect(worldAfterIn.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfterIn.y).toBeCloseTo(worldBefore.y, 6);

    const zoomedOut = zoomAtScreenPoint(zoomedIn, cursor, 0.35, viewport);
    const worldAfterOut = screenToWorld(cursor, zoomedOut, viewport);
    expect(worldAfterOut.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfterOut.y).toBeCloseTo(worldBefore.y, 6);
  });

  it('clamps zoom limits, pans cleanly, fits bounds, and resets view', () => {
    expect(clampZoom(0.001, { minZoom: 0.05, maxZoom: 16 })).toBe(0.05);
    expect(clampZoom(100, { minZoom: 0.05, maxZoom: 16 })).toBe(16);

    const panned = panCameraByScreenDelta({ x: 100, y: 50, zoom: 2 }, 40, -20);
    expect(panned.x).toBeCloseTo(80, 6);
    expect(panned.y).toBeCloseTo(60, 6);

    const fitted = fitBounds({ x: 100, y: 200, width: 600, height: 300 }, viewport, 60);
    expect(fitted.x).toBeCloseTo(400, 6);
    expect(fitted.y).toBeCloseTo(350, 6);
    const vpBounds = getViewportWorldBounds(fitted, viewport);
    expect(vpBounds.x).toBeLessThanOrEqual(100);
    expect(vpBounds.y).toBeLessThanOrEqual(200);
    expect(vpBounds.x + vpBounds.width).toBeGreaterThanOrEqual(700);
    expect(vpBounds.y + vpBounds.height).toBeGreaterThanOrEqual(500);

    expect(resetView()).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe('RBush SpatialIndex & Viewport Culling (10,000+ Strokes Benchmark)', () => {
  it('computes expanded AABB for rotated shapes and updates index on upsert/remove', () => {
    const doc = createEmptyBoardDocument({ title: 'Rotation Test' });
    const rect: ShapeObject = {
      id: 'rect-1',
      type: 'shape',
      x: 100,
      y: 100,
      width: 200,
      height: 50,
      rotation: Math.PI / 2,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      shapeKind: 'rectangle',
      fill: '#ffffff',
      stroke: '#000000',
      strokeWidth: 2,
      strokeStyle: 'solid',
      cornerRadius: 0,
    };
    const aabb = getObjectWorldAABB(rect);
    // 200x50 rotated 90 deg around (200, 125) becomes ~50x200 -> y spans [25, 225]
    expect(aabb.width).toBeGreaterThan(48);
    expect(aabb.height).toBeGreaterThan(198);

    doc.objects[rect.id] = rect;
    doc.objectOrder.push(rect.id);

    const index = new SpatialIndex();
    index.rebuild(doc);
    expect(index.size()).toBe(1);
    expect(index.queryPoint({ x: 200, y: 40 })).toContain('rect-1');

    // Move far away and upsert
    const moved: ShapeObject = { ...rect, x: 5000, y: 5000 };
    index.upsert(moved);
    expect(index.queryPoint({ x: 200, y: 40 })).not.toContain('rect-1');
    expect(index.queryPoint({ x: 5100, y: 5025 })).toContain('rect-1');

    index.remove('rect-1');
    expect(index.size()).toBe(0);
  });

  it('indexes and culls 10,000 ink strokes rapidly in O(log n)', () => {
    const doc: BoardDocument = createEmptyBoardDocument({ title: '10k Stress Board' });
    const pen = DEFAULT_PEN_SETTINGS.ballpoint;
    const total = 10_000;

    for (let i = 0; i < total; i++) {
      const col = i % 100;
      const row = Math.floor(i / 100);
      const bx = col * 100;
      const by = row * 100;
      const stroke: InkObject = createInkObjectFromPoints(
        [
          { x: bx, y: by, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 0 },
          { x: bx + 40, y: by + 20, pressure: 0.7, tiltX: 0, tiltY: 0, timestamp: 16 },
        ],
        pen,
        i,
      );
      doc.objects[stroke.id] = stroke;
      doc.objectOrder.push(stroke.id);
    }

    const index = new SpatialIndex();
    const buildStart = performance.now();
    index.rebuild(doc);
    const buildMs = performance.now() - buildStart;

    expect(index.size()).toBe(total);
    expect(buildMs).toBeLessThan(1500);

    // Query a 1000x800 viewport window centered around (500, 400) -> ~10x8 = ~80-130 strokes
    const queryStart = performance.now();
    const visible = index.queryViewport(
      { x: 500, y: 400, zoom: 1 },
      { width: 1000, height: 800 },
      0,
    );
    const queryMs = performance.now() - queryStart;

    expect(visible.length).toBeGreaterThan(50);
    expect(visible.length).toBeLessThan(250);
    expect(queryMs).toBeLessThan(50);

    const docBounds = computeDocumentBounds(doc);
    expect(docBounds).not.toBeNull();
    expect(docBounds!.width).toBeGreaterThan(9900);

    const selBounds = computeSelectionBounds(doc, [doc.objectOrder[0]]);
    expect(selBounds).not.toBeNull();
    expect(selBounds!.width).toBeLessThan(60);
  });
});
