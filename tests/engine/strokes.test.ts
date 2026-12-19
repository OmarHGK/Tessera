import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PEN_SETTINGS,
  INK_TOOLS,
  type InkPoint,
  type InkToolPreset,
  type PressureCurve,
} from '../../src/types';
import {
  buildStrokeOutlineDetailed,
  buildStrokeOutlinePolygon,
  createInkObjectFromPoints,
  evaluatePressureCurve,
  interpolateSplinePoints,
  isDarkColor,
  smoothInkPoints,
} from '../../src/engine';

function makeSampleStrokePoints(
  dx: number,
  dy: number,
  opts?: { pressure?: number; tiltX?: number; tiltY?: number; stepMs?: number },
): InkPoint[] {
  const pressure = opts?.pressure ?? 0.65;
  const tiltX = opts?.tiltX ?? 0;
  const tiltY = opts?.tiltY ?? 0;
  const stepMs = opts?.stepMs ?? 12;
  const pts: InkPoint[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push({
      x: 100 + dx * t,
      y: 200 + dy * t,
      pressure,
      tiltX,
      tiltY,
      timestamp: i * stepMs,
    });
  }
  return pts;
}

describe('Windows Ink Pressure Curve & Spline Pipeline', () => {
  it('evaluates gamma pressure curves accurately and respects min/max bounds', () => {
    const linear: PressureCurve = {
      mode: 'gamma',
      gamma: 1.0,
      minPressure: 0.1,
      maxPressure: 0.9,
    };
    expect(evaluatePressureCurve(0, linear)).toBeCloseTo(0.1, 5);
    expect(evaluatePressureCurve(0.5, linear)).toBeCloseTo(0.5, 5);
    expect(evaluatePressureCurve(1, linear)).toBeCloseTo(0.9, 5);

    const soft: PressureCurve = {
      mode: 'gamma',
      gamma: 0.5,
      minPressure: 0,
      maxPressure: 1,
    };
    const firm: PressureCurve = {
      mode: 'gamma',
      gamma: 2.0,
      minPressure: 0,
      maxPressure: 1,
    };
    expect(evaluatePressureCurve(0.25, soft)).toBeCloseTo(0.5, 4);
    expect(evaluatePressureCurve(0.25, firm)).toBeCloseTo(0.0625, 4);
  });

  it('evaluates cubic Bezier pressure curves accurately', () => {
    const bezier: PressureCurve = {
      mode: 'bezier',
      gamma: 1,
      minPressure: 0,
      maxPressure: 1,
      points: [
        { x: 0, y: 0 },
        { x: 0.2, y: 0.8 },
        { x: 0.8, y: 0.95 },
        { x: 1, y: 1 },
      ],
    };
    const mid = evaluatePressureCurve(0.5, bezier);
    expect(mid).toBeGreaterThan(0.7);
    expect(evaluatePressureCurve(0, bezier)).toBeCloseTo(0, 3);
    expect(evaluatePressureCurve(1, bezier)).toBeCloseTo(1, 3);
  });

  it('smooths and spline-interpolates points while preserving endpoints and raw stylus data', () => {
    const raw: InkPoint[] = [
      { x: 0, y: 0, pressure: 0.2, tiltX: 10, tiltY: -5, timestamp: 0 },
      { x: 20, y: 30, pressure: 0.8, tiltX: 20, tiltY: -10, timestamp: 16 },
      { x: 60, y: 10, pressure: 0.5, tiltX: 15, tiltY: 5, timestamp: 32 },
    ];
    const smoothed = smoothInkPoints(raw, 0.5, 0.3);
    expect(smoothed[0].x).toBe(0);
    expect(smoothed[0].y).toBe(0);
    expect(smoothed[smoothed.length - 1].x).toBe(60);
    expect(smoothed[smoothed.length - 1].y).toBe(10);

    const subdivided = interpolateSplinePoints(smoothed, 4);
    expect(subdivided.length).toBeGreaterThan(raw.length * 3);

    // Raw stylus arrays remain preserved verbatim inside InkObject
    const ink = createInkObjectFromPoints(raw, DEFAULT_PEN_SETTINGS.fountain, 0);
    expect(ink.points).toHaveLength(3);
    expect(ink.points[1].pressure).toBe(0.8);
    expect(ink.points[1].tiltX).toBe(20);
    expect(ink.points[1].tiltY).toBe(-10);
    expect(ink.points[2].timestamp).toBe(32);
  });
});

describe('7-Pen Stroke Outline Builders', () => {
  it('generates valid closed outline polygons for all 7 pen models and single-point dots', () => {
    const pts = makeSampleStrokePoints(120, 45);
    const dot: InkPoint[] = [
      { x: 50, y: 60, pressure: 0.7, tiltX: 0, tiltY: 0, timestamp: 0 },
    ];

    for (const tool of INK_TOOLS as readonly InkToolPreset[]) {
      const pen = DEFAULT_PEN_SETTINGS[tool];
      const stroke = createInkObjectFromPoints(pts, pen, 0);
      const localPoly = buildStrokeOutlinePolygon(stroke, { worldSpace: false });
      const worldPoly = buildStrokeOutlinePolygon(stroke, { worldSpace: true });

      expect(localPoly.length).toBeGreaterThanOrEqual(8);
      expect(worldPoly.length).toBe(localPoly.length);
      // World-space polygon is offset by stroke.x, stroke.y
      expect(worldPoly[0].x).toBeCloseTo(localPoly[0].x + stroke.x, 4);
      expect(worldPoly[0].y).toBeCloseTo(localPoly[0].y + stroke.y, 4);

      // Single-point tap produces a closed dot polygon
      const dotStroke = createInkObjectFromPoints(dot, pen, 0);
      const dotPoly = buildStrokeOutlinePolygon(dotStroke);
      expect(dotPoly.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('models fountain pen calligraphic nib anisotropy (thin along nibAngle, thick perpendicular)', () => {
    const fountainPen = {
      ...DEFAULT_PEN_SETTINGS.fountain,
      nibAngle: Math.PI / 4, // 45 deg
      size: 10,
      minWidthRatio: 0.5,
      tiltEnabled: false,
    };

    // Moving along 45 deg (parallel to nib) -> thin hairline
    const along = createInkObjectFromPoints(makeSampleStrokePoints(100, 100), fountainPen, 0);
    // Moving along -45 deg (perpendicular to nib) -> broad stroke
    const across = createInkObjectFromPoints(makeSampleStrokePoints(100, -100), fountainPen, 0);

    const alongDetail = buildStrokeOutlineDetailed(along);
    const acrossDetail = buildStrokeOutlineDetailed(across);

    const midAlong = alongDetail.samples[Math.floor(alongDetail.samples.length / 2)].width;
    const midAcross = acrossDetail.samples[Math.floor(acrossDetail.samples.length / 2)].width;

    expect(midAcross).toBeGreaterThan(midAlong * 2.5);
  });

  it('models pencil tilt-responsive graphite widening when stylus is tilted', () => {
    const pencilPen = {
      ...DEFAULT_PEN_SETTINGS.pencil,
      size: 4,
      tiltEnabled: true,
    };
    const upright = createInkObjectFromPoints(
      makeSampleStrokePoints(100, 0, { tiltX: 0, tiltY: 0 }),
      pencilPen,
      0,
    );
    const tilted = createInkObjectFromPoints(
      makeSampleStrokePoints(100, 0, { tiltX: 55, tiltY: 10 }),
      pencilPen,
      0,
    );

    const uprightMid =
      buildStrokeOutlineDetailed(upright).samples[Math.floor(buildStrokeOutlineDetailed(upright).samples.length / 2)].width;
    const tiltedMid =
      buildStrokeOutlineDetailed(tilted).samples[Math.floor(buildStrokeOutlineDetailed(tilted).samples.length / 2)].width;

    expect(tiltedMid).toBeGreaterThan(uprightMid * 1.6);
  });

  it('models expressive brush dynamic range across pressure and velocity', () => {
    const brushPen = { ...DEFAULT_PEN_SETTINGS.brush, size: 14 };
    const heavySlow = createInkObjectFromPoints(
      makeSampleStrokePoints(80, 0, { pressure: 0.95, stepMs: 40 }),
      brushPen,
      0,
    );
    const lightFast = createInkObjectFromPoints(
      makeSampleStrokePoints(240, 0, { pressure: 0.15, stepMs: 4 }),
      brushPen,
      0,
    );

    const heavyW =
      buildStrokeOutlineDetailed(heavySlow).samples[Math.floor(buildStrokeOutlineDetailed(heavySlow).samples.length / 2)].width;
    const lightW =
      buildStrokeOutlineDetailed(lightFast).samples[Math.floor(buildStrokeOutlineDetailed(lightFast).samples.length / 2)].width;

    expect(heavyW).toBeGreaterThan(lightW * 2.5);
  });

  it('correctly classifies dark vs light board surfaces for highlighter blending', () => {
    expect(isDarkColor('#162130')).toBe(true); // Dark Blueprint
    expect(isDarkColor('#111214')).toBe(true);
    expect(isDarkColor('#FAF9F7')).toBe(false); // Minimal Whiteboard
    expect(isDarkColor('#FFFDF8')).toBe(false);
  });
});
