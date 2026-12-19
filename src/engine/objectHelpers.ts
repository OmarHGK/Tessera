/**
 * Tessera Object Creation, Cloning, Resizing & Inline Text Editing Helpers
 */

import {
  DEFAULT_NODE_PORTS,
  type ArrowObject,
  type BoardDocument,
  type Bounds,
  type CanvasObject,
  type ConnectorObject,
  type ContainerObject,
  type DiagramNodeObject,
  type LineObject,
  type Point,
  type ShapeObject,
  type TextObject,
} from '../types/document';
import type { ToolId, ToolState } from '../types/tools';
import { createId } from '../utils/documentFactory';
import { computeConnectorRoute } from './connectors';
import { normalizeBounds } from './geometry';
import {
  captureTransformSnapshot,
  type ObjectTransformSnapshot,
} from './history/commands';
import type { AnchorPortPosition } from './types';

function clampMin(val: number, min: number): number {
  return val < min ? min : val;
}

/**
 * Deep-clones a list of objects (expanding any included groups' children),
 * assigns brand-new UUIDs, remaps internal group & connector references, and
 * translates everything by `offset`.
 */
export function cloneObjectsWithNewIds(
  doc: BoardDocument,
  sourceIds: readonly string[],
  offset: Point,
  baseZIndex: number,
): { clones: CanvasObject[]; topLevelIds: string[] } {
  const allToClone = new Set<string>();
  const stack = [...sourceIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (allToClone.has(id)) continue;
    const obj = doc.objects[id];
    if (!obj) continue;
    allToClone.add(id);
    if (obj.type === 'group') {
      for (const cid of obj.childIds) {
        if (!allToClone.has(cid)) stack.push(cid);
      }
    }
  }

  // Preserve original render order
  const orderedIds = doc.objectOrder.filter((id) => allToClone.has(id));
  for (const id of allToClone) {
    if (!orderedIds.includes(id)) orderedIds.push(id);
  }

  const idMap = new Map<string, string>();
  for (const id of orderedIds) {
    idMap.set(id, createId());
  }

  const now = new Date().toISOString();
  const clones: CanvasObject[] = [];

  for (let i = 0; i < orderedIds.length; i++) {
    const orig = doc.objects[orderedIds[i]];
    if (!orig) continue;
    const newId = idMap.get(orig.id)!;
    const mappedGroupId = orig.groupId ? idMap.get(orig.groupId) : undefined;
    const base = {
      ...orig,
      id: newId,
      x: orig.x + offset.x,
      y: orig.y + offset.y,
      zIndex: baseZIndex + i,
      groupId: mappedGroupId,
      locked: false,
      createdAt: now,
      updatedAt: now,
    };

    if (base.type === 'ink') {
      clones.push({
        ...base,
        points: base.points.map((p) => ({ ...p })),
        pressureCurve: {
          ...base.pressureCurve,
          points: base.pressureCurve.points
            ? ([
                { ...base.pressureCurve.points[0] },
                { ...base.pressureCurve.points[1] },
                { ...base.pressureCurve.points[2] },
                { ...base.pressureCurve.points[3] },
              ] as [Point, Point, Point, Point])
            : undefined,
        },
        taper: { ...base.taper },
      });
    } else if (base.type === 'line' || base.type === 'arrow') {
      clones.push({
        ...base,
        startPoint: { ...base.startPoint },
        endPoint: { ...base.endPoint },
        controlPoint: base.controlPoint ? { ...base.controlPoint } : undefined,
        label: base.label ? { ...base.label } : undefined,
      });
    } else if (base.type === 'connector') {
      const remappedSrcObj = base.source.objectId
        ? idMap.get(base.source.objectId)
        : undefined;
      const remappedDstObj = base.target.objectId
        ? idMap.get(base.target.objectId)
        : undefined;
      clones.push({
        ...base,
        source: {
          objectId: remappedSrcObj,
          port: remappedSrcObj ? base.source.port : undefined,
          point: {
            x: base.source.point.x + offset.x,
            y: base.source.point.y + offset.y,
          },
        },
        target: {
          objectId: remappedDstObj,
          port: remappedDstObj ? base.target.port : undefined,
          point: {
            x: base.target.point.x + offset.x,
            y: base.target.point.y + offset.y,
          },
        },
        waypoints: base.waypoints?.map((p) => ({
          x: p.x + offset.x,
          y: p.y + offset.y,
        })),
        label: base.label ? { ...base.label } : undefined,
      });
    } else if (base.type === 'group') {
      clones.push({
        ...base,
        childIds: base.childIds
          .map((cid) => idMap.get(cid))
          .filter((cid): cid is string => Boolean(cid)),
      });
    } else if (base.type === 'container') {
      clones.push({
        ...base,
        childIds: base.childIds
          .map((cid) => idMap.get(cid))
          .filter((cid): cid is string => Boolean(cid)),
      });
    } else if (base.type === 'node') {
      clones.push({
        ...base,
        ports: base.ports.map((p) => ({ ...p })),
        tags: base.tags ? [...base.tags] : undefined,
      });
    } else if (base.type === 'shape') {
      clones.push({
        ...base,
        label: base.label ? { ...base.label } : undefined,
      });
    } else {
      clones.push(base);
    }
  }

  const topLevelIds = sourceIds
    .map((id) => idMap.get(id))
    .filter((id): id is string => Boolean(id));

  return { clones, topLevelIds };
}

/**
 * Scales an object's transform snapshot proportionally from `beforeBox` into `afterBox`.
 */
export function computeResizedSnapshot(
  orig: CanvasObject,
  beforeBox: Bounds,
  afterBox: Bounds,
): ObjectTransformSnapshot {
  const base = captureTransformSnapshot(orig);
  const bw = Math.max(1, beforeBox.width);
  const bh = Math.max(1, beforeBox.height);
  const sx = clampMin(afterBox.width, 8) / bw;
  const sy = clampMin(afterBox.height, 8) / bh;

  const relX = orig.x - beforeBox.x;
  const relY = orig.y - beforeBox.y;

  const nextX = afterBox.x + relX * sx;
  const nextY = afterBox.y + relY * sy;
  const nextW = Math.max(4, orig.width * sx);
  const nextH = Math.max(4, orig.height * sy);

  const next: ObjectTransformSnapshot = {
    ...base,
    x: nextX,
    y: nextY,
    width: nextW,
    height: nextH,
  };

  if (orig.type === 'ink') {
    next.points = orig.points.map((p) => ({
      ...p,
      x: p.x * sx,
      y: p.y * sy,
    }));
  } else if (orig.type === 'line' || orig.type === 'arrow') {
    next.startPoint = { x: orig.startPoint.x * sx, y: orig.startPoint.y * sy };
    next.endPoint = { x: orig.endPoint.x * sx, y: orig.endPoint.y * sy };
    if (orig.controlPoint) {
      next.controlPoint = { x: orig.controlPoint.x * sx, y: orig.controlPoint.y * sy };
    }
  } else if (orig.type === 'connector') {
    const mapWorld = (pt: Point): Point => ({
      x: afterBox.x + (pt.x - beforeBox.x) * sx,
      y: afterBox.y + (pt.y - beforeBox.y) * sy,
    });
    next.source = {
      ...orig.source,
      point: mapWorld(orig.source.point),
    };
    next.target = {
      ...orig.target,
      point: mapWorld(orig.target.point),
    };
    if (orig.waypoints) {
      next.waypoints = orig.waypoints.map(mapWorld);
    }
  }

  return next;
}

/**
 * Creates a draft or finalized CanvasObject while dragging with a creation tool.
 */
export function createDraftObjectForTool(
  tool: ToolId,
  startWorld: Point,
  currentWorld: Point,
  shiftKey: boolean,
  toolState: ToolState,
  doc: BoardDocument,
  id: string,
  snappedStartPort?: { objectId: string; port: AnchorPortPosition } | null,
  snappedEndPort?: { objectId: string; port: AnchorPortPosition } | null,
): CanvasObject | null {
  const now = new Date().toISOString();
  const zIndex = doc.objectOrder.length;
  const layerId = doc.layers[0]?.id ?? 'layer-default';

  let endPt = { ...currentWorld };
  if (shiftKey && (tool === 'shape' || tool === 'node' || tool === 'container')) {
    const dx = currentWorld.x - startWorld.x;
    const dy = currentWorld.y - startWorld.y;
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    endPt = {
      x: startWorld.x + Math.sign(dx || 1) * side,
      y: startWorld.y + Math.sign(dy || 1) * side,
    };
  } else if (shiftKey && (tool === 'line' || tool === 'arrow')) {
    // Snap angle to 15-degree increments
    const dx = currentWorld.x - startWorld.x;
    const dy = currentWorld.y - startWorld.y;
    const len = Math.hypot(dx, dy);
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
    endPt = {
      x: startWorld.x + Math.cos(angle) * len,
      y: startWorld.y + Math.sin(angle) * len,
    };
  }

  const box = normalizeBounds(startWorld, endPt);

  switch (tool) {
    case 'shape': {
      const cfg = toolState.shape;
      const obj: ShapeObject = {
        id,
        type: 'shape',
        x: box.x,
        y: box.y,
        width: Math.max(1, box.width),
        height: Math.max(1, box.height),
        rotation: 0,
        zIndex,
        layerId,
        locked: false,
        visible: true,
        opacity: cfg.opacity,
        createdAt: now,
        updatedAt: now,
        shapeKind: cfg.shapeKind,
        polygonSides: cfg.polygonSides,
        fill: cfg.fill,
        stroke: cfg.stroke,
        strokeWidth: cfg.strokeWidth,
        strokeStyle: cfg.strokeStyle,
        cornerRadius: cfg.cornerRadius,
      };
      return obj;
    }

    case 'line':
    case 'arrow': {
      const cfg = tool === 'arrow' ? toolState.arrow : toolState.line;
      const minX = Math.min(startWorld.x, endPt.x);
      const minY = Math.min(startWorld.y, endPt.y);
      const w = Math.max(1, Math.abs(endPt.x - startWorld.x));
      const h = Math.max(1, Math.abs(endPt.y - startWorld.y));
      const base = {
        id,
        x: minX,
        y: minY,
        width: w,
        height: h,
        rotation: 0,
        zIndex,
        layerId,
        locked: false,
        visible: true,
        opacity: cfg.opacity,
        createdAt: now,
        updatedAt: now,
        startPoint: { x: startWorld.x - minX, y: startWorld.y - minY },
        endPoint: { x: endPt.x - minX, y: endPt.y - minY },
        stroke: cfg.stroke,
        strokeWidth: cfg.strokeWidth,
        strokeStyle: cfg.strokeStyle,
        startArrowhead: cfg.startArrowhead,
        endArrowhead: cfg.endArrowhead,
      };
      return tool === 'arrow'
        ? ({ ...base, type: 'arrow' } as ArrowObject)
        : ({ ...base, type: 'line' } as LineObject);
    }

    case 'connector': {
      const cfg = toolState.connector;
      const source = snappedStartPort
        ? {
            objectId: snappedStartPort.objectId,
            port: snappedStartPort.port.id,
            point: { ...snappedStartPort.port.point },
          }
        : { point: { ...startWorld } };
      const target = snappedEndPort
        ? {
            objectId: snappedEndPort.objectId,
            port: snappedEndPort.port.id,
            point: { ...snappedEndPort.port.point },
          }
        : { point: { ...endPt } };

      const draft: ConnectorObject = {
        id,
        type: 'connector',
        x: Math.min(source.point.x, target.point.x),
        y: Math.min(source.point.y, target.point.y),
        width: Math.max(1, Math.abs(target.point.x - source.point.x)),
        height: Math.max(1, Math.abs(target.point.y - source.point.y)),
        rotation: 0,
        zIndex,
        layerId,
        locked: false,
        visible: true,
        opacity: 1,
        createdAt: now,
        updatedAt: now,
        connectorStyle: cfg.connectorStyle,
        source,
        target,
        startArrow: cfg.startArrow,
        endArrow: cfg.endArrow,
        stroke: cfg.stroke,
        strokeWidth: cfg.strokeWidth,
        strokeStyle: cfg.strokeStyle,
      };
      const route = computeConnectorRoute(draft, doc.objects);
      draft.x = route.bounds.x;
      draft.y = route.bounds.y;
      draft.width = Math.max(1, route.bounds.width);
      draft.height = Math.max(1, route.bounds.height);
      return draft;
    }

    case 'node': {
      const cfg = toolState.node;
      const defaultTitles: Record<DiagramNodeObject['nodeKind'], string> = {
        process: 'Process Step',
        decision: 'Decision?',
        terminal: 'Start / End',
        data: 'Input / Data',
        database: 'Database',
        document: 'Document',
        card: 'Concept Card',
        note: 'Note',
      };
      const obj: DiagramNodeObject = {
        id,
        type: 'node',
        x: box.x,
        y: box.y,
        width: Math.max(1, box.width),
        height: Math.max(1, box.height),
        rotation: 0,
        zIndex,
        layerId,
        locked: false,
        visible: true,
        opacity: 1,
        createdAt: now,
        updatedAt: now,
        nodeKind: cfg.nodeKind,
        title: defaultTitles[cfg.nodeKind] || 'Node',
        headerColor: cfg.headerColor,
        fill: cfg.fill,
        stroke: cfg.stroke,
        strokeWidth: cfg.strokeWidth,
        cornerRadius: cfg.cornerRadius,
        ports: DEFAULT_NODE_PORTS.map((p) => ({ ...p })),
      };
      return obj;
    }

    case 'container': {
      const cfg = toolState.container;
      const obj: ContainerObject = {
        id,
        type: 'container',
        x: box.x,
        y: box.y,
        width: Math.max(1, box.width),
        height: Math.max(1, box.height),
        rotation: 0,
        zIndex,
        layerId,
        locked: false,
        visible: true,
        opacity: 1,
        createdAt: now,
        updatedAt: now,
        title: 'Section Frame',
        fill: cfg.fill,
        stroke: cfg.stroke,
        strokeWidth: cfg.strokeWidth,
        strokeStyle: cfg.strokeStyle,
        cornerRadius: cfg.cornerRadius,
        padding: cfg.padding,
        childIds: [],
      };
      return obj;
    }

    case 'text': {
      const cfg = toolState.text;
      const obj: TextObject = {
        id,
        type: 'text',
        x: box.x,
        y: box.y,
        width: Math.max(160, box.width),
        height: Math.max(44, box.height),
        rotation: 0,
        zIndex,
        layerId,
        locked: false,
        visible: true,
        opacity: 1,
        createdAt: now,
        updatedAt: now,
        content: '',
        fontFamily: cfg.fontFamily,
        fontSize: cfg.fontSize,
        fontWeight: cfg.fontWeight,
        align: cfg.align,
        color: cfg.color,
        backgroundColor: cfg.backgroundColor,
        padding: cfg.padding,
        autoHeight: true,
      };
      return obj;
    }

    default:
      return null;
  }
}

export interface InlineEditDescriptor {
  objectId: string;
  initialValue: string;
  multiline: boolean;
  worldRect: Bounds;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  textAlign: 'left' | 'center' | 'right';
  color: string;
  backgroundColor: string;
  padding: number;
}

export function getInlineEditDescriptor(
  obj: CanvasObject,
  doc: BoardDocument,
): InlineEditDescriptor | null {
  if (obj.locked) return null;

  switch (obj.type) {
    case 'text':
      return {
        objectId: obj.id,
        initialValue: obj.content,
        multiline: true,
        worldRect: {
          x: obj.x,
          y: obj.y,
          width: Math.max(160, obj.width),
          height: Math.max(40, obj.height),
        },
        fontFamily: obj.fontFamily || 'Inter, sans-serif',
        fontSize: obj.fontSize || 16,
        fontWeight: obj.fontWeight || 400,
        textAlign: obj.align || 'left',
        color: obj.color || '#1C2430',
        backgroundColor: obj.backgroundColor || 'rgba(255, 255, 255, 0.92)',
        padding: obj.padding ?? 8,
      };

    case 'shape':
      return {
        objectId: obj.id,
        initialValue: obj.label?.text ?? '',
        multiline: true,
        worldRect: {
          x: obj.x + 8,
          y: obj.y + 8,
          width: Math.max(80, obj.width - 16),
          height: Math.max(36, obj.height - 16),
        },
        fontFamily: obj.label?.fontFamily || 'Inter, sans-serif',
        fontSize: obj.label?.fontSize ?? 14,
        fontWeight: obj.label?.fontWeight ?? 500,
        textAlign: obj.label?.align ?? 'center',
        color: obj.label?.color || '#1E293B',
        backgroundColor: 'rgba(255, 255, 255, 0.92)',
        padding: 6,
      };

    case 'node':
      return {
        objectId: obj.id,
        initialValue: obj.title,
        multiline: false,
        worldRect: {
          x: obj.x + 8,
          y: obj.y + 6,
          width: Math.max(100, obj.width - 16),
          height: Math.min(40, Math.max(28, obj.height - 12)),
        },
        fontFamily: 'Inter, sans-serif',
        fontSize: 13,
        fontWeight: 600,
        textAlign:
          obj.nodeKind === 'decision' || obj.nodeKind === 'terminal'
            ? 'center'
            : 'left',
        color: '#17191C',
        backgroundColor: 'rgba(255, 255, 255, 0.96)',
        padding: 4,
      };

    case 'container':
      return {
        objectId: obj.id,
        initialValue: obj.title,
        multiline: false,
        worldRect: {
          x: obj.x + 8,
          y: obj.y + 4,
          width: Math.max(140, Math.min(280, obj.width - 16)),
          height: 28,
        },
        fontFamily: 'Inter, sans-serif',
        fontSize: 12,
        fontWeight: 600,
        textAlign: 'left',
        color: '#1E293B',
        backgroundColor: 'rgba(255, 255, 255, 0.96)',
        padding: 4,
      };

    case 'connector': {
      const route = computeConnectorRoute(obj, doc.objects);
      return {
        objectId: obj.id,
        initialValue: obj.label?.text ?? '',
        multiline: false,
        worldRect: {
          x: route.labelPosition.x - 75,
          y: route.labelPosition.y - 16,
          width: 150,
          height: 32,
        },
        fontFamily: obj.label?.fontFamily || 'Inter, sans-serif',
        fontSize: obj.label?.fontSize ?? 12,
        fontWeight: obj.label?.fontWeight ?? 500,
        textAlign: 'center',
        color: obj.label?.color || '#1E293B',
        backgroundColor: 'rgba(255, 255, 255, 0.96)',
        padding: 4,
      };
    }

    case 'line':
    case 'arrow': {
      const mx = obj.x + (obj.startPoint.x + obj.endPoint.x) * 0.5;
      const my = obj.y + (obj.startPoint.y + obj.endPoint.y) * 0.5;
      return {
        objectId: obj.id,
        initialValue: obj.label?.text ?? '',
        multiline: false,
        worldRect: {
          x: mx - 75,
          y: my - 16,
          width: 150,
          height: 32,
        },
        fontFamily: obj.label?.fontFamily || 'Inter, sans-serif',
        fontSize: obj.label?.fontSize ?? 12,
        fontWeight: obj.label?.fontWeight ?? 500,
        textAlign: 'center',
        color: obj.label?.color || '#1E293B',
        backgroundColor: 'rgba(255, 255, 255, 0.96)',
        padding: 4,
      };
    }

    default:
      return null;
  }
}

export function buildInlineTextCommitPatch(
  obj: CanvasObject,
  value: string,
): Partial<CanvasObject> {
  switch (obj.type) {
    case 'text':
      return { content: value } as Partial<TextObject>;
    case 'node':
      return { title: value.trim() || 'Node' } as Partial<DiagramNodeObject>;
    case 'container':
      return { title: value.trim() || 'Frame' } as Partial<ContainerObject>;
    case 'shape':
    case 'connector':
    case 'line':
    case 'arrow': {
      const trimmed = value.trim();
      return {
        label: trimmed
          ? {
              ...(obj.label ?? {}),
              text: trimmed,
            }
          : undefined,
      } as Partial<ShapeObject>;
    }
    default:
      return {};
  }
}
