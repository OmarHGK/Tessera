import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import {
  BUILT_IN_BACKGROUND_PRESETS,
  DEFAULT_NODE_PORTS,
  DEFAULT_PEN_SETTINGS,
  DEFAULT_TOOL_STATE,
  type ArrowObject,
  type BackgroundType,
  type BoardDocument,
  type ConnectorObject,
  type ContainerObject,
  type DiagramNodeKind,
  type DiagramNodeObject,
  type GroupObject,
  type ImageObject,
  type LineObject,
  type ShapeKind,
  type ShapeObject,
  type TextObject,
} from '../../src/types';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';
import {
  AddObjectsCommand,
  CanvasViewport,
  CommandHistory,
  GroupCommand,
  ReorderObjectsCommand,
  UngroupCommand,
  UpdateBackgroundCommand,
  UpdateObjectsCommand,
  createDeleteWithConnectorsCommand,
  createInkObjectFromPoints,
  createMoveWithConnectorsCommand,
  renderBackgroundToCanvas,
  renderBoardToCanvas,
  type CanvasController,
} from '../../src/engine';

function makeMockCtx(): CanvasRenderingContext2D {
  const noop = vi.fn();
  return {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    rect: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    bezierCurveTo: noop,
    quadraticCurveTo: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    fillText: noop,
    drawImage: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    setTransform: noop,
    setLineDash: noop,
    createPattern: vi.fn(() => null),
    measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '14px Inter',
    textAlign: 'left',
    textBaseline: 'top',
  } as unknown as CanvasRenderingContext2D;
}

function makeNode(id: string, x: number, y: number, nodeKind: DiagramNodeKind = 'process'): DiagramNodeObject {
  const now = new Date().toISOString();
  return {
    id,
    type: 'node',
    x,
    y,
    width: 180,
    height: 90,
    rotation: 0,
    zIndex: 0,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    nodeKind,
    title: `Node ${id}`,
    subtitle: 'Sub',
    body: 'Body text wrapping test',
    headerColor: '#2563EB',
    fill: '#FFFFFF',
    stroke: '#CBD5E1',
    ports: DEFAULT_NODE_PORTS.map((p) => ({ ...p })),
  };
}

describe('Command-Based Undo/Redo Engine', () => {
  it('atomically moves nodes + bound connectors and undoes/redoes cleanly with structural sharing', () => {
    const history = new CommandHistory();
    let doc = createEmptyBoardDocument({ title: 'History Test' });

    const nodeA = makeNode('a', 0, 0);
    const nodeB = makeNode('b', 300, 0);
    const untouched = makeNode('c', 800, 800);
    const conn: ConnectorObject = {
      id: 'conn-ab',
      type: 'connector',
      x: 180,
      y: 45,
      width: 120,
      height: 1,
      rotation: 0,
      zIndex: 3,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      connectorStyle: 'elbow',
      source: { objectId: 'a', port: 'right', point: { x: 180, y: 45 } },
      target: { objectId: 'b', port: 'left', point: { x: 300, y: 45 } },
      startArrow: 'none',
      endArrow: 'filled-arrow',
      stroke: '#475569',
      strokeWidth: 2,
      strokeStyle: 'solid',
    };

    doc = history.execute(doc, new AddObjectsCommand([nodeA, nodeB, untouched, conn], 'Add Diagram'));
    expect(Object.keys(doc.objects)).toHaveLength(4);
    const untouchedRefBeforeMove = doc.objects['c'];

    // Move nodeB by (+100, +150) atomically with bound connector
    const moveCmd = createMoveWithConnectorsCommand(doc, ['b'], 100, 150, 'Move Node B');
    doc = history.execute(doc, moveCmd);

    expect(doc.objects['b'].x).toBe(400);
    expect(doc.objects['b'].y).toBe(150);
    expect((doc.objects['conn-ab'] as ConnectorObject).target.point).toEqual({ x: 400, y: 195 });
    // Structural sharing proves we never deep-cloned the whole board!
    expect(doc.objects['c']).toBe(untouchedRefBeforeMove);

    // Undo restores BOTH nodeB and connector endpoint atomically
    doc = history.undo(doc)!;
    expect(doc.objects['b'].x).toBe(300);
    expect(doc.objects['b'].y).toBe(0);
    expect((doc.objects['conn-ab'] as ConnectorObject).target.point).toEqual({ x: 300, y: 45 });

    // Redo re-applies BOTH atomically
    doc = history.redo(doc)!;
    expect(doc.objects['b'].x).toBe(400);
    expect((doc.objects['conn-ab'] as ConnectorObject).target.point).toEqual({ x: 400, y: 195 });

    // Delete nodeB detaches conn-ab; Undo restores nodeB AND re-attaches conn-ab!
    const delCmd = createDeleteWithConnectorsCommand(doc, ['b'], 'Delete Node B');
    doc = history.execute(doc, delCmd);
    expect(doc.objects['b']).toBeUndefined();
    expect((doc.objects['conn-ab'] as ConnectorObject).target.objectId).toBeUndefined();

    doc = history.undo(doc)!;
    expect(doc.objects['b']).toBeDefined();
    expect((doc.objects['conn-ab'] as ConnectorObject).target.objectId).toBe('b');
  });

  it('supports group/ungroup, z-order, lock, property merge, and background undo/redo', () => {
    const history = new CommandHistory();
    let doc = createEmptyBoardDocument({ title: 'Ops Test' });
    const n1 = makeNode('n1', 0, 0);
    const n2 = makeNode('n2', 220, 0);
    const n3 = makeNode('n3', 440, 0);
    doc = history.execute(doc, new AddObjectsCommand([n1, n2, n3]));

    // Group n1 & n2
    const group: GroupObject = {
      id: 'grp-1',
      type: 'group',
      x: 0,
      y: 0,
      width: 400,
      height: 90,
      rotation: 0,
      zIndex: 3,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      childIds: ['n1', 'n2'],
    };
    doc = history.execute(doc, new GroupCommand(group, { n1: undefined, n2: undefined }));
    expect(doc.objects['grp-1']).toBeDefined();
    expect(doc.objects['n1'].groupId).toBe('grp-1');

    // Ungroup
    doc = history.execute(doc, new UngroupCommand(group, doc.objectOrder.indexOf('grp-1')));
    expect(doc.objects['grp-1']).toBeUndefined();
    expect(doc.objects['n1'].groupId).toBeUndefined();

    // Undo ungroup -> restores group
    doc = history.undo(doc)!;
    expect(doc.objects['grp-1']).toBeDefined();
    expect(doc.objects['n1'].groupId).toBe('grp-1');

    // Undo group -> ungrouped again
    doc = history.undo(doc)!;
    expect(doc.objects['grp-1']).toBeUndefined();

    // Z-order: bring n1 to front
    const reorderCmd = ReorderObjectsCommand.compute(doc, ['n1'], 'bringToFront')!;
    expect(reorderCmd).not.toBeNull();
    doc = history.execute(doc, reorderCmd);
    expect(doc.objectOrder[doc.objectOrder.length - 1]).toBe('n1');
    doc = history.undo(doc)!;
    expect(doc.objectOrder[0]).toBe('n1');

    // Lock + unlock
    doc = history.execute(
      doc,
      UpdateObjectsCommand.fromPatches(doc, { n1: { locked: true } }, 'Lock'),
    );
    expect(doc.objects['n1'].locked).toBe(true);
    doc = history.undo(doc)!;
    expect(doc.objects['n1'].locked).toBe(false);

    // Background preset update + undo
    const blueprint = BUILT_IN_BACKGROUND_PRESETS.find((p) => p.id === 'dark-blueprint')!.background;
    const origBgType = doc.background.type;
    doc = history.execute(doc, new UpdateBackgroundCommand(doc.background, blueprint, 'Blueprint'));
    expect(doc.background.type).toBe('blueprint');
    doc = history.undo(doc)!;
    expect(doc.background.type).toBe(origBgType);
  });
});

describe('All 10 Backgrounds & All 10 Object Types Renderer Smoke Suite', () => {
  it('renders all 10 background types with margin guides cleanly', () => {
    const ctx = makeMockCtx();
    const bgTypes: BackgroundType[] = [
      'blank',
      'ruled',
      'narrow-ruled',
      'graph',
      'dotted',
      'isometric',
      'hexagonal',
      'engineering',
      'blueprint',
      'image',
    ];
    const doc = createEmptyBoardDocument({ title: 'BG Test' });

    for (const type of bgTypes) {
      expect(() =>
        renderBackgroundToCanvas(
          ctx,
          { ...doc.background, type, gridVisible: true, marginGuides: true },
          { x: 0, y: 0, zoom: 1 },
          { width: 800, height: 600 },
        ),
      ).not.toThrow();
    }
  });

  it('renders all 10 object types, all 8 node kinds, and all 7 shape kinds cleanly', () => {
    const ctx = makeMockCtx();
    const doc: BoardDocument = createEmptyBoardDocument({ title: 'Full Scene' });
    const now = doc.createdAt;

    const ink = createInkObjectFromPoints(
      [
        { x: 0, y: 0, pressure: 0.4, tiltX: 15, tiltY: 5, timestamp: 0 },
        { x: 60, y: 40, pressure: 0.8, tiltX: 25, tiltY: 10, timestamp: 20 },
      ],
      DEFAULT_PEN_SETTINGS.highlighter,
      0,
    );

    const text: TextObject = {
      id: 'txt-1',
      type: 'text',
      x: 20,
      y: 20,
      width: 200,
      height: 80,
      rotation: 0,
      zIndex: 1,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      content: 'Hello Tessera multiline canvas text block',
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 500,
      align: 'left',
      color: '#1C2430',
      backgroundColor: '#FFFFFF',
      borderColor: '#CBD5E1',
      padding: 8,
      autoHeight: true,
    };

    const shapes: ShapeObject[] = (
      [
        'rectangle',
        'rounded-rectangle',
        'circle',
        'ellipse',
        'diamond',
        'triangle',
        'polygon',
      ] as ShapeKind[]
    ).map((shapeKind, i) => ({
      id: `shape-${shapeKind}`,
      type: 'shape',
      x: i * 110,
      y: 120,
      width: 90,
      height: 70,
      rotation: 0.1,
      zIndex: 2 + i,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      shapeKind,
      polygonSides: 6,
      fill: '#FFFFFF',
      stroke: '#334155',
      strokeWidth: 2,
      strokeStyle: 'solid',
      cornerRadius: 8,
      label: { text: shapeKind },
    }));

    const nodes: DiagramNodeObject[] = (
      [
        'process',
        'decision',
        'terminal',
        'data',
        'database',
        'document',
        'card',
        'note',
      ] as DiagramNodeKind[]
    ).map((kind, i) => makeNode(`node-${kind}`, i * 200, 260, kind));

    const line: LineObject = {
      id: 'line-1',
      type: 'line',
      x: 10,
      y: 400,
      width: 140,
      height: 40,
      rotation: 0,
      zIndex: 30,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      startPoint: { x: 0, y: 0 },
      endPoint: { x: 140, y: 40 },
      stroke: '#334155',
      strokeWidth: 2,
      strokeStyle: 'dashed',
      startArrowhead: 'circle',
      endArrowhead: 'bar',
      label: { text: 'Edge' },
    };

    const arrow: ArrowObject = {
      id: 'arrow-1',
      type: 'arrow',
      x: 200,
      y: 400,
      width: 140,
      height: 40,
      rotation: 0,
      zIndex: 31,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      startPoint: { x: 0, y: 20 },
      endPoint: { x: 140, y: 20 },
      controlPoint: { x: 70, y: -20 },
      stroke: '#2563EB',
      strokeWidth: 2,
      strokeStyle: 'dotted',
      startArrowhead: 'diamond',
      endArrowhead: 'triangle',
    };

    const connector: ConnectorObject = {
      id: 'conn-1',
      type: 'connector',
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      rotation: 0,
      zIndex: 32,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      connectorStyle: 'curved',
      source: { objectId: 'node-process', port: 'right', point: { x: 180, y: 305 } },
      target: { objectId: 'node-decision', port: 'left', point: { x: 200, y: 305 } },
      startArrow: 'arrow',
      endArrow: 'filled-arrow',
      stroke: '#475569',
      strokeWidth: 2,
      strokeStyle: 'solid',
      label: { text: 'Flows to' },
    };

    const img: ImageObject = {
      id: 'img-1',
      type: 'image',
      x: 400,
      y: 400,
      width: 240,
      height: 160,
      rotation: 0,
      zIndex: 33,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      assetId: 'missing-asset',
      naturalWidth: 240,
      naturalHeight: 160,
      kind: 'pdf-page',
      pageNumber: 1,
      caption: 'Page 1',
    };

    const container: ContainerObject = {
      id: 'frame-1',
      type: 'container',
      x: -20,
      y: -20,
      width: 500,
      height: 400,
      rotation: 0,
      zIndex: 34,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      title: 'Architecture Zone',
      fill: 'rgba(241, 245, 249, 0.5)',
      stroke: '#94A3B8',
      padding: 20,
      childIds: [],
    };

    for (const obj of [ink, text, ...shapes, ...nodes, line, arrow, connector, img, container]) {
      doc.objects[obj.id] = obj;
      doc.objectOrder.push(obj.id);
    }

    expect(() =>
      renderBoardToCanvas(ctx, doc, { x: 200, y: 200, zoom: 1 }, { width: 1200, height: 800 }),
    ).not.toThrow();
  });
});

describe('<CanvasViewport /> Mount & Imperative CanvasController', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => makeMockCtx()) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mounts 3 canvas layers and executes full controller lifecycle cleanly', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const doc = createEmptyBoardDocument({ title: 'Viewport Test' });
    const controllerRef = React.createRef<CanvasController>();
    const onDocChange = vi.fn();
    const onSelectionChange = vi.fn();
    const onHistoryChange = vi.fn();

    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: DEFAULT_TOOL_STATE,
          onDocumentChange: onDocChange,
          onSelectionChange,
          onHistoryChange,
        }),
      );
    });

    const canvases = host.querySelectorAll('canvas');
    expect(canvases).toHaveLength(3);
    const ctrl = controllerRef.current!;
    expect(ctrl).not.toBeNull();

    const n1 = makeNode('n1', 0, 0);
    const n2 = makeNode('n2', 260, 0);

    act(() => {
      ctrl.insertObjects([n1, n2], { select: true });
    });
    expect(Object.keys(ctrl.getDocument().objects)).toHaveLength(2);
    expect(ctrl.getSelectedIds()).toEqual(['n1', 'n2']);
    expect(ctrl.canUndo()).toBe(true);

    act(() => {
      ctrl.groupSelected();
    });
    expect(ctrl.getSelectedIds()).toHaveLength(1);
    const groupId = ctrl.getSelectedIds()[0];
    expect(ctrl.getDocument().objects[groupId]?.type).toBe('group');

    act(() => {
      ctrl.duplicateSelected({ x: 30, y: 30 });
    });
    expect(Object.keys(ctrl.getDocument().objects)).toHaveLength(6); // 2 groups + 4 nodes

    act(() => {
      ctrl.copySelected();
      ctrl.paste({ x: 500, y: 500 });
    });
    expect(Object.keys(ctrl.getDocument().objects)).toHaveLength(9);

    act(() => {
      ctrl.zoomIn();
    });
    expect(ctrl.getCamera().zoom).toBeGreaterThan(1);

    act(() => {
      ctrl.resetView();
    });
    expect(ctrl.getCamera()).toEqual({ x: 0, y: 0, zoom: 1 });

    act(() => {
      ctrl.undo();
    });
    expect(Object.keys(ctrl.getDocument().objects)).toHaveLength(6);
    expect(ctrl.canRedo()).toBe(true);

    act(() => {
      ctrl.redo();
    });
    expect(Object.keys(ctrl.getDocument().objects)).toHaveLength(9);

    // Test background preset replace + undo clears stale fields
    act(() => {
      ctrl.updateBackground({ backgroundImageAssetId: 'img-bg-1', type: 'image' });
    });
    expect(ctrl.getDocument().background.backgroundImageAssetId).toBe('img-bg-1');
    act(() => {
      ctrl.updateBackground(BUILT_IN_BACKGROUND_PRESETS[0].background, { replace: true });
    });
    expect(ctrl.getDocument().background.backgroundImageAssetId).toBeUndefined();
    act(() => {
      ctrl.undo();
    });
    expect(ctrl.getDocument().background.backgroundImageAssetId).toBe('img-bg-1');

    expect(onDocChange).toHaveBeenCalled();
    expect(onHistoryChange).toHaveBeenCalled();

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it('captures stylus pen strokes and enforces palm rejection for touch events after pen input', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const doc = createEmptyBoardDocument({ title: 'Pen & Palm Test' });
    const controllerRef = React.createRef<CanvasController>();
    const onPenDiagnostics = vi.fn();

    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'fountain' },
          onPenDiagnostics,
        }),
      );
    });

    const viewportEl = host.querySelector('[data-tessera-viewport="true"]') as HTMLDivElement;
    expect(viewportEl).not.toBeNull();

    const makePointer = (
      type: string,
      opts: { pointerId: number; pointerType: string; clientX: number; clientY: number; pressure?: number; tiltX?: number; tiltY?: number },
    ): Event => {
      const ev = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: opts.clientX,
        clientY: opts.clientY,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
      });
      Object.defineProperties(ev, {
        pointerId: { value: opts.pointerId },
        pointerType: { value: opts.pointerType },
        pressure: { value: opts.pressure ?? 0.5 },
        tiltX: { value: opts.tiltX ?? 0 },
        tiltY: { value: opts.tiltY ?? 0 },
        twist: { value: 0 },
      });
      return ev;
    };

    // Draw a real pen stroke with pressure & tilt
    act(() => {
      viewportEl.dispatchEvent(
        makePointer('pointerdown', {
          pointerId: 10,
          pointerType: 'pen',
          clientX: 100,
          clientY: 100,
          pressure: 0.72,
          tiltX: 22,
          tiltY: -12,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointermove', {
          pointerId: 10,
          pointerType: 'pen',
          clientX: 180,
          clientY: 150,
          pressure: 0.88,
          tiltX: 25,
          tiltY: -10,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointerup', {
          pointerId: 10,
          pointerType: 'pen',
          clientX: 180,
          clientY: 150,
          pressure: 0,
        }),
      );
    });

    const ctrl = controllerRef.current!;
    const objectsAfterPen = Object.values(ctrl.getDocument().objects);
    expect(objectsAfterPen).toHaveLength(1);
    expect(objectsAfterPen[0].type).toBe('ink');
    if (objectsAfterPen[0].type === 'ink') {
      expect(objectsAfterPen[0].toolPreset).toBe('fountain');
      expect(objectsAfterPen[0].points[0].pressure).toBeCloseTo(0.72, 2);
      expect(objectsAfterPen[0].points[0].tiltX).toBe(22);
    }
    expect(onPenDiagnostics).toHaveBeenCalled();

    // Immediate accidental palm/touch right after pen lift MUST be rejected
    act(() => {
      viewportEl.dispatchEvent(
        makePointer('pointerdown', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: 300,
          clientY: 300,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointermove', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: 360,
          clientY: 340,
        }),
      );
      viewportEl.dispatchEvent(
        makePointer('pointerup', {
          pointerId: 11,
          pointerType: 'touch',
          clientX: 360,
          clientY: 340,
        }),
      );
    });

    expect(Object.values(ctrl.getDocument().objects)).toHaveLength(1);

    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it('inserts interactively drawn containers behind existing non-container objects in objectOrder', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const doc = createEmptyBoardDocument({ title: 'Container Z-Order Test' });
    const existingNode = makeNode('existing-node', 200, 200);
    doc.objects[existingNode.id] = existingNode;
    doc.objectOrder.push(existingNode.id);

    const controllerRef = React.createRef<CanvasController>();
    act(() => {
      root.render(
        React.createElement(CanvasViewport, {
          ref: controllerRef,
          document: doc,
          toolState: { ...DEFAULT_TOOL_STATE, activeTool: 'container' },
        }),
      );
    });

    const viewportEl = host.querySelector('[data-tessera-viewport="true"]') as HTMLDivElement;
    const makeMousePtr = (type: string, clientX: number, clientY: number): Event => {
      const ev = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
      });
      Object.defineProperties(ev, {
        pointerId: { value: 21 },
        pointerType: { value: 'mouse' },
        pressure: { value: 0.5 },
        tiltX: { value: 0 },
        tiltY: { value: 0 },
        twist: { value: 0 },
      });
      return ev;
    };

    act(() => {
      viewportEl.dispatchEvent(makeMousePtr('pointerdown', 100, 100));
      viewportEl.dispatchEvent(makeMousePtr('pointermove', 500, 420));
      viewportEl.dispatchEvent(makeMousePtr('pointerup', 500, 420));
    });

    const nextDoc = controllerRef.current!.getDocument();
    expect(nextDoc.objectOrder).toHaveLength(2);
    const createdContainerId = nextDoc.objectOrder[0];
    expect(nextDoc.objects[createdContainerId]?.type).toBe('container');
    expect(nextDoc.objectOrder[1]).toBe('existing-node');

    act(() => {
      root.unmount();
    });
    host.remove();
  });
});
