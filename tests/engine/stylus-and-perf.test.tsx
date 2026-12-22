import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasToolbar } from '../../src/components/toolbar/CanvasToolbar';
import {
  CanvasViewport,
  type CanvasController,
} from '../../src/engine';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useLibraryStore } from '../../src/store/libraryStore';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';
import type { BoardDocument, TextObject } from '../../src/types/document';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import {
  createDefaultPenPinnedColors,
  DEFAULT_TOOL_STATE,
} from '../../src/types/tools';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function makePointer(
  type: string,
  opts: {
    pointerId: number;
    pointerType: string;
    clientX: number;
    clientY: number;
    button?: number;
    buttons?: number;
    pressure?: number;
  },
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: opts.clientX,
    clientY: opts.clientY,
    button: opts.button ?? 0,
    buttons: opts.buttons ?? (type === 'pointerup' || type === 'pointercancel' ? 0 : 1),
  });
  Object.defineProperties(ev, {
    pointerId: { value: opts.pointerId },
    pointerType: { value: opts.pointerType },
    pressure: { value: opts.pressure ?? 0.5 },
    tiltX: { value: 0 },
    tiltY: { value: 0 },
    twist: { value: 0 },
  });
  return ev;
}

function makeContextMenuEvent(
  clientX: number,
  clientY: number,
  pointerType?: string,
): MouseEvent {
  const ev = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button: 2,
  });
  if (pointerType !== undefined) {
    Object.defineProperty(ev, 'pointerType', { value: pointerType });
  }
  return ev;
}

function makeTextDoc(): { doc: BoardDocument; textObj: TextObject } {
  const doc = createEmptyBoardDocument({ title: 'Stylus & Perf Board' });
  const now = doc.createdAt;
  const textObj: TextObject = {
    id: 'txt-target',
    type: 'text',
    x: -100,
    y: -40,
    width: 240,
    height: 80,
    rotation: 0,
    zIndex: 0,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    content: 'Target Note',
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: 500,
    align: 'left',
    color: '#1C2430',
    backgroundColor: null,
    padding: 8,
    autoHeight: true,
  };
  doc.objects[textObj.id] = textObj;
  doc.objectOrder.push(textObj.id);
  return { doc, textObj };
}

describe('Stylus Press-and-Hold, Double-Click, Perf & Toolbar Regression Tests', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => null,
    );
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

  it('suppresses stylus/touch contextmenu and post-pen/post-draw contextmenu without selecting strokes', () => {
    let nowMs = 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);

    const { doc } = makeTextDoc();
    const controllerRef = React.createRef<CanvasController>();
    const onContextMenu = vi.fn();
    const onSelectionChange = vi.fn();

    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'ballpoint' },
          onContextMenu,
          onSelectionChange,
        }),
      );
    });

    const viewportEl = host.querySelector(
      '[data-tessera-viewport="true"]',
    ) as HTMLDivElement;

    // 1. contextmenu with pointerType 'pen' or 'touch' while idle
    const penMenuEv = makeContextMenuEvent(600, 400, 'pen');
    const touchMenuEv = makeContextMenuEvent(600, 400, 'touch');
    act(() => {
      viewportEl.dispatchEvent(penMenuEv);
      viewportEl.dispatchEvent(touchMenuEv);
    });
    expect(penMenuEv.defaultPrevented).toBe(true);
    expect(touchMenuEv.defaultPrevented).toBe(true);
    expect(onContextMenu).not.toHaveBeenCalled();
    expect(controllerRef.current!.getSelectedIds()).toEqual([]);

    // 2. contextmenu during active drawing interaction (draw off to corner so txt-target remains topmost at center)
    act(() => {
      viewportEl.dispatchEvent(
        makePointer('pointerdown', {
          pointerId: 1,
          pointerType: 'pen',
          clientX: 100,
          clientY: 100,
          pressure: 0.6,
        }),
      );
    });
    const midDrawMenuEv = makeContextMenuEvent(600, 400, 'mouse');
    act(() => {
      viewportEl.dispatchEvent(midDrawMenuEv);
    });
    expect(midDrawMenuEv.defaultPrevented).toBe(true);
    expect(onContextMenu).not.toHaveBeenCalled();
    expect(controllerRef.current!.getSelectedIds()).toEqual([]);

    // Finish stroke
    act(() => {
      viewportEl.dispatchEvent(
        makePointer('pointerup', {
          pointerId: 1,
          pointerType: 'pen',
          clientX: 120,
          clientY: 110,
        }),
      );
    });

    // 3. contextmenu within post-pen (1500ms) / post-draw (1200ms) window
    nowMs += 500;
    const postPenEv = makeContextMenuEvent(600, 400, 'mouse');
    act(() => {
      viewportEl.dispatchEvent(postPenEv);
    });
    expect(postPenEv.defaultPrevented).toBe(true);
    expect(onContextMenu).not.toHaveBeenCalled();
    expect(controllerRef.current!.getSelectedIds()).toEqual([]);

    // 4. After suppression window, genuine mouse contextmenu in pen tool fires menu WITHOUT auto-selecting
    nowMs += 2000;
    const mouseInPenEv = makeContextMenuEvent(600, 400, 'mouse');
    act(() => {
      viewportEl.dispatchEvent(mouseInPenEv);
    });
    expect(onContextMenu).toHaveBeenCalledTimes(1);
    expect(controllerRef.current!.getSelectedIds()).toEqual([]);

    // 5. Genuine mouse contextmenu in select mode selects the hit object and fires menu
    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'select' },
          onContextMenu,
          onSelectionChange,
        }),
      );
    });
    const mouseInSelectEv = makeContextMenuEvent(600, 400, 'mouse');
    act(() => {
      viewportEl.dispatchEvent(mouseInSelectEv);
    });
    expect(onContextMenu).toHaveBeenCalledTimes(2);
    expect(controllerRef.current!.getSelectedIds()).toEqual(['txt-target']);
  });

  it('commits pen strokes on pointercancel (>=2 points) while discarding touch pointercancel, and emits onDrawingStateChange', () => {
    const doc = createEmptyBoardDocument({ title: 'Cancel Recovery Test' });
    const controllerRef = React.createRef<CanvasController>();
    const onDrawingStateChange = vi.fn();

    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'ballpoint' },
          onDrawingStateChange,
        }),
      );
    });

    const viewportEl = host.querySelector(
      '[data-tessera-viewport="true"]',
    ) as HTMLDivElement;

    // Pen stroke interrupted by pointercancel (e.g., Windows Ink press-and-hold)
    act(() => {
      viewportEl.dispatchEvent(
        makePointer('pointerdown', {
          pointerId: 5,
          pointerType: 'pen',
          clientX: 200,
          clientY: 200,
          pressure: 0.7,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointermove', {
          pointerId: 5,
          pointerType: 'pen',
          clientX: 240,
          clientY: 220,
          pressure: 0.8,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointercancel', {
          pointerId: 5,
          pointerType: 'pen',
          clientX: 240,
          clientY: 220,
        }),
      );
    });

    expect(onDrawingStateChange.mock.calls).toEqual([[true], [false]]);
    expect(Object.values(controllerRef.current!.getDocument().objects)).toHaveLength(1);

    // Wait past palm rejection window and test touch pointercancel (with stylusOnlyDrawing=false)
    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(performance.now() + 2000);

    act(() => {
      viewportEl.dispatchEvent(
        makePointer('pointerdown', {
          pointerId: 6,
          pointerType: 'touch',
          clientX: 300,
          clientY: 300,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointermove', {
          pointerId: 6,
          pointerType: 'touch',
          clientX: 350,
          clientY: 340,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointercancel', {
          pointerId: 6,
          pointerType: 'touch',
          clientX: 350,
          clientY: 340,
        }),
      );
    });

    // Touch cancel must NOT commit a second stroke
    expect(Object.values(controllerRef.current!.getDocument().objects)).toHaveLength(1);
    expect(onDrawingStateChange.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it('ignores double-clicks in pen and eraser tools while preserving inline edit on double-click in select mode', () => {
    const { doc } = makeTextDoc();
    const controllerRef = React.createRef<CanvasController>();
    const onInlineEditChange = vi.fn();

    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'ballpoint' },
          onInlineEditChange,
        }),
      );
    });

    const viewportEl = host.querySelector(
      '[data-tessera-viewport="true"]',
    ) as HTMLDivElement;

    // Double-click in pen tool -> ignored
    act(() => {
      viewportEl.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, clientX: 600, clientY: 400 }),
      );
    });
    expect(onInlineEditChange).not.toHaveBeenCalled();
    expect(controllerRef.current!.getSelectedIds()).toEqual([]);

    // Double-click in eraser tool -> ignored
    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'eraser' },
          onInlineEditChange,
        }),
      );
    });
    act(() => {
      viewportEl.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, clientX: 600, clientY: 400 }),
      );
    });
    expect(onInlineEditChange).not.toHaveBeenCalled();
    expect(controllerRef.current!.getSelectedIds()).toEqual([]);

    // Double-click in select tool -> selects & opens inline edit
    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'select' },
          onInlineEditChange,
        }),
      );
    });
    act(() => {
      viewportEl.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, clientX: 600, clientY: 400 }),
      );
    });
    expect(controllerRef.current!.getSelectedIds()).toEqual(['txt-target']);
    expect(onInlineEditChange).toHaveBeenCalledWith('txt-target');
  });

  it('keeps activeDocument reference stable on setCamera and updates library metadata in-memory on flushSave', async () => {
    const tree = await useLibraryStore.getState().loadTree();
    const boardId = tree.notebooks[0].directBoards[0].id;
    useWorkspaceStore.setState({ autosaveDebounceMs: 3500 });
    await useWorkspaceStore.getState().openBoard(boardId);

    const docBeforeCam = useWorkspaceStore.getState().activeDocument!;
    useWorkspaceStore.getState().setCamera({ x: 150, y: -80, zoom: 1.5 });
    expect(useWorkspaceStore.getState().camera).toEqual({ x: 150, y: -80, zoom: 1.5 });
    expect(useWorkspaceStore.getState().activeDocument).toBe(docBeforeCam);

    // Flush save should patch libraryStore in-memory without calling api.library.getTree()
    const getTreeSpy = vi.spyOn(window.tessera!.library, 'getTree');
    const updatedDoc: BoardDocument = {
      ...docBeforeCam,
      background: { ...docBeforeCam.background, type: 'graph' },
      updatedAt: new Date().toISOString(),
    };
    useWorkspaceStore.getState().applyDocumentChange(updatedDoc, { markDirty: true });
    await useWorkspaceStore.getState().flushSave();

    expect(getTreeSpy).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().saveStatus).toBe('saved');
    const metaAfter = useLibraryStore.getState().findBoardMeta(boardId);
    expect(metaAfter?.backgroundType).toBe('graph');
  });

  it('activates inactive Pen/Shape/Connector/Node toolbar buttons without popping open menus, and toggles on second click', async () => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_APP_SETTINGS,
        penPinnedColors: createDefaultPenPinnedColors(),
      },
      resolvedTheme: 'light',
      loaded: true,
      loading: false,
      error: null,
      migratingStorage: false,
    });
    useWorkspaceStore.setState({
      activeDocument: createEmptyBoardDocument({ title: 'Toolbar Calm Test' }),
      selectedObjectIds: [],
      toolState: {
        ...DEFAULT_TOOL_STATE,
        activeTool: 'select',
        lastInkTool: 'ballpoint',
        pens: structuredClone(DEFAULT_TOOL_STATE.pens),
        penPinnedColors: createDefaultPenPinnedColors(),
      },
    });

    await act(async () => {
      root.render(
        <CanvasToolbar onImportImage={() => {}} onImportPdf={() => {}} />,
      );
    });

    const cases = [
      {
        label: 'Drawing pen switcher',
        tool: 'ballpoint',
        popoverTitle: 'Drawing Instruments',
      },
      {
        label: 'Shape tool',
        tool: 'shape',
        popoverTitle: 'Geometric Shapes',
      },
      {
        label: 'Connector tool',
        tool: 'connector',
        popoverTitle: 'Connector Routing',
      },
      {
        label: 'Diagram Node tool',
        tool: 'node',
        popoverTitle: 'Diagram Nodes',
      },
    ] as const;

    for (const item of cases) {
      const btn = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${item.label}"]`,
      )!;
      expect(btn).toBeTruthy();

      // First click on inactive tool -> activates without opening popover
      await act(async () => {
        btn.click();
      });
      expect(useWorkspaceStore.getState().toolState.activeTool).toBe(item.tool);
      expect(host.textContent).not.toContain(item.popoverTitle);

      // Second click on active tool -> opens popover
      await act(async () => {
        btn.click();
      });
      expect(host.textContent).toContain(item.popoverTitle);

      // Third click on active tool -> closes popover
      await act(async () => {
        btn.click();
      });
      expect(host.textContent).not.toContain(item.popoverTitle);
    }
  });
});
