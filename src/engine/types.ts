/**
 * Tessera Canvas Engine — Public Types & Contracts
 *
 * Shared interfaces for camera math, stroke outlines, connector routing,
 * rendering helpers, command history, `<CanvasViewport />` props, and
 * the imperative `CanvasController` handle.
 */

import type * as React from 'react';
import type {
  BoardBackground,
  BoardDocument,
  Bounds,
  Camera,
  CanvasObject,
  ConnectorStyle,
  GroupObject,
  Point,
  PortSide,
} from '../types/document';
import type { AppSettings } from '../types/settings';
import type { ToolId, ToolState } from '../types/tools';

export interface ViewportSize {
  width: number;
  height: number;
}

export interface CameraLimits {
  minZoom: number;
  maxZoom: number;
}

export type AssetImageSource = HTMLImageElement | ImageBitmap | HTMLCanvasElement;
export type AssetImageResolver = (assetId: string) => AssetImageSource | null;

export interface StrokeOutlineOptions {
  /**
   * When true, transforms vertices into world coordinates (applying `stroke.x`, `stroke.y`,
   * and `stroke.rotation`). Defaults to `false` (local coordinates relative to `(stroke.x, stroke.y)`).
   */
  worldSpace?: boolean;
  /** Subdivision quality multiplier (default `1`). */
  resolution?: number;
}

export interface StrokeSample {
  x: number;
  y: number;
  width: number;
  opacity: number;
  angle: number;
  pressure: number;
  tiltMagnitude: number;
  velocity: number;
}

export interface StrokeOutlineResult {
  polygon: Point[];
  samples: StrokeSample[];
  localBounds: Bounds;
}

export interface AnchorPortPosition {
  id: string;
  side: PortSide;
  /** Port anchor position in world coordinates. */
  point: Point;
  /** Unit outward normal in world coordinates. */
  normal: Point;
}

export interface ConnectorRouteResult {
  style: ConnectorStyle;
  start: Point;
  end: Point;
  startSide: PortSide;
  endSide: PortSide;
  /** World-space polyline vertices (exact for straight/elbow, finely sampled for curved). */
  points: Point[];
  /** World-space cubic Bezier segments `[p0, c1, c2, p3]` when `style === 'curved'`. */
  bezierSegments?: Array<[Point, Point, Point, Point]>;
  /** Arrowhead direction angle (radians) at the start endpoint (pointing outward toward source). */
  startAngle: number;
  /** Arrowhead direction angle (radians) at the end endpoint (pointing into target). */
  endAngle: number;
  /** World-space midpoint for rendering an optional connector label pill. */
  labelPosition: Point;
  /** Tight world-space bounding box enclosing the routed connector path. */
  bounds: Bounds;
}

export interface BackgroundRenderOptions {
  resolveImage?: AssetImageResolver;
  dpr?: number;
}

export interface ObjectRenderContext {
  objects: Record<string, CanvasObject>;
  backgroundColor?: string;
  resolveImage?: AssetImageResolver;
  quality?: 'balanced' | 'high';
  editingObjectId?: string | null;
}

export interface RenderBoardOptions {
  includeBackground?: boolean;
  transparent?: boolean;
  visibleIds?: ReadonlySet<string>;
  excludeIds?: ReadonlySet<string>;
  resolveImage?: AssetImageResolver;
  editingObjectId?: string | null;
  quality?: 'balanced' | 'high';
}

export interface HitTestOptions {
  includeLocked?: boolean;
  includeHidden?: boolean;
  /** When true, returns the owning GroupObject ID instead of individual grouped child. */
  resolveGroup?: boolean;
  excludeIds?: ReadonlySet<string>;
  /** Extra hit tolerance in screen pixels (default 6). */
  tolerancePx?: number;
}

export interface CanvasCommand {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  execute(doc: BoardDocument): BoardDocument;
  undo(doc: BoardDocument): BoardDocument;
  canMerge?(next: CanvasCommand): boolean;
  merge?(next: CanvasCommand): CanvasCommand;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  undoCount: number;
  redoCount: number;
}

export interface CanvasContextMenuEvent {
  clientX: number;
  clientY: number;
  worldPoint: Point;
  hitObjectId: string | null;
  selectedIds: string[];
}

export interface PenDiagnosticSample {
  pointerType: 'pen' | 'mouse' | 'touch' | string;
  pressure: number;
  tiltX: number;
  tiltY: number;
  twist: number;
  timestamp: number;
  coalescedCount: number;
}

export interface MinimapRenderOptions {
  paddingPx?: number;
  viewportStrokeColor?: string;
  viewportFillColor?: string;
}

export interface MinimapTransform {
  worldBounds: Bounds;
  scale: number;
  offsetX: number;
  offsetY: number;
  /** Convert a minimap canvas local CSS pixel coordinate into world space. */
  minimapToWorld: (point: Point) => Point;
  /** Current viewport rectangle in minimap canvas CSS pixel coordinates. */
  viewportRect: Bounds;
}

export interface CanvasDocumentChangeMeta {
  dirty: boolean;
  commandLabel?: string;
}

export type CanvasEngineSettings = Pick<
  AppSettings,
  'canvasDefaults' | 'pressureSensitivity' | 'zoomBehavior'
>;

export interface CanvasViewportProps {
  /** Active board document. Changing `document.id` switches boards cleanly. */
  document: BoardDocument;
  /** Active tool selection and per-tool drawing/creation settings. */
  toolState: ToolState;
  /** Optional app settings subset governing snapping, palm rejection, pressure, and zoom. */
  settings?: CanvasEngineSettings;
  /** Optional controlled selection IDs synced into the viewport. */
  selectedIds?: readonly string[];
  /** Optional custom synchronous asset image resolver (defaults to built-in async AssetImageCache). */
  assetResolver?: AssetImageResolver;
  className?: string;
  style?: React.CSSProperties;

  /** Fired whenever a command commits or undo/redo mutates the document. */
  onDocumentChange?: (doc: BoardDocument, meta: CanvasDocumentChangeMeta) => void;
  /** Fired whenever canvas selection changes. */
  onSelectionChange?: (selectedIds: string[]) => void;
  /** Throttled camera update callback for HUD zoom readout & minimap sync. */
  onCameraChange?: (camera: Camera) => void;
  /** Throttled cursor world coordinate callback for coordinate readout. */
  onCursorWorldMove?: (worldPoint: Point) => void;
  /** Fired whenever undo/redo stack availability changes. */
  onHistoryChange?: (state: HistoryState) => void;
  /** Fired on canvas right-click so host UI can render contextual menus. */
  onContextMenu?: (event: CanvasContextMenuEvent) => void;
  /** Optional callback when a creation tool finishes and suggests switching back to select. */
  onToolAutoSwitch?: (tool: ToolId) => void;
  /** Fired on pointer input for Settings -> Pen Diagnostics live readout. */
  onPenDiagnostics?: (sample: PenDiagnosticSample) => void;
  /** Fired when inline canvas text editing begins or finishes. */
  onInlineEditChange?: (editingObjectId: string | null) => void;
  /** Fired when an active canvas mutation interaction (draw, erase, move, resize, rotate, create) starts or ends. */
  onDrawingStateChange?: (active: boolean) => void;
  /** Fired when the user clicks the canvas while the `'image'` tool is active. */
  onRequestImageInsert?: (worldPoint: Point) => void;
  /** Optional callback exposing the imperative `CanvasController` when mounted/unmounted. */
  onControllerReady?: (controller: CanvasController | null) => void;
}

export interface CanvasController {
  // Camera & Navigation
  zoomIn(factor?: number): void;
  zoomOut(factor?: number): void;
  zoomTo(zoom: number, anchorScreenPoint?: Point): void;
  fitToContent(paddingPx?: number): void;
  zoomToSelection(paddingPx?: number): void;
  resetView(): void;
  panToWorld(point: Point): void;
  getCamera(): Camera;
  getViewportBounds(): Bounds;
  getViewportSize(): ViewportSize;
  screenToWorld(screenPoint: Point): Point;
  worldToScreen(worldPoint: Point): Point;

  // Undo / Redo
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  getHistoryState(): HistoryState;
  clearHistory(): void;

  // Selection
  selectObjects(ids: readonly string[]): void;
  selectAll(): void;
  clearSelection(): void;
  getSelectedIds(): string[];

  // Object Editing & Layer Ordering
  deleteSelected(): void;
  duplicateSelected(offset?: Point): CanvasObject[];
  copySelected(): CanvasObject[];
  paste(worldPosition?: Point): CanvasObject[];
  groupSelected(): GroupObject | null;
  ungroupSelected(): string[];
  toggleLockSelected(locked?: boolean): void;
  convertInkToShapes(ids?: readonly string[]): CanvasObject[];
  bringToFront(ids?: readonly string[]): void;
  bringForward(ids?: readonly string[]): void;
  sendBackward(ids?: readonly string[]): void;
  sendToBack(ids?: readonly string[]): void;

  // Programmatic Document Mutations (committed through CommandHistory)
  insertObjects(
    objects: readonly CanvasObject[],
    options?: { select?: boolean; label?: string },
  ): void;
  updateObjects(
    patches:
      | Record<string, Partial<CanvasObject>>
      | Array<{ id: string; patch: Partial<CanvasObject> }>,
    options?: { label?: string; commit?: boolean },
  ): void;
  updateBackground(
    patch: Partial<BoardBackground>,
    options?: { label?: string; replace?: boolean },
  ): void;
  beginEditingObject(id: string): void;
  commitInlineEdit(): void;

  // Inspection & Rendering
  getDocument(): BoardDocument;
  renderMinimap(
    canvas: HTMLCanvasElement,
    options?: MinimapRenderOptions,
  ): MinimapTransform | null;
  exportCanvasSnapshot(options?: {
    width?: number;
    height?: number;
    includeBackground?: boolean;
  }): string | null;
  invalidate(layers?: {
    background?: boolean;
    scene?: boolean;
    overlay?: boolean;
  }): void;
}
