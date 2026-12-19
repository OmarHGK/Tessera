/**
 * Tessera Windows Ink Pressure Curve, Velocity & Spline Smoothing
 *
 * Pure mathematical pipeline preserving raw stylus pressure, tiltX, tiltY,
 * and timestamps while generating smooth interpolated centerline samples.
 */

import type { InkPoint, PressureCurve } from '../../types/document';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0.5;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function cubicBezier1D(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number,
): number {
  const mt = 1 - t;
  return (
    mt * mt * mt * p0 +
    3 * mt * mt * t * p1 +
    3 * mt * t * t * p2 +
    t * t * t * p3
  );
}

/**
 * Maps a raw normalized stylus pressure `[0..1]` through a user-configured
 * gamma or cubic Bezier `PressureCurve` into `[minPressure..maxPressure]`.
 */
export function evaluatePressureCurve(
  rawPressure: number,
  curve: PressureCurve,
): number {
  const x = clamp01(rawPressure);
  const minP = clamp01(curve.minPressure);
  const maxP = Math.max(minP, clamp01(curve.maxPressure));

  let curved: number;
  if (curve.mode === 'bezier' && curve.points && curve.points.length === 4) {
    const [p0, p1, p2, p3] = curve.points;
    // Solve Bx(t) = x via monotonic binary search (robust for all control points)
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 16; i++) {
      t = (lo + hi) * 0.5;
      const bx = cubicBezier1D(p0.x, p1.x, p2.x, p3.x, t);
      if (bx < x) {
        lo = t;
      } else {
        hi = t;
      }
    }
    curved = clamp01(cubicBezier1D(p0.y, p1.y, p2.y, p3.y, t));
  } else {
    const gamma = Number.isFinite(curve.gamma)
      ? Math.max(0.1, Math.min(5, curve.gamma))
      : 1;
    curved = Math.pow(x, gamma);
  }

  return clamp01(minP + curved * (maxP - minP));
}

/**
 * Computes pointer speed in world pixels per millisecond between two samples.
 */
export function computePointerVelocity(
  prev: InkPoint,
  curr: InkPoint,
): number {
  const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
  const dt = Math.max(1, curr.timestamp - prev.timestamp);
  return Math.min(20, dist / dt);
}

/**
 * Applies optional exponential streamline filtering followed by endpoint-pinned
 * Laplacian smoothing to reduce hand tremor without losing stroke endpoints.
 */
export function smoothInkPoints(
  points: readonly InkPoint[],
  smoothing: number,
  streamline = 0,
): InkPoint[] {
  const n = points.length;
  if (n <= 2) {
    return points.map((p) => ({ ...p }));
  }

  const s = clamp01(smoothing);
  const st = clamp01(streamline);

  // Pass 1: exponential streamline (pointer pull stabilization)
  let working: InkPoint[] = points.map((p) => ({ ...p }));
  if (st > 0.01) {
    const alpha = 1 - st * 0.72; // 0.28..1.0
    const streamed: InkPoint[] = [{ ...working[0] }];
    for (let i = 1; i < n - 1; i++) {
      const prev = streamed[i - 1];
      const curr = working[i];
      streamed.push({
        x: prev.x + (curr.x - prev.x) * alpha,
        y: prev.y + (curr.y - prev.y) * alpha,
        pressure: prev.pressure + (curr.pressure - prev.pressure) * Math.min(1, alpha + 0.15),
        tiltX: prev.tiltX + (curr.tiltX - prev.tiltX) * alpha,
        tiltY: prev.tiltY + (curr.tiltY - prev.tiltY) * alpha,
        timestamp: curr.timestamp,
      });
    }
    streamed.push({ ...working[n - 1] });
    working = streamed;
  }

  // Pass 2: endpoint-pinned Laplacian smoothing passes
  if (s <= 0.01) {
    return working;
  }
  const passes = s > 0.55 ? 2 : 1;
  const weight = s * 0.45;
  for (let pass = 0; pass < passes; pass++) {
    const next: InkPoint[] = [{ ...working[0] }];
    for (let i = 1; i < n - 1; i++) {
      const prev = working[i - 1];
      const curr = working[i];
      const after = working[i + 1];
      const avgX = (prev.x + after.x) * 0.5;
      const avgY = (prev.y + after.y) * 0.5;
      const avgP = (prev.pressure + after.pressure) * 0.5;
      const avgTx = (prev.tiltX + after.tiltX) * 0.5;
      const avgTy = (prev.tiltY + after.tiltY) * 0.5;
      next.push({
        x: curr.x + (avgX - curr.x) * weight,
        y: curr.y + (avgY - curr.y) * weight,
        pressure: curr.pressure + (avgP - curr.pressure) * (weight * 0.75),
        tiltX: curr.tiltX + (avgTx - curr.tiltX) * weight,
        tiltY: curr.tiltY + (avgTy - curr.tiltY) * weight,
        timestamp: curr.timestamp,
      });
    }
    next.push({ ...working[n - 1] });
    working = next;
  }

  return working;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Subdivides a polyline using Catmull-Rom spline interpolation so fast curves
 * stay silky smooth while interpolating pressure, tilt, and timestamp.
 */
export function interpolateSplinePoints(
  points: readonly InkPoint[],
  minSpacing = 1.75,
): InkPoint[] {
  const n = points.length;
  if (n <= 1) {
    return points.map((p) => ({ ...p }));
  }
  if (n === 2) {
    const a = points[0];
    const b = points[1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.min(24, Math.max(1, Math.ceil(dist / Math.max(0.5, minSpacing))));
    const out: InkPoint[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      out.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        pressure: a.pressure + (b.pressure - a.pressure) * t,
        tiltX: a.tiltX + (b.tiltX - a.tiltX) * t,
        tiltY: a.tiltY + (b.tiltY - a.tiltY) * t,
        timestamp: a.timestamp + (b.timestamp - a.timestamp) * t,
      });
    }
    return out;
  }

  const out: InkPoint[] = [{ ...points[0] }];
  const safeSpacing = Math.max(0.5, minSpacing);

  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];

    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (dist < 1e-4) continue;

    const steps = Math.min(20, Math.max(1, Math.ceil(dist / safeSpacing)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push({
        x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
        y: catmullRom(p0.y, p1.y, p2.y, p3.y, t),
        pressure: clamp01(p1.pressure + (p2.pressure - p1.pressure) * t),
        tiltX: p1.tiltX + (p2.tiltX - p1.tiltX) * t,
        tiltY: p1.tiltY + (p2.tiltY - p1.tiltY) * t,
        timestamp: p1.timestamp + (p2.timestamp - p1.timestamp) * t,
      });
    }
  }

  return out;
}
