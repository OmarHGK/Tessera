import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NODE_PORTS,
  DEFAULT_PEN_SETTINGS,
  type BoardDocument,
  type ConnectorObject,
  type ContainerObject,
  type DiagramNodeObject,
  type ShapeObject,
} from '../../src/types';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';
import {
  SpatialIndex,
  computeConnectorRoute,
  createInkObjectFromPoints,
  getObjectAnchorPorts,
  hitTestEraserSegment,
  hitTestLasso,
  hitTestPoint,
  syncBoundConnectors,
} from '../../src/engine';

function makeNode(id: string, x: number, y: number, w = 160, h = 80): DiagramNodeObject {
  const now = new Date().toISOString();
  return {
    id,
    type: 'node',
    x,
    y,
    width: w,
    height: h,
    rotation: 0,
    zIndex: 0,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    nodeKind: 'process',
    title: id,
    headerColor: '#2563EB',
    fill: '#FFFFFF',
    stroke: '#CBD5E1',
    ports: DEFAULT_NODE_PORTS.map((p) => ({ ...p })),
  };
}

function makeConnector(
  id: string,
  style: ConnectorObject['connectorStyle'],
  srcId: string,
  srcPort: string,
  dstId: string,
  dstPort: string,
): ConnectorObject {
  const now = new Date().toISOString();
  return {
    id,
    type: 'connector',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    zIndex: 2,
    locked: false,
    visible: true,
    opacity: 1,
    createdAt: now,
    updatedAt: now,
    connectorStyle: style,
    source: { objectId: srcId, port: srcPort, point: { x: 0, y: 0 } },
    target: { objectId: dstId, port: dstPort, point: { x: 0, y: 0 } },
    startArrow: 'none',
    endArrow: 'filled-arrow',
    stroke: '#475569',
    strokeWidth: 2,
    strokeStyle: 'solid',
  };
}

describe('Connector Port Binding & Dynamic Routing', () => {
  it('resolves ports accurately and computes straight, elbow, and curved routes', () => {
    const nodeA = makeNode('node-a', 0, 0, 160, 80); // right port = (160, 40)
    const nodeB = makeNode('node-b', 360, 120, 160, 80); // left port = (360, 160)
    const objects = { [nodeA.id]: nodeA, [nodeB.id]: nodeB };

    const portsA = getObjectAnchorPorts(nodeA);
    expect(portsA).toHaveLength(4);
    expect(portsA.find((p) => p.id === 'right')?.point).toEqual({ x: 160, y: 40 });

    // Straight route with auto ports
    const straight = makeConnector('c-straight', 'straight', 'node-a', 'auto', 'node-b', 'auto');
    const rStraight = computeConnectorRoute(straight, objects);
    expect(rStraight.start).toEqual({ x: 160, y: 40 });
    expect(rStraight.end).toEqual({ x: 360, y: 160 });
    expect(rStraight.points).toHaveLength(2);

    // Elbow route must produce strictly orthogonal Manhattan segments
    const elbow = makeConnector('c-elbow', 'elbow', 'node-a', 'right', 'node-b', 'left');
    const rElbow = computeConnectorRoute(elbow, objects);
    expect(rElbow.points.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < rElbow.points.length - 1; i++) {
      const dx = Math.abs(rElbow.points[i + 1].x - rElbow.points[i].x);
      const dy = Math.abs(rElbow.points[i + 1].y - rElbow.points[i].y);
      expect(Math.min(dx, dy)).toBeLessThan(0.01);
    }

    // Curved route produces cubic Bezier segments and dense polyline
    const curved = makeConnector('c-curved', 'curved', 'node-a', 'right', 'node-b', 'left');
    const rCurved = computeConnectorRoute(curved, objects);
    expect(rCurved.bezierSegments).toHaveLength(1);
    expect(rCurved.points.length).toBeGreaterThan(15);
    expect(rCurved.endAngle).toBeCloseTo(0, 2); // enters left port pointing right (+X)
  });

  it('re-routes bound connectors automatically when connected nodes move', () => {
    const nodeA = makeNode('node-a', 0, 0, 160, 80);
    const nodeB = makeNode('node-b', 300, 0, 160, 80);
    const conn = makeConnector('conn-1', 'elbow', 'node-a', 'right', 'node-b', 'left');
    const objects = { [nodeA.id]: nodeA, [nodeB.id]: nodeB, [conn.id]: conn };

    const movedB: DiagramNodeObject = { ...nodeB, x: 500, y: 240 };
    const nextObjects = { ...objects, [nodeB.id]: movedB };

    const synced = syncBoundConnectors(nextObjects, new Set([nodeB.id]));
    expect(synced['conn-1']).toBeDefined();
    expect(synced['conn-1'].source.point).toEqual({ x: 160, y: 40 });
    expect(synced['conn-1'].target.point).toEqual({ x: 500, y: 280 });
  });
});

describe('Hit-Testing, Freeform Lasso Selection & Stroke Eraser', () => {
  function createScene(): { doc: BoardDocument; index: SpatialIndex } {
    const doc = createEmptyBoardDocument({ title: 'Hit Test Board' });
    const pen = DEFAULT_PEN_SETTINGS.ballpoint;

    const strokeInside = createInkObjectFromPoints(
      [
        { x: 100, y: 100, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 0 },
        { x: 180, y: 120, pressure: 0.6, tiltX: 0, tiltY: 0, timestamp: 16 },
      ],
      pen,
      0,
    );
    strokeInside.id = 'stroke-in';

    const strokeOutside = createInkObjectFromPoints(
      [
        { x: 600, y: 600, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 0 },
        { x: 680, y: 620, pressure: 0.6, tiltX: 0, tiltY: 0, timestamp: 16 },
      ],
      pen,
      1,
    );
    strokeOutside.id = 'stroke-out';

    const shapeInside: ShapeObject = {
      id: 'shape-in',
      type: 'shape',
      x: 120,
      y: 160,
      width: 80,
      height: 60,
      rotation: 0,
      zIndex: 2,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      shapeKind: 'rectangle',
      fill: '#FFFFFF',
      stroke: '#334155',
      strokeWidth: 2,
      strokeStyle: 'solid',
      cornerRadius: 0,
    };

    const lockedStroke = createInkObjectFromPoints(
      [
        { x: 100, y: 110, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 0 },
        { x: 180, y: 130, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 16 },
      ],
      pen,
      3,
    );
    lockedStroke.id = 'stroke-locked';
    lockedStroke.locked = true;

    for (const obj of [strokeInside, strokeOutside, shapeInside, lockedStroke]) {
      doc.objects[obj.id] = obj;
      doc.objectOrder.push(obj.id);
    }

    const index = new SpatialIndex();
    index.rebuild(doc);
    return { doc, index };
  }

  it('selects enclosed strokes & objects with freeform lasso polygon while excluding outside & locked items', () => {
    const { doc, index } = createScene();
    const lasso = [
      { x: 50, y: 50 },
      { x: 260, y: 60 },
      { x: 250, y: 260 },
      { x: 60, y: 250 },
    ];

    const hits = hitTestLasso(doc, index, lasso);
    expect(hits).toContain('stroke-in');
    expect(hits).toContain('shape-in');
    expect(hits).not.toContain('stroke-out');
    expect(hits).not.toContain('stroke-locked');
  });

  it('detects eraser intersections accurately in stroke-only vs object mode and respects locks', () => {
    const { doc, index } = createScene();

    // Swipe right through stroke-in, stroke-locked, and shape-in
    const strokeOnlyHits = hitTestEraserSegment(
      doc,
      index,
      { x: 140, y: 80 },
      { x: 140, y: 200 },
      12,
      true,
    );
    expect(strokeOnlyHits).toContain('stroke-in');
    expect(strokeOnlyHits).not.toContain('shape-in');
    expect(strokeOnlyHits).not.toContain('stroke-locked');
    expect(strokeOnlyHits).not.toContain('stroke-out');

    const objectModeHits = hitTestEraserSegment(
      doc,
      index,
      { x: 140, y: 80 },
      { x: 140, y: 200 },
      12,
      false,
    );
    expect(objectModeHits).toContain('stroke-in');
    expect(objectModeHits).toContain('shape-in');
    expect(objectModeHits).not.toContain('stroke-locked');
  });

  it('hitTestPoint picks topmost unlocked object accurately', () => {
    const { doc, index } = createScene();
    const hitShape = hitTestPoint(doc, index, { x: 150, y: 185 }, 1);
    expect(hitShape?.id).toBe('shape-in');

    const hitStroke = hitTestPoint(doc, index, { x: 140, y: 110 }, 1);
    expect(hitStroke?.id).toBe('stroke-in'); // skips lockedStroke by default

    const miss = hitTestPoint(doc, index, { x: 400, y: 400 }, 1);
    expect(miss).toBeNull();
  });

  it('prioritizes shapes inside a container over container interior while keeping header/border/empty interior selectable', () => {
    const { doc, index } = createScene();
    const container: ContainerObject = {
      id: 'frame-over',
      type: 'container',
      x: 80,
      y: 80,
      width: 300,
      height: 220,
      rotation: 0,
      zIndex: 99,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      title: 'Frame Over Existing',
      fill: 'rgba(241, 245, 249, 0.5)',
      stroke: '#94A3B8',
      strokeWidth: 2,
      padding: 20,
      childIds: [],
    };
    // Intentionally append container ABOVE shape-in in objectOrder
    doc.objects[container.id] = container;
    doc.objectOrder.push(container.id);
    index.rebuild(doc);

    // Clicking shape inside container selects shape-in (not blocked by container interior!)
    expect(hitTestPoint(doc, index, { x: 150, y: 185 }, 1)?.id).toBe('shape-in');
    // Clicking container header bar selects container
    expect(hitTestPoint(doc, index, { x: 140, y: 95 }, 1)?.id).toBe('frame-over');
    // Clicking container border selects container
    expect(hitTestPoint(doc, index, { x: 380, y: 185 }, 1)?.id).toBe('frame-over');
    // Clicking empty space inside container selects container
    expect(hitTestPoint(doc, index, { x: 300, y: 240 }, 1)?.id).toBe('frame-over');
  });
});
