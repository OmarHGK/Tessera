import { useCallback, useRef, useState } from 'react';
import type { Point, PressureCurve } from '../../types/document';
import { SegmentedControl, SliderField } from './UiPrimitives';

interface PressureCurveEditorProps {
  curve: PressureCurve;
  liveInputPressure?: number | null;
  onChange: (curve: PressureCurve) => void;
  compact?: boolean;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function evaluateCubicBezierY(
  t: number,
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
): Point {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

export function evaluateLocalPressureCurve(
  input: number,
  curve: PressureCurve,
): number {
  const x = clamp01(input);
  let y = x;
  if (curve.mode === 'bezier' && curve.points && curve.points.length === 4) {
    const [p0, p1, p2, p3] = curve.points;
    // Binary search t for matching x
    let lo = 0;
    let hi = 1;
    let bestY = x;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      const pt = evaluateCubicBezierY(mid, p0, p1, p2, p3);
      bestY = pt.y;
      if (pt.x < x) lo = mid;
      else hi = mid;
    }
    y = clamp01(bestY);
  } else {
    y = Math.pow(x, Math.max(0.25, Math.min(3.5, curve.gamma)));
  }
  const minP = clamp01(curve.minPressure);
  const maxP = Math.max(minP, clamp01(curve.maxPressure));
  return minP + y * (maxP - minP);
}

const SVG_W = 224;
const SVG_H = 128;
const PAD = 14;
const PLOT_W = SVG_W - PAD * 2;
const PLOT_H = SVG_H - PAD * 2;

function toSvgX(nx: number): number {
  return PAD + clamp01(nx) * PLOT_W;
}

function toSvgY(ny: number): number {
  return PAD + (1 - clamp01(ny)) * PLOT_H;
}

export function PressureCurveEditor({
  curve,
  liveInputPressure = null,
  onChange,
  compact = false,
}: PressureCurveEditorProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<'gamma' | 'p1' | 'p2' | null>(
    null,
  );

  const bezierPoints: [Point, Point, Point, Point] = curve.points ?? [
    { x: 0, y: 0 },
    { x: 0.3, y: 0.25 },
    { x: 0.7, y: 0.8 },
    { x: 1, y: 1 },
  ];

  const getNormalizedCoords = useCallback(
    (clientX: number, clientY: number): Point => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0.5, y: 0.5 };
      const sx = ((clientX - rect.left) / rect.width) * SVG_W;
      const sy = ((clientY - rect.top) / rect.height) * SVG_H;
      return {
        x: clamp01((sx - PAD) / PLOT_W),
        y: clamp01(1 - (sy - PAD) / PLOT_H),
      };
    },
    [],
  );

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingHandle) return;
    const pt = getNormalizedCoords(e.clientX, e.clientY);

    if (draggingHandle === 'gamma') {
      // At x = 0.5, y = 0.5^gamma => gamma = log(y) / log(0.5)
      const clampedY = Math.max(0.08, Math.min(0.92, pt.y));
      const gamma = Math.max(
        0.35,
        Math.min(2.8, Math.log(clampedY) / Math.log(0.5)),
      );
      onChange({
        ...curve,
        mode: 'gamma',
        gamma: Number(gamma.toFixed(2)),
      });
    } else if (draggingHandle === 'p1') {
      const next: [Point, Point, Point, Point] = [
        bezierPoints[0],
        { x: Number(pt.x.toFixed(2)), y: Number(pt.y.toFixed(2)) },
        bezierPoints[2],
        bezierPoints[3],
      ];
      onChange({ ...curve, mode: 'bezier', points: next });
    } else if (draggingHandle === 'p2') {
      const next: [Point, Point, Point, Point] = [
        bezierPoints[0],
        bezierPoints[1],
        { x: Number(pt.x.toFixed(2)), y: Number(pt.y.toFixed(2)) },
        bezierPoints[3],
      ];
      onChange({ ...curve, mode: 'bezier', points: next });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingHandle) {
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if pointer capture was not active
      }
      setDraggingHandle(null);
    }
  };

  // Sample path for clean rendering
  const pathPoints: string[] = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const x = i / steps;
    const y = evaluateLocalPressureCurve(x, curve);
    pathPoints.push(
      `${i === 0 ? 'M' : 'L'} ${toSvgX(x).toFixed(1)} ${toSvgY(y).toFixed(1)}`,
    );
  }
  const curvePath = pathPoints.join(' ');
  const fillPath = `${curvePath} L ${toSvgX(1)} ${toSvgY(0)} L ${toSvgX(0)} ${toSvgY(0)} Z`;

  const gammaMidY = evaluateLocalPressureCurve(0.5, curve);
  const liveOutput =
    liveInputPressure !== null
      ? evaluateLocalPressureCurve(liveInputPressure, curve)
      : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
          Pressure Curve
        </span>
        <div className="w-[126px]">
          <SegmentedControl
            size="xs"
            value={curve.mode}
            options={[
              { value: 'gamma', label: 'Gamma' },
              { value: 'bezier', label: 'Bezier' },
            ]}
            onChange={(mode) => {
              if (mode === 'bezier') {
                onChange({ ...curve, mode: 'bezier', points: bezierPoints });
              } else {
                onChange({ ...curve, mode: 'gamma' });
              }
            }}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-input)]">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="block w-full select-none touch-none"
          style={{ height: compact ? 112 : 128 }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          role="img"
          aria-label="Interactive pressure response curve"
        >
          {/* Subtle grid */}
          {[0.25, 0.5, 0.75].map((t) => (
            <g key={t} stroke="var(--border-subtle)" strokeWidth={1}>
              <line
                x1={toSvgX(t)}
                y1={PAD}
                x2={toSvgX(t)}
                y2={SVG_H - PAD}
              />
              <line
                x1={PAD}
                y1={toSvgY(t)}
                x2={SVG_W - PAD}
                y2={toSvgY(t)}
              />
            </g>
          ))}

          {/* Plot frame */}
          <rect
            x={PAD}
            y={PAD}
            width={PLOT_W}
            height={PLOT_H}
            fill="none"
            stroke="var(--border-default)"
            strokeWidth={1}
            rx={3}
          />

          {/* Linear diagonal reference */}
          <line
            x1={toSvgX(0)}
            y1={toSvgY(0)}
            x2={toSvgX(1)}
            y2={toSvgY(1)}
            stroke="var(--border-strong)"
            strokeDasharray="3 3"
            strokeWidth={1}
          />

          {/* Min / max pressure bands */}
          <path d={fillPath} fill="var(--accent-soft)" />
          <path
            d={curvePath}
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth={2}
            strokeLinecap="round"
          />

          {/* Draggable handles */}
          {curve.mode === 'gamma' ? (
            <circle
              cx={toSvgX(0.5)}
              cy={toSvgY(gammaMidY)}
              r={6}
              fill="var(--surface-panel)"
              stroke="var(--accent-primary)"
              strokeWidth={2}
              className="cursor-ns-resize"
              onPointerDown={(e) => {
                try {
                  e.currentTarget.closest('svg')?.setPointerCapture?.(e.pointerId);
                } catch {
                  // Ignore synthetic pointer IDs
                }
                setDraggingHandle('gamma');
              }}
            />
          ) : (
            <g>
              <line
                x1={toSvgX(0)}
                y1={toSvgY(0)}
                x2={toSvgX(bezierPoints[1].x)}
                y2={toSvgY(bezierPoints[1].y)}
                stroke="var(--accent-border)"
                strokeWidth={1.25}
              />
              <line
                x1={toSvgX(1)}
                y1={toSvgY(1)}
                x2={toSvgX(bezierPoints[2].x)}
                y2={toSvgY(bezierPoints[2].y)}
                stroke="var(--accent-border)"
                strokeWidth={1.25}
              />
              <circle
                cx={toSvgX(bezierPoints[1].x)}
                cy={toSvgY(bezierPoints[1].y)}
                r={5.5}
                fill="var(--surface-panel)"
                stroke="var(--accent-primary)"
                strokeWidth={2}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  try {
                    e.currentTarget.closest('svg')?.setPointerCapture?.(e.pointerId);
                  } catch {
                    // Ignore synthetic pointer IDs
                  }
                  setDraggingHandle('p1');
                }}
              />
              <circle
                cx={toSvgX(bezierPoints[2].x)}
                cy={toSvgY(bezierPoints[2].y)}
                r={5.5}
                fill="var(--surface-panel)"
                stroke="var(--accent-primary)"
                strokeWidth={2}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  try {
                    e.currentTarget.closest('svg')?.setPointerCapture?.(e.pointerId);
                  } catch {
                    // Ignore synthetic pointer IDs
                  }
                  setDraggingHandle('p2');
                }}
              />
            </g>
          )}

          {/* Live stylus test indicator */}
          {liveInputPressure !== null && liveOutput !== null && (
            <g>
              <line
                x1={toSvgX(liveInputPressure)}
                y1={toSvgY(0)}
                x2={toSvgX(liveInputPressure)}
                y2={toSvgY(liveOutput)}
                stroke="var(--status-success)"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <circle
                cx={toSvgX(liveInputPressure)}
                cy={toSvgY(liveOutput)}
                r={4}
                fill="var(--status-success)"
              />
            </g>
          )}
        </svg>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 py-1 text-[10px] text-[var(--text-tertiary)]">
          <span>Input Pressure</span>
          <span className="font-mono-tech">
            {curve.mode === 'gamma'
              ? `γ ${curve.gamma.toFixed(2)}`
              : `P1(${bezierPoints[1].x.toFixed(2)},${bezierPoints[1].y.toFixed(2)})`}
          </span>
          <span>Output Width</span>
        </div>
      </div>

      {curve.mode === 'gamma' && (
        <SliderField
          label="Gamma Response"
          value={curve.gamma}
          min={0.35}
          max={2.8}
          step={0.05}
          onChange={(gamma) => onChange({ ...curve, gamma })}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <SliderField
          label="Min"
          value={Math.round(curve.minPressure * 100)}
          min={0}
          max={80}
          step={2}
          unit="%"
          onChange={(pct) =>
            onChange({
              ...curve,
              minPressure: Math.min(pct / 100, curve.maxPressure),
            })
          }
        />
        <SliderField
          label="Max"
          value={Math.round(curve.maxPressure * 100)}
          min={20}
          max={100}
          step={2}
          unit="%"
          onChange={(pct) =>
            onChange({
              ...curve,
              maxPressure: Math.max(pct / 100, curve.minPressure),
            })
          }
        />
      </div>
    </div>
  );
}
