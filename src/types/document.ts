/**
 * Tessera Board Document Contract (Schema v1)
 *
 * READ-ONLY CONTRACT for Phase 2 workers.
 * Defines the persistent `.tessera` JSON document structure, coordinate system,
 * camera model, unified CanvasObject union, board backgrounds, and presets.
 *
 * Coordinate System Convention:
 * - World space uses right-handed 2D screen axes (+X right, +Y down) in logical CSS pixels at zoom 1.0.
 * - Camera `(x, y)` represents the WORLD coordinate located at the CENTER of the viewport.
 *   Conversion:
 *     screenX = (worldX - camera.x) * camera.zoom + viewportWidth / 2
 *     screenY = (worldY - camera.y) * camera.zoom + viewportHeight / 2
 *     worldX  = (screenX - viewportWidth / 2) / camera.zoom + camera.x
 *     worldY  = (screenY - viewportHeight / 2) / camera.zoom + camera.y
 */

export const DOCUMENT_SCHEMA_VERSION = 1 as const;

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Camera {
  /** World X coordinate at the center of the viewport. */
  x: number;
  /** World Y coordinate at the center of the viewport. */
  y: number;
  /** Scale multiplier where 1.0 = 100% (typical range 0.05 to 16.0). */
  zoom: number;
}

// ---------------------------------------------------------------------------
// Pressure & Ink Primitives
// ---------------------------------------------------------------------------

export interface PressureCurve {
  /** Curve evaluation mode: power-law gamma or cubic Bezier control points. */
  mode: 'gamma' | 'bezier';
  /** Power exponent when mode === 'gamma' (0.4 = softer, 1.0 = linear, 2.5 = firmer). */
  gamma: number;
  /** Minimum output pressure floor (0..1). */
  minPressure: number;
  /** Maximum output pressure ceiling (0..1). */
  maxPressure: number;
  /** Optional 4 normalized [0..1] cubic Bezier points [p0, p1, p2, p3] when mode === 'bezier'. */
  points?: [Point, Point, Point, Point];
}

export interface StrokeTaper {
  /** Taper factor or length ratio at stroke start (0..1). */
  start: number;
  /** Taper factor or length ratio at stroke end (0..1). */
  end: number;
  easing?: 'linear' | 'ease-out';
}

export type InkToolPreset =
  | 'ballpoint'
  | 'fountain'
  | 'pencil'
  | 'mechanical-pencil'
  | 'marker'
  | 'highlighter'
  | 'brush';

export interface InkPoint {
  /** Local X coordinate relative to the parent InkObject's `(x, y)` origin. */
  x: number;
  /** Local Y coordinate relative to the parent InkObject's `(x, y)` origin. */
  y: number;
  /** Normalized stylus pressure in [0, 1] (0.5 default for mouse/non-pressure input). */
  pressure: number;
  /** Stylus X tilt in degrees [-90, 90] (0 when unavailable). */
  tiltX: number;
  /** Stylus Y tilt in degrees [-90, 90] (0 when unavailable). */
  tiltY: number;
  /** High-resolution timestamp in milliseconds relative to stroke start (or DOMHighResTimeStamp). */
  timestamp: number;
}

// ---------------------------------------------------------------------------
// Shared Styling & Annotation Primitives
// ---------------------------------------------------------------------------

export type StrokeStyle = 'solid' | 'dashed' | 'dotted';

export type TextAlign = 'left' | 'center' | 'right';

export type ArrowheadStyle =
  | 'none'
  | 'arrow'
  | 'filled-arrow'
  | 'triangle'
  | 'diamond'
  | 'circle'
  | 'bar';

export interface ObjectLabel {
  text: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  color?: string;
  align?: TextAlign;
}

export type PortSide = 'top' | 'right' | 'bottom' | 'left' | 'center';

export interface NodePort {
  id: string;
  side: PortSide;
  /** Normalized position [0..1] along the side (0.5 = centered). */
  offset: number;
  label?: string;
}

// ---------------------------------------------------------------------------
// Unified CanvasObject Union
// ---------------------------------------------------------------------------

export type CanvasObjectType =
  | 'ink'
  | 'text'
  | 'shape'
  | 'line'
  | 'arrow'
  | 'node'
  | 'connector'
  | 'image'
  | 'container'
  | 'group';

export interface BaseCanvasObject {
  /** Persistent UUID v4 identifier. */
  id: string;
  type: CanvasObjectType;
  /** World X coordinate of the object's unrotated bounding box top-left. */
  x: number;
  /** World Y coordinate of the object's unrotated bounding box top-left. */
  y: number;
  /** World width of the object's bounding box (>= 0). */
  width: number;
  /** World height of the object's bounding box (>= 0). */
  height: number;
  /** Clockwise rotation around the bounding box center, in radians. */
  rotation: number;
  /** Explicit stacking index (also synchronized with BoardDocument.objectOrder). */
  zIndex: number;
  /** Optional layer ID; defaults to the document's primary layer when omitted. */
  layerId?: string;
  locked: boolean;
  visible: boolean;
  /** Optional parent GroupObject ID. */
  groupId?: string;
  /** Optional parent ContainerObject ID when spatially/explicitly housed in a container. */
  containerId?: string;
  /** Object opacity in [0, 1]. */
  opacity: number;
  /** ISO-8601 UTC creation timestamp. */
  createdAt: string;
  /** ISO-8601 UTC last-modified timestamp. */
  updatedAt: string;
  /** Optional extension metadata preserved across save/load cycles. */
  metadata?: Record<string, unknown>;
}

/** 1. Freehand stylus/pen ink stroke. */
export interface InkObject extends BaseCanvasObject {
  type: 'ink';
  /** Stroke samples in local coordinates relative to `(x, y)`. */
  points: InkPoint[];
  toolPreset: InkToolPreset;
  color: string;
  minWidth: number;
  maxWidth: number;
  /** Smoothing factor in [0, 1]. */
  smoothing: number;
  /** Streamline / stabilization factor in [0, 1]. */
  streamline?: number;
  pressureCurve: PressureCurve;
  taper: StrokeTaper;
  /** Highlighter uses `'multiply'` so underlying text/ink remains legible. */
  blendMode?: 'normal' | 'multiply';
  /** Fountain / calligraphy nib angle in radians. */
  nibAngle?: number;
  /** Pencil / graphite grain intensity in [0, 1]. */
  textureIntensity?: number;
  closed?: boolean;
}

/** 2. Rich single-style text block / sticky label. */
export interface TextObject extends BaseCanvasObject {
  type: 'text';
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle?: 'normal' | 'italic';
  lineHeight?: number;
  align: TextAlign;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  color: string;
  backgroundColor: string | null;
  borderColor?: string | null;
  borderRadius?: number;
  padding: number;
  autoHeight: boolean;
  autoWidth?: boolean;
}

export type ShapeKind =
  | 'rectangle'
  | 'rounded-rectangle'
  | 'circle'
  | 'ellipse'
  | 'diamond'
  | 'triangle'
  | 'polygon';

/** 3. Geometric technical & diagramming shape. */
export interface ShapeObject extends BaseCanvasObject {
  type: 'shape';
  shapeKind: ShapeKind;
  /** Number of sides when shapeKind === 'polygon' (default 6). */
  polygonSides?: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  cornerRadius: number;
  /** Optional subtle organic wobble (0 = crisp geometric). */
  roughness?: number;
  label?: ObjectLabel;
}

/** Shared geometry & styling for LineObject and ArrowObject. */
export interface LineLikeFields {
  /** Start point in LOCAL coordinates relative to `(x, y)`. */
  startPoint: Point;
  /** End point in LOCAL coordinates relative to `(x, y)`. */
  endPoint: Point;
  /** Optional quadratic Bezier control point in LOCAL coordinates relative to `(x, y)`. */
  controlPoint?: Point;
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  startArrowhead: ArrowheadStyle;
  endArrowhead: ArrowheadStyle;
  label?: ObjectLabel;
}

/** 4a. Straight or curved line segment. */
export interface LineObject extends BaseCanvasObject, LineLikeFields {
  type: 'line';
}

/** 4b. Directional arrow segment. */
export interface ArrowObject extends BaseCanvasObject, LineLikeFields {
  type: 'arrow';
}

export type DiagramNodeKind =
  | 'process'
  | 'decision'
  | 'terminal'
  | 'data'
  | 'database'
  | 'document'
  | 'card'
  | 'note';

/** 5. Structured diagram node with typed semantic kind, header, body, and connection ports. */
export interface DiagramNodeObject extends BaseCanvasObject {
  type: 'node';
  nodeKind: DiagramNodeKind;
  title: string;
  subtitle?: string;
  body?: string;
  headerColor: string;
  fill: string;
  stroke: string;
  strokeWidth?: number;
  textColor?: string;
  cornerRadius?: number;
  ports: NodePort[];
  tags?: string[];
}

export type ConnectorStyle = 'straight' | 'elbow' | 'curved';

export interface ConnectorEndpoint {
  /** Bound target CanvasObject ID, if attached. */
  objectId?: string;
  /** Port ID (from DiagramNodeObject.ports) or semantic side ('top' | 'right' | 'bottom' | 'left'). */
  port?: string;
  /** Endpoint position in WORLD coordinates (used when detached or as cached anchor). */
  point: Point;
}

/** 6. Smart object-to-object diagram connector. */
export interface ConnectorObject extends BaseCanvasObject {
  type: 'connector';
  connectorStyle: ConnectorStyle;
  source: ConnectorEndpoint;
  target: ConnectorEndpoint;
  startArrow: ArrowheadStyle;
  endArrow: ArrowheadStyle;
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  label?: ObjectLabel;
  /** Optional intermediate routing waypoints in WORLD coordinates. */
  waypoints?: Point[];
}

export type ImageObjectKind = 'image' | 'screenshot' | 'pdf-page';

/** 7. Local image, pasted screenshot, or imported PDF page. */
export interface ImageObject extends BaseCanvasObject {
  type: 'image';
  /** Local asset identifier in Tessera's Assets store. */
  assetId: string;
  naturalWidth: number;
  naturalHeight: number;
  caption?: string;
  kind: ImageObjectKind;
  /** Original PDF asset ID when kind === 'pdf-page'. */
  sourcePdfAssetId?: string;
  /** 1-based page number when kind === 'pdf-page'. */
  pageNumber?: number;
  /** Optional normalized crop rectangle [0..1]. */
  crop?: Bounds;
  borderRadius?: number;
  borderColor?: string | null;
  borderWidth?: number;
}

/** 8. Spatial frame / section container grouping visual zones on the board. */
export interface ContainerObject extends BaseCanvasObject {
  type: 'container';
  title: string;
  subtitle?: string;
  fill: string;
  stroke: string;
  strokeWidth?: number;
  strokeStyle?: StrokeStyle;
  headerColor?: string;
  cornerRadius?: number;
  padding: number;
  /** Explicitly linked child object IDs (also supports spatial containment). */
  childIds: string[];
  clipContent?: boolean;
  collapsed?: boolean;
}

/** 9. Logical grouping of multiple canvas objects. */
export interface GroupObject extends BaseCanvasObject {
  type: 'group';
  childIds: string[];
  name?: string;
}

export type CanvasObject =
  | InkObject
  | TextObject
  | ShapeObject
  | LineObject
  | ArrowObject
  | DiagramNodeObject
  | ConnectorObject
  | ImageObject
  | ContainerObject
  | GroupObject;

// ---------------------------------------------------------------------------
// Board Backgrounds & Presets (Strictly independent of App Light/Dark Theme)
// ---------------------------------------------------------------------------

export type BackgroundType =
  | 'blank'
  | 'ruled'
  | 'narrow-ruled'
  | 'graph'
  | 'dotted'
  | 'isometric'
  | 'hexagonal'
  | 'engineering'
  | 'blueprint'
  | 'image';

export type BackgroundTexture =
  | 'none'
  | 'paper-subtle'
  | 'cotton'
  | 'drafting'
  | 'blueprint-grain';

export type CanvasLayoutMode = 'infinite' | 'paper';

export type PaperSizePreset = 'a4' | 'letter' | 'b5' | 'a5';

export type PaperOrientation = 'portrait' | 'landscape';

export type PaperMarginPreset = 'narrow' | 'standard' | 'wide';

export interface PaperMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PaperLayoutConfig {
  size: PaperSizePreset;
  orientation: PaperOrientation;
  /** Logical page width in world CSS pixels (at 96 DPI). */
  width: number;
  /** Logical page height in world CSS pixels (at 96 DPI). */
  height: number;
  margins: PaperMargins;
  pageCount: number;
  /** Vertical gap in world pixels between consecutive paper pages. */
  pageGap: number;
}

export const PAPER_SIZE_DIMENSIONS_PX: Record<
  PaperSizePreset,
  { width: number; height: number }
> = {
  a4: { width: 794, height: 1123 },
  letter: { width: 816, height: 1056 },
  b5: { width: 665, height: 945 },
  a5: { width: 559, height: 794 },
};

export const PAPER_MARGIN_PRESETS: Record<PaperMarginPreset, PaperMargins> = {
  narrow: { top: 44, right: 36, bottom: 44, left: 52 },
  standard: { top: 64, right: 48, bottom: 56, left: 76 },
  wide: { top: 80, right: 72, bottom: 72, left: 96 },
};

export const DEFAULT_PAPER_LAYOUT: PaperLayoutConfig = {
  size: 'a4',
  orientation: 'portrait',
  width: PAPER_SIZE_DIMENSIONS_PX.a4.width,
  height: PAPER_SIZE_DIMENSIONS_PX.a4.height,
  margins: { ...PAPER_MARGIN_PRESETS.standard },
  pageCount: 1,
  pageGap: 40,
};

export interface BoardBackground {
  type: BackgroundType;
  backgroundColor: string;
  backgroundImageAssetId?: string | null;
  backgroundImageMode?: 'tile' | 'contain' | 'cover' | 'center';
  backgroundImageOpacity?: number;
  gridColor: string;
  /** Grid opacity in [0, 1]. */
  gridOpacity: number;
  /** Base spacing in world pixels. */
  gridSpacing: number;
  /** Base line/dot thickness in logical pixels. */
  gridThickness: number;
  /** Every Nth line rendered as a major grid line (0 or 1 disables major accents). */
  majorGridInterval: number;
  majorGridColor?: string;
  majorGridOpacity?: number;
  gridVisible: boolean;
  marginGuides: boolean;
  marginColor: string;
  /** Margin guide world X offset (e.g., vertical notebook rule). */
  marginOffset?: number;
  texture: BackgroundTexture;
  presetId?: string;
  /** Canvas layout mode: omitted or `'infinite'` = infinite whiteboard, `'paper'` = fixed-margin notebook paper. */
  layoutMode?: CanvasLayoutMode;
  /** Fixed paper dimensions, margins, and page stack configuration when `layoutMode === 'paper'`. */
  paper?: PaperLayoutConfig;
}

export interface BackgroundPreset {
  id: string;
  name: string;
  description: string;
  category: 'built-in' | 'custom';
  background: BoardBackground;
}

export const BUILT_IN_BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  {
    id: 'minimal-whiteboard',
    name: 'Minimal Whiteboard',
    description: 'Clean matte neutral canvas with zero distraction.',
    category: 'built-in',
    background: {
      type: 'blank',
      backgroundColor: '#FAF9F7',
      gridColor: '#D6D3CE',
      gridOpacity: 0.45,
      gridSpacing: 28,
      gridThickness: 1,
      majorGridInterval: 5,
      gridVisible: false,
      marginGuides: false,
      marginColor: '#DC6B6B',
      texture: 'none',
      presetId: 'minimal-whiteboard',
    },
  },
  {
    id: 'mathematics',
    name: 'Mathematics',
    description: 'Precision square graph grid with crisp 5x5 major intervals.',
    category: 'built-in',
    background: {
      type: 'graph',
      backgroundColor: '#FCFBF9',
      gridColor: '#8B9CB0',
      gridOpacity: 0.24,
      gridSpacing: 24,
      gridThickness: 1,
      majorGridInterval: 5,
      majorGridColor: '#5A708A',
      majorGridOpacity: 0.36,
      gridVisible: true,
      marginGuides: false,
      marginColor: '#C96A6A',
      texture: 'paper-subtle',
      presetId: 'mathematics',
    },
  },
  {
    id: 'engineering',
    name: 'Engineering',
    description: 'Classic engineering computation pad with fine subdivisions and margin rule.',
    category: 'built-in',
    background: {
      type: 'engineering',
      backgroundColor: '#F3F6EE',
      gridColor: '#6D8E70',
      gridOpacity: 0.22,
      gridSpacing: 20,
      gridThickness: 1,
      majorGridInterval: 5,
      majorGridColor: '#4A6E4E',
      majorGridOpacity: 0.38,
      gridVisible: true,
      marginGuides: true,
      marginColor: '#5B7F5E',
      marginOffset: -420,
      texture: 'drafting',
      presetId: 'engineering',
    },
  },
  {
    id: 'lecture-notes',
    name: 'Lecture Notes',
    description: 'Clean horizontal ruled paper with a vertical margin guide.',
    category: 'built-in',
    background: {
      type: 'ruled',
      backgroundColor: '#FFFDF8',
      gridColor: '#7B93B2',
      gridOpacity: 0.28,
      gridSpacing: 32,
      gridThickness: 1,
      majorGridInterval: 0,
      gridVisible: true,
      marginGuides: true,
      marginColor: '#D47B7B',
      marginOffset: -380,
      texture: 'cotton',
      presetId: 'lecture-notes',
    },
  },
  {
    id: 'brainstorming',
    name: 'Brainstorming',
    description: 'Subtle dot-grid surface ideal for spatial ideation and diagrams.',
    category: 'built-in',
    background: {
      type: 'dotted',
      backgroundColor: '#F7F7F5',
      gridColor: '#788292',
      gridOpacity: 0.36,
      gridSpacing: 28,
      gridThickness: 1.5,
      majorGridInterval: 0,
      gridVisible: true,
      marginGuides: false,
      marginColor: '#C96A6A',
      texture: 'none',
      presetId: 'brainstorming',
    },
  },
  {
    id: 'dark-blueprint',
    name: 'Dark Blueprint',
    description: 'Refined architectural drafting surface for low-glare technical schematics.',
    category: 'built-in',
    background: {
      type: 'blueprint',
      backgroundColor: '#162130',
      gridColor: '#5B84B1',
      gridOpacity: 0.22,
      gridSpacing: 24,
      gridThickness: 1,
      majorGridInterval: 5,
      majorGridColor: '#7AA6D6',
      majorGridOpacity: 0.36,
      gridVisible: true,
      marginGuides: true,
      marginColor: '#6C97C4',
      marginOffset: -480,
      texture: 'blueprint-grain',
      presetId: 'dark-blueprint',
    },
  },
] as const;

export const DEFAULT_BOARD_BACKGROUND: BoardBackground = {
  ...BUILT_IN_BACKGROUND_PRESETS[4].background, // Brainstorming dotted neutral
};

export const DEFAULT_PAPER_BACKGROUND: BoardBackground = {
  ...BUILT_IN_BACKGROUND_PRESETS[3].background, // Lecture Notes ruled cotton paper
  marginGuides: true,
  layoutMode: 'paper',
  paper: {
    ...DEFAULT_PAPER_LAYOUT,
    margins: { ...DEFAULT_PAPER_LAYOUT.margins },
  },
};

export const DEFAULT_CAMERA: Camera = {
  x: 0,
  y: 0,
  zoom: 1,
};

// ---------------------------------------------------------------------------
// Layers, Metadata & Complete BoardDocument
// ---------------------------------------------------------------------------

export interface BoardLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  order: number;
}

export interface BoardMetadata {
  tags: string[];
  description?: string;
  author?: string;
  thumbnailAssetId?: string | null;
  objectCount?: number;
  /** SHA-256 hex digest computed over normalized document payload for corruption checks. */
  checksum?: string;
  lastViewportBounds?: Bounds;
}

export interface BoardDocument {
  schemaVersion: typeof DOCUMENT_SCHEMA_VERSION;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  camera: Camera;
  background: BoardBackground;
  /** Map from object UUID to CanvasObject. */
  objects: Record<string, CanvasObject>;
  /** Bottom-to-top render order of object UUIDs. */
  objectOrder: string[];
  layers: BoardLayer[];
  metadata: BoardMetadata;
}

/** Standard default port positions for DiagramNodeObject instances. */
export const DEFAULT_NODE_PORTS: readonly NodePort[] = [
  { id: 'top', side: 'top', offset: 0.5 },
  { id: 'right', side: 'right', offset: 0.5 },
  { id: 'bottom', side: 'bottom', offset: 0.5 },
  { id: 'left', side: 'left', offset: 0.5 },
];
