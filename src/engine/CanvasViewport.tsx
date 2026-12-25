/**
 * Tessera 3-Layer Infinite Canvas Viewport Component (`<CanvasViewport />`)
 *
 * Architecture:
 * - Layer 1 (Background): Renders BoardBackground; redraws ONLY on camera/background/resize change.
 * - Layer 2 (Static Scene): RBush viewport-culled objects; redraws ONLY on doc/camera/resize change.
 * - Layer 3 (Overlay & Live Ink): `getContext('2d', { desynchronized: true })` for low-latency
 *   Windows Ink coalesced stylus points, selection handles, snap guides, marquee, lasso & eraser.
 *
 * Performance guarantee: ZERO React re-renders during active drawing, dragging, or panning.
 */

import * as React from 'react';
import {
  DEFAULT_BOARD_BACKGROUND,
  type BoardBackground,
  type BoardDocument,
  type Bounds,
  type Camera,
  type CanvasObject,
  type ConnectorObject,
  type GroupObject,
  type InkPoint,
  type Point,
} from '../types/document';
import { DEFAULT_APP_SETTINGS } from '../types/settings';
import { isInkTool, type ToolId, type ToolState } from '../types/tools';
import { createId } from '../utils/documentFactory';
import {
  clampCameraToPaper,
  clampPointToBounds,
  findPaperPageAtPoint,
  getEffectivePaperLayout,
  getInitialPaperCamera,
  getPaperFillCamera,
  getPaperPageRects,
  getPaperTotalBounds,
} from '../utils/paperLayout';
import { renderBackgroundToCanvas } from './backgroundRenderer';
import {
  clampZoom,
  fitBoundsToViewport,
  getViewportWorldBounds,
  isCameraEqual,
  panCameraByScreenDelta,
  resetCamera,
  screenToWorld,
  worldToScreen,
  zoomAtScreenPoint,
} from './camera';
import {
  computeConnectorRoute,
  findNearestAnchorPort,
  syncBoundConnectors,
} from './connectors';
import {
  computeDocumentBounds,
  computeSelectionBounds,
  computeSmartSnap,
  getObjectWorldAABB,
  normalizeBounds,
  snapValue,
  type SnapGuide,
} from './geometry';
import {
  AddObjectsCommand,
  BatchCommand,
  captureTransformSnapshot,
  createDeleteWithConnectorsCommand,
  createTransformWithConnectorsCommand,
  DeleteObjectsCommand,
  GroupCommand,
  ReorderObjectsCommand,
  UngroupCommand,
  UpdateBackgroundCommand,
  UpdateObjectsCommand,
  type ObjectTransformEntry,
  type ObjectTransformSnapshot,
  type ReorderDirection,
} from './history/commands';
import { CommandHistory } from './history/CommandHistory';
import {
  hitTestEraserSegment,
  hitTestLasso,
  hitTestMarquee,
  hitTestPoint,
  hitTestSelectionHandles,
  type ResizeHandleDirection,
} from './hitTest';
import { renderBoardMinimap } from './minimapRenderer';
import {
  buildInlineTextCommitPatch,
  cloneObjectsWithNewIds,
  computeResizedSnapshot,
  createDraftObjectForTool,
  getInlineEditDescriptor,
  type InlineEditDescriptor,
} from './objectHelpers';
import { renderInteractiveOverlay } from './overlayRenderer';
import { AssetImageCache } from './renderers/assetCache';
import { renderBoardToCanvas, renderObjectToCanvas } from './renderers/objectRenderer';
import { SpatialIndex } from './spatialIndex';
import { createInkObjectFromPoints } from './strokes/outlineBuilder';
import {
  recognizeShapeFromInkObject,
  recognizeShapeFromPoints,
  type RecognizedShapeResult,
} from './strokes/shapeRecognizer';
import { isDarkColor } from './strokes/strokeRenderer';
import type {
  AnchorPortPosition,
  CanvasCommand,
  CanvasController,
  CanvasEngineSettings,
  CanvasViewportProps,
  ViewportSize,
} from './types';

// ---------------------------------------------------------------------------
// Internal Transient Interaction State Machine
// ---------------------------------------------------------------------------

const PALM_REJECTION_WINDOW_MS = 850;
const HOLD_SNAP_DELAY_MS = 450;
const HOLD_MOVE_RESET_PX = 8;
const HOLD_CANCEL_DRAG_PX = 14;

type InteractionMode =
  | { kind: 'idle' }
  | { kind: 'pan'; pointerId: number; lastScreen: Point; showGrabbingCursor: boolean }
  | {
      kind: 'pinch';
      lastCenter: Point;
      lastDist: number;
    }
  | {
      kind: 'draw';
      pointerId: number;
      isPen: boolean;
      clampBounds?: Bounds;
    }
  | {
      kind: 'erase';
      pointerId: number;
      lastWorld: Point;
      erasedIds: Set<string>;
      temporary?: boolean;
    }
  | {
      kind: 'laser';
      pointerId: number;
      strokeId: number;
    }
  | {
      kind: 'marquee';
      pointerId: number;
      startWorld: Point;
      additive: boolean;
      baseSelection: string[];
    }
  | {
      kind: 'lasso';
      pointerId: number;
      additive: boolean;
      baseSelection: string[];
    }
  | {
      kind: 'move';
      pointerId: number;
      startWorld: Point;
      targetIds: string[];
      beforeSnapshots: Map<string, ObjectTransformSnapshot>;
      beforeBounds: Bounds;
      hasMoved: boolean;
    }
  | {
      kind: 'resize';
      pointerId: number;
      direction: ResizeHandleDirection;
      startWorld: Point;
      targetIds: string[];
      beforeSnapshots: Map<string, ObjectTransformSnapshot>;
      beforeBox: Bounds;
    }
  | {
      kind: 'rotate';
      pointerId: number;
      center: Point;
      startAngle: number;
      targetIds: string[];
      beforeSnapshots: Map<string, ObjectTransformSnapshot>;
    }
  | {
      kind: 'create';
      pointerId: number;
      draftId: string;
      startWorld: Point;
      snappedStartPort: { objectId: string; port: AnchorPortPosition } | null;
      clampBounds?: Bounds;
    }
  | {
      kind: 'connector-handle';
      pointerId: number;
      connectorId: string;
      handle: 'source' | 'target' | 'waypoint';
      waypointIndex: number;
      beforeSnapshot: ObjectTransformSnapshot;
    };

interface EngineRuntime {
  doc: BoardDocument;
  boardId: string;
  camera: Camera;
  viewport: ViewportSize;
  dpr: number;
  spatialIndex: SpatialIndex;
  history: CommandHistory;
  assetCache: AssetImageCache;
  selectedIds: string[];
  clipboard: CanvasObject[];
  pasteCount: number;
  activeTouches: Map<number, Point>;
  activePenPointerId: number | null;
  lastPenTimestamp: number;
  lastDrawTimestamp: number;
  isInteracting: boolean;
  spacePressed: boolean;
  interaction: InteractionMode;
  hoverObjectId: string | null;
  portHighlightObjectId: string | null;
  snappedPort: { objectId: string; port: AnchorPortPosition } | null;
  liveStrokePoints: InkPoint[];
  holdSnapTimer: ReturnType<typeof setTimeout> | null;
  holdSnapAnchor: Point | null;
  detectedPreview: RecognizedShapeResult | null;
  draftObject: CanvasObject | null;
  marqueeBounds: Bounds | null;
  lassoPoints: Point[];
  eraserTrail: Array<{ x: number; y: number; timestamp: number }>;
  eraserCursorWorld: Point | null;
  laserTrail: Array<{ x: number; y: number; timestamp: number; strokeId: number }>;
  laserCursorWorld: Point | null;
  laserStrokeCounter: number;
  suppressNextContextMenuUntil: number;
  snapGuides: SnapGuide[];
  hiddenDuringErase: Set<string>;
  editingObjectId: string | null;
  dirty: { bg: boolean; scene: boolean; overlay: boolean };
  pendingSceneAppends: CanvasObject[];
  sceneCanvasInitialized: boolean;
  paperAutoFillActive: boolean;
  paperInitialFillApplied: boolean;
  viewportMeasured: boolean;
  rafId: number | null;
  lastCameraEmitTs: number;
  lastCursorEmitTs: number;
  lastDiagEmitTs: number;
}

const DEFAULT_ENGINE_SETTINGS: CanvasEngineSettings = {
  canvasDefaults: DEFAULT_APP_SETTINGS.canvasDefaults,
  pressureSensitivity: DEFAULT_APP_SETTINGS.pressureSensitivity,
  zoomBehavior: DEFAULT_APP_SETTINGS.zoomBehavior,
};

function getCanvas2D(
  canvas: HTMLCanvasElement | null,
  desynchronized = false,
): CanvasRenderingContext2D | null {
  if (!canvas) return null;
  if (desynchronized) {
    try {
      const ctx = canvas.getContext('2d', { desynchronized: true } as CanvasRenderingContext2DSettings);
      if (ctx) return ctx;
    } catch {
      // Fall back cleanly if runtime rejects desynchronized option
    }
  }
  return canvas.getContext('2d');
}

export interface ToolCursorOptions {
  /** Board background CSS color for light/dark contrast adaptation. */
  backgroundColor?: string;
  /** Active ink tool stroke size in world pixels (gently reflected in ring diameter). */
  strokeSize?: number;
}

const DEFAULT_HOLLOW_CURSOR_DIAMETER = 8;
const MIN_HOLLOW_CURSOR_DIAMETER = 6;
const MIN_INK_CURSOR_DIAMETER = 7;
const MAX_HOLLOW_CURSOR_DIAMETER = 14;
const hollowCursorCache = new Map<string, string>();

/**
 * Generates a zero-latency hardware SVG cursor displaying a crisp, completely
 * transparent hollow circle ("empty ball") with dual-contrast readability so
 * it stays sharp on both light paper and dark blueprint canvases.
 */
export function createHollowCircleCursor(
  diameterPx: number = DEFAULT_HOLLOW_CURSOR_DIAMETER,
  darkSurface: boolean = false,
): string {
  const clampedDiameter = Math.round(
    Math.min(
      MAX_HOLLOW_CURSOR_DIAMETER,
      Math.max(
        MIN_HOLLOW_CURSOR_DIAMETER,
        Number.isFinite(diameterPx) ? diameterPx : DEFAULT_HOLLOW_CURSOR_DIAMETER,
      ),
    ),
  );
  const cacheKey = `${clampedDiameter}:${darkSurface ? 'dark' : 'light'}`;
  const cached = hollowCursorCache.get(cacheKey);
  if (cached) return cached;

  const radius = clampedDiameter / 2;
  // Even SVG canvas <= 32px guarantees exact integer hotspot (center, center) == (cx, cy)
  const center = Math.min(16, Math.ceil(radius + 2));
  const svgSize = center * 2;
  const safeRadius = Math.min(radius, center - 2);

  // Adaptive dual-contrast ring with completely transparent interior (fill="none"):
  // - Light surfaces: crisp dark slate ring backed by a subtle white halo
  // - Dark surfaces: crisp alabaster ring backed by a subtle dark slate halo
  const haloColor = darkSurface ? '#0F172A' : '#FFFFFF';
  const haloOpacity = darkSurface ? '0.72' : '0.88';
  const ringColor = darkSurface ? '#F8FAFC' : '#0F172A';
  const ringOpacity = darkSurface ? '0.92' : '0.84';

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${svgSize}" height="${svgSize}" viewBox="0 0 ${svgSize} ${svgSize}">` +
    `<circle cx="${center}" cy="${center}" r="${safeRadius}" fill="none" stroke="${haloColor}" stroke-opacity="${haloOpacity}" stroke-width="1.9"/>` +
    `<circle cx="${center}" cy="${center}" r="${safeRadius}" fill="none" stroke="${ringColor}" stroke-opacity="${ringOpacity}" stroke-width="1.05"/>` +
    `</svg>`;

  const cursor = `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${center} ${center}, auto`;
  hollowCursorCache.set(cacheKey, cursor);
  return cursor;
}

export function isPenEraserEvent(e: {
  pointerType: string;
  button: number;
  buttons: number;
}): boolean {
  return e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);
}

export function isPenBarrelButtonEvent(e: {
  pointerType: string;
  button: number;
  buttons: number;
}): boolean {
  return e.pointerType === 'pen' && (e.button === 2 || (e.buttons & 2) !== 0);
}

export function getCursorForTool(
  tool: string,
  spacePressed: boolean,
  isPanning: boolean,
  options?: ToolCursorOptions,
): string {
  if (isPanning) return 'grabbing';
  if (spacePressed || tool === 'hand') return 'grab';
  if (tool === 'select') return 'default';
  if (tool === 'text') return 'text';
  if (tool === 'eraser' || tool === 'laser') return 'none';

  const darkSurface = options?.backgroundColor
    ? isDarkColor(options.backgroundColor)
    : false;

  let diameter = DEFAULT_HOLLOW_CURSOR_DIAMETER;
  if (
    isInkTool(tool as ToolId) &&
    typeof options?.strokeSize === 'number' &&
    Number.isFinite(options.strokeSize) &&
    options.strokeSize > 0
  ) {
    diameter = Math.round(
      MIN_INK_CURSOR_DIAMETER +
        Math.min(
          MAX_HOLLOW_CURSOR_DIAMETER - MIN_INK_CURSOR_DIAMETER,
          Math.max(0, options.strokeSize - 1) * 0.35,
        ),
    );
  }

  return createHollowCircleCursor(diameter, darkSurface);
}

function getToolCursorOptions(
  toolState: ToolState,
  backgroundColor: string,
): ToolCursorOptions {
  const activeTool = toolState.activeTool;
  return {
    backgroundColor,
    strokeSize: isInkTool(activeTool) ? toolState.pens[activeTool]?.size : undefined,
  };
}

export const CanvasViewport = React.forwardRef<
  CanvasController,
  CanvasViewportProps
>(function CanvasViewport(props, ref) {
  const {
    document: propDocument,
    toolState,
    settings: propSettings,
    selectedIds: controlledSelectedIds,
    assetResolver,
    className,
    style,
    onDocumentChange,
    onSelectionChange,
    onCameraChange,
    onCursorWorldMove,
    onHistoryChange,
    onContextMenu,
    onToolAutoSwitch,
    onPenDiagnostics,
    onInlineEditChange,
    onDrawingStateChange,
    onRequestImageInsert,
    onControllerReady,
  } = props;

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const bgCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const sceneCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const inlineTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  // Latest props kept in refs so pointer handlers never depend on React re-renders
  const toolStateRef = React.useRef(toolState);
  toolStateRef.current = toolState;

  const settingsRef = React.useRef<CanvasEngineSettings>(
    propSettings ?? DEFAULT_ENGINE_SETTINGS,
  );
  settingsRef.current = propSettings ?? DEFAULT_ENGINE_SETTINGS;

  const callbacksRef = React.useRef({
    onDocumentChange,
    onSelectionChange,
    onCameraChange,
    onCursorWorldMove,
    onHistoryChange,
    onContextMenu,
    onToolAutoSwitch,
    onPenDiagnostics,
    onInlineEditChange,
    onDrawingStateChange,
    onRequestImageInsert,
    assetResolver,
  });
  callbacksRef.current = {
    onDocumentChange,
    onSelectionChange,
    onCameraChange,
    onCursorWorldMove,
    onHistoryChange,
    onContextMenu,
    onToolAutoSwitch,
    onPenDiagnostics,
    onInlineEditChange,
    onDrawingStateChange,
    onRequestImageInsert,
    assetResolver,
  };

  // Inline text editor state (the ONLY React state — zero re-renders during drawing/panning!)
  const [inlineEdit, setInlineEdit] = React.useState<{
    descriptor: InlineEditDescriptor;
    value: string;
    camera: Camera;
  } | null>(null);
  const inlineEditRef = React.useRef(inlineEdit);
  inlineEditRef.current = inlineEdit;

  const [cursorStyle, setCursorStyle] = React.useState<string>(() =>
    getCursorForTool(
      toolState.activeTool,
      false,
      false,
      getToolCursorOptions(toolState, propDocument.background.backgroundColor),
    ),
  );

  const syncCursor = React.useCallback(
    (rt: EngineRuntime, ts: ToolState = toolStateRef.current) => {
      setCursorStyle(
        getCursorForTool(
          ts.activeTool,
          rt.spacePressed,
          rt.interaction.kind === 'pan' && rt.interaction.showGrabbingCursor,
          getToolCursorOptions(ts, rt.doc.background.backgroundColor),
        ),
      );
    },
    [],
  );

  // Mutable engine runtime state
  const runtimeRef = React.useRef<EngineRuntime | null>(null);
  if (!runtimeRef.current) {
    const spatialIndex = new SpatialIndex();
    spatialIndex.rebuild(propDocument);
    runtimeRef.current = {
      doc: propDocument,
      boardId: propDocument.id,
      camera: { ...propDocument.camera },
      viewport: { width: 1200, height: 800 },
      dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      spatialIndex,
      history: new CommandHistory(200),
      assetCache: new AssetImageCache(),
      selectedIds: controlledSelectedIds ? [...controlledSelectedIds] : [],
      clipboard: [],
      pasteCount: 0,
      activeTouches: new Map(),
      activePenPointerId: null,
      lastPenTimestamp: -10000,
      lastDrawTimestamp: -10000,
      isInteracting: false,
      spacePressed: false,
      interaction: { kind: 'idle' },
      hoverObjectId: null,
      portHighlightObjectId: null,
      snappedPort: null,
      liveStrokePoints: [],
      holdSnapTimer: null,
      holdSnapAnchor: null,
      detectedPreview: null,
      draftObject: null,
      marqueeBounds: null,
      lassoPoints: [],
      eraserTrail: [],
      eraserCursorWorld: null,
      laserTrail: [],
      laserCursorWorld: null,
      laserStrokeCounter: 0,
      suppressNextContextMenuUntil: 0,
      snapGuides: [],
      hiddenDuringErase: new Set(),
      editingObjectId: null,
      dirty: { bg: true, scene: true, overlay: true },
      pendingSceneAppends: [],
      sceneCanvasInitialized: false,
      paperAutoFillActive: Boolean(getEffectivePaperLayout(propDocument.background)),
      paperInitialFillApplied: false,
      viewportMeasured: false,
      rafId: null,
      lastCameraEmitTs: 0,
      lastCursorEmitTs: 0,
      lastDiagEmitTs: 0,
    };
  }

  const resolveImage = React.useCallback((assetId: string) => {
    const custom = callbacksRef.current.assetResolver;
    if (custom) {
      const hit = custom(assetId);
      if (hit) return hit;
    }
    return runtimeRef.current?.assetCache.get(assetId) ?? null;
  }, []);

  // -------------------------------------------------------------------------
  // Render Pipeline (3 Independent Layers)
  // -------------------------------------------------------------------------

  const getSelectionBoxAndRotation = React.useCallback(
    (rt: EngineRuntime): { bounds: Bounds | null; rotation: number } => {
      if (rt.selectedIds.length === 0) return { bounds: null, rotation: 0 };
      if (rt.selectedIds.length === 1) {
        const obj = rt.doc.objects[rt.selectedIds[0]];
        if (!obj) return { bounds: null, rotation: 0 };
        if (obj.type === 'group') {
          return { bounds: getObjectWorldAABB(obj, rt.doc.objects), rotation: 0 };
        }
        return {
          bounds: { x: obj.x, y: obj.y, width: obj.width, height: obj.height },
          rotation: obj.rotation,
        };
      }
      return {
        bounds: computeSelectionBounds(rt.doc, rt.selectedIds),
        rotation: 0,
      };
    },
    [],
  );

  const flushRender = React.useCallback(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    rt.rafId = null;

    const { viewport, dpr, camera, doc } = rt;
    if (viewport.width <= 0 || viewport.height <= 0) return;

    const syncBacking = (canvas: HTMLCanvasElement | null): boolean => {
      if (!canvas) return false;
      const w = Math.round(viewport.width * dpr);
      const h = Math.round(viewport.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        return true;
      }
      return false;
    };

    // Layer 1: Background
    if (rt.dirty.bg) {
      const bgCanvas = bgCanvasRef.current;
      syncBacking(bgCanvas);
      const ctx = getCanvas2D(bgCanvas);
      if (ctx) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderBackgroundToCanvas(ctx, doc.background, camera, viewport, {
          resolveImage,
          dpr,
        });
        ctx.restore();
      }
      rt.dirty.bg = false;
    }

    // Layer 2: Static Scene (RBush viewport-culled + incremental stroke append)
    const sceneCanvas = sceneCanvasRef.current;
    const sceneResized = syncBacking(sceneCanvas);
    if (rt.dirty.scene || sceneResized || !rt.sceneCanvasInitialized) {
      rt.pendingSceneAppends = [];
      const ctx = getCanvas2D(sceneCanvas);
      if (ctx) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, viewport.width, viewport.height);
        const visibleIds = new Set(rt.spatialIndex.queryViewport(camera, viewport, 64));
        renderBoardToCanvas(ctx, doc, camera, viewport, {
          includeBackground: false,
          transparent: true,
          visibleIds,
          excludeIds: rt.hiddenDuringErase.size > 0 ? rt.hiddenDuringErase : undefined,
          resolveImage,
          editingObjectId: rt.editingObjectId,
          quality: settingsRef.current.canvasDefaults.renderQuality,
        });
        ctx.restore();
      }
      rt.sceneCanvasInitialized = true;
      rt.dirty.scene = false;
    } else if (rt.pendingSceneAppends.length > 0) {
      const appends = rt.pendingSceneAppends;
      rt.pendingSceneAppends = [];
      const ctx = getCanvas2D(sceneCanvas);
      if (ctx) {
        const paper = getEffectivePaperLayout(doc.background);
        const layerMap = new Map(doc.layers.map((l) => [l.id, l]));
        const quality = settingsRef.current.canvasDefaults.renderQuality;
        const renderContext = {
          objects: doc.objects,
          backgroundColor: doc.background.backgroundColor,
          resolveImage,
          quality,
          editingObjectId: rt.editingObjectId,
        };

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.beginPath();
        ctx.rect(0, 0, viewport.width, viewport.height);
        ctx.clip();
        ctx.translate(viewport.width * 0.5, viewport.height * 0.5);
        ctx.scale(camera.zoom, camera.zoom);
        ctx.translate(-camera.x, -camera.y);
        if (paper) {
          const pages = getPaperPageRects(paper);
          ctx.beginPath();
          for (const p of pages) {
            ctx.rect(p.sheet.x, p.sheet.y, p.sheet.width, p.sheet.height);
          }
          ctx.clip();
        }
        for (let i = 0; i < appends.length; i++) {
          const obj = appends[i];
          if (!obj || !obj.visible || obj.type === 'group') continue;
          const layer = obj.layerId ? layerMap.get(obj.layerId) : undefined;
          if (layer && !layer.visible) continue;
          if (layer && layer.opacity < 1) {
            ctx.save();
            ctx.globalAlpha = layer.opacity;
            renderObjectToCanvas(ctx, obj, renderContext);
            ctx.restore();
          } else {
            renderObjectToCanvas(ctx, obj, renderContext);
          }
        }
        ctx.restore();
      }
    }

    // Layer 3: Low-latency interactive overlay & live ink
    if (rt.dirty.overlay) {
      const overlayCanvas = overlayCanvasRef.current;
      syncBacking(overlayCanvas);
      const ctx = getCanvas2D(overlayCanvas, true);
      if (ctx) {
        const ts = toolStateRef.current;
        const activePen = isInkTool(ts.activeTool) ? ts.pens[ts.activeTool] : null;
        const { bounds: selBounds, rotation: selRot } = getSelectionBoxAndRotation(rt);

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderInteractiveOverlay(ctx, {
          doc,
          camera,
          viewport,
          selectedIds: rt.selectedIds,
          selectionBounds: selBounds,
          singleSelectionRotation: selRot,
          hoverObjectId: rt.hoverObjectId,
          liveStrokePoints: rt.liveStrokePoints,
          liveStrokePen: activePen,
          detectedShapePreview: rt.detectedPreview
            ? {
                object: rt.detectedPreview.object,
                label: rt.detectedPreview.label,
              }
            : null,
          draftObject: rt.draftObject,
          marqueeBounds: rt.marqueeBounds,
          lassoPoints: rt.lassoPoints,
          eraserTrail: rt.eraserTrail,
          eraserCursorWorld: rt.eraserCursorWorld,
          eraserRadiusWorld: ts.eraser.size,
          laserTrail: rt.laserTrail,
          laserCursorWorld: rt.laserCursorWorld,
          laserSettings: ts.laser,
          snapGuides: rt.snapGuides,
          portHighlightObjectId: rt.portHighlightObjectId,
          snappedPort: rt.snappedPort,
          resolveImage,
        });
        ctx.restore();
      }
      rt.dirty.overlay = false;

      // Keep fading eraser and laser trails smoothly animated until gone
      let keepAnimating = false;
      const now = performance.now();
      if (rt.eraserTrail.length > 0) {
        rt.eraserTrail = rt.eraserTrail.filter((p) => now - p.timestamp < 280);
        if (rt.eraserTrail.length > 0) {
          keepAnimating = true;
        }
      }
      if (rt.laserTrail.length > 0) {
        const fadeMs = Math.max(200, toolStateRef.current.laser.fadeDurationMs);
        rt.laserTrail = rt.laserTrail.filter((p) => now - p.timestamp < fadeMs);
        if (rt.laserTrail.length > 0) {
          keepAnimating = true;
        }
      }
      if (keepAnimating) {
        rt.dirty.overlay = true;
        rt.rafId = requestAnimationFrame(flushRender);
      }
    }
  }, [getSelectionBoxAndRotation, resolveImage]);

  const scheduleRender = React.useCallback(
    (layers?: { bg?: boolean; scene?: boolean; overlay?: boolean }) => {
      const rt = runtimeRef.current;
      if (!rt) return;
      if (!layers) {
        rt.dirty.bg = true;
        rt.dirty.scene = true;
        rt.dirty.overlay = true;
        rt.pendingSceneAppends = [];
      } else {
        if (layers.bg) rt.dirty.bg = true;
        if (layers.scene) {
          rt.dirty.scene = true;
          rt.pendingSceneAppends = [];
        }
        if (layers.overlay) rt.dirty.overlay = true;
      }
      if (rt.rafId === null && typeof requestAnimationFrame !== 'undefined') {
        rt.rafId = requestAnimationFrame(flushRender);
      }
    },
    [flushRender],
  );

  // -------------------------------------------------------------------------
  // State Emission Helpers (Throttled for Camera/Cursor, Immediate for Commits)
  // -------------------------------------------------------------------------

  const clearHoldSnapState = React.useCallback((rt: EngineRuntime) => {
    if (rt.holdSnapTimer !== null) {
      clearTimeout(rt.holdSnapTimer);
      rt.holdSnapTimer = null;
    }
    rt.holdSnapAnchor = null;
    rt.detectedPreview = null;
  }, []);

  const scheduleHoldSnapCheck = React.useCallback(
    (rt: EngineRuntime, anchorScreen: Point, clampBounds?: Bounds) => {
      if (rt.holdSnapTimer !== null) {
        clearTimeout(rt.holdSnapTimer);
        rt.holdSnapTimer = null;
      }
      rt.holdSnapAnchor = { ...anchorScreen };
      rt.holdSnapTimer = setTimeout(() => {
        rt.holdSnapTimer = null;
        if (rt.interaction.kind !== 'draw') return;
        const ts = toolStateRef.current;
        const shapeMode =
          settingsRef.current.canvasDefaults.shapeDetectionMode ?? 'hold';
        if (shapeMode === 'off' || !isInkTool(ts.activeTool)) return;
        if (shapeMode === 'auto' && ts.activeTool === 'highlighter') return;
        const basePen = ts.pens[ts.activeTool];
        const result = recognizeShapeFromPoints(rt.liveStrokePoints, {
          color: basePen.color,
          strokeWidth: basePen.size,
          opacity: basePen.opacity,
          zIndex: rt.doc.objectOrder.length,
          layerId: rt.doc.layers[0]?.id ?? 'layer-default',
          endArrowhead: ts.arrow.endArrowhead,
          clampBounds,
          zoom: rt.camera.zoom,
        });
        if (result) {
          rt.detectedPreview = result;
          scheduleRender({ overlay: true });
        }
      }, HOLD_SNAP_DELAY_MS);
    },
    [scheduleRender],
  );

  const emitHistory = React.useCallback(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    callbacksRef.current.onHistoryChange?.(rt.history.getState());
  }, []);

  const setSelectionInternal = React.useCallback(
    (ids: readonly string[], notify = true) => {
      const rt = runtimeRef.current;
      if (!rt) return;
      const valid = Array.from(new Set(ids)).filter((id) => Boolean(rt.doc.objects[id]));
      const same =
        valid.length === rt.selectedIds.length &&
        valid.every((id, idx) => rt.selectedIds[idx] === id);
      if (same) return;
      rt.selectedIds = valid;
      scheduleRender({ overlay: true });
      if (notify) {
        callbacksRef.current.onSelectionChange?.([...valid]);
      }
    },
    [scheduleRender],
  );

  const setCameraInternal = React.useCallback(
    (nextCamera: Camera, forceEmit = false) => {
      const rt = runtimeRef.current;
      if (!rt) return;
      const paper = getEffectivePaperLayout(rt.doc.background);
      const effectiveCamera = paper
        ? clampCameraToPaper(nextCamera, paper, rt.viewport)
        : nextCamera;
      if (isCameraEqual(rt.camera, effectiveCamera) && !forceEmit) return;
      rt.camera = { ...effectiveCamera };
      rt.doc = { ...rt.doc, camera: { ...effectiveCamera } };
      scheduleRender({ bg: true, scene: true, overlay: true });

      const now = performance.now();
      if (forceEmit || now - rt.lastCameraEmitTs >= 32) {
        rt.lastCameraEmitTs = now;
        callbacksRef.current.onCameraChange?.({ ...effectiveCamera });
      }
    },
    [scheduleRender],
  );

  const applyPaperFillCamera = React.useCallback(
    (
      rt: EngineRuntime,
      paper: NonNullable<ReturnType<typeof getEffectivePaperLayout>>,
      forceEmit = true,
    ) => {
      if (!rt.viewportMeasured || rt.viewport.width <= 1 || rt.viewport.height <= 1) {
        return;
      }
      const limits = {
        minZoom: settingsRef.current.zoomBehavior.minZoom,
        maxZoom: settingsRef.current.zoomBehavior.maxZoom,
      };
      const fillCam = getPaperFillCamera(paper, rt.viewport, limits);
      rt.paperInitialFillApplied = true;
      rt.paperAutoFillActive = true;
      setCameraInternal(fillCam, forceEmit);
    },
    [setCameraInternal],
  );

  const setDrawingActive = React.useCallback((rt: EngineRuntime, active: boolean) => {
    if (rt.isInteracting === active) return;
    rt.isInteracting = active;
    callbacksRef.current.onDrawingStateChange?.(active);
  }, []);

  const commitCommand = React.useCallback(
    (
      command: CanvasCommand,
      options?: {
        alreadyExecutedDoc?: BoardDocument;
        refreshBg?: boolean;
        incrementalAppend?: CanvasObject[];
      },
    ) => {
      const rt = runtimeRef.current;
      if (!rt) return;
      let nextDoc: BoardDocument;
      if (options?.alreadyExecutedDoc) {
        rt.history.pushExecuted(command);
        nextDoc = options.alreadyExecutedDoc;
      } else {
        nextDoc = rt.history.execute(rt.doc, command);
      }
      nextDoc = { ...nextDoc, camera: { ...rt.camera } };
      rt.doc = nextDoc;

      const appends = options?.incrementalAppend;
      if (appends && appends.length > 0) {
        for (let i = 0; i < appends.length; i++) {
          const obj = nextDoc.objects[appends[i].id] ?? appends[i];
          rt.spatialIndex.upsert(obj, nextDoc.objects);
        }
      } else {
        rt.spatialIndex.rebuild(nextDoc);
      }

      // Prune deleted IDs from selection
      const validSel = rt.selectedIds.filter((id) => Boolean(nextDoc.objects[id]));
      if (validSel.length !== rt.selectedIds.length) {
        rt.selectedIds = validSel;
        callbacksRef.current.onSelectionChange?.([...validSel]);
      }

      const canIncrementalAppend =
        Boolean(appends && appends.length > 0) &&
        !rt.dirty.scene &&
        rt.sceneCanvasInitialized &&
        rt.hiddenDuringErase.size === 0 &&
        !rt.editingObjectId &&
        !options?.refreshBg;

      if (canIncrementalAppend && appends) {
        for (let i = 0; i < appends.length; i++) {
          rt.pendingSceneAppends.push(nextDoc.objects[appends[i].id] ?? appends[i]);
        }
        scheduleRender({ overlay: true });
      } else {
        scheduleRender({
          bg: Boolean(options?.refreshBg),
          scene: true,
          overlay: true,
        });
      }
      if (options?.refreshBg) {
        syncCursor(rt);
      }
      emitHistory();
      callbacksRef.current.onDocumentChange?.(nextDoc, {
        dirty: true,
        commandLabel: command.label,
      });
    },
    [emitHistory, scheduleRender, syncCursor],
  );

  // -------------------------------------------------------------------------
  // Inline Text Editing Controls
  // -------------------------------------------------------------------------

  const beginInlineEdit = React.useCallback(
    (objectId: string) => {
      const rt = runtimeRef.current;
      if (!rt) return;
      const obj = rt.doc.objects[objectId];
      if (!obj) return;
      const descriptor = getInlineEditDescriptor(obj, rt.doc);
      if (!descriptor) return;

      rt.editingObjectId = objectId;
      scheduleRender({ scene: true, overlay: true });
      setInlineEdit({
        descriptor,
        value: descriptor.initialValue,
        camera: { ...rt.camera },
      });
      callbacksRef.current.onInlineEditChange?.(objectId);
      requestAnimationFrame(() => {
        const el = inlineTextareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    },
    [scheduleRender],
  );

  const finishInlineEdit = React.useCallback(
    (commit: boolean) => {
      const rt = runtimeRef.current;
      const current = inlineEditRef.current;
      if (!rt || !current) return;

      const { descriptor, value } = current;
      const obj = rt.doc.objects[descriptor.objectId];
      rt.editingObjectId = null;
      setInlineEdit(null);
      callbacksRef.current.onInlineEditChange?.(null);

      if (commit && obj) {
        if (obj.type === 'text' && value.trim() === '' && descriptor.initialValue === '') {
          // Delete brand-new empty text box cleanly
          const cmd = createDeleteWithConnectorsCommand(rt.doc, [obj.id], 'Remove Empty Text');
          commitCommand(cmd);
          return;
        }
        if (value !== descriptor.initialValue) {
          const patch = buildInlineTextCommitPatch(obj, value);
          const cmd = UpdateObjectsCommand.fromPatches(
            rt.doc,
            { [obj.id]: patch },
            'Edit Text',
          );
          if (cmd.entries.length > 0) {
            commitCommand(cmd);
            return;
          }
        }
      }

      scheduleRender({ scene: true, overlay: true });
    },
    [commitCommand, scheduleRender],
  );

  // -------------------------------------------------------------------------
  // Sync External Props (Board Switching & Controlled Selection)
  // -------------------------------------------------------------------------

  React.useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;

    if (propDocument.id !== rt.boardId) {
      // Board switched! Reset transient state, rebuild index, clear history
      rt.boardId = propDocument.id;
      rt.doc = propDocument;
      rt.camera = { ...propDocument.camera };
      rt.spatialIndex.rebuild(propDocument);
      rt.history.clear();
      rt.selectedIds = [];
      rt.interaction = { kind: 'idle' };
      setDrawingActive(rt, false);
      clearHoldSnapState(rt);
      rt.liveStrokePoints = [];
      rt.draftObject = null;
      rt.marqueeBounds = null;
      rt.lassoPoints = [];
      rt.snapGuides = [];
      rt.hiddenDuringErase.clear();
      rt.pendingSceneAppends = [];
      rt.sceneCanvasInitialized = false;
      const nextPaper = getEffectivePaperLayout(propDocument.background);
      rt.paperAutoFillActive = Boolean(nextPaper);
      rt.paperInitialFillApplied = false;
      if (rt.editingObjectId) {
        rt.editingObjectId = null;
        setInlineEdit(null);
        callbacksRef.current.onInlineEditChange?.(null);
      }
      scheduleRender({ bg: true, scene: true, overlay: true });
      emitHistory();
      callbacksRef.current.onSelectionChange?.([]);
      if (nextPaper && rt.viewportMeasured) {
        applyPaperFillCamera(rt, nextPaper, true);
      } else {
        callbacksRef.current.onCameraChange?.({ ...rt.camera });
      }
    } else if (propDocument !== rt.doc) {
      // External update to same board (e.g., store updated title/background/objects)
      const prevPaper = getEffectivePaperLayout(rt.doc.background);
      const nextPaper = getEffectivePaperLayout(propDocument.background);
      const objectsChanged =
        propDocument.objects !== rt.doc.objects ||
        propDocument.objectOrder !== rt.doc.objectOrder;
      const bgChanged =
        propDocument.background !== rt.doc.background &&
        JSON.stringify(propDocument.background) !== JSON.stringify(rt.doc.background);
      rt.doc = { ...propDocument, camera: { ...rt.camera } };
      if (objectsChanged) {
        rt.spatialIndex.rebuild(rt.doc);
      }
      if (
        nextPaper &&
        rt.viewportMeasured &&
        (!prevPaper ||
          prevPaper.width !== nextPaper.width ||
          prevPaper.height !== nextPaper.height)
      ) {
        applyPaperFillCamera(rt, nextPaper, true);
      } else if (!nextPaper) {
        rt.paperAutoFillActive = false;
        rt.paperInitialFillApplied = false;
      }
      if (bgChanged || objectsChanged) {
        scheduleRender({ bg: bgChanged, scene: objectsChanged, overlay: objectsChanged });
      }
    }
  }, [propDocument, applyPaperFillCamera, emitHistory, scheduleRender, setDrawingActive]);

  React.useEffect(() => {
    if (controlledSelectedIds) {
      setSelectionInternal(controlledSelectedIds, false);
    }
  }, [controlledSelectedIds, setSelectionInternal]);

  const activePenSize = isInkTool(toolState.activeTool)
    ? toolState.pens[toolState.activeTool]?.size
    : undefined;
  const boardBackgroundColor = propDocument.background.backgroundColor;

  React.useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    syncCursor(rt);
    if (toolState.activeTool !== 'eraser' && rt.eraserCursorWorld) {
      rt.eraserCursorWorld = null;
      scheduleRender({ overlay: true });
    }
    if (toolState.activeTool !== 'laser' && rt.laserCursorWorld) {
      rt.laserCursorWorld = null;
      scheduleRender({ overlay: true });
    }
    if (toolState.activeTool !== 'connector' && (rt.portHighlightObjectId || rt.snappedPort)) {
      rt.portHighlightObjectId = null;
      rt.snappedPort = null;
      scheduleRender({ overlay: true });
    }
  }, [toolState.activeTool, activePenSize, boardBackgroundColor, scheduleRender, syncCursor]);

  // Subscribe to async image asset loads to redraw automatically
  React.useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    return rt.assetCache.subscribe(() => {
      scheduleRender({ bg: true, scene: true });
    });
  }, [scheduleRender]);

  // ResizeObserver + Spacebar tracking
  React.useEffect(() => {
    const el = containerRef.current;
    const rt = runtimeRef.current;
    if (!el || !rt) return;

    const updateSize = (): void => {
      const rect = el.getBoundingClientRect();
      const rawW = Math.round(rect.width);
      const rawH = Math.round(rect.height);
      const hasRealSize = rawW > 1 && rawH > 1;
      const width = Math.max(1, rawW);
      const height = Math.max(1, rawH);
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const prevViewport = rt.viewport;
      const sizeChanged =
        width !== prevViewport.width ||
        height !== prevViewport.height ||
        dpr !== rt.dpr;
      if (sizeChanged) {
        rt.viewport = { width, height };
        rt.dpr = dpr;
        scheduleRender({ bg: true, scene: true, overlay: true });
      }
      if (hasRealSize) {
        rt.viewportMeasured = true;
        const paper = getEffectivePaperLayout(rt.doc.background);
        if (paper && !rt.paperInitialFillApplied) {
          applyPaperFillCamera(rt, paper, true);
        } else if (
          paper &&
          rt.paperAutoFillActive &&
          sizeChanged &&
          prevViewport.width !== width
        ) {
          const limits = {
            minZoom: settingsRef.current.zoomBehavior.minZoom,
            maxZoom: settingsRef.current.zoomBehavior.maxZoom,
          };
          const topWorldY =
            rt.camera.y - prevViewport.height / (2 * Math.max(0.01, rt.camera.zoom));
          const nextZoom = clampZoom(width / Math.max(1, paper.width), limits);
          const visibleH = height / Math.max(0.01, nextZoom);
          const nextY =
            paper.height <= visibleH ? paper.height * 0.5 : topWorldY + visibleH * 0.5;
          setCameraInternal({ x: 0, y: nextY, zoom: nextZoom }, true);
        }
      }
    };

    updateSize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateSize);
      ro.observe(el);
    }
    window.addEventListener('resize', updateSize);

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Space' && !e.repeat) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable)
        ) {
          return;
        }
        rt.spacePressed = true;
        syncCursor(rt);
      }
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        rt.spacePressed = false;
        syncCursor(rt);
      }
    };
    const onWindowBlur = (): void => {
      if (rt.spacePressed) {
        rt.spacePressed = false;
        syncCursor(rt);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      if (rt.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(rt.rafId);
        rt.rafId = null;
      }
      clearHoldSnapState(rt);
      setDrawingActive(rt, false);
    };
  }, [applyPaperFillCamera, clearHoldSnapState, scheduleRender, setCameraInternal, setDrawingActive, syncCursor]);

  // -------------------------------------------------------------------------
  // Imperative CanvasController API
  // -------------------------------------------------------------------------

  const controller = React.useMemo<CanvasController>(() => {
    const getLimits = () => ({
      minZoom: settingsRef.current.zoomBehavior.minZoom,
      maxZoom: settingsRef.current.zoomBehavior.maxZoom,
    });

    const reorder = (direction: ReorderDirection, ids?: readonly string[]): void => {
      const rt = runtimeRef.current;
      if (!rt) return;
      const targets = ids ? [...ids] : [...rt.selectedIds];
      const cmd = ReorderObjectsCommand.compute(rt.doc, targets, direction);
      if (cmd) {
        commitCommand(cmd);
      }
    };

    return {
      zoomIn(factor = 1.25) {
        const rt = runtimeRef.current;
        if (!rt) return;
        rt.paperAutoFillActive = false;
        const center: Point = { x: rt.viewport.width * 0.5, y: rt.viewport.height * 0.5 };
        setCameraInternal(
          zoomAtScreenPoint(rt.camera, center, rt.camera.zoom * factor, rt.viewport, getLimits()),
          true,
        );
      },

      zoomOut(factor = 1.25) {
        const rt = runtimeRef.current;
        if (!rt) return;
        rt.paperAutoFillActive = false;
        const center: Point = { x: rt.viewport.width * 0.5, y: rt.viewport.height * 0.5 };
        setCameraInternal(
          zoomAtScreenPoint(rt.camera, center, rt.camera.zoom / factor, rt.viewport, getLimits()),
          true,
        );
      },

      zoomTo(zoom: number, anchorScreenPoint?: Point) {
        const rt = runtimeRef.current;
        if (!rt) return;
        rt.paperAutoFillActive = false;
        const anchor = anchorScreenPoint ?? {
          x: rt.viewport.width * 0.5,
          y: rt.viewport.height * 0.5,
        };
        setCameraInternal(
          zoomAtScreenPoint(rt.camera, anchor, zoom, rt.viewport, getLimits()),
          true,
        );
      },

      fitToContent(paddingPx = 64) {
        const rt = runtimeRef.current;
        if (!rt) return;
        rt.paperAutoFillActive = false;
        const paper = getEffectivePaperLayout(rt.doc.background);
        const contentBounds = computeDocumentBounds(rt.doc, 0);
        const paperBounds = paper ? getPaperTotalBounds(paper) : null;
        let bounds = contentBounds;
        if (paperBounds && contentBounds) {
          const minX = Math.min(paperBounds.x, contentBounds.x);
          const minY = Math.min(paperBounds.y, contentBounds.y);
          const maxX = Math.max(paperBounds.x + paperBounds.width, contentBounds.x + contentBounds.width);
          const maxY = Math.max(paperBounds.y + paperBounds.height, contentBounds.y + contentBounds.height);
          bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        } else if (paperBounds) {
          bounds = paperBounds;
        }
        if (!bounds) {
          setCameraInternal(resetCamera(), true);
          return;
        }
        setCameraInternal(
          fitBoundsToViewport(bounds, rt.viewport, paddingPx, getLimits()),
          true,
        );
      },

      zoomToSelection(paddingPx = 72) {
        const rt = runtimeRef.current;
        if (!rt || rt.selectedIds.length === 0) return;
        rt.paperAutoFillActive = false;
        const bounds = computeSelectionBounds(rt.doc, rt.selectedIds);
        if (!bounds) return;
        setCameraInternal(
          fitBoundsToViewport(bounds, rt.viewport, paddingPx, getLimits()),
          true,
        );
      },

      resetView() {
        const rt = runtimeRef.current;
        const paper = rt ? getEffectivePaperLayout(rt.doc.background) : null;
        if (rt && paper) {
          if (rt.viewportMeasured) {
            applyPaperFillCamera(rt, paper, true);
          } else {
            rt.paperAutoFillActive = true;
            setCameraInternal(getInitialPaperCamera(paper), true);
          }
          return;
        }
        setCameraInternal(resetCamera(), true);
      },

      panToWorld(point: Point) {
        const rt = runtimeRef.current;
        if (!rt) return;
        setCameraInternal({ ...rt.camera, x: point.x, y: point.y }, true);
      },

      getCamera() {
        return { ...(runtimeRef.current?.camera ?? { x: 0, y: 0, zoom: 1 }) };
      },

      getViewportBounds() {
        const rt = runtimeRef.current;
        if (!rt) return { x: 0, y: 0, width: 1200, height: 800 };
        return getViewportWorldBounds(rt.camera, rt.viewport);
      },

      getViewportSize() {
        return { ...(runtimeRef.current?.viewport ?? { width: 1200, height: 800 }) };
      },

      screenToWorld(screenPoint: Point) {
        const rt = runtimeRef.current;
        if (!rt) return { ...screenPoint };
        return screenToWorld(screenPoint, rt.camera, rt.viewport);
      },

      worldToScreen(worldPoint: Point) {
        const rt = runtimeRef.current;
        if (!rt) return { ...worldPoint };
        return worldToScreen(worldPoint, rt.camera, rt.viewport);
      },

      undo() {
        const rt = runtimeRef.current;
        if (!rt) return false;
        const prev = rt.history.undo(rt.doc);
        if (!prev) return false;
        const nextDoc = { ...prev, camera: { ...rt.camera } };
        const bgChanged =
          JSON.stringify(nextDoc.background) !== JSON.stringify(rt.doc.background);
        rt.doc = nextDoc;
        rt.spatialIndex.rebuild(nextDoc);
        setSelectionInternal(
          rt.selectedIds.filter((id) => Boolean(nextDoc.objects[id])),
          true,
        );
        scheduleRender({ bg: bgChanged, scene: true, overlay: true });
        if (bgChanged) syncCursor(rt);
        emitHistory();
        callbacksRef.current.onDocumentChange?.(nextDoc, {
          dirty: true,
          commandLabel: 'Undo',
        });
        return true;
      },

      redo() {
        const rt = runtimeRef.current;
        if (!rt) return false;
        const next = rt.history.redo(rt.doc);
        if (!next) return false;
        const nextDoc = { ...next, camera: { ...rt.camera } };
        const bgChanged =
          JSON.stringify(nextDoc.background) !== JSON.stringify(rt.doc.background);
        rt.doc = nextDoc;
        rt.spatialIndex.rebuild(nextDoc);
        setSelectionInternal(
          rt.selectedIds.filter((id) => Boolean(nextDoc.objects[id])),
          true,
        );
        scheduleRender({ bg: bgChanged, scene: true, overlay: true });
        if (bgChanged) syncCursor(rt);
        emitHistory();
        callbacksRef.current.onDocumentChange?.(nextDoc, {
          dirty: true,
          commandLabel: 'Redo',
        });
        return true;
      },

      canUndo() {
        return runtimeRef.current?.history.canUndo() ?? false;
      },

      canRedo() {
        return runtimeRef.current?.history.canRedo() ?? false;
      },

      getHistoryState() {
        return (
          runtimeRef.current?.history.getState() ?? {
            canUndo: false,
            canRedo: false,
            undoLabel: null,
            redoLabel: null,
            undoCount: 0,
            redoCount: 0,
          }
        );
      },

      clearHistory() {
        runtimeRef.current?.history.clear();
        emitHistory();
      },

      selectObjects(ids: readonly string[]) {
        setSelectionInternal(ids, true);
      },

      selectAll() {
        const rt = runtimeRef.current;
        if (!rt) return;
        const allTopLevel = rt.doc.objectOrder.filter((id) => {
          const obj = rt.doc.objects[id];
          return obj && obj.visible && !obj.locked && !obj.groupId;
        });
        setSelectionInternal(allTopLevel, true);
      },

      clearSelection() {
        setSelectionInternal([], true);
      },

      getSelectedIds() {
        return [...(runtimeRef.current?.selectedIds ?? [])];
      },

      deleteSelected() {
        const rt = runtimeRef.current;
        if (!rt || rt.selectedIds.length === 0) return;
        const unlocked = rt.selectedIds.filter((id) => {
          const obj = rt.doc.objects[id];
          return obj && !obj.locked;
        });
        if (unlocked.length === 0) return;
        const cmd = createDeleteWithConnectorsCommand(rt.doc, unlocked, 'Delete Selection');
        commitCommand(cmd);
        setSelectionInternal([], true);
      },

      duplicateSelected(offset = { x: 24, y: 24 }) {
        const rt = runtimeRef.current;
        if (!rt || rt.selectedIds.length === 0) return [];
        const { clones, topLevelIds } = cloneObjectsWithNewIds(
          rt.doc,
          rt.selectedIds,
          offset,
          rt.doc.objectOrder.length,
        );
        if (clones.length === 0) return [];
        commitCommand(new AddObjectsCommand(clones, 'Duplicate Objects'));
        setSelectionInternal(topLevelIds, true);
        return clones;
      },

      copySelected() {
        const rt = runtimeRef.current;
        if (!rt || rt.selectedIds.length === 0) return [];
        const { clones } = cloneObjectsWithNewIds(
          rt.doc,
          rt.selectedIds,
          { x: 0, y: 0 },
          0,
        );
        rt.clipboard = clones;
        rt.pasteCount = 0;
        return clones;
      },

      paste(worldPosition?: Point) {
        const rt = runtimeRef.current;
        if (!rt || rt.clipboard.length === 0) return [];
        rt.pasteCount += 1;

        // Build temporary doc map for cloning clipboard contents cleanly
        const tempObjects: Record<string, CanvasObject> = {};
        const tempOrder: string[] = [];
        for (const obj of rt.clipboard) {
          tempObjects[obj.id] = obj;
          tempOrder.push(obj.id);
        }
        const tempDoc: BoardDocument = {
          ...rt.doc,
          objects: tempObjects,
          objectOrder: tempOrder,
        };
        const topLevelClipboardIds = rt.clipboard
          .filter((o) => !o.groupId)
          .map((o) => o.id);

        let offset: Point = { x: 24 * rt.pasteCount, y: 24 * rt.pasteCount };
        if (worldPosition) {
          const clipBounds = computeSelectionBounds(tempDoc, topLevelClipboardIds);
          if (clipBounds) {
            offset = {
              x: worldPosition.x - (clipBounds.x + clipBounds.width * 0.5),
              y: worldPosition.y - (clipBounds.y + clipBounds.height * 0.5),
            };
          }
        }

        const { clones, topLevelIds } = cloneObjectsWithNewIds(
          tempDoc,
          topLevelClipboardIds,
          offset,
          rt.doc.objectOrder.length,
        );
        if (clones.length === 0) return [];
        commitCommand(new AddObjectsCommand(clones, 'Paste Objects'));
        setSelectionInternal(topLevelIds, true);
        return clones;
      },

      groupSelected() {
        const rt = runtimeRef.current;
        if (!rt || rt.selectedIds.length < 2) return null;
        const validIds = rt.selectedIds.filter((id) => {
          const obj = rt.doc.objects[id];
          return obj && !obj.locked;
        });
        if (validIds.length < 2) return null;

        const bounds = computeSelectionBounds(rt.doc, validIds);
        if (!bounds) return null;

        const now = new Date().toISOString();
        const group: GroupObject = {
          id: createId(),
          type: 'group',
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          rotation: 0,
          zIndex: rt.doc.objectOrder.length,
          layerId: rt.doc.layers[0]?.id ?? 'layer-default',
          locked: false,
          visible: true,
          opacity: 1,
          createdAt: now,
          updatedAt: now,
          childIds: validIds,
        };

        const prevGroupIds: Record<string, string | undefined> = {};
        for (const cid of validIds) {
          prevGroupIds[cid] = rt.doc.objects[cid]?.groupId;
        }

        commitCommand(new GroupCommand(group, prevGroupIds));
        setSelectionInternal([group.id], true);
        return group;
      },

      ungroupSelected() {
        const rt = runtimeRef.current;
        if (!rt || rt.selectedIds.length === 0) return [];
        const freedChildren: string[] = [];
        for (const id of rt.selectedIds) {
          const obj = rt.doc.objects[id];
          if (!obj || obj.type !== 'group' || obj.locked) continue;
          const orderIdx = rt.doc.objectOrder.indexOf(id);
          commitCommand(new UngroupCommand(obj, orderIdx >= 0 ? orderIdx : rt.doc.objectOrder.length));
          freedChildren.push(...obj.childIds);
        }
        if (freedChildren.length > 0) {
          setSelectionInternal(freedChildren, true);
        }
        return freedChildren;
      },

      toggleLockSelected(locked?: boolean) {
        const rt = runtimeRef.current;
        if (!rt || rt.selectedIds.length === 0) return;
        const allLocked = rt.selectedIds.every((id) => rt.doc.objects[id]?.locked);
        const nextLocked = locked !== undefined ? locked : !allLocked;
        const patches: Record<string, Partial<CanvasObject>> = {};
        for (const id of rt.selectedIds) {
          const obj = rt.doc.objects[id];
          if (!obj) continue;
          patches[id] = { locked: nextLocked };
        }
        const cmd = UpdateObjectsCommand.fromPatches(
          rt.doc,
          patches,
          nextLocked ? 'Lock Objects' : 'Unlock Objects',
        );
        if (cmd.entries.length > 0) {
          commitCommand(cmd);
        }
      },

      convertInkToShapes(ids?: readonly string[]) {
        const rt = runtimeRef.current;
        if (!rt) return [];
        const targetIds = Array.from(new Set(ids ? [...ids] : [...rt.selectedIds]));
        if (targetIds.length === 0) return [];

        const paper = getEffectivePaperLayout(rt.doc.background);
        const endArrowhead = toolStateRef.current.arrow.endArrowhead;
        const matched: Array<{
          inkId: string;
          originalIndex: number;
          object: CanvasObject;
        }> = [];

        for (const id of targetIds) {
          const obj = rt.doc.objects[id];
          if (!obj || obj.type !== 'ink' || obj.locked) continue;
          let clampBounds: Bounds | undefined;
          if (paper) {
            const center = {
              x: obj.x + obj.width * 0.5,
              y: obj.y + obj.height * 0.5,
            };
            clampBounds = findPaperPageAtPoint(paper, center, 4)?.sheet;
          }
          const result = recognizeShapeFromInkObject(obj, {
            endArrowhead,
            clampBounds,
          });
          if (!result) continue;
          const idx = rt.doc.objectOrder.indexOf(id);
          matched.push({
            inkId: id,
            originalIndex: idx >= 0 ? idx : rt.doc.objectOrder.length,
            object: result.object,
          });
        }

        if (matched.length === 0) return [];

        matched.sort((a, b) => a.originalIndex - b.originalIndex);
        const deleteIds = matched.map((m) => m.inkId);
        const newObjects = matched.map((m) => m.object);
        const orderIndices = matched.map((m) => m.originalIndex);
        const prevSelectedIds = [...rt.selectedIds];

        const cmd = new BatchCommand(
          [
            DeleteObjectsCommand.fromIds(rt.doc, deleteIds, 'Remove Original Ink'),
            new AddObjectsCommand(newObjects, 'Add Detected Shapes', orderIndices),
          ],
          'Convert to Shape',
        );
        commitCommand(cmd);

        const convertedMap = new Map(matched.map((m) => [m.inkId, m.object.id]));
        const nextSelection = prevSelectedIds.map(
          (id) => convertedMap.get(id) ?? id,
        );
        setSelectionInternal(nextSelection, true);
        return newObjects;
      },

      bringToFront(ids) {
        reorder('bringToFront', ids);
      },

      bringForward(ids) {
        reorder('bringForward', ids);
      },

      sendBackward(ids) {
        reorder('sendBackward', ids);
      },

      sendToBack(ids) {
        reorder('sendToBack', ids);
      },

      insertObjects(objects, options) {
        const rt = runtimeRef.current;
        if (!rt || objects.length === 0) return;
        const cmd = new AddObjectsCommand(
          objects,
          options?.label ?? 'Insert Objects',
        );
        commitCommand(cmd);
        if (options?.select) {
          setSelectionInternal(
            objects.map((o) => o.id),
            true,
          );
        }
      },

      updateObjects(patchesInput, options) {
        const rt = runtimeRef.current;
        if (!rt) return;
        const patches: Record<string, Partial<CanvasObject>> = Array.isArray(patchesInput)
          ? Object.fromEntries(patchesInput.map((p) => [p.id, p.patch]))
          : patchesInput;

        const cmd = UpdateObjectsCommand.fromPatches(
          rt.doc,
          patches,
          options?.label ?? 'Update Properties',
        );
        if (cmd.entries.length === 0) return;

        if (options?.commit === false) {
          // Live preview without pushing history
          rt.doc = { ...cmd.execute(rt.doc), camera: { ...rt.camera } };
          rt.spatialIndex.rebuild(rt.doc);
          scheduleRender({ scene: true, overlay: true });
          return;
        }

        // Also sync bound connectors if geometry changed
        const geomChangedIds = new Set<string>();
        for (const entry of cmd.entries) {
          if (
            'x' in entry.after ||
            'y' in entry.after ||
            'width' in entry.after ||
            'height' in entry.after ||
            'rotation' in entry.after
          ) {
            geomChangedIds.add(entry.id);
          }
        }
        if (geomChangedIds.size > 0) {
          const previewDoc = cmd.execute(rt.doc);
          const synced = syncBoundConnectors(previewDoc.objects, geomChangedIds);
          const extraPatches: Record<string, Partial<CanvasObject>> = {};
          for (const cid of Object.keys(synced)) {
            if (patches[cid]) continue;
            const next = synced[cid];
            extraPatches[cid] = {
              x: next.x,
              y: next.y,
              width: next.width,
              height: next.height,
              source: next.source,
              target: next.target,
            };
          }
          const combined = UpdateObjectsCommand.fromPatches(
            rt.doc,
            { ...patches, ...extraPatches },
            options?.label ?? 'Update Properties',
          );
          commitCommand(combined);
        } else {
          commitCommand(cmd);
        }
      },

      updateBackground(patch: Partial<BoardBackground>, options) {
        const rt = runtimeRef.current;
        if (!rt) return;
        const before = { ...rt.doc.background };
        const after: BoardBackground = options?.replace
          ? { ...DEFAULT_BOARD_BACKGROUND, ...patch }
          : { ...before, ...patch };
        if (after.layoutMode === 'infinite') {
          delete after.paper;
        }
        const cmd = new UpdateBackgroundCommand(
          before,
          after,
          options?.label ?? 'Update Background',
          Date.now(),
          !options?.replace && before.type === after.type,
        );
        commitCommand(cmd, { refreshBg: true });
        const prevPaper = getEffectivePaperLayout(before);
        const nextPaper = getEffectivePaperLayout(after);
        if (
          nextPaper &&
          (!prevPaper ||
            prevPaper.width !== nextPaper.width ||
            prevPaper.height !== nextPaper.height)
        ) {
          if (rt.viewportMeasured) {
            applyPaperFillCamera(rt, nextPaper, true);
          } else {
            rt.paperAutoFillActive = true;
            rt.paperInitialFillApplied = false;
            setCameraInternal(getInitialPaperCamera(nextPaper), true);
          }
        } else if (!nextPaper) {
          rt.paperAutoFillActive = false;
          rt.paperInitialFillApplied = false;
        }
      },

      beginEditingObject(id: string) {
        beginInlineEdit(id);
      },

      commitInlineEdit() {
        finishInlineEdit(true);
      },

      getDocument() {
        const rt = runtimeRef.current!;
        return { ...rt.doc, camera: { ...rt.camera } };
      },

      renderMinimap(canvas, options) {
        const rt = runtimeRef.current;
        if (!rt) return null;
        return renderBoardMinimap(
          canvas,
          rt.doc,
          rt.camera,
          rt.viewport,
          resolveImage,
          options,
        );
      },

      exportCanvasSnapshot(options) {
        const rt = runtimeRef.current;
        if (!rt || typeof document === 'undefined') return null;
        const w = options?.width ?? 480;
        const h = options?.height ?? 300;
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        if (!ctx) return null;
        const bounds = computeDocumentBounds(rt.doc, 32);
        const snapCamera = bounds
          ? fitBoundsToViewport(bounds, { width: w, height: h }, 20, {
              minZoom: 0.02,
              maxZoom: 4,
            })
          : resetCamera();
        renderBoardToCanvas(ctx, rt.doc, snapCamera, { width: w, height: h }, {
          includeBackground: options?.includeBackground ?? true,
          resolveImage,
          quality: 'balanced',
        });
        try {
          return off.toDataURL('image/png');
        } catch {
          return null;
        }
      },

      invalidate(layers) {
        scheduleRender({
          bg: layers ? Boolean(layers.background) : true,
          scene: layers ? Boolean(layers.scene) : true,
          overlay: layers ? Boolean(layers.overlay) : true,
        });
      },
    };
  }, [
    applyPaperFillCamera,
    beginInlineEdit,
    commitCommand,
    emitHistory,
    finishInlineEdit,
    resolveImage,
    scheduleRender,
    setCameraInternal,
    setSelectionInternal,
    syncCursor,
  ]);

  React.useImperativeHandle(ref, () => controller, [controller]);

  React.useEffect(() => {
    onControllerReady?.(controller);
    return () => {
      onControllerReady?.(null);
    };
  }, [controller, onControllerReady]);

  // -------------------------------------------------------------------------
  // Pointer, Stylus (Windows Ink), Multi-Touch & Wheel Handlers
  // -------------------------------------------------------------------------

  const getLocalScreenPoint = (e: { clientX: number; clientY: number }): Point => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: e.clientX, y: e.clientY };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const emitPenDiagnostic = (
    e: PointerEvent | React.PointerEvent<HTMLDivElement>,
    coalescedCount: number,
  ): void => {
    const rt = runtimeRef.current;
    if (!rt || !callbacksRef.current.onPenDiagnostics) return;
    const now = performance.now();
    if (now - rt.lastDiagEmitTs < 40 && e.type === 'pointermove') return;
    rt.lastDiagEmitTs = now;
    callbacksRef.current.onPenDiagnostics({
      pointerType: e.pointerType || 'mouse',
      pressure: e.pointerType === 'pen' ? e.pressure : e.buttons > 0 ? 0.5 : 0,
      tiltX: e.tiltX ?? 0,
      tiltY: e.tiltY ?? 0,
      twist: e.twist ?? 0,
      timestamp: e.timeStamp || now,
      coalescedCount,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const rt = runtimeRef.current;
    if (!rt) return;

    // Close active inline text editor if clicking outside textarea
    if (inlineEditRef.current) {
      finishInlineEdit(true);
    }

    const screenPt = getLocalScreenPoint(e);
    const worldPt = screenToWorld(screenPt, rt.camera, rt.viewport);
    const settings = settingsRef.current;
    const ts = toolStateRef.current;

    emitPenDiagnostic(e, 1);

    // Suppress browser/Windows Ink press-and-hold text selection & context menus on pen/touch input
    if (e.button !== 2 && (e.pointerType === 'pen' || e.pointerType === 'touch')) {
      e.preventDefault();
      if (
        typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== containerRef.current &&
        document.activeElement !== inlineTextareaRef.current
      ) {
        document.activeElement.blur();
      }
    }

    // Track pen timestamps for palm rejection & cancel any active touch pan/pinch cleanly
    if (e.pointerType === 'pen') {
      rt.lastPenTimestamp = performance.now();
      rt.activePenPointerId = e.pointerId;
      if (rt.interaction.kind === 'pan' || rt.interaction.kind === 'pinch') {
        rt.activeTouches.clear();
        rt.interaction = { kind: 'idle' };
        syncCursor(rt, ts);
      }
    }

    // Palm rejection & two-finger touch handling
    if (e.pointerType === 'touch') {
      if (
        settings.canvasDefaults.palmRejection &&
        (rt.activePenPointerId !== null ||
          performance.now() - rt.lastPenTimestamp < PALM_REJECTION_WINDOW_MS)
      ) {
        return;
      }

      rt.activeTouches.set(e.pointerId, screenPt);
      if (rt.activeTouches.size === 2) {
        // Switch immediately to smooth two-finger pinch-zoom + pan!
        const pts = [...rt.activeTouches.values()];
        const center = {
          x: (pts[0].x + pts[1].x) * 0.5,
          y: (pts[0].y + pts[1].y) * 0.5,
        };
        const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        rt.liveStrokePoints = [];
        clearHoldSnapState(rt);
        rt.draftObject = null;
        const hadHiddenErase = rt.hiddenDuringErase.size > 0;
        if (hadHiddenErase) {
          rt.hiddenDuringErase.clear();
        }
        setDrawingActive(rt, false);
        rt.interaction = { kind: 'pinch', lastCenter: center, lastDist: dist };
        scheduleRender({ scene: hadHiddenErase, overlay: true });
        return;
      }
    }

    const isStylusTailEraser = isPenEraserEvent(e);
    const isStylusBarrelErase = isPenBarrelButtonEvent(e);
    const isTempStylusErase = isStylusTailEraser || isStylusBarrelErase;

    // Ignore non-pen right-click here (handled by onContextMenu)
    if (e.button === 2 && !isStylusBarrelErase) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events in tests
    }

    // Middle-mouse button, Hand tool, Space+drag, or Touch when stylusOnlyDrawing is on -> Pan!
    const touchForcedPan =
      e.pointerType === 'touch' &&
      settings.canvasDefaults.stylusOnlyDrawing &&
      (isInkTool(ts.activeTool) ||
        ts.activeTool === 'eraser' ||
        ts.activeTool === 'laser');

    if (e.button === 1 || rt.spacePressed || ts.activeTool === 'hand' || touchForcedPan) {
      const showGrabbingCursor =
        e.pointerType !== 'touch' || ts.activeTool === 'hand' || rt.spacePressed;
      rt.interaction = {
        kind: 'pan',
        pointerId: e.pointerId,
        lastScreen: screenPt,
        showGrabbingCursor,
      };
      if (showGrabbingCursor) {
        setCursorStyle('grabbing');
      }
      return;
    }

    const activeTool = ts.activeTool;
    const paper = getEffectivePaperLayout(rt.doc.background);

    // 0. Hardware Stylus Tail-Eraser / Barrel Button (temporary erase without changing activeTool)
    if (isTempStylusErase) {
      if (isStylusBarrelErase) {
        rt.suppressNextContextMenuUntil = performance.now() + 500;
      }
      const eraseInkOnly =
        ts.eraser.mode === 'stroke' ? ts.eraser.eraseInkOnly : false;
      const hits = hitTestEraserSegment(
        rt.doc,
        rt.spatialIndex,
        worldPt,
        worldPt,
        ts.eraser.size,
        eraseInkOnly,
      );
      const erasedIds = new Set<string>(hits);
      for (const id of hits) rt.hiddenDuringErase.add(id);
      rt.eraserCursorWorld = worldPt;
      rt.eraserTrail = [{ x: worldPt.x, y: worldPt.y, timestamp: performance.now() }];
      rt.interaction = {
        kind: 'erase',
        pointerId: e.pointerId,
        lastWorld: worldPt,
        erasedIds,
        temporary: true,
      };
      rt.lastDrawTimestamp = performance.now();
      setDrawingActive(rt, true);
      scheduleRender({ scene: hits.length > 0, overlay: true });
      return;
    }

    // 0b. Fading Laser Pointer (non-destructive presentation tool)
    if (activeTool === 'laser') {
      rt.laserStrokeCounter += 1;
      const strokeId = rt.laserStrokeCounter;
      const now = performance.now();
      rt.laserCursorWorld = worldPt;
      rt.laserTrail.push({ x: worldPt.x, y: worldPt.y, timestamp: now, strokeId });
      rt.interaction = {
        kind: 'laser',
        pointerId: e.pointerId,
        strokeId,
      };
      scheduleRender({ overlay: true });
      return;
    }

    // 1. 7 Pen Tools (Windows Ink)
    if (isInkTool(activeTool)) {
      let drawPt = worldPt;
      let clampBounds: Bounds | undefined;
      if (paper) {
        const page = findPaperPageAtPoint(paper, worldPt, 4);
        if (!page) return;
        clampBounds = page.sheet;
        drawPt = clampPointToBounds(worldPt, page.sheet);
      }
      const pressure = e.pointerType === 'pen' ? (e.pressure > 0 ? e.pressure : 0.1) : 0.5;
      clearHoldSnapState(rt);
      rt.liveStrokePoints = [
        {
          x: drawPt.x,
          y: drawPt.y,
          pressure,
          tiltX: e.tiltX ?? 0,
          tiltY: e.tiltY ?? 0,
          timestamp: e.timeStamp || performance.now(),
        },
      ];
      rt.interaction = {
        kind: 'draw',
        pointerId: e.pointerId,
        isPen: e.pointerType === 'pen',
        clampBounds,
      };
      rt.lastDrawTimestamp = performance.now();
      setDrawingActive(rt, true);
      scheduleRender({ overlay: true });
      return;
    }

    // 2. Eraser Tool (Stroke & Object modes)
    if (activeTool === 'eraser') {
      const eraseInkOnly =
        ts.eraser.mode === 'stroke' ? ts.eraser.eraseInkOnly : false;
      const hits = hitTestEraserSegment(
        rt.doc,
        rt.spatialIndex,
        worldPt,
        worldPt,
        ts.eraser.size,
        eraseInkOnly,
      );
      const erasedIds = new Set<string>(hits);
      for (const id of hits) rt.hiddenDuringErase.add(id);
      rt.eraserCursorWorld = worldPt;
      rt.eraserTrail = [{ x: worldPt.x, y: worldPt.y, timestamp: performance.now() }];
      rt.interaction = {
        kind: 'erase',
        pointerId: e.pointerId,
        lastWorld: worldPt,
        erasedIds,
      };
      rt.lastDrawTimestamp = performance.now();
      setDrawingActive(rt, true);
      scheduleRender({ scene: hits.length > 0, overlay: true });
      return;
    }

    // 3. Lasso Tool
    if (activeTool === 'lasso') {
      // If clicking directly on an already-selected object, drag-move it cleanly!
      if (rt.selectedIds.length > 0) {
        const hitSelected = hitTestPoint(rt.doc, rt.spatialIndex, worldPt, rt.camera.zoom);
        if (hitSelected && rt.selectedIds.includes(hitSelected.id) && !hitSelected.locked) {
          startMoveInteraction(rt, e.pointerId, worldPt);
          return;
        }
      }
      rt.lassoPoints = [worldPt];
      rt.interaction = {
        kind: 'lasso',
        pointerId: e.pointerId,
        additive: e.shiftKey,
        baseSelection: e.shiftKey ? [...rt.selectedIds] : [],
      };
      scheduleRender({ overlay: true });
      return;
    }

    // 4. Image Tool
    if (activeTool === 'image') {
      callbacksRef.current.onRequestImageInsert?.(worldPt);
      return;
    }

    // 5. Select Tool
    if (activeTool === 'select') {
      const { bounds: selBounds, rotation: selRot } = getSelectionBoxAndRotation(rt);
      const handleHit = hitTestSelectionHandles(
        rt.doc,
        rt.selectedIds,
        worldPt,
        rt.camera.zoom,
        selBounds,
        selRot,
      );

      if (handleHit) {
        if (handleHit.kind === 'connector-source' || handleHit.kind === 'connector-target' || handleHit.kind === 'connector-waypoint') {
          const conn = rt.doc.objects[handleHit.connectorId];
          if (conn && conn.type === 'connector') {
            rt.interaction = {
              kind: 'connector-handle',
              pointerId: e.pointerId,
              connectorId: conn.id,
              handle:
                handleHit.kind === 'connector-source'
                  ? 'source'
                  : handleHit.kind === 'connector-target'
                    ? 'target'
                    : 'waypoint',
              waypointIndex: handleHit.kind === 'connector-waypoint' ? handleHit.index : -1,
              beforeSnapshot: captureTransformSnapshot(conn),
            };
            setDrawingActive(rt, true);
            return;
          }
        }

        if (handleHit.kind === 'rotate' && selBounds) {
          const unlockedIds = expandTargetsForTransform(rt.doc, rt.selectedIds);
          if (unlockedIds.length > 0) {
            const center = {
              x: selBounds.x + selBounds.width * 0.5,
              y: selBounds.y + selBounds.height * 0.5,
            };
            const beforeSnapshots = new Map<string, ObjectTransformSnapshot>();
            for (const id of unlockedIds) {
              const obj = rt.doc.objects[id];
              if (obj) beforeSnapshots.set(id, captureTransformSnapshot(obj));
            }
            rt.interaction = {
              kind: 'rotate',
              pointerId: e.pointerId,
              center,
              startAngle: Math.atan2(worldPt.y - center.y, worldPt.x - center.x),
              targetIds: unlockedIds,
              beforeSnapshots,
            };
            setDrawingActive(rt, true);
            return;
          }
        }

        if (handleHit.kind === 'resize' && selBounds) {
          const unlockedIds = expandTargetsForTransform(rt.doc, rt.selectedIds);
          if (unlockedIds.length > 0) {
            const beforeSnapshots = new Map<string, ObjectTransformSnapshot>();
            for (const id of unlockedIds) {
              const obj = rt.doc.objects[id];
              if (obj) beforeSnapshots.set(id, captureTransformSnapshot(obj));
            }
            rt.interaction = {
              kind: 'resize',
              pointerId: e.pointerId,
              direction: handleHit.direction,
              startWorld: worldPt,
              targetIds: unlockedIds,
              beforeSnapshots,
              beforeBox: { ...selBounds },
            };
            setDrawingActive(rt, true);
            return;
          }
        }
      }

      // Hit-test scene objects (allow selecting locked objects so user can unlock them!)
      const hitObj = hitTestPoint(rt.doc, rt.spatialIndex, worldPt, rt.camera.zoom, {
        includeLocked: true,
      });

      if (hitObj) {
        if (e.shiftKey) {
          const exists = rt.selectedIds.includes(hitObj.id);
          const nextSel = exists
            ? rt.selectedIds.filter((id) => id !== hitObj.id)
            : [...rt.selectedIds, hitObj.id];
          setSelectionInternal(nextSel, true);
        } else if (!rt.selectedIds.includes(hitObj.id)) {
          setSelectionInternal([hitObj.id], true);
        }

        if (!hitObj.locked) {
          startMoveInteraction(rt, e.pointerId, worldPt);
        }
        return;
      }

      // Empty space -> start marquee selection
      if (!e.shiftKey) {
        setSelectionInternal([], true);
      }
      rt.marqueeBounds = { x: worldPt.x, y: worldPt.y, width: 0, height: 0 };
      rt.interaction = {
        kind: 'marquee',
        pointerId: e.pointerId,
        startWorld: worldPt,
        additive: e.shiftKey,
        baseSelection: e.shiftKey ? [...rt.selectedIds] : [],
      };
      scheduleRender({ overlay: true });
      return;
    }

    // 6. Creation Tools (text, shape, line, arrow, connector, node, container)
    let createStartPt = worldPt;
    let createClampBounds: Bounds | undefined;
    if (paper) {
      const page = findPaperPageAtPoint(paper, worldPt, 4);
      if (!page) return;
      createClampBounds = page.sheet;
      createStartPt = clampPointToBounds(worldPt, page.sheet);
    }

    let snappedStartPort: { objectId: string; port: AnchorPortPosition } | null = null;
    if (activeTool === 'connector') {
      const found = findNearestAnchorPort(
        createStartPt,
        rt.doc.objects,
        rt.doc.objectOrder,
        undefined,
        28 / Math.max(0.25, rt.camera.zoom),
      );
      if (found) {
        snappedStartPort = { objectId: found.objectId, port: found.port };
      }
    }

    const draftId = createId();
    rt.draftObject = createDraftObjectForTool(
      activeTool,
      createStartPt,
      createStartPt,
      e.shiftKey,
      ts,
      rt.doc,
      draftId,
      snappedStartPort,
      null,
    );
    rt.interaction = {
      kind: 'create',
      pointerId: e.pointerId,
      draftId,
      startWorld: createStartPt,
      snappedStartPort,
      clampBounds: createClampBounds,
    };
    setDrawingActive(rt, true);
    scheduleRender({ overlay: true });
  };

  const expandTargetsForTransform = (
    doc: BoardDocument,
    ids: readonly string[],
  ): string[] => {
    const out = new Set<string>();
    const stack = [...ids];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (out.has(id)) continue;
      const obj = doc.objects[id];
      if (!obj || obj.locked) continue;
      out.add(id);
      if (obj.type === 'group') {
        for (const cid of obj.childIds) stack.push(cid);
      }
    }
    return [...out];
  };

  const startMoveInteraction = (
    rt: EngineRuntime,
    pointerId: number,
    startWorld: Point,
  ): void => {
    const targetIds = expandTargetsForTransform(rt.doc, rt.selectedIds);
    if (targetIds.length === 0) return;
    const beforeBounds = computeSelectionBounds(rt.doc, rt.selectedIds);
    if (!beforeBounds) return;
    const beforeSnapshots = new Map<string, ObjectTransformSnapshot>();
    for (const id of targetIds) {
      const obj = rt.doc.objects[id];
      if (obj) beforeSnapshots.set(id, captureTransformSnapshot(obj));
    }
    rt.interaction = {
      kind: 'move',
      pointerId,
      startWorld,
      targetIds,
      beforeSnapshots,
      beforeBounds,
      hasMoved: false,
    };
    setDrawingActive(rt, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const rt = runtimeRef.current;
    if (!rt) return;

    const screenPt = getLocalScreenPoint(e);
    const worldPt = screenToWorld(screenPt, rt.camera, rt.viewport);
    const settings = settingsRef.current;
    const ts = toolStateRef.current;

    if (e.pointerType === 'pen') {
      rt.lastPenTimestamp = performance.now();
    }

    // Emit throttled cursor world coordinates
    const now = performance.now();
    if (callbacksRef.current.onCursorWorldMove && now - rt.lastCursorEmitTs >= 40) {
      rt.lastCursorEmitTs = now;
      callbacksRef.current.onCursorWorldMove(worldPt);
    }

    // Track multi-touch pinch-zoom + pan
    if (e.pointerType === 'touch' && rt.activeTouches.has(e.pointerId)) {
      rt.activeTouches.set(e.pointerId, screenPt);
      if (rt.interaction.kind === 'pinch' && rt.activeTouches.size >= 2) {
        const pts = [...rt.activeTouches.values()];
        const center = {
          x: (pts[0].x + pts[1].x) * 0.5,
          y: (pts[0].y + pts[1].y) * 0.5,
        };
        const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const dx = center.x - rt.interaction.lastCenter.x;
        const dy = center.y - rt.interaction.lastCenter.y;
        const scaleRatio = dist / rt.interaction.lastDist;

        let nextCam = panCameraByScreenDelta(rt.camera, dx, dy);
        nextCam = zoomAtScreenPoint(
          nextCam,
          center,
          nextCam.zoom * scaleRatio,
          rt.viewport,
          {
            minZoom: settings.zoomBehavior.minZoom,
            maxZoom: settings.zoomBehavior.maxZoom,
          },
        );
        rt.interaction.lastCenter = center;
        rt.interaction.lastDist = dist;
        if (Math.abs(scaleRatio - 1) > 0.001) {
          rt.paperAutoFillActive = false;
        }
        setCameraInternal(nextCam, false);
        return;
      }
    }

    const mode = rt.interaction;

    // Idle hover feedback (Stylus inverted eraser, Select hover outline, Eraser cursor ring, Laser dot, Connector anchor ports)
    if (mode.kind === 'idle') {
      if (isPenEraserEvent(e)) {
        rt.eraserCursorWorld = worldPt;
        scheduleRender({ overlay: true });
        return;
      }
      if (ts.activeTool !== 'eraser' && rt.eraserCursorWorld) {
        rt.eraserCursorWorld = null;
        scheduleRender({ overlay: true });
      }
      if (ts.activeTool === 'eraser') {
        rt.eraserCursorWorld = worldPt;
        scheduleRender({ overlay: true });
      } else if (ts.activeTool === 'laser') {
        rt.laserCursorWorld = worldPt;
        scheduleRender({ overlay: true });
      } else if (ts.activeTool === 'connector') {
        const snap = findNearestAnchorPort(
          worldPt,
          rt.doc.objects,
          rt.doc.objectOrder,
          undefined,
          28 / Math.max(0.25, rt.camera.zoom),
        );
        const hovered = hitTestPoint(rt.doc, rt.spatialIndex, worldPt, rt.camera.zoom);
        const nextPortObj = snap?.objectId ?? (hovered ? hovered.id : null);
        const changed =
          nextPortObj !== rt.portHighlightObjectId ||
          snap?.port.id !== rt.snappedPort?.port.id ||
          snap?.objectId !== rt.snappedPort?.objectId;
        if (changed) {
          rt.portHighlightObjectId = nextPortObj;
          rt.snappedPort = snap ? { objectId: snap.objectId, port: snap.port } : null;
          scheduleRender({ overlay: true });
        }
      } else if (ts.activeTool === 'select') {
        const hit = hitTestPoint(rt.doc, rt.spatialIndex, worldPt, rt.camera.zoom);
        const nextHover = hit?.id ?? null;
        if (nextHover !== rt.hoverObjectId) {
          rt.hoverObjectId = nextHover;
          scheduleRender({ overlay: true });
        }
      }
      return;
    }

    // Active interactions
    if (mode.kind === 'pan') {
      if (mode.pointerId !== e.pointerId) return;
      const dx = screenPt.x - mode.lastScreen.x;
      const dy = screenPt.y - mode.lastScreen.y;
      mode.lastScreen = screenPt;
      setCameraInternal(panCameraByScreenDelta(rt.camera, dx, dy), false);
      return;
    }

    if (mode.kind === 'draw') {
      if (mode.pointerId !== e.pointerId) return;
      const moveTs = performance.now();
      rt.lastDrawTimestamp = moveTs;
      if (mode.isPen) rt.lastPenTimestamp = moveTs;

      const nativeEv = e.nativeEvent;
      const coalesced =
        settings.pressureSensitivity.useCoalescedEvents &&
        typeof nativeEv.getCoalescedEvents === 'function'
          ? nativeEv.getCoalescedEvents()
          : [];
      const events = coalesced.length > 0 ? coalesced : [nativeEv];

      emitPenDiagnostic(nativeEv, events.length);

      const rect = containerRef.current?.getBoundingClientRect();
      const minStepDist = 0.7 / Math.max(0.5, rt.camera.zoom);
      const shapeMode = settings.canvasDefaults.shapeDetectionMode ?? 'hold';

      // If hold-snap preview is currently locked, ignore tiny jitter; cancel if dragged further
      if (shapeMode !== 'off' && rt.detectedPreview && rt.holdSnapAnchor) {
        const dragDist = Math.hypot(
          screenPt.x - rt.holdSnapAnchor.x,
          screenPt.y - rt.holdSnapAnchor.y,
        );
        if (dragDist <= HOLD_CANCEL_DRAG_PX) {
          return;
        }
        rt.detectedPreview = null;
      }

      let addedPoints = false;
      for (const ev of events) {
        const sp = rect
          ? { x: ev.clientX - rect.left, y: ev.clientY - rect.top }
          : { x: ev.clientX, y: ev.clientY };
        const rawWp = screenToWorld(sp, rt.camera, rt.viewport);
        const wp = mode.clampBounds ? clampPointToBounds(rawWp, mode.clampBounds) : rawWp;
        const last = rt.liveStrokePoints[rt.liveStrokePoints.length - 1];
        if (last && Math.hypot(wp.x - last.x, wp.y - last.y) < minStepDist) {
          continue;
        }
        const pressure =
          ev.pointerType === 'pen'
            ? ev.pressure > 0
              ? ev.pressure
              : last?.pressure ?? 0.5
            : 0.5;
        rt.liveStrokePoints.push({
          x: wp.x,
          y: wp.y,
          pressure,
          tiltX: ev.tiltX ?? 0,
          tiltY: ev.tiltY ?? 0,
          timestamp: ev.timeStamp || moveTs,
        });
        addedPoints = true;
      }

      if (shapeMode !== 'off' && isInkTool(ts.activeTool)) {
        if (
          !rt.holdSnapAnchor ||
          Math.hypot(
            screenPt.x - rt.holdSnapAnchor.x,
            screenPt.y - rt.holdSnapAnchor.y,
          ) > HOLD_MOVE_RESET_PX ||
          (addedPoints && rt.holdSnapTimer === null)
        ) {
          scheduleHoldSnapCheck(rt, screenPt, mode.clampBounds);
        }
      }

      scheduleRender({ overlay: true });
      return;
    }

    if (mode.kind === 'laser') {
      if (mode.pointerId !== e.pointerId) return;
      const moveTs = performance.now();
      const nativeEv = e.nativeEvent;
      const coalesced =
        typeof nativeEv.getCoalescedEvents === 'function'
          ? nativeEv.getCoalescedEvents()
          : [];
      const events = coalesced.length > 0 ? coalesced : [nativeEv];
      const rect = containerRef.current?.getBoundingClientRect();
      for (const ev of events) {
        const sp = rect
          ? { x: ev.clientX - rect.left, y: ev.clientY - rect.top }
          : { x: ev.clientX, y: ev.clientY };
        const wp = screenToWorld(sp, rt.camera, rt.viewport);
        const last = rt.laserTrail[rt.laserTrail.length - 1];
        if (
          !last ||
          last.strokeId !== mode.strokeId ||
          Math.hypot(wp.x - last.x, wp.y - last.y) >= 1.5 / Math.max(0.25, rt.camera.zoom)
        ) {
          rt.laserTrail.push({
            x: wp.x,
            y: wp.y,
            timestamp: moveTs,
            strokeId: mode.strokeId,
          });
        }
      }
      rt.laserCursorWorld = worldPt;
      if (rt.laserTrail.length > 600) {
        rt.laserTrail.splice(0, rt.laserTrail.length - 600);
      }
      scheduleRender({ overlay: true });
      return;
    }

    if (mode.kind === 'erase') {
      if (mode.pointerId !== e.pointerId) return;
      rt.lastDrawTimestamp = performance.now();
      const eraseInkOnly =
        ts.eraser.mode === 'stroke' ? ts.eraser.eraseInkOnly : false;
      const hits = hitTestEraserSegment(
        rt.doc,
        rt.spatialIndex,
        mode.lastWorld,
        worldPt,
        ts.eraser.size,
        eraseInkOnly,
      );
      let newlyErased = false;
      for (const id of hits) {
        if (!mode.erasedIds.has(id)) {
          mode.erasedIds.add(id);
          rt.hiddenDuringErase.add(id);
          newlyErased = true;
        }
      }
      mode.lastWorld = worldPt;
      rt.eraserCursorWorld = worldPt;
      rt.eraserTrail.push({ x: worldPt.x, y: worldPt.y, timestamp: performance.now() });
      if (rt.eraserTrail.length > 48) {
        rt.eraserTrail.shift();
      }
      scheduleRender({ scene: newlyErased, overlay: true });
      return;
    }

    if (mode.kind === 'marquee') {
      if (mode.pointerId !== e.pointerId) return;
      rt.marqueeBounds = normalizeBounds(mode.startWorld, worldPt);
      const hits = hitTestMarquee(rt.doc, rt.spatialIndex, rt.marqueeBounds);
      const merged = mode.additive
        ? Array.from(new Set([...mode.baseSelection, ...hits]))
        : hits;
      setSelectionInternal(merged, true);
      scheduleRender({ overlay: true });
      return;
    }

    if (mode.kind === 'lasso') {
      if (mode.pointerId !== e.pointerId) return;
      const last = rt.lassoPoints[rt.lassoPoints.length - 1];
      if (!last || Math.hypot(worldPt.x - last.x, worldPt.y - last.y) >= 3 / Math.max(0.25, rt.camera.zoom)) {
        rt.lassoPoints.push(worldPt);
        scheduleRender({ overlay: true });
      }
      return;
    }

    if (mode.kind === 'move') {
      if (mode.pointerId !== e.pointerId) return;
      let dx = worldPt.x - mode.startWorld.x;
      let dy = worldPt.y - mode.startWorld.y;
      if (!mode.hasMoved && Math.hypot(dx, dy) < 2 / Math.max(0.5, rt.camera.zoom)) {
        return;
      }
      mode.hasMoved = true;

      // Grid snapping (optional)
      if (settings.canvasDefaults.snapToGrid && !e.altKey) {
        const step = Math.max(4, rt.doc.background.gridSpacing || 24);
        const snappedX = snapValue(mode.beforeBounds.x + dx, step);
        const snappedY = snapValue(mode.beforeBounds.y + dy, step);
        dx = snappedX - mode.beforeBounds.x;
        dy = snappedY - mode.beforeBounds.y;
      }

      // Smart alignment snapping against nearby visible objects
      rt.snapGuides = [];
      if (settings.canvasDefaults.snapToObjects && !e.altKey) {
        const movingBox: Bounds = {
          x: mode.beforeBounds.x + dx,
          y: mode.beforeBounds.y + dy,
          width: mode.beforeBounds.width,
          height: mode.beforeBounds.height,
        };
        const movedSet = new Set(mode.targetIds);
        const visibleIds = rt.spatialIndex.queryViewport(rt.camera, rt.viewport, 64);
        const neighborBoxes: Bounds[] = [];
        for (const vid of visibleIds) {
          if (movedSet.has(vid)) continue;
          const obj = rt.doc.objects[vid];
          if (!obj || !obj.visible || obj.type === 'group' || obj.type === 'connector') continue;
          neighborBoxes.push(getObjectWorldAABB(obj, rt.doc.objects));
        }
        const snapRes = computeSmartSnap(
          movingBox,
          neighborBoxes,
          6 / Math.max(0.25, rt.camera.zoom),
        );
        dx += snapRes.dx;
        dy += snapRes.dy;
        if (settings.canvasDefaults.showSmartGuides) {
          rt.snapGuides = snapRes.guides;
        }
      }

      // Keep moved objects inside paper stack bounds when in paper mode
      const movePaper = getEffectivePaperLayout(rt.doc.background);
      if (movePaper) {
        const totalBounds = getPaperTotalBounds(movePaper);
        const minDx = totalBounds.x - mode.beforeBounds.x;
        const maxDx = totalBounds.x + totalBounds.width - (mode.beforeBounds.x + mode.beforeBounds.width);
        const minDy = totalBounds.y - mode.beforeBounds.y;
        const maxDy = totalBounds.y + totalBounds.height - (mode.beforeBounds.y + mode.beforeBounds.height);
        if (maxDx >= minDx) dx = Math.max(minDx, Math.min(maxDx, dx));
        if (maxDy >= minDy) dy = Math.max(minDy, Math.min(maxDy, dy));
      }

      // Apply live preview to runtime document & re-route bound connectors live!
      const nextObjects: Record<string, CanvasObject> = { ...rt.doc.objects };
      const movedSet = new Set(mode.targetIds);
      for (const id of mode.targetIds) {
        const orig = nextObjects[id];
        const snap = mode.beforeSnapshots.get(id);
        if (!orig || !snap) continue;
        if (orig.type === 'connector' && snap.source && snap.target) {
          nextObjects[id] = {
            ...orig,
            x: snap.x + dx,
            y: snap.y + dy,
            source: {
              ...snap.source,
              point: { x: snap.source.point.x + dx, y: snap.source.point.y + dy },
            },
            target: {
              ...snap.target,
              point: { x: snap.target.point.x + dx, y: snap.target.point.y + dy },
            },
            waypoints: snap.waypoints?.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          };
        } else {
          nextObjects[id] = {
            ...orig,
            x: snap.x + dx,
            y: snap.y + dy,
          };
        }
      }

      const syncedConnectors = syncBoundConnectors(nextObjects, movedSet);
      for (const cid of Object.keys(syncedConnectors)) {
        nextObjects[cid] = syncedConnectors[cid];
      }

      rt.doc = { ...rt.doc, objects: nextObjects };
      for (const id of mode.targetIds) {
        if (nextObjects[id]) rt.spatialIndex.upsert(nextObjects[id], nextObjects);
      }
      for (const cid of Object.keys(syncedConnectors)) {
        rt.spatialIndex.upsert(syncedConnectors[cid], nextObjects);
      }
      scheduleRender({ scene: true, overlay: true });
      return;
    }

    if (mode.kind === 'resize') {
      if (mode.pointerId !== e.pointerId) return;
      const b = mode.beforeBox;
      const dx = worldPt.x - mode.startWorld.x;
      const dy = worldPt.y - mode.startWorld.y;

      let left = b.x;
      let top = b.y;
      let right = b.x + b.width;
      let bottom = b.y + b.height;

      if (mode.direction.includes('w')) left = Math.min(right - 12, b.x + dx);
      if (mode.direction.includes('e')) right = Math.max(left + 12, b.x + b.width + dx);
      if (mode.direction.includes('n')) top = Math.min(bottom - 12, b.y + dy);
      if (mode.direction.includes('s')) bottom = Math.max(top + 12, b.y + b.height + dy);

      let newW = Math.max(12, right - left);
      let newH = Math.max(12, bottom - top);

      // Preserve aspect ratio when Shift is held
      if (e.shiftKey && b.width > 1 && b.height > 1) {
        const aspect = b.width / b.height;
        if (Math.abs(newW / b.width - 1) >= Math.abs(newH / b.height - 1)) {
          newH = newW / aspect;
          if (mode.direction.includes('n')) top = bottom - newH;
        } else {
          newW = newH * aspect;
          if (mode.direction.includes('w')) left = right - newW;
        }
      }

      const afterBox: Bounds = { x: left, y: top, width: newW, height: newH };
      const nextObjects: Record<string, CanvasObject> = { ...rt.doc.objects };
      const resizedSet = new Set(mode.targetIds);

      for (const id of mode.targetIds) {
        const snap = mode.beforeSnapshots.get(id);
        const origObj = rt.doc.objects[id];
        if (!snap || !origObj) continue;
        // Build clean object restored to beforeSnapshot before computing proportional resize
        const restored = {
          ...origObj,
          x: snap.x,
          y: snap.y,
          width: snap.width,
          height: snap.height,
          rotation: snap.rotation,
          ...(origObj.type === 'ink' && snap.points ? { points: snap.points } : {}),
          ...((origObj.type === 'line' || origObj.type === 'arrow') &&
          snap.startPoint &&
          snap.endPoint
            ? {
                startPoint: snap.startPoint,
                endPoint: snap.endPoint,
                controlPoint: snap.controlPoint,
              }
            : {}),
        } as CanvasObject;
        const resizedSnap = computeResizedSnapshot(restored, b, afterBox);
        nextObjects[id] = {
          ...origObj,
          x: resizedSnap.x,
          y: resizedSnap.y,
          width: resizedSnap.width,
          height: resizedSnap.height,
          ...(origObj.type === 'ink' && resizedSnap.points
            ? { points: resizedSnap.points }
            : {}),
          ...((origObj.type === 'line' || origObj.type === 'arrow') &&
          resizedSnap.startPoint &&
          resizedSnap.endPoint
            ? {
                startPoint: resizedSnap.startPoint,
                endPoint: resizedSnap.endPoint,
                controlPoint: resizedSnap.controlPoint,
              }
            : {}),
        } as CanvasObject;
      }

      const synced = syncBoundConnectors(nextObjects, resizedSet);
      for (const cid of Object.keys(synced)) nextObjects[cid] = synced[cid];

      rt.doc = { ...rt.doc, objects: nextObjects };
      for (const id of mode.targetIds) {
        if (nextObjects[id]) rt.spatialIndex.upsert(nextObjects[id], nextObjects);
      }
      for (const cid of Object.keys(synced)) {
        rt.spatialIndex.upsert(synced[cid], nextObjects);
      }
      scheduleRender({ scene: true, overlay: true });
      return;
    }

    if (mode.kind === 'rotate') {
      if (mode.pointerId !== e.pointerId) return;
      let deltaAngle =
        Math.atan2(worldPt.y - mode.center.y, worldPt.x - mode.center.x) -
        mode.startAngle;
      if (e.shiftKey) {
        deltaAngle = Math.round(deltaAngle / (Math.PI / 12)) * (Math.PI / 12);
      }
      const nextObjects: Record<string, CanvasObject> = { ...rt.doc.objects };
      const rotSet = new Set(mode.targetIds);
      for (const id of mode.targetIds) {
        const snap = mode.beforeSnapshots.get(id);
        const orig = nextObjects[id];
        if (!snap || !orig || orig.type === 'connector') continue;
        nextObjects[id] = {
          ...orig,
          rotation: snap.rotation + deltaAngle,
        };
      }
      const synced = syncBoundConnectors(nextObjects, rotSet);
      for (const cid of Object.keys(synced)) nextObjects[cid] = synced[cid];

      rt.doc = { ...rt.doc, objects: nextObjects };
      for (const id of mode.targetIds) {
        if (nextObjects[id]) rt.spatialIndex.upsert(nextObjects[id], nextObjects);
      }
      for (const cid of Object.keys(synced)) {
        rt.spatialIndex.upsert(synced[cid], nextObjects);
      }
      scheduleRender({ scene: true, overlay: true });
      return;
    }

    if (mode.kind === 'connector-handle') {
      if (mode.pointerId !== e.pointerId) return;
      const conn = rt.doc.objects[mode.connectorId];
      if (!conn || conn.type !== 'connector') return;

      const nextConn: ConnectorObject = {
        ...conn,
        source: { ...conn.source, point: { ...conn.source.point } },
        target: { ...conn.target, point: { ...conn.target.point } },
        waypoints: conn.waypoints ? conn.waypoints.map((p) => ({ ...p })) : undefined,
      };

      if (mode.handle === 'source' || mode.handle === 'target') {
        const snap = findNearestAnchorPort(
          worldPt,
          rt.doc.objects,
          rt.doc.objectOrder,
          new Set([conn.id]),
          28 / Math.max(0.25, rt.camera.zoom),
        );
        rt.portHighlightObjectId = snap?.objectId ?? null;
        rt.snappedPort = snap ? { objectId: snap.objectId, port: snap.port } : null;

        const endpoint = snap
          ? { objectId: snap.objectId, port: snap.port.id, point: { ...snap.port.point } }
          : { point: { ...worldPt } };
        if (mode.handle === 'source') nextConn.source = endpoint;
        else nextConn.target = endpoint;
      } else if (mode.handle === 'waypoint' && nextConn.waypoints && mode.waypointIndex >= 0) {
        nextConn.waypoints[mode.waypointIndex] = { ...worldPt };
      }

      const route = computeConnectorRoute(nextConn, rt.doc.objects);
      nextConn.x = route.bounds.x;
      nextConn.y = route.bounds.y;
      nextConn.width = Math.max(1, route.bounds.width);
      nextConn.height = Math.max(1, route.bounds.height);

      const nextObjects = { ...rt.doc.objects, [conn.id]: nextConn };
      rt.doc = { ...rt.doc, objects: nextObjects };
      rt.spatialIndex.upsert(nextConn, nextObjects);
      scheduleRender({ scene: true, overlay: true });
      return;
    }

    if (mode.kind === 'create') {
      if (mode.pointerId !== e.pointerId) return;
      const createPt = mode.clampBounds
        ? clampPointToBounds(worldPt, mode.clampBounds)
        : worldPt;
      let snappedEndPort: { objectId: string; port: AnchorPortPosition } | null = null;
      if (ts.activeTool === 'connector') {
        const exclude = mode.snappedStartPort
          ? new Set([mode.snappedStartPort.objectId])
          : undefined;
        const found = findNearestAnchorPort(
          createPt,
          rt.doc.objects,
          rt.doc.objectOrder,
          exclude,
          28 / Math.max(0.25, rt.camera.zoom),
        );
        if (found) {
          snappedEndPort = { objectId: found.objectId, port: found.port };
        }
        rt.portHighlightObjectId = found?.objectId ?? null;
        rt.snappedPort = snappedEndPort;
      }

      rt.draftObject = createDraftObjectForTool(
        ts.activeTool,
        mode.startWorld,
        createPt,
        e.shiftKey,
        ts,
        rt.doc,
        mode.draftId,
        mode.snappedStartPort,
        snappedEndPort,
      );
      scheduleRender({ overlay: true });
    }
  };

  const finishInteraction = (
    e: React.PointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ): void => {
    const rt = runtimeRef.current;
    if (!rt) return;

    if (e.pointerType === 'pen' && rt.activePenPointerId === e.pointerId) {
      rt.lastPenTimestamp = performance.now();
      rt.activePenPointerId = null;
    }
    if (e.pointerType === 'touch') {
      rt.activeTouches.delete(e.pointerId);
      if (rt.interaction.kind === 'pinch' && rt.activeTouches.size < 2) {
        rt.interaction = { kind: 'idle' };
        setCameraInternal(rt.camera, true);
        return;
      }
    }

    const mode = rt.interaction;
    if (mode.kind === 'idle') return;
    if ('pointerId' in mode && mode.pointerId !== e.pointerId) return;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore in synthetic environments
    }

    const ts = toolStateRef.current;
    rt.interaction = { kind: 'idle' };
    rt.snapGuides = [];
    setDrawingActive(rt, false);

    if (mode.kind === 'pan') {
      syncCursor(rt, ts);
      setCameraInternal(rt.camera, true);
      return;
    }

    if (mode.kind === 'draw') {
      const pts = rt.liveStrokePoints;
      const snappedPreview = rt.detectedPreview;
      clearHoldSnapState(rt);
      rt.liveStrokePoints = [];
      rt.lastDrawTimestamp = performance.now();
      const shouldCommit = (!cancelled || (mode.isPen && pts.length >= 2)) && pts.length > 0;
      if (shouldCommit && isInkTool(ts.activeTool)) {
        if (snappedPreview) {
          commitCommand(
            new AddObjectsCommand(
              [snappedPreview.object],
              `Auto-Detect ${snappedPreview.label}`,
            ),
            {
              incrementalAppend: [snappedPreview.object],
            },
          );
          return;
        }

        const shapeMode =
          settingsRef.current.canvasDefaults.shapeDetectionMode ?? 'hold';
        if (
          !cancelled &&
          shapeMode === 'auto' &&
          ts.activeTool !== 'highlighter'
        ) {
          const basePen = ts.pens[ts.activeTool];
          const detected = recognizeShapeFromPoints(pts, {
            color: basePen.color,
            strokeWidth: basePen.size,
            opacity: basePen.opacity,
            zIndex: rt.doc.objectOrder.length,
            layerId: rt.doc.layers[0]?.id ?? 'layer-default',
            endArrowhead: ts.arrow.endArrowhead,
            clampBounds: mode.clampBounds,
            zoom: rt.camera.zoom,
          });
          if (detected) {
            commitCommand(
              new AddObjectsCommand(
                [detected.object],
                `Auto-Detect ${detected.label}`,
              ),
              {
                incrementalAppend: [detected.object],
              },
            );
            return;
          }
        }

        const basePen = ts.pens[ts.activeTool];
        const effectivePen = {
          ...basePen,
          tiltEnabled:
            basePen.tiltEnabled && settingsRef.current.pressureSensitivity.enableTilt,
        };
        const inkObj = createInkObjectFromPoints(
          pts,
          effectivePen,
          rt.doc.objectOrder.length,
          rt.doc.layers[0]?.id ?? 'layer-default',
        );
        commitCommand(new AddObjectsCommand([inkObj], 'Draw Stroke'), {
          incrementalAppend: [inkObj],
        });
      } else {
        scheduleRender({ overlay: true });
      }
      return;
    }

    if (mode.kind === 'laser') {
      scheduleRender({ overlay: true });
      return;
    }

    if (mode.kind === 'erase') {
      const erased = [...mode.erasedIds];
      rt.hiddenDuringErase.clear();
      if (mode.temporary && ts.activeTool !== 'eraser') {
        rt.eraserCursorWorld = null;
      }
      rt.lastDrawTimestamp = performance.now();
      if (!cancelled && erased.length > 0) {
        const cmd = createDeleteWithConnectorsCommand(rt.doc, erased, 'Erase');
        commitCommand(cmd);
      } else {
        scheduleRender({ scene: true, overlay: true });
      }
      return;
    }

    if (mode.kind === 'marquee') {
      rt.marqueeBounds = null;
      scheduleRender({ overlay: true });
      return;
    }

    if (mode.kind === 'lasso') {
      const poly = rt.lassoPoints;
      rt.lassoPoints = [];
      if (!cancelled && poly.length >= 3) {
        const hits = hitTestLasso(rt.doc, rt.spatialIndex, poly);
        const nextSel = mode.additive
          ? Array.from(new Set([...mode.baseSelection, ...hits]))
          : hits;
        setSelectionInternal(nextSel, true);
      }
      scheduleRender({ overlay: true });
      return;
    }

    if (mode.kind === 'move' || mode.kind === 'resize' || mode.kind === 'rotate') {
      const didChange = mode.kind !== 'move' || mode.hasMoved;
      if (cancelled || !didChange) {
        // Restore pre-drag snapshots if cancelled
        if (cancelled) {
          const restored: Record<string, CanvasObject> = { ...rt.doc.objects };
          for (const [id, snap] of mode.beforeSnapshots.entries()) {
            const obj = restored[id];
            if (!obj) continue;
            restored[id] = {
              ...obj,
              x: snap.x,
              y: snap.y,
              width: snap.width,
              height: snap.height,
              rotation: snap.rotation,
              ...(obj.type === 'ink' && snap.points ? { points: snap.points } : {}),
              ...((obj.type === 'line' || obj.type === 'arrow') &&
              snap.startPoint &&
              snap.endPoint
                ? {
                    startPoint: snap.startPoint,
                    endPoint: snap.endPoint,
                    controlPoint: snap.controlPoint,
                  }
                : {}),
              ...(obj.type === 'connector' && snap.source && snap.target
                ? {
                    source: snap.source,
                    target: snap.target,
                    waypoints: snap.waypoints,
                  }
                : {}),
            } as CanvasObject;
          }
          const syncedCancel = syncBoundConnectors(restored, new Set(mode.targetIds));
          for (const cid of Object.keys(syncedCancel)) {
            restored[cid] = syncedCancel[cid];
          }
          rt.doc = { ...rt.doc, objects: restored };
          rt.spatialIndex.rebuild(rt.doc);
        }
        scheduleRender({ scene: true, overlay: true });
        return;
      }

      // Reconstruct pre-transaction doc for atomic command creation, then push executed!
      const beforeObjects: Record<string, CanvasObject> = { ...rt.doc.objects };
      const entries: ObjectTransformEntry[] = [];
      for (const [id, beforeSnap] of mode.beforeSnapshots.entries()) {
        const afterObj = rt.doc.objects[id];
        if (!afterObj) continue;
        const afterSnap = captureTransformSnapshot(afterObj);
        entries.push({ id, before: beforeSnap, after: afterSnap });
        beforeObjects[id] = {
          ...afterObj,
          x: beforeSnap.x,
          y: beforeSnap.y,
          width: beforeSnap.width,
          height: beforeSnap.height,
          rotation: beforeSnap.rotation,
          ...(afterObj.type === 'ink' && beforeSnap.points ? { points: beforeSnap.points } : {}),
          ...((afterObj.type === 'line' || afterObj.type === 'arrow') &&
          beforeSnap.startPoint &&
          beforeSnap.endPoint
            ? {
                startPoint: beforeSnap.startPoint,
                endPoint: beforeSnap.endPoint,
                controlPoint: beforeSnap.controlPoint,
              }
            : {}),
          ...(afterObj.type === 'connector' && beforeSnap.source && beforeSnap.target
            ? {
                source: beforeSnap.source,
                target: beforeSnap.target,
                waypoints: beforeSnap.waypoints,
              }
            : {}),
        } as CanvasObject;
      }
      // Also restore affected connectors in beforeObjects so command captures exact before state
      const restoredConnectors = syncBoundConnectors(
        beforeObjects,
        new Set(mode.targetIds),
      );
      for (const cid of Object.keys(restoredConnectors)) {
        beforeObjects[cid] = restoredConnectors[cid];
      }

      const beforeDoc: BoardDocument = { ...rt.doc, objects: beforeObjects };
      const label =
        mode.kind === 'move'
          ? 'Move Objects'
          : mode.kind === 'resize'
            ? 'Resize Objects'
            : 'Rotate Objects';
      const cmd = createTransformWithConnectorsCommand(beforeDoc, entries, label);
      const committedDoc = cmd.execute(beforeDoc);
      commitCommand(cmd, { alreadyExecutedDoc: committedDoc });
      return;
    }

    if (mode.kind === 'connector-handle') {
      rt.portHighlightObjectId = null;
      rt.snappedPort = null;
      const conn = rt.doc.objects[mode.connectorId];
      if (!cancelled && conn && conn.type === 'connector') {
        const afterSnap = captureTransformSnapshot(conn);
        const beforeDoc: BoardDocument = {
          ...rt.doc,
          objects: {
            ...rt.doc.objects,
            [conn.id]: {
              ...conn,
              x: mode.beforeSnapshot.x,
              y: mode.beforeSnapshot.y,
              width: mode.beforeSnapshot.width,
              height: mode.beforeSnapshot.height,
              source: mode.beforeSnapshot.source ?? conn.source,
              target: mode.beforeSnapshot.target ?? conn.target,
              waypoints: mode.beforeSnapshot.waypoints,
            },
          },
        };
        const cmd = createTransformWithConnectorsCommand(
          beforeDoc,
          [{ id: conn.id, before: mode.beforeSnapshot, after: afterSnap }],
          'Edit Connector',
        );
        const finalDoc = cmd.execute(beforeDoc);
        commitCommand(cmd, { alreadyExecutedDoc: finalDoc });
      } else {
        scheduleRender({ scene: true, overlay: true });
      }
      return;
    }

    if (mode.kind === 'create') {
      const draft = rt.draftObject;
      rt.draftObject = null;
      rt.portHighlightObjectId = null;
      rt.snappedPort = null;

      if (cancelled || !draft) {
        scheduleRender({ overlay: true });
        return;
      }

      let finalized: CanvasObject = draft;
      // Give sensible default dimensions on single click without drag
      if (draft.type === 'shape' && draft.width < 12 && draft.height < 12) {
        finalized = { ...draft, x: draft.x - 80, y: draft.y - 50, width: 160, height: 100 };
      } else if (draft.type === 'node' && draft.width < 16 && draft.height < 16) {
        finalized = { ...draft, x: draft.x - 100, y: draft.y - 48, width: 200, height: 96 };
      } else if (draft.type === 'container' && draft.width < 24 && draft.height < 24) {
        finalized = { ...draft, x: draft.x - 210, y: draft.y - 140, width: 420, height: 280 };
      } else if (draft.type === 'text') {
        finalized = {
          ...draft,
          width: Math.max(220, draft.width),
          height: Math.max(44, draft.height),
        };
      } else if (
        (draft.type === 'line' || draft.type === 'arrow') &&
        Math.hypot(
          draft.endPoint.x - draft.startPoint.x,
          draft.endPoint.y - draft.startPoint.y,
        ) < 6
      ) {
        scheduleRender({ overlay: true });
        return;
      } else if (
        draft.type === 'connector' &&
        !draft.source.objectId &&
        !draft.target.objectId &&
        Math.hypot(
          draft.target.point.x - draft.source.point.x,
          draft.target.point.y - draft.source.point.y,
        ) < 8
      ) {
        scheduleRender({ overlay: true });
        return;
      }

      let orderIndices: number[] | undefined;
      if (finalized.type === 'container') {
        // Place newly drawn containers behind non-container content so framed items remain visible and selectable
        const firstNonContainerIdx = rt.doc.objectOrder.findIndex(
          (id) => rt.doc.objects[id]?.type !== 'container',
        );
        orderIndices = [
          firstNonContainerIdx >= 0 ? firstNonContainerIdx : rt.doc.objectOrder.length,
        ];
      }

      commitCommand(
        new AddObjectsCommand([finalized], `Add ${finalized.type}`, orderIndices),
      );
      setSelectionInternal([finalized.id], true);

      if (finalized.type === 'text') {
        beginInlineEdit(finalized.id);
      }
      if (finalized.type === 'shape' || finalized.type === 'node' || finalized.type === 'container' || finalized.type === 'text') {
        callbacksRef.current.onToolAutoSwitch?.('select');
      }
    }
  };

  const handleWheel = React.useCallback(
    (e: WheelEvent) => {
      e.preventDefault();
      const rt = runtimeRef.current;
      if (!rt) return;

      const settings = settingsRef.current.zoomBehavior;
      const screenPt = getLocalScreenPoint(e);

      // Ctrl/Meta+wheel (including trackpad pinch) or plain vertical mouse wheel -> zoom
      const isHorizontalPan = Math.abs(e.deltaX) > 0 && !e.ctrlKey && !e.metaKey;
      if (isHorizontalPan || (e.shiftKey && !e.ctrlKey && !e.metaKey)) {
        const dx = e.shiftKey && e.deltaX === 0 ? -e.deltaY : -e.deltaX;
        const dy = e.shiftKey && e.deltaX === 0 ? 0 : -e.deltaY;
        setCameraInternal(panCameraByScreenDelta(rt.camera, dx, dy), false);
        return;
      }

      const direction = settings.invertZoomDirection ? 1 : -1;
      const sensitivity = Math.max(0.2, Math.min(3, settings.wheelZoomSensitivity || 1));
      const deltaMultiplier = e.deltaMode === 1 ? 24 : 1;
      const clampedDelta = Math.max(-240, Math.min(240, e.deltaY * deltaMultiplier));
      const zoomFactor = Math.exp(direction * clampedDelta * 0.0018 * sensitivity);
      const targetZoom = clampZoom(rt.camera.zoom * zoomFactor, {
        minZoom: settings.minZoom,
        maxZoom: settings.maxZoom,
      });

      const anchor = settings.zoomToCursor
        ? screenPt
        : { x: rt.viewport.width * 0.5, y: rt.viewport.height * 0.5 };
      rt.paperAutoFillActive = false;
      setCameraInternal(
        zoomAtScreenPoint(rt.camera, anchor, targetZoom, rt.viewport, {
          minZoom: settings.minZoom,
          maxZoom: settings.maxZoom,
        }),
        false,
      );
    },
    [setCameraInternal],
  );

  // Attach non-passive wheel listener so preventDefault works cleanly in Chromium/Electron
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [handleWheel]);

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const rt = runtimeRef.current;
    if (!rt) return;
    const activeTool = toolStateRef.current.activeTool;
    if (activeTool !== 'select' && activeTool !== 'text') return;
    const screenPt = getLocalScreenPoint(e);
    const worldPt = screenToWorld(screenPt, rt.camera, rt.viewport);

    const hit = hitTestPoint(rt.doc, rt.spatialIndex, worldPt, rt.camera.zoom, {
      resolveGroup: false,
    });
    if (hit) {
      if (getInlineEditDescriptor(hit, rt.doc)) {
        setSelectionInternal([hit.id], true);
        beginInlineEdit(hit.id);
      }
      return;
    }

    // Double-click empty space in Select tool -> create a new TextObject right there
    if (toolStateRef.current.activeTool === 'select') {
      const paper = getEffectivePaperLayout(rt.doc.background);
      if (paper && !findPaperPageAtPoint(paper, worldPt)) {
        return;
      }
      const draft = createDraftObjectForTool(
        'text',
        worldPt,
        { x: worldPt.x + 220, y: worldPt.y + 44 },
        false,
        toolStateRef.current,
        rt.doc,
        createId(),
      );
      if (draft) {
        commitCommand(new AddObjectsCommand([draft], 'Add Text'));
        setSelectionInternal([draft.id], true);
        beginInlineEdit(draft.id);
      }
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const rt = runtimeRef.current;
    if (!rt) return;
    const nativePointerType = (e.nativeEvent as unknown as { pointerType?: string }).pointerType;
    const now = performance.now();
    if (
      now < rt.suppressNextContextMenuUntil ||
      rt.interaction.kind !== 'idle' ||
      nativePointerType === 'pen' ||
      nativePointerType === 'touch' ||
      rt.activePenPointerId !== null ||
      now - rt.lastPenTimestamp < 1500 ||
      now - rt.lastDrawTimestamp < 1200
    ) {
      return;
    }
    const screenPt = getLocalScreenPoint(e);
    const worldPt = screenToWorld(screenPt, rt.camera, rt.viewport);
    const hit = hitTestPoint(rt.doc, rt.spatialIndex, worldPt, rt.camera.zoom, {
      includeLocked: true,
    });
    const activeTool = toolStateRef.current.activeTool;
    if (
      hit &&
      !rt.selectedIds.includes(hit.id) &&
      !isInkTool(activeTool) &&
      activeTool !== 'eraser'
    ) {
      setSelectionInternal([hit.id], true);
    }
    callbacksRef.current.onContextMenu?.({
      clientX: e.clientX,
      clientY: e.clientY,
      worldPoint: worldPt,
      hitObjectId: hit?.id ?? null,
      selectedIds: [...rt.selectedIds],
    });
  };

  // Compute screen coordinates for active inline text editor
  let inlineStyle: React.CSSProperties | undefined;
  if (inlineEdit && runtimeRef.current) {
    const rt = runtimeRef.current;
    const { descriptor } = inlineEdit;
    const tl = worldToScreen(
      { x: descriptor.worldRect.x, y: descriptor.worldRect.y },
      rt.camera,
      rt.viewport,
    );
    const w = Math.max(80, descriptor.worldRect.width * rt.camera.zoom);
    const h = Math.max(30, descriptor.worldRect.height * rt.camera.zoom);
    inlineStyle = {
      position: 'absolute',
      left: `${tl.x}px`,
      top: `${tl.y}px`,
      width: `${w}px`,
      minHeight: `${h}px`,
      fontFamily: descriptor.fontFamily,
      fontSize: `${Math.max(10, descriptor.fontSize * rt.camera.zoom)}px`,
      fontWeight: descriptor.fontWeight,
      textAlign: descriptor.textAlign,
      color: descriptor.color,
      backgroundColor: descriptor.backgroundColor,
      padding: `${Math.max(2, descriptor.padding * rt.camera.zoom)}px`,
      border: '1.5px solid #2563EB',
      borderRadius: '6px',
      outline: 'none',
      resize: 'both',
      overflow: 'hidden',
      lineHeight: 1.4,
      boxShadow: '0 4px 16px rgba(15, 23, 42, 0.14)',
      zIndex: 15,
    };
  }

  return (
    <div
      ref={containerRef}
      className={className}
      data-tessera-viewport="true"
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        touchAction: 'none',
        userSelect: 'none',
        cursor: cursorStyle,
        ...style,
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishInteraction(e, false)}
      onPointerCancel={(e) => finishInteraction(e, true)}
      onLostPointerCapture={(e) => finishInteraction(e, true)}
      onPointerEnter={(e) => {
        if (e.pointerType === 'pen' && runtimeRef.current) {
          runtimeRef.current.lastPenTimestamp = performance.now();
        }
      }}
      onPointerLeave={(e) => {
        const rt = runtimeRef.current;
        if (!rt) return;
        if (e.pointerType === 'pen') {
          rt.lastPenTimestamp = performance.now();
        }
        if (rt.eraserCursorWorld || rt.laserCursorWorld) {
          rt.eraserCursorWorld = null;
          rt.laserCursorWorld = null;
          scheduleRender({ overlay: true });
        }
      }}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
    >
      {/* Layer 1: Background & Adaptive Grid Canvas */}
      <canvas
        ref={bgCanvasRef}
        data-layer="background"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />

      {/* Layer 2: Static Scene Canvas (RBush Viewport-Culled) */}
      <canvas
        ref={sceneCanvasRef}
        data-layer="scene"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />

      {/* Layer 3: Interactive Overlay & Low-Latency Live Ink Canvas */}
      <canvas
        ref={overlayCanvasRef}
        data-layer="overlay"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />

      {/* Inline Text / Label Editor Overlay */}
      {inlineEdit && (
        <textarea
          ref={inlineTextareaRef}
          aria-label="Inline canvas text editor"
          value={inlineEdit.value}
          style={inlineStyle}
          onChange={(e) =>
            setInlineEdit((prev) =>
              prev ? { ...prev, value: e.target.value } : null,
            )
          }
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onBlur={() => finishInlineEdit(true)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
              finishInlineEdit(false);
            } else if (
              e.key === 'Enter' &&
              (!inlineEdit.descriptor.multiline || e.ctrlKey || e.metaKey)
            ) {
              e.preventDefault();
              finishInlineEdit(true);
            }
          }}
        />
      )}
    </div>
  );
});
