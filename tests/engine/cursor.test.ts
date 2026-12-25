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
  DEFAULT_APP_SETTINGS,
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
  'laser',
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
    expect(getCursorForTool('laser', false, false)).toBe('none');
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
        // Clear unobstructed transparent hole remains visible inside the halo
        expect(c.r - c.strokeWidth / 2).toBeGreaterThanOrEqual(2);
      }

      // Halo and ring use opposing colors for readability over any stroke or shape
      expect(parsed.circles[0].stroke).not.toBe(parsed.circles[1].stroke);
      expect(parsed.circles[0].strokeWidth).toBe(1.9);
      expect(parsed.circles[1].strokeWidth).toBe(1.05);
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

  it('gently reflects stroke width for ink tools while clamping cleanly within compact bounds', () => {
    const fine = parseHollowSvgCursor(
      getCursorForTool('mechanical-pencil', false, false, { strokeSize: 1.4 }),
    );
    const ballpoint = parseHollowSvgCursor(
      getCursorForTool('ballpoint', false, false, { strokeSize: 2.2 }),
    );
    const pencil = parseHollowSvgCursor(
      getCursorForTool('pencil', false, false, { strokeSize: 2.8 }),
    );
    const fountain = parseHollowSvgCursor(
      getCursorForTool('fountain', false, false, { strokeSize: 3.6 }),
    );
    const marker = parseHollowSvgCursor(
      getCursorForTool('marker', false, false, { strokeSize: 7.5 }),
    );
    const brush = parseHollowSvgCursor(
      getCursorForTool('brush', false, false, { strokeSize: 8.5 }),
    );
    const highlighter = parseHollowSvgCursor(
      getCursorForTool('highlighter', false, false, { strokeSize: 20 }),
    );
    const extremeSmall = parseHollowSvgCursor(createHollowCircleCursor(2, false));
    const extremeLarge = parseHollowSvgCursor(createHollowCircleCursor(120, false));

    // Everyday ink tools stay compact (7-8px diameter => 3.5-4px radius)
    expect(fine.circles[1].r).toBe(3.5);
    expect(ballpoint.circles[1].r).toBe(3.5);
    expect(pencil.circles[1].r).toBe(4);
    expect(fountain.circles[1].r).toBe(4);
    expect(marker.circles[1].r).toBe(4.5);
    expect(brush.circles[1].r).toBe(5);
    expect(highlighter.circles[1].r).toBe(7);

    expect(fine.circles[1].r).toBeLessThan(marker.circles[1].r);
    expect(marker.circles[1].r).toBeLessThan(highlighter.circles[1].r);

    // Exact centered hotspots for compact viewports
    expect(ballpoint.hotspotX).toBe(6);
    expect(ballpoint.hotspotY).toBe(6);
    expect(ballpoint.width).toBe(12);
    expect(marker.hotspotX).toBe(7);
    expect(marker.hotspotY).toBe(7);
    expect(marker.width).toBe(14);
    expect(highlighter.hotspotX).toBe(9);
    expect(highlighter.hotspotY).toBe(9);
    expect(highlighter.width).toBe(18);

    // Clamped bounds (6px-14px diameter => 3..7px radius, SVG <= 18px)
    expect(extremeSmall.circles[1].r).toBe(3);
    expect(extremeSmall.hotspotX).toBe(5);
    expect(extremeSmall.hotspotY).toBe(5);
    expect(extremeSmall.width).toBe(10);
    expect(extremeLarge.circles[1].r).toBe(7);
    expect(extremeLarge.hotspotX).toBe(9);
    expect(extremeLarge.hotspotY).toBe(9);
    expect(extremeLarge.width).toBe(18);

    // Non-ink drawing tools keep a uniform refined 8px (r = 4) transparent circle
    const shapeCursor = parseHollowSvgCursor(getCursorForTool('shape', false, false));
    const lassoCursor = parseHollowSvgCursor(getCursorForTool('lasso', false, false));
    expect(shapeCursor.circles[1].r).toBe(4);
    expect(shapeCursor.hotspotX).toBe(6);
    expect(shapeCursor.hotspotY).toBe(6);
    expect(lassoCursor.circles[1].r).toBe(4);
    expect(lassoCursor.hotspotX).toBe(6);
    expect(lassoCursor.hotspotY).toBe(6);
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
    expect(initialParsed.circles[1].r).toBe(3.5);
    expect(initialParsed.hotspotX).toBe(6);
    expect(initialParsed.hotspotY).toBe(6);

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

    // Switch to highlighter -> larger transparent hollow circle (14px cap)
    renderViewport({ ...DEFAULT_TOOL_STATE, activeTool: 'highlighter' });
    const hlParsed = parseHollowSvgCursor(viewport.style.cursor);
    expect(hlParsed.circles[1].r).toBe(7);
    expect(hlParsed.hotspotX).toBe(9);
    expect(hlParsed.hotspotY).toBe(9);
    expect(hlParsed.circles[1].r).toBeGreaterThan(initialParsed.circles[1].r);
  });

  it('prevents hand/grabbing cursor flash on pen lift, hover proximity exit, and touch-forced pan', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    const doc = createEmptyBoardDocument({
      id: 'pen-lift-board',
      title: 'Pen Lift Cursor Test',
      presetId: 'whiteboard',
    });

    const controllerRef = React.createRef<CanvasController>();
    const stylusOnlySettings = {
      canvasDefaults: {
        ...DEFAULT_APP_SETTINGS.canvasDefaults,
        palmRejection: true,
        stylusOnlyDrawing: true,
      },
      pressureSensitivity: DEFAULT_APP_SETTINGS.pressureSensitivity,
      zoomBehavior: DEFAULT_APP_SETTINGS.zoomBehavior,
    };

    const dispatchPointer = (
      el: HTMLElement,
      type: string,
      init: { pointerId: number; pointerType: string; clientX: number; clientY: number; button?: number; pressure?: number },
    ) => {
      const ev = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperties(ev, {
        pointerId: { value: init.pointerId },
        pointerType: { value: init.pointerType },
        clientX: { value: init.clientX },
        clientY: { value: init.clientY },
        button: { value: init.button ?? 0 },
        buttons: { value: type === 'pointerup' || type === 'pointercancel' ? 0 : 1 },
        pressure: { value: init.pressure ?? 0.5 },
        tiltX: { value: 0 },
        tiltY: { value: 0 },
        twist: { value: 0 },
      });
      act(() => {
        el.dispatchEvent(ev);
      });
    };

    act(() => {
      root!.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: DEFAULT_TOOL_STATE,
          settings: stylusOnlySettings,
        }),
      );
    });

    const viewport = host.querySelector('[data-tessera-viewport="true"]') as HTMLElement;
    expect(viewport.style.cursor).toContain('data:image/svg+xml');

    // 1. Pen hover move + pointerleave refreshes palm rejection so a subsequent palm touch never flashes grabbing
    dispatchPointer(viewport, 'pointermove', {
      pointerId: 10,
      pointerType: 'pen',
      clientX: 200,
      clientY: 200,
      pressure: 0,
    });
    dispatchPointer(viewport, 'pointerleave', {
      pointerId: 10,
      pointerType: 'pen',
      clientX: 200,
      clientY: 200,
      pressure: 0,
    });
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 20,
      pointerType: 'touch',
      clientX: 210,
      clientY: 210,
    });
    expect(viewport.style.cursor).toContain('data:image/svg+xml');
    expect(viewport.style.cursor).not.toBe('grabbing');
    expect(viewport.style.cursor).not.toBe('grab');
    dispatchPointer(viewport, 'pointerup', {
      pointerId: 20,
      pointerType: 'touch',
      clientX: 210,
      clientY: 210,
    });

    // 2. Even with palm rejection OFF, touch-forced pan on an ink tool pans without flashing grabbing cursor
    act(() => {
      root!.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: DEFAULT_TOOL_STATE,
          settings: {
            ...stylusOnlySettings,
            canvasDefaults: {
              ...stylusOnlySettings.canvasDefaults,
              palmRejection: false,
              stylusOnlyDrawing: true,
            },
          },
        }),
      );
    });
    const camBefore = controllerRef.current!.getCamera();
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 30,
      pointerType: 'touch',
      clientX: 300,
      clientY: 300,
    });
    dispatchPointer(viewport, 'pointermove', {
      pointerId: 30,
      pointerType: 'touch',
      clientX: 250,
      clientY: 260,
    });
    expect(viewport.style.cursor).toContain('data:image/svg+xml');
    expect(viewport.style.cursor).not.toBe('grabbing');
    const camAfter = controllerRef.current!.getCamera();
    expect(camAfter.x).toBeGreaterThan(camBefore.x);
    expect(camAfter.y).toBeGreaterThan(camBefore.y);

    // 3. Pen interrupting active touch pan restores hollow-circle cursor cleanly
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 40,
      pointerType: 'pen',
      clientX: 240,
      clientY: 240,
      pressure: 0.6,
    });
    expect(viewport.style.cursor).toContain('data:image/svg+xml');
    dispatchPointer(viewport, 'pointerup', {
      pointerId: 40,
      pointerType: 'pen',
      clientX: 240,
      clientY: 240,
      pressure: 0,
    });

    // 4. Mouse middle-click pan & Space key still use grab/grabbing, and window blur clears Space
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 50,
      pointerType: 'mouse',
      clientX: 150,
      clientY: 150,
      button: 1,
    });
    expect(viewport.style.cursor).toBe('grabbing');
    dispatchPointer(viewport, 'pointerup', {
      pointerId: 50,
      pointerType: 'mouse',
      clientX: 150,
      clientY: 150,
      button: 1,
    });
    expect(viewport.style.cursor).toContain('data:image/svg+xml');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    });
    expect(viewport.style.cursor).toBe('grab');
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(viewport.style.cursor).toContain('data:image/svg+xml');
  });
});
