/**
 * Tessera Reversible Canvas Commands (Command-Pattern Undo/Redo)
 *
 * Every canvas mutation is encapsulated as a lightweight, deterministic,
 * reversible command storing ONLY minimal before/after deltas (never whole
 * board snapshots). Moving or deleting objects bound to connectors bundles
 * connector updates atomically inside a single `BatchCommand`.
 */

import type {
  BoardBackground,
  BoardDocument,
  CanvasObject,
  ConnectorEndpoint,
  GroupObject,
  InkPoint,
  Point,
} from '../../types/document';
import { createId } from '../../utils/documentFactory';
import { syncBoundConnectors } from '../connectors';
import type { CanvasCommand } from '../types';

function withDocMeta(
  doc: BoardDocument,
  objects: Record<string, CanvasObject>,
  objectOrder: string[],
  now = new Date().toISOString(),
): BoardDocument {
  return {
    ...doc,
    updatedAt: now,
    objects,
    objectOrder,
    metadata: {
      ...doc.metadata,
      objectCount: Object.keys(objects).length,
    },
  };
}

function cloneObjectShallow<T extends CanvasObject>(obj: T): T {
  const copy = { ...obj } as T;
  if (copy.type === 'connector') {
    copy.source = { ...copy.source, point: { ...copy.source.point } };
    copy.target = { ...copy.target, point: { ...copy.target.point } };
    if (copy.waypoints) {
      copy.waypoints = copy.waypoints.map((p) => ({ ...p }));
    }
  } else if (copy.type === 'line' || copy.type === 'arrow') {
    copy.startPoint = { ...copy.startPoint };
    copy.endPoint = { ...copy.endPoint };
    if (copy.controlPoint) copy.controlPoint = { ...copy.controlPoint };
  } else if (copy.type === 'group') {
    copy.childIds = [...copy.childIds];
  } else if (copy.type === 'container') {
    copy.childIds = [...copy.childIds];
  }
  return copy;
}

// ---------------------------------------------------------------------------
// 1. AddObjectsCommand
// ---------------------------------------------------------------------------

export class AddObjectsCommand implements CanvasCommand {
  readonly id = createId();
  readonly label: string;
  readonly timestamp = Date.now();
  private readonly items: Array<{ object: CanvasObject; orderIndex?: number }>;

  constructor(
    objects: readonly CanvasObject[],
    label = 'Add Objects',
    orderIndices?: readonly number[],
  ) {
    this.label = label;
    this.items = objects.map((obj, idx) => ({
      object: cloneObjectShallow(obj),
      orderIndex: orderIndices?.[idx],
    }));
  }

  execute(doc: BoardDocument): BoardDocument {
    const nextObjects = { ...doc.objects };
    const nextOrder = [...doc.objectOrder];
    const existingSet = new Set(nextOrder);

    for (const item of this.items) {
      const copy = cloneObjectShallow(item.object);
      nextObjects[copy.id] = copy;
      if (!existingSet.has(copy.id)) {
        if (
          item.orderIndex !== undefined &&
          item.orderIndex >= 0 &&
          item.orderIndex <= nextOrder.length
        ) {
          nextOrder.splice(item.orderIndex, 0, copy.id);
        } else {
          nextOrder.push(copy.id);
        }
        existingSet.add(copy.id);
      }
    }

    for (const item of this.items) {
      const idx = nextOrder.indexOf(item.object.id);
      if (idx >= 0 && nextObjects[item.object.id]) {
        nextObjects[item.object.id] = {
          ...nextObjects[item.object.id],
          zIndex: idx,
        };
      }
    }

    return withDocMeta(doc, nextObjects, nextOrder);
  }

  undo(doc: BoardDocument): BoardDocument {
    const removeSet = new Set(this.items.map((i) => i.object.id));
    const nextObjects = { ...doc.objects };
    for (const id of removeSet) {
      delete nextObjects[id];
    }
    const nextOrder = doc.objectOrder.filter((id) => !removeSet.has(id));
    return withDocMeta(doc, nextObjects, nextOrder);
  }
}

// ---------------------------------------------------------------------------
// 2. DeleteObjectsCommand
// ---------------------------------------------------------------------------

export interface DeletedObjectRecord {
  object: CanvasObject;
  orderIndex: number;
}

export class DeleteObjectsCommand implements CanvasCommand {
  readonly id = createId();
  readonly label: string;
  readonly timestamp = Date.now();
  private readonly deleted: DeletedObjectRecord[];

  constructor(records: readonly DeletedObjectRecord[], label = 'Delete Objects') {
    this.label = label;
    // Sort ascending by original orderIndex so undo restores exact order
    this.deleted = [...records]
      .sort((a, b) => a.orderIndex - b.orderIndex)
      .map((r) => ({
        object: cloneObjectShallow(r.object),
        orderIndex: r.orderIndex,
      }));
  }

  static fromIds(
    doc: BoardDocument,
    ids: readonly string[],
    label = 'Delete Objects',
  ): DeleteObjectsCommand {
    const idSet = new Set(ids);
    const records: DeletedObjectRecord[] = [];
    for (const id of idSet) {
      const obj = doc.objects[id];
      if (!obj) continue;
      const orderIndex = doc.objectOrder.indexOf(id);
      records.push({
        object: obj,
        orderIndex: orderIndex >= 0 ? orderIndex : doc.objectOrder.length,
      });
    }
    return new DeleteObjectsCommand(records, label);
  }

  execute(doc: BoardDocument): BoardDocument {
    const removeSet = new Set(this.deleted.map((r) => r.object.id));
    const nextObjects = { ...doc.objects };
    for (const id of removeSet) {
      delete nextObjects[id];
    }
    const nextOrder = doc.objectOrder.filter((id) => !removeSet.has(id));
    return withDocMeta(doc, nextObjects, nextOrder);
  }

  undo(doc: BoardDocument): BoardDocument {
    const nextObjects = { ...doc.objects };
    const nextOrder = [...doc.objectOrder];
    const existingSet = new Set(nextOrder);

    for (const rec of this.deleted) {
      const restored = cloneObjectShallow(rec.object);
      nextObjects[restored.id] = restored;
      if (!existingSet.has(restored.id)) {
        const clampedIndex = Math.max(0, Math.min(nextOrder.length, rec.orderIndex));
        nextOrder.splice(clampedIndex, 0, restored.id);
        existingSet.add(restored.id);
      }
    }

    return withDocMeta(doc, nextObjects, nextOrder);
  }
}

// ---------------------------------------------------------------------------
// 3. TransformObjectsCommand
// ---------------------------------------------------------------------------

export interface ObjectTransformSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  points?: InkPoint[];
  startPoint?: Point;
  endPoint?: Point;
  controlPoint?: Point;
  source?: ConnectorEndpoint;
  target?: ConnectorEndpoint;
  waypoints?: Point[];
}

export interface ObjectTransformEntry {
  id: string;
  before: ObjectTransformSnapshot;
  after: ObjectTransformSnapshot;
}

export function captureTransformSnapshot(
  obj: CanvasObject,
): ObjectTransformSnapshot {
  const snap: ObjectTransformSnapshot = {
    x: obj.x,
    y: obj.y,
    width: obj.width,
    height: obj.height,
    rotation: obj.rotation,
  };
  if (obj.type === 'ink') {
    snap.points = obj.points.map((p) => ({ ...p }));
  } else if (obj.type === 'line' || obj.type === 'arrow') {
    snap.startPoint = { ...obj.startPoint };
    snap.endPoint = { ...obj.endPoint };
    if (obj.controlPoint) snap.controlPoint = { ...obj.controlPoint };
  } else if (obj.type === 'connector') {
    snap.source = { ...obj.source, point: { ...obj.source.point } };
    snap.target = { ...obj.target, point: { ...obj.target.point } };
    if (obj.waypoints) snap.waypoints = obj.waypoints.map((p) => ({ ...p }));
  }
  return snap;
}

function applyTransformSnapshot(
  obj: CanvasObject,
  snap: ObjectTransformSnapshot,
  now: string,
): CanvasObject {
  const base = {
    ...obj,
    x: snap.x,
    y: snap.y,
    width: snap.width,
    height: snap.height,
    rotation: snap.rotation,
    updatedAt: now,
  };
  if (base.type === 'ink' && snap.points) {
    return { ...base, points: snap.points.map((p) => ({ ...p })) };
  }
  if ((base.type === 'line' || base.type === 'arrow') && snap.startPoint && snap.endPoint) {
    return {
      ...base,
      startPoint: { ...snap.startPoint },
      endPoint: { ...snap.endPoint },
      controlPoint: snap.controlPoint ? { ...snap.controlPoint } : undefined,
    };
  }
  if (base.type === 'connector' && snap.source && snap.target) {
    return {
      ...base,
      source: { ...snap.source, point: { ...snap.source.point } },
      target: { ...snap.target, point: { ...snap.target.point } },
      waypoints: snap.waypoints ? snap.waypoints.map((p) => ({ ...p })) : undefined,
    };
  }
  return base;
}

export class TransformObjectsCommand implements CanvasCommand {
  readonly id = createId();
  readonly label: string;
  readonly timestamp = Date.now();
  private readonly entries: ObjectTransformEntry[];

  constructor(entries: readonly ObjectTransformEntry[], label = 'Transform Objects') {
    this.label = label;
    this.entries = entries.map((e) => ({
      id: e.id,
      before: { ...e.before },
      after: { ...e.after },
    }));
  }

  execute(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    for (const entry of this.entries) {
      const existing = nextObjects[entry.id];
      if (!existing) continue;
      nextObjects[entry.id] = applyTransformSnapshot(existing, entry.after, now);
    }
    return withDocMeta(doc, nextObjects, doc.objectOrder, now);
  }

  undo(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    for (const entry of this.entries) {
      const existing = nextObjects[entry.id];
      if (!existing) continue;
      nextObjects[entry.id] = applyTransformSnapshot(existing, entry.before, now);
    }
    return withDocMeta(doc, nextObjects, doc.objectOrder, now);
  }
}

// ---------------------------------------------------------------------------
// 4. UpdateObjectsCommand (minimal key-diff property edits)
// ---------------------------------------------------------------------------

export interface ObjectPatchEntry {
  id: string;
  before: Partial<CanvasObject>;
  after: Partial<CanvasObject>;
}

export class UpdateObjectsCommand implements CanvasCommand {
  readonly id = createId();
  readonly label: string;
  readonly timestamp: number;
  readonly entries: ObjectPatchEntry[];

  constructor(
    entries: readonly ObjectPatchEntry[],
    label = 'Update Objects',
    timestamp = Date.now(),
  ) {
    this.label = label;
    this.timestamp = timestamp;
    this.entries = entries.map((e) => ({
      id: e.id,
      before: { ...e.before },
      after: { ...e.after },
    }));
  }

  static fromPatches(
    doc: BoardDocument,
    patches: Record<string, Partial<CanvasObject>>,
    label = 'Update Objects',
  ): UpdateObjectsCommand {
    const entries: ObjectPatchEntry[] = [];
    for (const id of Object.keys(patches)) {
      const existing = doc.objects[id];
      const patch = patches[id];
      if (!existing || !patch) continue;

      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const existingRec = existing as unknown as Record<string, unknown>;
      for (const key of Object.keys(patch)) {
        if (key === 'id' || key === 'type') continue;
        before[key] = existingRec[key];
        after[key] = (patch as Record<string, unknown>)[key];
      }
      if (Object.keys(after).length > 0) {
        entries.push({
          id,
          before: before as Partial<CanvasObject>,
          after: after as Partial<CanvasObject>,
        });
      }
    }
    return new UpdateObjectsCommand(entries, label);
  }

  execute(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    for (const entry of this.entries) {
      const existing = nextObjects[entry.id];
      if (!existing) continue;
      nextObjects[entry.id] = {
        ...existing,
        ...entry.after,
        updatedAt: now,
      } as CanvasObject;
    }
    return withDocMeta(doc, nextObjects, doc.objectOrder, now);
  }

  undo(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    for (const entry of this.entries) {
      const existing = nextObjects[entry.id];
      if (!existing) continue;
      nextObjects[entry.id] = {
        ...existing,
        ...entry.before,
        updatedAt: now,
      } as CanvasObject;
    }
    return withDocMeta(doc, nextObjects, doc.objectOrder, now);
  }

  canMerge(next: CanvasCommand): boolean {
    if (!(next instanceof UpdateObjectsCommand)) return false;
    if (next.timestamp - this.timestamp > 600) return false;
    if (next.entries.length !== this.entries.length) return false;
    for (let i = 0; i < this.entries.length; i++) {
      if (this.entries[i].id !== next.entries[i].id) return false;
      const keysA = Object.keys(this.entries[i].after).sort().join(',');
      const keysB = Object.keys(next.entries[i].after).sort().join(',');
      if (keysA !== keysB) return false;
    }
    return true;
  }

  merge(next: CanvasCommand): CanvasCommand {
    if (!(next instanceof UpdateObjectsCommand)) return next;
    const mergedEntries: ObjectPatchEntry[] = this.entries.map((entry, idx) => ({
      id: entry.id,
      before: { ...entry.before },
      after: { ...entry.after, ...next.entries[idx].after },
    }));
    return new UpdateObjectsCommand(mergedEntries, next.label, next.timestamp);
  }
}

// ---------------------------------------------------------------------------
// 5. ReorderObjectsCommand (O(k) index-pair storage, never full-doc snapshot)
// ---------------------------------------------------------------------------

export type ReorderDirection =
  | 'bringToFront'
  | 'bringForward'
  | 'sendBackward'
  | 'sendToBack';

export interface ReorderPlacement {
  id: string;
  index: number;
}

export class ReorderObjectsCommand implements CanvasCommand {
  readonly id = createId();
  readonly label: string;
  readonly timestamp = Date.now();
  private readonly beforePlacements: ReorderPlacement[];
  private readonly afterPlacements: ReorderPlacement[];

  constructor(
    beforePlacements: readonly ReorderPlacement[],
    afterPlacements: readonly ReorderPlacement[],
    label = 'Reorder Layer',
  ) {
    this.label = label;
    this.beforePlacements = [...beforePlacements].sort((a, b) => a.index - b.index);
    this.afterPlacements = [...afterPlacements].sort((a, b) => a.index - b.index);
  }

  static compute(
    doc: BoardDocument,
    ids: readonly string[],
    direction: ReorderDirection,
  ): ReorderObjectsCommand | null {
    const order = [...doc.objectOrder];
    const targetSet = new Set(ids.filter((id) => doc.objects[id] !== undefined));
    if (targetSet.size === 0 || order.length <= 1) return null;

    const beforePlacements: ReorderPlacement[] = [];
    for (let i = 0; i < order.length; i++) {
      if (targetSet.has(order[i])) {
        beforePlacements.push({ id: order[i], index: i });
      }
    }
    if (beforePlacements.length === 0) return null;

    const nextOrder = [...order];
    if (direction === 'bringToFront') {
      const moved = nextOrder.filter((id) => targetSet.has(id));
      const rest = nextOrder.filter((id) => !targetSet.has(id));
      nextOrder.splice(0, nextOrder.length, ...rest, ...moved);
    } else if (direction === 'sendToBack') {
      const moved = nextOrder.filter((id) => targetSet.has(id));
      const rest = nextOrder.filter((id) => !targetSet.has(id));
      nextOrder.splice(0, nextOrder.length, ...moved, ...rest);
    } else if (direction === 'bringForward') {
      for (let i = nextOrder.length - 2; i >= 0; i--) {
        if (targetSet.has(nextOrder[i]) && !targetSet.has(nextOrder[i + 1])) {
          const tmp = nextOrder[i];
          nextOrder[i] = nextOrder[i + 1];
          nextOrder[i + 1] = tmp;
        }
      }
    } else if (direction === 'sendBackward') {
      for (let i = 1; i < nextOrder.length; i++) {
        if (targetSet.has(nextOrder[i]) && !targetSet.has(nextOrder[i - 1])) {
          const tmp = nextOrder[i];
          nextOrder[i] = nextOrder[i - 1];
          nextOrder[i - 1] = tmp;
        }
      }
    }

    const afterPlacements: ReorderPlacement[] = [];
    let changed = false;
    for (let i = 0; i < nextOrder.length; i++) {
      if (targetSet.has(nextOrder[i])) {
        afterPlacements.push({ id: nextOrder[i], index: i });
      }
      if (nextOrder[i] !== order[i]) {
        changed = true;
      }
    }
    if (!changed) return null;

    const labelMap: Record<ReorderDirection, string> = {
      bringToFront: 'Bring to Front',
      bringForward: 'Bring Forward',
      sendBackward: 'Send Backward',
      sendToBack: 'Send to Back',
    };
    return new ReorderObjectsCommand(
      beforePlacements,
      afterPlacements,
      labelMap[direction],
    );
  }

  private applyPlacements(
    doc: BoardDocument,
    placements: readonly ReorderPlacement[],
  ): BoardDocument {
    const movedSet = new Set(placements.map((p) => p.id));
    const nextOrder = doc.objectOrder.filter((id) => !movedSet.has(id));
    for (const p of placements) {
      if (!doc.objects[p.id]) continue;
      const idx = Math.max(0, Math.min(nextOrder.length, p.index));
      nextOrder.splice(idx, 0, p.id);
    }

    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    for (let i = 0; i < nextOrder.length; i++) {
      const id = nextOrder[i];
      const obj = nextObjects[id];
      if (obj && obj.zIndex !== i) {
        nextObjects[id] = { ...obj, zIndex: i, updatedAt: now };
      }
    }
    return withDocMeta(doc, nextObjects, nextOrder, now);
  }

  execute(doc: BoardDocument): BoardDocument {
    return this.applyPlacements(doc, this.afterPlacements);
  }

  undo(doc: BoardDocument): BoardDocument {
    return this.applyPlacements(doc, this.beforePlacements);
  }
}

// ---------------------------------------------------------------------------
// 6. GroupCommand & 7. UngroupCommand
// ---------------------------------------------------------------------------

export class GroupCommand implements CanvasCommand {
  readonly id = createId();
  readonly label = 'Group Objects';
  readonly timestamp = Date.now();
  private readonly group: GroupObject;
  private readonly prevGroupIds: Record<string, string | undefined>;

  constructor(
    group: GroupObject,
    prevGroupIds: Record<string, string | undefined>,
  ) {
    this.group = cloneObjectShallow(group);
    this.prevGroupIds = { ...prevGroupIds };
  }

  execute(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    const nextOrder = [...doc.objectOrder];

    nextObjects[this.group.id] = {
      ...cloneObjectShallow(this.group),
      zIndex: nextOrder.length,
      updatedAt: now,
    };
    if (!nextOrder.includes(this.group.id)) {
      nextOrder.push(this.group.id);
    }

    for (const childId of this.group.childIds) {
      const child = nextObjects[childId];
      if (!child) continue;
      nextObjects[childId] = {
        ...child,
        groupId: this.group.id,
        updatedAt: now,
      };
    }

    return withDocMeta(doc, nextObjects, nextOrder, now);
  }

  undo(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    delete nextObjects[this.group.id];
    const nextOrder = doc.objectOrder.filter((id) => id !== this.group.id);

    for (const childId of this.group.childIds) {
      const child = nextObjects[childId];
      if (!child) continue;
      nextObjects[childId] = {
        ...child,
        groupId: this.prevGroupIds[childId],
        updatedAt: now,
      };
    }

    return withDocMeta(doc, nextObjects, nextOrder, now);
  }
}

export class UngroupCommand implements CanvasCommand {
  readonly id = createId();
  readonly label = 'Ungroup Objects';
  readonly timestamp = Date.now();
  private readonly group: GroupObject;
  private readonly groupOrderIndex: number;

  constructor(group: GroupObject, groupOrderIndex: number) {
    this.group = cloneObjectShallow(group);
    this.groupOrderIndex = groupOrderIndex;
  }

  execute(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    delete nextObjects[this.group.id];
    const nextOrder = doc.objectOrder.filter((id) => id !== this.group.id);

    for (const childId of this.group.childIds) {
      const child = nextObjects[childId];
      if (!child) continue;
      nextObjects[childId] = {
        ...child,
        groupId: undefined,
        updatedAt: now,
      };
    }

    return withDocMeta(doc, nextObjects, nextOrder, now);
  }

  undo(doc: BoardDocument): BoardDocument {
    const now = new Date().toISOString();
    const nextObjects = { ...doc.objects };
    const nextOrder = [...doc.objectOrder];

    nextObjects[this.group.id] = cloneObjectShallow(this.group);
    if (!nextOrder.includes(this.group.id)) {
      const idx = Math.max(0, Math.min(nextOrder.length, this.groupOrderIndex));
      nextOrder.splice(idx, 0, this.group.id);
    }

    for (const childId of this.group.childIds) {
      const child = nextObjects[childId];
      if (!child) continue;
      nextObjects[childId] = {
        ...child,
        groupId: this.group.id,
        updatedAt: now,
      };
    }

    return withDocMeta(doc, nextObjects, nextOrder, now);
  }
}

// ---------------------------------------------------------------------------
// 8. UpdateBackgroundCommand
// ---------------------------------------------------------------------------

export class UpdateBackgroundCommand implements CanvasCommand {
  readonly id = createId();
  readonly label: string;
  readonly timestamp: number;
  readonly before: BoardBackground;
  readonly after: BoardBackground;
  readonly mergeable: boolean;

  constructor(
    before: BoardBackground,
    after: BoardBackground,
    label = 'Update Background',
    timestamp = Date.now(),
    mergeable = before.type === after.type,
  ) {
    this.before = { ...before };
    this.after = { ...after };
    this.label = label;
    this.timestamp = timestamp;
    this.mergeable = mergeable;
  }

  execute(doc: BoardDocument): BoardDocument {
    return {
      ...doc,
      updatedAt: new Date().toISOString(),
      background: { ...this.after },
    };
  }

  undo(doc: BoardDocument): BoardDocument {
    return {
      ...doc,
      updatedAt: new Date().toISOString(),
      background: { ...this.before },
    };
  }

  canMerge(next: CanvasCommand): boolean {
    if (!(next instanceof UpdateBackgroundCommand)) return false;
    if (!this.mergeable || !next.mergeable) return false;
    return (
      next.timestamp - this.timestamp <= 600 &&
      next.label === this.label &&
      this.after.type === next.after.type
    );
  }

  merge(next: CanvasCommand): CanvasCommand {
    if (!(next instanceof UpdateBackgroundCommand)) return next;
    return new UpdateBackgroundCommand(
      this.before,
      next.after,
      next.label,
      next.timestamp,
      this.mergeable && next.mergeable,
    );
  }
}

// ---------------------------------------------------------------------------
// 9. BatchCommand
// ---------------------------------------------------------------------------

export class BatchCommand implements CanvasCommand {
  readonly id = createId();
  readonly label: string;
  readonly timestamp = Date.now();
  readonly commands: readonly CanvasCommand[];

  constructor(commands: readonly CanvasCommand[], label = 'Batch Action') {
    this.commands = [...commands];
    this.label = label;
  }

  execute(doc: BoardDocument): BoardDocument {
    let current = doc;
    for (let i = 0; i < this.commands.length; i++) {
      current = this.commands[i].execute(current);
    }
    return current;
  }

  undo(doc: BoardDocument): BoardDocument {
    let current = doc;
    for (let i = this.commands.length - 1; i >= 0; i--) {
      current = this.commands[i].undo(current);
    }
    return current;
  }
}

// ---------------------------------------------------------------------------
// Atomic Connector-Synchronized Composite Builders
// ---------------------------------------------------------------------------

function expandGroupSelection(
  doc: BoardDocument,
  ids: readonly string[],
): Set<string> {
  const result = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    const obj = doc.objects[id];
    if (!obj) continue;
    result.add(id);
    if (obj.type === 'group') {
      for (const childId of obj.childIds) {
        if (!result.has(childId)) stack.push(childId);
      }
    }
  }
  return result;
}

/**
 * Builds an atomic `BatchCommand` that moves objects by `(dx, dy)` AND updates
 * every `ConnectorObject` bound to those moved objects so Undo/Redo restores
 * objects and connectors in lockstep.
 */
export function createMoveWithConnectorsCommand(
  doc: BoardDocument,
  ids: readonly string[],
  dx: number,
  dy: number,
  label = 'Move Objects',
): BatchCommand {
  const expanded = expandGroupSelection(doc, ids);
  const transformEntries: ObjectTransformEntry[] = [];
  const tentativeObjects: Record<string, CanvasObject> = { ...doc.objects };

  for (const id of expanded) {
    const obj = doc.objects[id];
    if (!obj) continue;
    const before = captureTransformSnapshot(obj);
    const after: ObjectTransformSnapshot = {
      ...before,
      x: before.x + dx,
      y: before.y + dy,
    };
    if (obj.type === 'connector') {
      after.source = {
        ...obj.source,
        point: { x: obj.source.point.x + dx, y: obj.source.point.y + dy },
      };
      after.target = {
        ...obj.target,
        point: { x: obj.target.point.x + dx, y: obj.target.point.y + dy },
      };
      if (obj.waypoints) {
        after.waypoints = obj.waypoints.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      }
    }
    transformEntries.push({ id, before, after });
    tentativeObjects[id] = applyTransformSnapshot(obj, after, obj.updatedAt);
  }

  const commands: CanvasCommand[] = [];
  if (transformEntries.length > 0) {
    commands.push(new TransformObjectsCommand(transformEntries, label));
  }

  // Re-route any connector not itself translated as a rigid unit, OR whose bound endpoint moved
  const syncedConnectors = syncBoundConnectors(tentativeObjects, expanded);
  const connectorPatches: ObjectPatchEntry[] = [];
  for (const cid of Object.keys(syncedConnectors)) {
    const orig = doc.objects[cid];
    const next = syncedConnectors[cid];
    if (!orig || orig.type !== 'connector') continue;
    connectorPatches.push({
      id: cid,
      before: {
        x: orig.x,
        y: orig.y,
        width: orig.width,
        height: orig.height,
        source: { ...orig.source, point: { ...orig.source.point } },
        target: { ...orig.target, point: { ...orig.target.point } },
      },
      after: {
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
        source: next.source,
        target: next.target,
      },
    });
  }
  if (connectorPatches.length > 0) {
    commands.push(new UpdateObjectsCommand(connectorPatches, 'Update Bound Connectors'));
  }

  return new BatchCommand(commands, label);
}

/**
 * Builds an atomic `BatchCommand` that applies explicit before/after transform
 * snapshots AND recomputes every `ConnectorObject` bound to those transformed objects.
 */
export function createTransformWithConnectorsCommand(
  doc: BoardDocument,
  entries: readonly ObjectTransformEntry[],
  label = 'Transform Objects',
): BatchCommand {
  const transformedIds = new Set(entries.map((e) => e.id));
  const tentativeObjects: Record<string, CanvasObject> = { ...doc.objects };
  for (const entry of entries) {
    const orig = doc.objects[entry.id];
    if (!orig) continue;
    tentativeObjects[entry.id] = applyTransformSnapshot(orig, entry.after, orig.updatedAt);
  }

  const commands: CanvasCommand[] = [];
  if (entries.length > 0) {
    commands.push(new TransformObjectsCommand(entries, label));
  }

  const synced = syncBoundConnectors(tentativeObjects, transformedIds);
  const connectorPatches: ObjectPatchEntry[] = [];
  for (const cid of Object.keys(synced)) {
    if (transformedIds.has(cid)) continue;
    const orig = doc.objects[cid];
    const next = synced[cid];
    if (!orig || orig.type !== 'connector') continue;
    connectorPatches.push({
      id: cid,
      before: {
        x: orig.x,
        y: orig.y,
        width: orig.width,
        height: orig.height,
        source: { ...orig.source, point: { ...orig.source.point } },
        target: { ...orig.target, point: { ...orig.target.point } },
      },
      after: {
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
        source: next.source,
        target: next.target,
      },
    });
  }
  if (connectorPatches.length > 0) {
    commands.push(new UpdateObjectsCommand(connectorPatches, 'Update Bound Connectors'));
  }

  return new BatchCommand(commands, label);
}

/**
 * Builds an atomic `BatchCommand` that deletes objects (expanding groups) AND
 * cleanly detaches any surviving `ConnectorObject` endpoints that were bound to
 * deleted objects so Undo restores objects and re-attaches their connectors atomically.
 */
export function createDeleteWithConnectorsCommand(
  doc: BoardDocument,
  ids: readonly string[],
  label = 'Delete Objects',
): BatchCommand {
  const expanded = expandGroupSelection(doc, ids);
  const commands: CanvasCommand[] = [];

  // Detach surviving connectors bound to deleted objects (preserving world point)
  const detachPatches: ObjectPatchEntry[] = [];
  for (const cid of Object.keys(doc.objects)) {
    if (expanded.has(cid)) continue;
    const obj = doc.objects[cid];
    if (!obj || obj.type !== 'connector') continue;

    const detachSrc = Boolean(obj.source.objectId && expanded.has(obj.source.objectId));
    const detachDst = Boolean(obj.target.objectId && expanded.has(obj.target.objectId));
    if (!detachSrc && !detachDst) continue;

    detachPatches.push({
      id: cid,
      before: {
        source: { ...obj.source, point: { ...obj.source.point } },
        target: { ...obj.target, point: { ...obj.target.point } },
      },
      after: {
        source: detachSrc
          ? { point: { ...obj.source.point } }
          : { ...obj.source, point: { ...obj.source.point } },
        target: detachDst
          ? { point: { ...obj.target.point } }
          : { ...obj.target, point: { ...obj.target.point } },
      },
    });
  }

  // Remove deleted child IDs from any surviving parent groups
  const groupPatches: ObjectPatchEntry[] = [];
  for (const gid of Object.keys(doc.objects)) {
    if (expanded.has(gid)) continue;
    const obj = doc.objects[gid];
    if (!obj || obj.type !== 'group') continue;
    const remaining = obj.childIds.filter((c) => !expanded.has(c));
    if (remaining.length !== obj.childIds.length) {
      groupPatches.push({
        id: gid,
        before: { childIds: [...obj.childIds] },
        after: { childIds: remaining },
      });
    }
  }

  if (detachPatches.length > 0) {
    commands.push(new UpdateObjectsCommand(detachPatches, 'Detach Connectors'));
  }
  if (groupPatches.length > 0) {
    commands.push(new UpdateObjectsCommand(groupPatches, 'Update Groups'));
  }
  if (expanded.size > 0) {
    commands.push(DeleteObjectsCommand.fromIds(doc, [...expanded], label));
  }

  return new BatchCommand(commands, label);
}
