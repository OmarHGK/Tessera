/**
 * Tessera Infinite Canvas Engine — Public Entrypoint
 *
 * Exports:
 * - Camera & world coordinate transforms
 * - Geometry, bounds & smart snapping helpers
 * - RBush SpatialIndex for O(log n) culling & queries
 * - 7-pen Windows Ink pressure/spline/outline engine
 * - Connector port binding & routing (straight / elbow / curved)
 * - Background, object & board Canvas 2D renderers + AssetImageCache
 * - Hit-testing (point, marquee, lasso, stroke eraser, handles)
 * - Reversible CommandHistory & CanvasCommand implementations
 * - 3-layer React `<CanvasViewport />` component & imperative `CanvasController`
 */

export const ENGINE_VERSION = '0.1.3';

// Public types
export type {
  AnchorPortPosition,
  AssetImageResolver,
  AssetImageSource,
  BackgroundRenderOptions,
  CameraLimits,
  CanvasCommand,
  CanvasContextMenuEvent,
  CanvasController,
  CanvasDocumentChangeMeta,
  CanvasEngineSettings,
  CanvasViewportProps,
  ConnectorRouteResult,
  HistoryState,
  HitTestOptions,
  MinimapRenderOptions,
  MinimapTransform,
  ObjectRenderContext,
  PenDiagnosticSample,
  RenderBoardOptions,
  StrokeOutlineOptions,
  StrokeOutlineResult,
  StrokeSample,
  ViewportSize,
} from './types';

// Camera & world coordinate math
export {
  DEFAULT_CAMERA_LIMITS,
  DEFAULT_MAX_ZOOM,
  DEFAULT_MIN_ZOOM,
  clampZoom,
  fitBounds,
  fitBoundsToViewport,
  getViewportWorldBounds,
  isCameraEqual,
  panCameraByScreenDelta,
  resetCamera,
  resetView,
  screenToWorld,
  worldToScreen,
  zoomAtScreenPoint,
} from './camera';

// Geometry, bounds & snapping
export type { SmartSnapResult, SnapGuide } from './geometry';
export {
  boundsIntersect,
  computeDocumentBounds,
  computeObjectsBounds,
  computeSelectionBounds,
  computeSmartSnap,
  expandBounds,
  getObjectWorldAABB,
  getRotatedAABB,
  getRotatedRectCorners,
  localToWorldPoint,
  normalizeBounds,
  pointInBounds,
  pointInPolygon,
  pointToSegmentDistance,
  polygonBounds,
  polygonIntersectsBounds,
  polylineIntersectsPolygon,
  polylineIntersectsSegment,
  rotatePoint,
  segmentsIntersect,
  snapValue,
  unionBounds,
  worldToLocalPoint,
} from './geometry';

// RBush Spatial Index
export type { SpatialItem } from './spatialIndex';
export { SpatialIndex } from './spatialIndex';

// Windows Ink & 7-Pen Drawing Engine
export {
  computePointerVelocity,
  evaluatePressureCurve,
  interpolateSplinePoints,
  smoothInkPoints,
} from './strokes/pressure';
export {
  buildStrokeOutlineDetailed,
  buildStrokeOutlinePolygon,
  createInkObjectFromPoints,
} from './strokes/outlineBuilder';
export type {
  RecognizedShapeKind,
  RecognizedShapeResult,
  ShapeRecognitionStyle,
} from './strokes/shapeRecognizer';
export {
  recognizeShapeFromInkObject,
  recognizeShapeFromPoints,
} from './strokes/shapeRecognizer';
export type { InkRenderOptions } from './strokes/strokeRenderer';
export {
  getCachedStrokeOutline,
  isDarkColor,
  renderInkStrokeToCanvas,
  renderLiveStrokeToCanvas,
} from './strokes/strokeRenderer';

// Connector Port Binding & Dynamic Routing
export {
  computeConnectorRoute,
  findNearestAnchorPort,
  getObjectAnchorPorts,
  resolveEndpointWorldPosition,
  syncBoundConnectors,
} from './connectors';

// Backgrounds, Assets & Unified Object/Board Renderers
export { renderBackgroundToCanvas } from './backgroundRenderer';
export { AssetImageCache } from './renderers/assetCache';
export {
  renderArrowhead,
  renderBoardToCanvas,
  renderObjectToCanvas,
  wrapTextLines,
} from './renderers/objectRenderer';
export { renderBoardMinimap } from './minimapRenderer';

// Hit-Testing & Handles
export type {
  ResizeHandleDirection,
  SelectionHandleHit,
} from './hitTest';
export {
  getSelectionHandlePositions,
  hitTestEraserSegment,
  hitTestLasso,
  hitTestMarquee,
  hitTestObjectAtPoint,
  hitTestPoint,
  hitTestSelectionHandles,
} from './hitTest';

// Reversible Command History
export type {
  DeletedObjectRecord,
  ObjectPatchEntry,
  ObjectTransformEntry,
  ObjectTransformSnapshot,
  ReorderDirection,
  ReorderPlacement,
} from './history/commands';
export {
  AddObjectsCommand,
  BatchCommand,
  DeleteObjectsCommand,
  GroupCommand,
  ReorderObjectsCommand,
  TransformObjectsCommand,
  UngroupCommand,
  UpdateBackgroundCommand,
  UpdateObjectsCommand,
  captureTransformSnapshot,
  createDeleteWithConnectorsCommand,
  createMoveWithConnectorsCommand,
  createTransformWithConnectorsCommand,
} from './history/commands';
export { CommandHistory } from './history/CommandHistory';

// 3-Layer Infinite Canvas Viewport Component
export type { ToolCursorOptions } from './CanvasViewport';
export {
  CanvasViewport,
  createHollowCircleCursor,
  getCursorForTool,
} from './CanvasViewport';

// Fixed-Margin Paper Layout Helpers
export {
  getEffectivePaperLayout,
  getPaperFillCamera,
  getPaperPageRects,
  getPaperTotalBounds,
  isPaperBackground,
} from '../utils/paperLayout';
