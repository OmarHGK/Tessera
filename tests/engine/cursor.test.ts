import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CanvasViewport,
  createHollowCircleCursor,
  getCursorForTool,
  type CanvasController,
} from '../../src/engine';
import {
  DEFAULT_PEN_SETTINGS,
  DEFAULT_TOOL_STATE,
  INK_TOOLS,
  type ToolId,
  type ToolState,
} from '../../src/types';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALL_TOOLS: readonly ToolId[] = [
  'select',
  'hand',
  'lasso',
  'eraser',
  ...INK_TOOLS,
  'text',
  'shape',
  'line',
  'arrow',
  'connector',
  'node',
  'container',
  'image',
];

const HOLLOW_CIRCLE_TOOLS: readonly ToolId[] = [
  ...INK_TOOLS,
  'lasso',
  'shape',
  'line',
  'arrow',
  'connector',
  'node',
  'container',
  'image',
];

interface ParsedSvgCursor {
  svg: string;
  width: number;
  height: number;
  hotspotX: number;
  hotspotY: number;
  fallback: string;
  circles: Array<{
    cx: number;
    cy: number;
    r: number;
    fill: string;
    stroke: string;
    strokeWidth: number;
  }>;
}

function parseHollowSvgCursor(cursor: string): ParsedSvgCursor {
  const match = cursor.match(
    /^url\("data:image\/svg\+xml,([^"]+)"\)\s+(\d+)\s+(\d+),\s*([a-z-]+)$/,
  );
  expect(match, `Cursor must be a valid SVG data-URI cursor: ${cursor}`).not.toBeNull();
  const [, encodedSvg, hxStr, hyStr, fallback] = match!;
  const svg = decodeURIComponent(encodedSvg);

  const widthMatch = svg.match(/width="(\d+(?:\.\d+)?)"/);
  const heightMatch = svg.match(/height="(\d+(?:\.\d+)?)"/);
  expect(widthMatch).not.toBeNull();
  expect(heightMatch).not.toBeNull();

  const circles: ParsedSvgCursor['circles'] = [];
  const circleRegex = /<circle\s+([^/>]+)\/>/g;
  let cm: RegExpExecArray | null;
  while ((cm = circleRegex.exec(svg)) !== null) {
    const attrs = cm[1];
    const getAttr = (name: string): string => {
      const m = attrs.match(new RegExp(`${name}="([^"]+)"`));
      return m ? m[1] : '';
    };
    circles.push({
      cx: Number(getAttr('cx')),
      cy: Number(getAttr('cy')),
      r: Number(getAttr('r')),
      fill: getAttr('fill'),
      stroke: getAttr('stroke'),
      strokeWidth: Number(getAttr('stroke-width')),
    });
  }

  return {
    svg,
    width: Number(widthMatch![1]),
    height: Number(heightMatch![1]),
    hotspotX: Number(hxStr),
    hotspotY: Number(hyStr),
    fallback,
    circles,
  };
}

describe('Transparent Hollow-Circle Canvas Cursor', () => {
  it('never returns crosshair for any tool, modifier, or unknown tool name', () => {
    for (const tool of [...ALL_TOOLS, 'unknown-tool', '']) {
      for (const spacePressed of [false, true]) {
        for (const isPanning of [false, true]) {
          for (const backgroundColor of ['#FAF9F7', '#162130', '#FFFFFF', '#111214']) {
            const cursor = getCursorForTool(tool, spacePressed, isPanning, {
              backgroundColor,
              strokeSize: 4,
            });
            expect(cursor.toLowerCase()).not.toContain('crosshair');
          }
        }
      }
    }
  });

  it('preserves standard cursors for select, hand/Space/panning, text, and eraser', () => {
    expect(getCursorForTool('select', false, false)).toBe('default');
    expect(getCursorForTool('hand', false, false)).toBe('grab');
    expect(getCursorForTool('ballpoint', true, false)).toBe('grab');
    expect(getCursorForTool('ballpoint', false, true)).toBe('grabbing');
    expect(getCursorForTool('hand', true, true)).toBe('grabbing');
    expect(getCursorForTool('text', false, false)).toBe('text');
    expect(getCursorForTool('eraser', false, false)).toBe('none');
  });

  it('returns a centered, completely transparent dual-contrast hollow-circle SVG cursor for all ink, lasso, and creation tools', () => {
    for (const tool of HOLLOW_CIRCLE_TOOLS) {
      const cursor = getCursorForTool(tool, false, false, {
        backgroundColor: '#FAF9F7',
        strokeSize: tool in DEFAULT_PEN_SETTINGS
          ? DEFAULT_PEN_SETTINGS[tool as keyof typeof DEFAULT_PEN_SETTINGS].size
          : undefined,
      });
      const parsed = parseHollowSvgCursor(cursor);

      // Hardware cursor compatibility & non-crosshair fallback
      expect(parsed.fallback).toBe('auto');
      expect(parsed.width).toBe(parsed.height);
      expect(parsed.width).toBeLessThanOrEqual(32);
      expect(parsed.svg).toContain('xmlns="http://www.w3.org/2000/svg"');

      // Dual-contrast outline (backing halo + crisp primary ring)
      expect(parsed.circles.length).toBe(2);
      for (const c of parsed.circles) {
        // Completely transparent interior ("empty ball")
        expect(c.fill).toBe('none');
        // Exact cursor hotspot centering
        expect(c.cx).toBe(parsed.hotspotX);
        expect(c.cy).toBe(parsed.hotspotY);
        expect(parsed.hotspotX).toBe(parsed.width / 2);
        expect(parsed.hotspotY).toBe(parsed.height / 2);
        // No clipping at SVG viewport boundary
        expect(c.r + c.strokeWidth / 2).toBeLessThan(parsed.width / 2);
      }

      // Halo and ring use opposing colors for readability over any stroke or shape
      expect(parsed.circles[0].stroke).not.toBe(parsed.circles[1].stroke);
    }
  });

  it('adapts ring/halo contrast cleanly between light paper and dark blueprint canvases', () => {
    const lightParsed = parseHollowSvgCursor(
      getCursorForTool('ballpoint', false, false, { backgroundColor: '#FAF9F7' }),
    );
    const darkParsed = parseHollowSvgCursor(
      getCursorForTool('ballpoint', false, false, { backgroundColor: '#162130' }),
    );

    // Light canvas: white halo (#FFFFFF) + crisp dark ring (#0F172A)
    expect(lightParsed.circles[0].stroke).toBe('#FFFFFF');
    expect(lightParsed.circles[1].stroke).toBe('#0F172A');

    // Dark blueprint canvas: dark halo (#0F172A) + crisp light ring (#F8FAFC)
    expect(darkParsed.circles[0].stroke).toBe('#0F172A');
    expect(darkParsed.circles[1].stroke).toBe('#F8FAFC');
  });

  it('gently reflects stroke width for ink tools while clamping cleanly within usable bounds', () => {
    const fine = parseHollowSvgCursor(
      getCursorForTool('mechanical-pencil', false, false, { strokeSize: 1.4 }),
    );
    const marker = parseHollowSvgCursor(
      getCursorForTool('marker', false, false, { strokeSize: 7.5 }),
    );
    const highlighter = parseHollowSvgCursor(
      getCursorForTool('highlighter', false, false, { strokeSize: 20 }),
    );
    const extremeSmall = parseHollowSvgCursor(createHollowCircleCursor(2, false));
    const extremeLarge = parseHollowSvgCursor(createHollowCircleCursor(120, false));

    expect(fine.circles[1].r).toBeLessThan(marker.circles[1].r);
    expect(marker.circles[1].r).toBeLessThan(highlighter.circles[1].r);

    // Clamped bounds (10px-26px diameter => 5..13px radius, SVG <= 32px)
    expect(extremeSmall.circles[1].r).toBe(5);
    expect(extremeLarge.circles[1].r).toBe(13);
    expect(extremeLarge.width).toBeLessThanOrEqual(32);

    // Non-ink drawing tools keep a uniform refined 14px (r = 7) transparent circle
    const shapeCursor = parseHollowSvgCursor(getCursorForTool('shape', false, false));
    const lassoCursor = parseHollowSvgCursor(getCursorForTool('lasso', false, false));
    expect(shapeCursor.circles[1].r).toBe(7);
    expect(lassoCursor.circles[1].r).toBe(7);
  });
});

describe('CanvasViewport Cursor Integration', () => {
  let host: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    if (host) {
      host.remove();
      host = null;
    }
  });

  it('applies the hollow-circle SVG cursor by default and adapts on tool & background changes', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    const doc = createEmptyBoardDocument({
      id: 'cursor-board',
      title: 'Cursor Test Board',
      presetId: 'whiteboard',
    });

    const controllerRef = React.createRef<CanvasController>();
    const renderViewport = (toolState: ToolState, currentDoc = doc) => {
      act(() => {
        root!.render(
          React.createElement(CanvasViewport, {
            ref: controllerRef,
            document: currentDoc,
            toolState,
          }),
        );
      });
    };

    // Default tool is ballpoint on light whiteboard
    renderViewport(DEFAULT_TOOL_STATE);
    const viewport = host.querySelector('[data-tessera-viewport="true"]') as HTMLElement;
    expect(viewport).not.toBeNull();
    expect(viewport.style.cursor).toContain('data:image/svg+xml');
    expect(viewport.style.cursor).not.toContain('crosshair');

    const initialParsed = parseHollowSvgCursor(viewport.style.cursor);
    expect(initialParsed.circles[1].stroke).toBe('#0F172A');

    // Switch background to Dark Blueprint via controller -> cursor adapts to light ring
    act(() => {
      controllerRef.current?.updateBackground({ backgroundColor: '#162130' });
    });
    const darkParsed = parseHollowSvgCursor(viewport.style.cursor);
    expect(darkParsed.circles[1].stroke).toBe('#F8FAFC');

    // Switch to select, hand, text, eraser
    renderViewport({ ...DEFAULT_TOOL_STATE, activeTool: 'select' });
    expect(viewport.style.cursor).toBe('default');

    renderViewport({ ...DEFAULT_TOOL_STATE, activeTool: 'hand' });
    expect(viewport.style.cursor).toBe('grab');

    renderViewport({ ...DEFAULT_TOOL_STATE, activeTool: 'text' });
    expect(viewport.style.cursor).toBe('text');

    renderViewport({ ...DEFAULT_TOOL_STATE, activeTool: 'eraser' });
    expect(viewport.style.cursor).toBe('none');

    // Switch to highlighter -> larger transparent hollow circle
    renderViewport({ ...DEFAULT_TOOL_STATE, activeTool: 'highlighter' });
    const hlParsed = parseHollowSvgCursor(viewport.style.cursor);
    expect(hlParsed.circles[1].r).toBeGreaterThan(initialParsed.circles[1].r);
  });
});
