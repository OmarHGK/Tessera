import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolInspector } from '../../src/components/inspector/ToolInspector';
import { SettingsModal } from '../../src/components/modals/SettingsModal';
import { CanvasToolbar } from '../../src/components/toolbar/CanvasToolbar';
import {
  CanvasViewport,
  createInkObjectFromPoints,
  hitTestEraserSegment,
  recognizeShapeFromInkObject,
  recognizeShapeFromPoints,
  SpatialIndex,
  type CanvasController,
  type CanvasEngineSettings,
  type ShapeRecognitionStyle,
} from '../../src/engine';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';
import type { Point } from '../../src/types/document';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import { DEFAULT_PEN_SETTINGS, DEFAULT_TOOL_STATE } from '../../src/types/tools';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const BASE_STYLE: ShapeRecognitionStyle = {
  color: '#2563EB',
  strokeWidth: 3,
  opacity: 0.9,
  zIndex: 0,
  layerId: 'layer-default',
};

function sampleSegment(a: Point, b: Point, steps = 16): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return pts;
}

function samplePolyline(verts: readonly Point[], stepsPerEdge = 14): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < verts.length - 1; i++) {
    const seg = sampleSegment(verts[i], verts[i + 1], stepsPerEdge);
    if (i > 0) seg.shift();
    pts.push(...seg);
  }
  return pts;
}

function sampleEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  opts?: {
    rotation?: number;
    count?: number;
    startAngle?: number;
    sweep?: number;
    wobble?: number;
  },
): Point[] {
  const rot = opts?.rotation ?? 0;
  const count = opts?.count ?? 64;
  const start = opts?.startAngle ?? 0;
  const sweep = opts?.sweep ?? Math.PI * 2;
  const wobble = opts?.wobble ?? 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const pts: Point[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const a = start + sweep * t;
    const rScale = 1 + wobble * Math.sin(a * 7 + 0.3) * 0.5;
    const lx = Math.cos(a) * rx * rScale;
    const ly = Math.sin(a) * ry * rScale;
    pts.push({
      x: cx + lx * cosR - ly * sinR,
      y: cy + lx * sinR + ly * cosR,
    });
  }
  return pts;
}

function sampleRoundedRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): Point[] {
  const pts: Point[] = [];
  const corners = [
    { cx: x + w - r, cy: y + r, start: -Math.PI / 2, end: 0 },
    { cx: x + w - r, cy: y + h - r, start: 0, end: Math.PI / 2 },
    { cx: x + r, cy: y + h - r, start: Math.PI / 2, end: Math.PI },
    { cx: x + r, cy: y + r, start: Math.PI, end: Math.PI * 1.5 },
  ];
  for (const c of corners) {
    for (let i = 0; i <= 10; i++) {
      const a = c.start + ((c.end - c.start) * i) / 10;
      pts.push({ x: c.cx + Math.cos(a) * r, y: c.cy + Math.sin(a) * r });
    }
    const next = corners[(corners.indexOf(c) + 1) % 4];
    const startNext = {
      x: next.cx + Math.cos(next.start) * r,
      y: next.cy + Math.sin(next.start) * r,
    };
    const endCurr = {
      x: c.cx + Math.cos(c.end) * r,
      y: c.cy + Math.sin(c.end) * r,
    };
    pts.push(...sampleSegment(endCurr, startNext, 10).slice(1, -1));
  }
  pts.push({ ...pts[0] });
  return pts;
}

function sampleRegularPolygon(
  cx: number,
  cy: number,
  r: number,
  sides: number,
  rotation = 0,
): Point[] {
  const verts: Point[] = [];
  for (let i = 0; i <= sides; i++) {
    const a = -Math.PI / 2 + (i / sides) * Math.PI * 2 + rotation;
    verts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return samplePolyline(verts, 14);
}

function makePointer(
  type: string,
  opts: {
    pointerId: number;
    pointerType?: string;
    clientX: number;
    clientY: number;
  },
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: opts.clientX,
    clientY: opts.clientY,
    button: 0,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
  });
  Object.defineProperties(ev, {
    pointerId: { value: opts.pointerId },
    pointerType: { value: opts.pointerType ?? 'pen' },
    pressure: { value: type === 'pointerup' ? 0 : 0.6 },
    tiltX: { value: 0 },
    tiltY: { value: 0 },
    twist: { value: 0 },
  });
  return ev;
}

function drawStroke(
  el: HTMLElement,
  pts: readonly Point[],
  pointerId = 1,
  skipUp = false,
): void {
  el.dispatchEvent(
    makePointer('pointerdown', {
      pointerId,
      clientX: pts[0].x,
      clientY: pts[0].y,
    }),
  );
  for (let i = 1; i < pts.length; i++) {
    el.dispatchEvent(
      makePointer('pointermove', {
        pointerId,
        clientX: pts[i].x,
        clientY: pts[i].y,
      }),
    );
  }
  if (!skipUp) {
    const last = pts[pts.length - 1];
    el.dispatchEvent(
      makePointer('pointerup', {
        pointerId,
        clientX: last.x,
        clientY: last.y,
      }),
    );
  }
}

describe('Pure Geometric Shape Recognizer', () => {
  it('detects horizontal, vertical, and diagonal lines with ±6° angle snapping', () => {
    // Slightly tilted horizontal line (~3°) snaps perfectly flat
    const h = sampleSegment({ x: 100, y: 100 }, { x: 260, y: 108 }, 20);
    const hRes = recognizeShapeFromPoints(h, BASE_STYLE);
    expect(hRes?.kind).toBe('line');
    expect(hRes?.object.type).toBe('line');
    if (hRes?.object.type === 'line') {
      expect(Math.abs(hRes.object.endPoint.y - hRes.object.startPoint.y)).toBeLessThan(0.5);
      expect(hRes.object.stroke).toBe('#2563EB');
      expect(hRes.object.strokeWidth).toBe(3);
      expect(hRes.object.opacity).toBe(0.9);
    }

    // Slightly tilted vertical line (~2°) snaps perfectly vertical
    const v = sampleSegment({ x: 120, y: 40 }, { x: 126, y: 210 }, 20);
    const vRes = recognizeShapeFromPoints(v, BASE_STYLE);
    expect(vRes?.kind).toBe('line');
    if (vRes?.object.type === 'line') {
      expect(Math.abs(vRes.object.endPoint.x - vRes.object.startPoint.x)).toBeLessThan(0.5);
    }

    // 45-degree diagonal line (~43°) snaps to 45°
    const d = sampleSegment({ x: 50, y: 50 }, { x: 180, y: 170 }, 20);
    const dRes = recognizeShapeFromPoints(d, BASE_STYLE);
    expect(dRes?.kind).toBe('line');
    if (dRes?.object.type === 'line') {
      const dx = Math.abs(dRes.object.endPoint.x - dRes.object.startPoint.x);
      const dy = Math.abs(dRes.object.endPoint.y - dRes.object.startPoint.y);
      expect(Math.abs(dx - dy)).toBeLessThan(0.5);
    }
  });

  it('detects single-barb and two-barb single-stroke arrows', () => {
    const singleBarb = samplePolyline(
      [
        { x: 50, y: 100 },
        { x: 220, y: 100 },
        { x: 190, y: 80 },
      ],
      16,
    );
    const res1 = recognizeShapeFromPoints(singleBarb, BASE_STYLE);
    expect(res1?.kind).toBe('arrow');
    expect(res1?.object.type).toBe('arrow');
    if (res1?.object.type === 'arrow') {
      expect(res1.object.endArrowhead).toBe('filled-arrow');
      expect(res1.object.startArrowhead).toBe('none');
    }

    // Two-barb arrow drawn in one stroke (shaft -> upper barb -> back to tip -> lower barb)
    const twoBarb = samplePolyline(
      [
        { x: 50, y: 150 },
        { x: 230, y: 150 },
        { x: 198, y: 128 },
        { x: 230, y: 150 },
        { x: 198, y: 172 },
      ],
      12,
    );
    const res2 = recognizeShapeFromPoints(twoBarb, {
      ...BASE_STYLE,
      endArrowhead: 'arrow',
    });
    expect(res2?.kind).toBe('arrow');
    if (res2?.object.type === 'arrow') {
      expect(res2.object.endArrowhead).toBe('arrow');
    }
  });

  it('detects circles including slight hand wobble, small gap, and overshoot', () => {
    const clean = sampleEllipse(200, 200, 70, 70, { wobble: 0.04 });
    const resClean = recognizeShapeFromPoints(clean, BASE_STYLE);
    expect(resClean?.kind).toBe('circle');
    expect(resClean?.object.type).toBe('shape');
    if (resClean?.object.type === 'shape') {
      expect(resClean.object.shapeKind).toBe('circle');
      expect(resClean.object.fill).toBe('transparent');
      expect(resClean.object.rotation).toBe(0);
    }

    // Small gap (~12% circumference)
    const gapped = sampleEllipse(200, 200, 70, 70, { sweep: Math.PI * 1.86 });
    expect(recognizeShapeFromPoints(gapped, BASE_STYLE)?.kind).toBe('circle');

    // Slight overshoot (~110% circumference)
    const overshoot = sampleEllipse(200, 200, 70, 70, { sweep: Math.PI * 2.14 });
    expect(recognizeShapeFromPoints(overshoot, BASE_STYLE)?.kind).toBe('circle');
  });

  it('detects horizontal, vertical, and tilted ellipses', () => {
    const horiz = sampleEllipse(200, 200, 110, 55);
    const hRes = recognizeShapeFromPoints(horiz, BASE_STYLE);
    expect(hRes?.kind).toBe('ellipse');
    if (hRes?.object.type === 'shape') {
      expect(hRes.object.shapeKind).toBe('ellipse');
      expect(hRes.object.width).toBeGreaterThan(hRes.object.height);
      expect(Math.abs(hRes.object.rotation)).toBeLessThan(0.05);
    }

    const vert = sampleEllipse(200, 200, 50, 110);
    const vRes = recognizeShapeFromPoints(vert, BASE_STYLE);
    expect(vRes?.kind).toBe('ellipse');
    if (vRes?.object.type === 'shape') {
      expect(vRes.object.height).toBeGreaterThan(vRes.object.width);
    }

    const tilted = sampleEllipse(200, 200, 110, 52, { rotation: Math.PI / 5 });
    const tRes = recognizeShapeFromPoints(tilted, BASE_STYLE);
    expect(tRes?.kind).toBe('ellipse');
    if (tRes?.object.type === 'shape') {
      expect(Math.abs(tRes.object.rotation)).toBeGreaterThan(0.2);
    }
  });

  it('detects rectangles started from a corner or edge midpoint', () => {
    const fromCorner = samplePolyline([
      { x: 100, y: 100 },
      { x: 260, y: 100 },
      { x: 260, y: 200 },
      { x: 100, y: 200 },
      { x: 100, y: 100 },
    ]);
    const r1 = recognizeShapeFromPoints(fromCorner, BASE_STYLE);
    expect(r1?.kind).toBe('rectangle');
    if (r1?.object.type === 'shape') {
      expect(r1.object.shapeKind).toBe('rectangle');
      expect(r1.object.rotation).toBe(0);
    }

    const fromMidEdge = samplePolyline([
      { x: 180, y: 100 },
      { x: 260, y: 100 },
      { x: 260, y: 200 },
      { x: 100, y: 200 },
      { x: 100, y: 100 },
      { x: 180, y: 100 },
    ]);
    const r2 = recognizeShapeFromPoints(fromMidEdge, BASE_STYLE);
    expect(r2?.kind).toBe('rectangle');
  });

  it('detects rounded rectangles with positive cornerRadius', () => {
    const rr = sampleRoundedRect(100, 100, 180, 120, 24);
    const res = recognizeShapeFromPoints(rr, BASE_STYLE);
    expect(res?.kind).toBe('rounded-rectangle');
    if (res?.object.type === 'shape') {
      expect(res.object.shapeKind).toBe('rounded-rectangle');
      expect(res.object.cornerRadius).toBeGreaterThan(0);
    }
  });

  it('detects diamonds with rotation 0', () => {
    const diamond = samplePolyline([
      { x: 200, y: 80 },
      { x: 290, y: 160 },
      { x: 200, y: 240 },
      { x: 110, y: 160 },
      { x: 200, y: 80 },
    ]);
    const res = recognizeShapeFromPoints(diamond, BASE_STYLE);
    expect(res?.kind).toBe('diamond');
    if (res?.object.type === 'shape') {
      expect(res.object.shapeKind).toBe('diamond');
      expect(Math.abs(res.object.rotation)).toBeLessThan(0.05);
    }
  });

  it('detects upright, inverted, and right-pointing triangles', () => {
    const upright = samplePolyline([
      { x: 200, y: 60 },
      { x: 280, y: 200 },
      { x: 120, y: 200 },
      { x: 200, y: 60 },
    ]);
    const rUp = recognizeShapeFromPoints(upright, BASE_STYLE);
    expect(rUp?.kind).toBe('triangle');
    if (rUp?.object.type === 'shape') {
      expect(Math.abs(rUp.object.rotation)).toBeLessThan(0.05);
    }

    const inverted = samplePolyline([
      { x: 120, y: 60 },
      { x: 280, y: 60 },
      { x: 200, y: 200 },
      { x: 120, y: 60 },
    ]);
    const rInv = recognizeShapeFromPoints(inverted, BASE_STYLE);
    expect(rInv?.kind).toBe('triangle');
    if (rInv?.object.type === 'shape') {
      expect(Math.abs(Math.abs(rInv.object.rotation) - Math.PI)).toBeLessThan(0.1);
    }

    const rightPt = samplePolyline([
      { x: 100, y: 60 },
      { x: 240, y: 130 },
      { x: 100, y: 200 },
      { x: 100, y: 60 },
    ]);
    const rRight = recognizeShapeFromPoints(rightPt, BASE_STYLE);
    expect(rRight?.kind).toBe('triangle');
    if (rRight?.object.type === 'shape') {
      expect(Math.abs(Math.abs(rRight.object.rotation) - Math.PI / 2)).toBeLessThan(0.1);
    }
  });

  it('detects regular pentagons and hexagons without misclassifying noisy circles', () => {
    const pent = sampleRegularPolygon(200, 200, 80, 5);
    const pRes = recognizeShapeFromPoints(pent, BASE_STYLE);
    expect(pRes?.kind).toBe('pentagon');
    if (pRes?.object.type === 'shape') {
      expect(pRes.object.shapeKind).toBe('polygon');
      expect(pRes.object.polygonSides).toBe(5);
    }

    const hex = sampleRegularPolygon(200, 200, 80, 6);
    const hRes = recognizeShapeFromPoints(hex, BASE_STYLE);
    expect(hRes?.kind).toBe('hexagon');
    if (hRes?.object.type === 'shape') {
      expect(hRes.object.shapeKind).toBe('polygon');
      expect(hRes.object.polygonSides).toBe(6);
    }

    // Noisy circle must stay circle, never hexagon or pentagon
    const noisyCircle = sampleEllipse(200, 200, 80, 80, { wobble: 0.08, count: 72 });
    const cRes = recognizeShapeFromPoints(noisyCircle, BASE_STYLE);
    expect(cRes?.kind).toBe('circle');
  });

  it('rejects small shapes, handwriting, open arcs, S-curves, figure-8s, scribbles, and 2-point taps', () => {
    // Small circle < 30px
    expect(recognizeShapeFromPoints(sampleEllipse(50, 50, 10, 10), BASE_STYLE)).toBeNull();
    // 2-point tap / straight synthetic stroke
    expect(
      recognizeShapeFromPoints(
        [
          { x: 0, y: 0 },
          { x: 200, y: 0 },
        ],
        BASE_STYLE,
      ),
    ).toBeNull();
    // Open C arc
    expect(
      recognizeShapeFromPoints(sampleEllipse(100, 100, 60, 60, { startAngle: 0.7, sweep: Math.PI * 1.2 }), BASE_STYLE),
    ).toBeNull();
    // S-curve
    const sCurve: Point[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      sCurve.push({ x: 100 + Math.sin(t * Math.PI * 2) * 55, y: 40 + t * 180 });
    }
    expect(recognizeShapeFromPoints(sCurve, BASE_STYLE)).toBeNull();
    // Figure-8
    const fig8: Point[] = [];
    for (let i = 0; i <= 80; i++) {
      const t = (i / 80) * Math.PI * 2;
      fig8.push({ x: 200 + Math.sin(t) * 60, y: 200 + Math.sin(t * 2) * 50 });
    }
    expect(recognizeShapeFromPoints(fig8, BASE_STYLE)).toBeNull();
    // Wavy scribble
    const scribble: Point[] = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      scribble.push({ x: 40 + t * 240, y: 120 + Math.sin(t * Math.PI * 6) * 35 });
    }
    expect(recognizeShapeFromPoints(scribble, BASE_STYLE)).toBeNull();
    // L-shape / checkmark
    const lShape = samplePolyline([
      { x: 50, y: 50 },
      { x: 50, y: 160 },
      { x: 160, y: 160 },
    ]);
    expect(recognizeShapeFromPoints(lShape, BASE_STYLE)).toBeNull();
  });

  it('clamps detected shapes to clampBounds for paper mode and recognizes InkObject', () => {
    const circlePts = sampleEllipse(10, 10, 60, 60);
    const bounds = { x: 0, y: 0, width: 200, height: 200 };
    const clamped = recognizeShapeFromPoints(circlePts, {
      ...BASE_STYLE,
      clampBounds: bounds,
    });
    expect(clamped?.kind).toBe('circle');
    expect(clamped!.object.x).toBeGreaterThanOrEqual(0);
    expect(clamped!.object.y).toBeGreaterThanOrEqual(0);
    expect(clamped!.object.x + clamped!.object.width).toBeLessThanOrEqual(200);
    expect(clamped!.object.y + clamped!.object.height).toBeLessThanOrEqual(200);

    const ink = createInkObjectFromPoints(
      samplePolyline([
        { x: 100, y: 100 },
        { x: 240, y: 100 },
        { x: 240, y: 190 },
        { x: 100, y: 190 },
        { x: 100, y: 100 },
      ]).map((p, idx) => ({ ...p, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: idx * 8 })),
      DEFAULT_PEN_SETTINGS.ballpoint,
      0,
    );
    const fromInk = recognizeShapeFromInkObject(ink);
    expect(fromInk?.kind).toBe('rectangle');
    expect(fromInk?.object.type).toBe('shape');
  });
});

describe('CanvasViewport & UI Shape Detection Integration', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      toJSON: () => ({}),
    });
    window.tessera = createBrowserTesseraAPI({ persist: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function renderViewport(
    doc: ReturnType<typeof createEmptyBoardDocument>,
    activeTool: 'ballpoint' | 'highlighter' | 'select',
    shapeDetectionMode: 'off' | 'hold' | 'auto',
    ref: React.RefObject<CanvasController | null>,
  ) {
    const settings: CanvasEngineSettings = {
      canvasDefaults: { ...DEFAULT_APP_SETTINGS.canvasDefaults, shapeDetectionMode },
      pressureSensitivity: DEFAULT_APP_SETTINGS.pressureSensitivity,
      zoomBehavior: DEFAULT_APP_SETTINGS.zoomBehavior,
    };
    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool },
          settings,
        }),
      );
    });
    return host.querySelector('[data-tessera-viewport="true"]') as HTMLDivElement;
  }

  it('auto mode converts circle and line on pointerup while skipping highlighter', () => {
    const doc = createEmptyBoardDocument({ title: 'Auto Mode Test' });
    const controllerRef = React.createRef<CanvasController>();
    const el = renderViewport(doc, 'ballpoint', 'auto', controllerRef);

    act(() => {
      drawStroke(el, sampleEllipse(300, 300, 70, 70), 1);
      drawStroke(el, sampleSegment({ x: 450, y: 200 }, { x: 650, y: 204 }, 16), 2);
    });

    const objs = Object.values(controllerRef.current!.getDocument().objects);
    expect(objs).toHaveLength(2);
    expect(objs.some((o) => o.type === 'shape' && o.shapeKind === 'circle')).toBe(true);
    expect(objs.some((o) => o.type === 'line')).toBe(true);

    // Switch to highlighter — must stay ink in auto mode
    renderViewport(controllerRef.current!.getDocument(), 'highlighter', 'auto', controllerRef);
    act(() => {
      drawStroke(el, sampleSegment({ x: 100, y: 400 }, { x: 300, y: 400 }, 16), 3);
    });
    const afterHL = Object.values(controllerRef.current!.getDocument().objects);
    expect(afterHL).toHaveLength(3);
    expect(afterHL[2].type).toBe('ink');
  });

  it('hold mode keeps fast strokes as ink, snaps after 450ms hold, and cancels if dragged away', () => {
    vi.useFakeTimers();
    const doc = createEmptyBoardDocument({ title: 'Hold Mode Test' });
    const controllerRef = React.createRef<CanvasController>();
    const el = renderViewport(doc, 'ballpoint', 'hold', controllerRef);

    // Fast stroke without pausing stays ink
    act(() => {
      drawStroke(el, sampleEllipse(250, 250, 60, 60), 1);
    });
    let objs = Object.values(controllerRef.current!.getDocument().objects);
    expect(objs).toHaveLength(1);
    expect(objs[0].type).toBe('ink');

    // Pause >= 450ms before pointerup snaps and commits circle
    const circlePts = sampleEllipse(500, 300, 65, 65);
    act(() => {
      drawStroke(el, circlePts, 2, true);
      vi.advanceTimersByTime(500);
      const last = circlePts[circlePts.length - 1];
      el.dispatchEvent(
        makePointer('pointerup', { pointerId: 2, clientX: last.x, clientY: last.y }),
      );
    });
    objs = Object.values(controllerRef.current!.getDocument().objects);
    expect(objs).toHaveLength(2);
    expect(objs[1].type).toBe('shape');
    if (objs[1].type === 'shape') {
      expect(objs[1].shapeKind).toBe('circle');
    }

    // Snap triggers, then drag > 14px away cancels back to ink
    const circlePts2 = sampleEllipse(800, 300, 65, 65);
    act(() => {
      drawStroke(el, circlePts2, 3, true);
      vi.advanceTimersByTime(500);
      const last = circlePts2[circlePts2.length - 1];
      el.dispatchEvent(
        makePointer('pointermove', { pointerId: 3, clientX: last.x + 40, clientY: last.y + 40 }),
      );
      el.dispatchEvent(
        makePointer('pointerup', { pointerId: 3, clientX: last.x + 40, clientY: last.y + 40 }),
      );
    });
    objs = Object.values(controllerRef.current!.getDocument().objects);
    expect(objs).toHaveLength(3);
    expect(objs[2].type).toBe('ink');
  });

  it('off mode keeps all strokes as ink even after holding', () => {
    vi.useFakeTimers();
    const doc = createEmptyBoardDocument({ title: 'Off Mode Test' });
    const controllerRef = React.createRef<CanvasController>();
    const el = renderViewport(doc, 'ballpoint', 'off', controllerRef);

    const circlePts = sampleEllipse(300, 300, 70, 70);
    act(() => {
      drawStroke(el, circlePts, 1, true);
      vi.advanceTimersByTime(800);
      const last = circlePts[circlePts.length - 1];
      el.dispatchEvent(
        makePointer('pointerup', { pointerId: 1, clientX: last.x, clientY: last.y }),
      );
    });

    const objs = Object.values(controllerRef.current!.getDocument().objects);
    expect(objs).toHaveLength(1);
    expect(objs[0].type).toBe('ink');
  });

  it('convertInkToShapes replaces selected ink atomically and restores ink on undo', () => {
    const doc = createEmptyBoardDocument({ title: 'Convert Test' });
    const ink = createInkObjectFromPoints(
      sampleEllipse(300, 300, 70, 70).map((p, idx) => ({
        ...p,
        pressure: 0.5,
        tiltX: 0,
        tiltY: 0,
        timestamp: idx * 8,
      })),
      DEFAULT_PEN_SETTINGS.ballpoint,
      0,
    );
    doc.objects[ink.id] = ink;
    doc.objectOrder.push(ink.id);

    const controllerRef = React.createRef<CanvasController>();
    renderViewport(doc, 'select', 'hold', controllerRef);
    const ctrl = controllerRef.current!;

    act(() => {
      ctrl.selectObjects([ink.id]);
      const converted = ctrl.convertInkToShapes();
      expect(converted).toHaveLength(1);
      expect(converted[0].type).toBe('shape');
    });

    let objs = Object.values(ctrl.getDocument().objects);
    expect(objs).toHaveLength(1);
    expect(objs[0].type).toBe('shape');

    act(() => {
      expect(ctrl.undo()).toBe(true);
    });
    objs = Object.values(ctrl.getDocument().objects);
    expect(objs).toHaveLength(1);
    expect(objs[0].id).toBe(ink.id);
    expect(objs[0].type).toBe('ink');
  });

  it('updates shapeDetectionMode from Ink Quick Bar, ToolInspector, and SettingsModal with zero emojis', async () => {
    const doc = createEmptyBoardDocument({ title: 'UI Controls Test' });
    await act(async () => {
      await useSettingsStore.getState().loadSettings();
      useWorkspaceStore.setState({
        activeDocument: doc,
        selectedObjectIds: [],
        toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'ballpoint' },
        activeModal: 'settings',
        settingsInitialSection: 'drawing',
      });
    });

    act(() => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(CanvasToolbar, {
            onImportImage: () => {},
            onImportPdf: () => {},
          }),
          React.createElement(ToolInspector),
          React.createElement(SettingsModal),
        ),
      );
    });

    expect(/\p{Extended_Pictographic}/u.test(host.textContent ?? '')).toBe(false);

    // 1. Toggle Auto from Ink Quick Bar
    const quickBarToggle = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Auto-detect shapes"]',
    );
    expect(quickBarToggle).toBeTruthy();
    expect(quickBarToggle!.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      quickBarToggle!.click();
    });
    expect(useSettingsStore.getState().settings.canvasDefaults.shapeDetectionMode).toBe('auto');
    expect(quickBarToggle!.getAttribute('aria-pressed')).toBe('true');

    // Toggle back to hold
    await act(async () => {
      quickBarToggle!.click();
    });
    expect(useSettingsStore.getState().settings.canvasDefaults.shapeDetectionMode).toBe('hold');

    // 2. Switch to Off in ToolInspector or SettingsModal
    const offButtons = Array.from(host.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Off',
    );
    expect(offButtons.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      offButtons[0].click();
    });
    expect(useSettingsStore.getState().settings.canvasDefaults.shapeDetectionMode).toBe('off');

    // 3. Switch to Auto in SettingsModal
    const drawAndHoldBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Draw & Hold',
    );
    expect(drawAndHoldBtn).toBeTruthy();
    await act(async () => {
      drawAndHoldBtn!.click();
    });
    expect(useSettingsStore.getState().settings.canvasDefaults.shapeDetectionMode).toBe('hold');
  });

  it('erases auto-detected and legacy hollow figures in stroke mode without erasing empty interiors or filled shapes', () => {
    const doc = createEmptyBoardDocument({ title: 'Eraser Regression Test' });
    const index = new SpatialIndex();

    const circle = recognizeShapeFromPoints(sampleEllipse(200, 200, 80, 80), BASE_STYLE)!.object;
    const rect = recognizeShapeFromPoints(
      samplePolyline([
        { x: 400, y: 120 },
        { x: 600, y: 120 },
        { x: 600, y: 260 },
        { x: 400, y: 260 },
        { x: 400, y: 120 },
      ]),
      BASE_STYLE,
    )!.object;
    const line = recognizeShapeFromPoints(
      sampleSegment({ x: 100, y: 400 }, { x: 260, y: 400 }, 16),
      BASE_STYLE,
    )!.object;
    const arrow = recognizeShapeFromPoints(
      samplePolyline([
        { x: 350, y: 400 },
        { x: 490, y: 400 },
        { x: 460, y: 380 },
      ]),
      BASE_STYLE,
    )!.object;

    // Legacy v0.1.6 hollow shape without metadata.drawnShape
    const legacyTri = recognizeShapeFromPoints(
      samplePolyline([
        { x: 750, y: 120 },
        { x: 840, y: 260 },
        { x: 660, y: 260 },
        { x: 750, y: 120 },
      ]),
      BASE_STYLE,
    )!.object;
    delete legacyTri.metadata;

    // Filled non-drawn shape must stay protected in eraseInkOnly mode
    const filledBox = {
      id: 'filled-box',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      x: 50,
      y: 500,
      width: 120,
      height: 80,
      rotation: 0,
      zIndex: 5,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      fill: '#FFFFFF',
      stroke: '#334155',
      strokeWidth: 2,
      strokeStyle: 'solid' as const,
      cornerRadius: 0,
    };

    for (const obj of [circle, rect, line, arrow, legacyTri, filledBox]) {
      doc.objects[obj.id] = obj;
      doc.objectOrder.push(obj.id);
    }
    index.rebuild(doc);

    // Empty interior of hollow circle & rect must NOT erase
    expect(hitTestEraserSegment(doc, index, { x: 195, y: 200 }, { x: 205, y: 200 }, 12, true)).toEqual([]);
    expect(hitTestEraserSegment(doc, index, { x: 490, y: 190 }, { x: 510, y: 190 }, 12, true)).toEqual([]);

    // Outline hits MUST erase all drawn figures (including legacy v0.1.6 without metadata) in eraseInkOnly mode
    expect(hitTestEraserSegment(doc, index, { x: 270, y: 200 }, { x: 290, y: 200 }, 12, true)).toContain(circle.id);
    expect(hitTestEraserSegment(doc, index, { x: 500, y: 115 }, { x: 500, y: 130 }, 12, true)).toContain(rect.id);
    expect(hitTestEraserSegment(doc, index, { x: 180, y: 390 }, { x: 180, y: 410 }, 12, true)).toContain(line.id);
    expect(hitTestEraserSegment(doc, index, { x: 420, y: 390 }, { x: 420, y: 410 }, 12, true)).toContain(arrow.id);
    expect(hitTestEraserSegment(doc, index, { x: 750, y: 252 }, { x: 750, y: 268 }, 12, true)).toContain(legacyTri.id);

    // Filled non-drawn box is protected in eraseInkOnly mode, erasable in object mode
    expect(hitTestEraserSegment(doc, index, { x: 100, y: 530 }, { x: 120, y: 550 }, 12, true)).not.toContain('filled-box');
    expect(hitTestEraserSegment(doc, index, { x: 100, y: 530 }, { x: 120, y: 550 }, 12, false)).toContain('filled-box');
  });

  it('preserves selection and exact z-order when converting multiple non-adjacent ink strokes', () => {
    const doc = createEmptyBoardDocument({ title: 'Multi Convert Z-Order' });
    const makeNote = (id: string, x: number) => ({
      id,
      type: 'text' as const,
      x,
      y: 50,
      width: 80,
      height: 40,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      content: id,
      fontFamily: 'Inter',
      fontSize: 14,
      fontWeight: 400,
      align: 'left' as const,
      color: '#1C2430',
      backgroundColor: null,
      padding: 4,
      autoHeight: true,
    });
    const makeCircleInk = (cx: number) =>
      createInkObjectFromPoints(
        sampleEllipse(cx, 300, 60, 60).map((p, idx) => ({
          ...p,
          pressure: 0.5,
          tiltX: 0,
          tiltY: 0,
          timestamp: idx * 8,
        })),
        DEFAULT_PEN_SETTINGS.ballpoint,
        0,
      );

    const a = makeNote('A', 0);
    const ink1 = makeCircleInk(200);
    const b = makeNote('B', 400);
    const ink2 = makeCircleInk(600);
    const c = makeNote('C', 800);
    for (const [idx, obj] of [a, ink1, b, ink2, c].entries()) {
      obj.zIndex = idx;
      doc.objects[obj.id] = obj;
      doc.objectOrder.push(obj.id);
    }

    const controllerRef = React.createRef<CanvasController>();
    renderViewport(doc, 'select', 'hold', controllerRef);
    const ctrl = controllerRef.current!;

    let convertedIds: string[] = [];
    act(() => {
      ctrl.selectObjects([ink1.id, ink2.id]);
      const converted = ctrl.convertInkToShapes();
      expect(converted).toHaveLength(2);
      convertedIds = converted.map((o) => o.id);
    });

    const nextDoc = ctrl.getDocument();
    expect(nextDoc.objectOrder).toEqual(['A', convertedIds[0], 'B', convertedIds[1], 'C']);
    expect(ctrl.getSelectedIds()).toEqual(convertedIds);
  });

  it('handles thin wide rectangles, short-shaft two-barb arrows, asymmetric upright triangles, zoom scaling, and pointercancel after hold-snap', () => {
    // 1. Wide thin rectangle (400 x 40)
    const wideRect = samplePolyline([
      { x: 100, y: 100 },
      { x: 500, y: 100 },
      { x: 500, y: 140 },
      { x: 100, y: 140 },
      { x: 100, y: 100 },
    ]);
    expect(recognizeShapeFromPoints(wideRect, BASE_STYLE)?.kind).toBe('rectangle');

    // 2. Short-shaft two-barb arrow (shaft=90, barbs=30 each)
    const shortArrow = samplePolyline(
      [
        { x: 100, y: 200 },
        { x: 190, y: 200 },
        { x: 164, y: 185 },
        { x: 190, y: 200 },
        { x: 164, y: 215 },
      ],
      10,
    );
    expect(recognizeShapeFromPoints(shortArrow, BASE_STYLE)?.kind).toBe('arrow');

    // 3. Slightly asymmetric upright triangle snaps cleanly to rotation 0
    const asymTri = samplePolyline([
      { x: 180, y: 60 },
      { x: 280, y: 200 },
      { x: 120, y: 200 },
      { x: 180, y: 60 },
    ]);
    const triRes = recognizeShapeFromPoints(asymTri, BASE_STYLE);
    expect(triRes?.kind).toBe('triangle');
    if (triRes?.object.type === 'shape') {
      expect(Math.abs(triRes.object.rotation)).toBeLessThan(0.01);
    }

    // 4. Zoom-scaled detection (radius 10 world px at zoom=4 = 40 screen px -> recognized;
    //    radius 25 world px at zoom=0.25 = 6.25 screen px -> rejected)
    expect(
      recognizeShapeFromPoints(sampleEllipse(100, 100, 10, 10), { ...BASE_STYLE, zoom: 4 })?.kind,
    ).toBe('circle');
    expect(
      recognizeShapeFromPoints(sampleEllipse(100, 100, 25, 25), { ...BASE_STYLE, zoom: 0.25 }),
    ).toBeNull();

    // 5. Windows Ink pointercancel after hold-snap still commits the snapped shape
    vi.useFakeTimers();
    const doc = createEmptyBoardDocument({ title: 'Cancel After Snap Test' });
    const controllerRef = React.createRef<CanvasController>();
    const el = renderViewport(doc, 'ballpoint', 'hold', controllerRef);
    const circlePts = sampleEllipse(500, 300, 65, 65);
    act(() => {
      drawStroke(el, circlePts, 7, true);
      vi.advanceTimersByTime(500);
      const last = circlePts[circlePts.length - 1];
      el.dispatchEvent(
        makePointer('pointercancel', { pointerId: 7, clientX: last.x, clientY: last.y }),
      );
    });
    const objs = Object.values(controllerRef.current!.getDocument().objects);
    expect(objs).toHaveLength(1);
    expect(objs[0].type).toBe('shape');
    if (objs[0].type === 'shape') {
      expect(objs[0].shapeKind).toBe('circle');
    }
  });
});
