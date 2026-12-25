/**
 * Tessera Tooling, Pen Presets & Drawing Defaults Contract
 *
 * READ-ONLY CONTRACT for Phase 2 workers.
 * Covers all 19 canvas tools, per-pen physics & pressure curves,
 * eraser modes, and geometric/diagram creation defaults.
 */

import type {
  ArrowheadStyle,
  ConnectorStyle,
  DiagramNodeKind,
  InkToolPreset,
  PressureCurve,
  ShapeKind,
  StrokeStyle,
  StrokeTaper,
  TextAlign,
} from './document';

export type SelectionToolId = 'select' | 'hand' | 'lasso' | 'eraser' | 'laser';

export type CreationToolId =
  | 'text'
  | 'shape'
  | 'line'
  | 'arrow'
  | 'connector'
  | 'node'
  | 'container'
  | 'image';

export type ToolId = SelectionToolId | InkToolPreset | CreationToolId;

export const INK_TOOLS: readonly InkToolPreset[] = [
  'ballpoint',
  'fountain',
  'pencil',
  'mechanical-pencil',
  'marker',
  'highlighter',
  'brush',
] as const;

export function isInkTool(tool: ToolId): tool is InkToolPreset {
  return (INK_TOOLS as readonly string[]).includes(tool);
}

// ---------------------------------------------------------------------------
// Pen Settings & Quick Slots
// ---------------------------------------------------------------------------

export interface PenToolSettings {
  tool: InkToolPreset;
  color: string;
  /** Nominal stroke width in world pixels. */
  size: number;
  /** Ratio of minimum width to nominal width at minimum pressure (0..1). */
  minWidthRatio: number;
  opacity: number;
  /** Path smoothing strength (0..1). */
  smoothing: number;
  /** Pointer stabilization / streamline factor (0..1). */
  streamline: number;
  pressureEnabled: boolean;
  pressureCurve: PressureCurve;
  tiltEnabled: boolean;
  /** Calligraphy nib angle in radians (used by fountain & chisel marker). */
  nibAngle: number;
  taper: StrokeTaper;
  blendMode: 'normal' | 'multiply';
  /** Graphite grain / paper tooth intensity (0..1, used by pencil & mechanical pencil). */
  textureIntensity: number;
}

export interface PenQuickSlot {
  id: string;
  label: string;
  tool: InkToolPreset;
  color: string;
  size: number;
}

export const DEFAULT_PRESSURE_CURVE: PressureCurve = {
  mode: 'gamma',
  gamma: 1.0,
  minPressure: 0.08,
  maxPressure: 1.0,
};

export const DEFAULT_PEN_SETTINGS: Record<InkToolPreset, PenToolSettings> = {
  ballpoint: {
    tool: 'ballpoint',
    color: '#1C2430',
    size: 2.2,
    minWidthRatio: 0.72,
    opacity: 0.96,
    smoothing: 0.45,
    streamline: 0.35,
    pressureEnabled: true,
    pressureCurve: { mode: 'gamma', gamma: 0.85, minPressure: 0.15, maxPressure: 1.0 },
    tiltEnabled: false,
    nibAngle: 0,
    taper: { start: 0.15, end: 0.25, easing: 'ease-out' },
    blendMode: 'normal',
    textureIntensity: 0,
  },
  fountain: {
    tool: 'fountain',
    color: '#17253B',
    size: 3.6,
    minWidthRatio: 0.25,
    opacity: 0.98,
    smoothing: 0.55,
    streamline: 0.45,
    pressureEnabled: true,
    pressureCurve: { mode: 'gamma', gamma: 1.15, minPressure: 0.05, maxPressure: 1.0 },
    tiltEnabled: true,
    nibAngle: Math.PI / 4,
    taper: { start: 0.3, end: 0.45, easing: 'ease-out' },
    blendMode: 'normal',
    textureIntensity: 0,
  },
  pencil: {
    tool: 'pencil',
    color: '#343A42',
    size: 2.8,
    minWidthRatio: 0.45,
    opacity: 0.78,
    smoothing: 0.25,
    streamline: 0.2,
    pressureEnabled: true,
    pressureCurve: { mode: 'gamma', gamma: 1.05, minPressure: 0.1, maxPressure: 1.0 },
    tiltEnabled: true,
    nibAngle: 0,
    taper: { start: 0.2, end: 0.35, easing: 'linear' },
    blendMode: 'normal',
    textureIntensity: 0.65,
  },
  'mechanical-pencil': {
    tool: 'mechanical-pencil',
    color: '#2E343D',
    size: 1.4,
    minWidthRatio: 0.78,
    opacity: 0.88,
    smoothing: 0.3,
    streamline: 0.25,
    pressureEnabled: true,
    pressureCurve: { mode: 'gamma', gamma: 0.9, minPressure: 0.2, maxPressure: 1.0 },
    tiltEnabled: false,
    nibAngle: 0,
    taper: { start: 0.1, end: 0.15, easing: 'linear' },
    blendMode: 'normal',
    textureIntensity: 0.28,
  },
  marker: {
    tool: 'marker',
    color: '#2563EB',
    size: 7.5,
    minWidthRatio: 0.68,
    opacity: 0.92,
    smoothing: 0.5,
    streamline: 0.4,
    pressureEnabled: true,
    pressureCurve: { mode: 'gamma', gamma: 0.9, minPressure: 0.2, maxPressure: 1.0 },
    tiltEnabled: true,
    nibAngle: Math.PI / 6,
    taper: { start: 0.08, end: 0.12, easing: 'linear' },
    blendMode: 'normal',
    textureIntensity: 0.08,
  },
  highlighter: {
    tool: 'highlighter',
    color: '#FACC15',
    size: 20,
    minWidthRatio: 0.92,
    opacity: 0.38,
    smoothing: 0.65,
    streamline: 0.55,
    pressureEnabled: false,
    pressureCurve: { mode: 'gamma', gamma: 1.0, minPressure: 0.85, maxPressure: 1.0 },
    tiltEnabled: false,
    nibAngle: 0,
    taper: { start: 0, end: 0, easing: 'linear' },
    blendMode: 'multiply',
    textureIntensity: 0,
  },
  brush: {
    tool: 'brush',
    color: '#181C24',
    size: 8.5,
    minWidthRatio: 0.14,
    opacity: 0.96,
    smoothing: 0.6,
    streamline: 0.5,
    pressureEnabled: true,
    pressureCurve: { mode: 'gamma', gamma: 1.25, minPressure: 0.04, maxPressure: 1.0 },
    tiltEnabled: true,
    nibAngle: 0,
    taper: { start: 0.35, end: 0.65, easing: 'ease-out' },
    blendMode: 'normal',
    textureIntensity: 0.12,
  },
};

// ---------------------------------------------------------------------------
// Eraser & Non-Ink Tool Defaults
// ---------------------------------------------------------------------------

export type EraserMode = 'stroke' | 'object';

export interface EraserSettings {
  mode: EraserMode;
  /** Eraser cursor hit radius in world pixels. */
  size: number;
  /** When true, eraser only removes InkObjects and leaves diagram shapes/nodes untouched. */
  eraseInkOnly: boolean;
}

export interface LaserSettings {
  /** Laser beam color (hex). */
  color: string;
  /** Laser core dot diameter in screen pixels. */
  size: number;
  /** Trail fade duration in milliseconds. */
  fadeDurationMs: number;
}

export interface ShapeToolDefaults {
  shapeKind: ShapeKind;
  polygonSides: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  cornerRadius: number;
  opacity: number;
}

export interface LineToolDefaults {
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  startArrowhead: ArrowheadStyle;
  endArrowhead: ArrowheadStyle;
  opacity: number;
}

export interface ConnectorToolDefaults {
  connectorStyle: ConnectorStyle;
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  startArrow: ArrowheadStyle;
  endArrow: ArrowheadStyle;
}

export interface NodeToolDefaults {
  nodeKind: DiagramNodeKind;
  headerColor: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
  cornerRadius: number;
}

export interface TextToolDefaults {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  align: TextAlign;
  color: string;
  backgroundColor: string | null;
  padding: number;
}

export interface ContainerToolDefaults {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  cornerRadius: number;
  padding: number;
}

export interface ToolState {
  activeTool: ToolId;
  /** Last active ink tool for quick toggle back from eraser/select. */
  lastInkTool: InkToolPreset;
  pens: Record<InkToolPreset, PenToolSettings>;
  /** Editable pinned/main color swatches per pen instrument. */
  penPinnedColors: PenPinnedColorsMap;
  quickSlots: PenQuickSlot[];
  colorSwatches: string[];
  eraser: EraserSettings;
  laser: LaserSettings;
  shape: ShapeToolDefaults;
  line: LineToolDefaults;
  arrow: LineToolDefaults;
  connector: ConnectorToolDefaults;
  node: NodeToolDefaults;
  text: TextToolDefaults;
  container: ContainerToolDefaults;
}

export interface PersistedToolDefaults {
  activeTool: ToolId;
  lastInkTool: InkToolPreset;
  eraser: EraserSettings;
  laser: LaserSettings;
  shape: ShapeToolDefaults;
  line: LineToolDefaults;
  arrow: LineToolDefaults;
  connector: ConnectorToolDefaults;
  node: NodeToolDefaults;
  text: TextToolDefaults;
  container: ContainerToolDefaults;
}

export type PenPinnedColorsMap = Record<InkToolPreset, string[]>;

export const MIN_PEN_PINNED_COLORS = 1;
export const MAX_PEN_PINNED_COLORS = 12;

export const DEFAULT_COLOR_SWATCHES: readonly string[] = [
  '#1C2430', // Ink Charcoal
  '#475569', // Technical Slate
  '#2563EB', // Engineering Blue
  '#0F766E', // Drafting Teal
  '#15803D', // Pine Green
  '#B45309', // Warm Ochre
  '#C2410C', // Terracotta
  '#BE123C', // Crimson Red
  '#6D28D9', // Muted Violet
  '#FACC15', // Highlighter Yellow
];

export const DEFAULT_PEN_PINNED_COLORS: Record<InkToolPreset, readonly string[]> = {
  ballpoint: [
    '#1C2430', // Ink Charcoal
    '#2563EB', // Engineering Blue
    '#BE123C', // Crimson Red
    '#15803D', // Pine Green
    '#6D28D9', // Muted Violet
    '#B45309', // Warm Ochre
    '#475569', // Technical Slate
  ],
  fountain: [
    '#17253B', // Deep Fountain Navy
    '#1E3A8A', // Royal Blue-Black
    '#0F766E', // Drafting Teal
    '#7F1D1D', // Oxblood Burgundy
    '#581C87', // Plum Ink
    '#78350F', // Sepia Brown
    '#1C2430', // Ink Charcoal
  ],
  pencil: [
    '#343A42', // 2B Graphite
    '#64748B', // HB Slate
    '#1C2430', // 6B Charcoal
    '#2563EB', // Drafting Blue
    '#B45309', // Warm Ochre
    '#BE123C', // Vermilion Pencil
    '#15803D', // Botanical Green
  ],
  'mechanical-pencil': [
    '#2E343D', // Fine Lead
    '#475569', // Technical Slate
    '#1C2430', // Dark Lead
    '#2563EB', // Non-Photo Blue
    '#0F766E', // Drafting Teal
    '#C2410C', // Terracotta
    '#BE123C', // Redline Crimson
  ],
  marker: [
    '#2563EB', // Engineering Blue
    '#1C2430', // Bold Charcoal
    '#BE123C', // Crimson Red
    '#15803D', // Pine Green
    '#C2410C', // Terracotta Orange
    '#6D28D9', // Muted Violet
    '#0F766E', // Drafting Teal
  ],
  highlighter: [
    '#FACC15', // Highlighter Yellow
    '#4ADE80', // Mint Green
    '#38BDF8', // Sky Blue
    '#FB7185', // Rose Pink
    '#C084FC', // Soft Lavender
    '#FB923C', // Warm Peach
  ],
  brush: [
    '#181C24', // Sumi Ink
    '#2563EB', // Cobalt Blue
    '#0F766E', // Studio Teal
    '#BE123C', // Crimson Red
    '#B45309', // Warm Ochre
    '#6D28D9', // Deep Violet
    '#15803D', // Forest Green
  ],
};

/**
 * Normalizes a `#RGB` or `#RRGGBB` hex color string into canonical uppercase `#RRGGBB`.
 * Returns `null` if the input is not a valid hex color.
 */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return null;
}

export function createDefaultPenPinnedColors(): PenPinnedColorsMap {
  return {
    ballpoint: [...DEFAULT_PEN_PINNED_COLORS.ballpoint],
    fountain: [...DEFAULT_PEN_PINNED_COLORS.fountain],
    pencil: [...DEFAULT_PEN_PINNED_COLORS.pencil],
    'mechanical-pencil': [...DEFAULT_PEN_PINNED_COLORS['mechanical-pencil']],
    marker: [...DEFAULT_PEN_PINNED_COLORS.marker],
    highlighter: [...DEFAULT_PEN_PINNED_COLORS.highlighter],
    brush: [...DEFAULT_PEN_PINNED_COLORS.brush],
  };
}

export function sanitizePenPinnedColorsForTool(
  tool: InkToolPreset,
  raw: unknown,
): string[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_PEN_PINNED_COLORS[tool]];
  }
  const normalized: string[] = [];
  for (const entry of raw) {
    const hex = normalizeHexColor(entry);
    if (hex) {
      normalized.push(hex);
      if (normalized.length >= MAX_PEN_PINNED_COLORS) break;
    }
  }
  if (normalized.length < MIN_PEN_PINNED_COLORS) {
    return [...DEFAULT_PEN_PINNED_COLORS[tool]];
  }
  return normalized;
}

export function sanitizePenPinnedColors(raw: unknown): PenPinnedColorsMap {
  const source =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const result = createDefaultPenPinnedColors();
  for (const tool of INK_TOOLS) {
    result[tool] = sanitizePenPinnedColorsForTool(tool, source[tool]);
  }
  return result;
}

export function arePenPinnedColorsDefault(
  tool: InkToolPreset,
  colors: readonly string[],
): boolean {
  const defaults = DEFAULT_PEN_PINNED_COLORS[tool];
  if (colors.length !== defaults.length) return false;
  return colors.every(
    (hex, i) => hex.toUpperCase() === defaults[i].toUpperCase(),
  );
}

export const DEFAULT_TOOL_STATE: ToolState = {
  activeTool: 'ballpoint',
  lastInkTool: 'ballpoint',
  pens: DEFAULT_PEN_SETTINGS,
  penPinnedColors: createDefaultPenPinnedColors(),
  quickSlots: [
    { id: 'slot-1', label: 'Ink Black', tool: 'ballpoint', color: '#1C2430', size: 2.2 },
    { id: 'slot-2', label: 'Blue Pen', tool: 'fountain', color: '#2563EB', size: 3.2 },
    { id: 'slot-3', label: 'Graphite', tool: 'pencil', color: '#343A42', size: 2.6 },
    { id: 'slot-4', label: 'Highlight', tool: 'highlighter', color: '#FACC15', size: 20 },
  ],
  colorSwatches: [...DEFAULT_COLOR_SWATCHES],
  eraser: {
    mode: 'stroke',
    size: 18,
    eraseInkOnly: true,
  },
  laser: {
    color: '#EF4444',
    size: 6,
    fadeDurationMs: 1100,
  },
  shape: {
    shapeKind: 'rounded-rectangle',
    polygonSides: 6,
    fill: '#FFFFFF',
    stroke: '#334155',
    strokeWidth: 2,
    strokeStyle: 'solid',
    cornerRadius: 8,
    opacity: 1,
  },
  line: {
    stroke: '#334155',
    strokeWidth: 2,
    strokeStyle: 'solid',
    startArrowhead: 'none',
    endArrowhead: 'none',
    opacity: 1,
  },
  arrow: {
    stroke: '#334155',
    strokeWidth: 2,
    strokeStyle: 'solid',
    startArrowhead: 'none',
    endArrowhead: 'filled-arrow',
    opacity: 1,
  },
  connector: {
    connectorStyle: 'elbow',
    stroke: '#475569',
    strokeWidth: 2,
    strokeStyle: 'solid',
    startArrow: 'none',
    endArrow: 'filled-arrow',
  },
  node: {
    nodeKind: 'process',
    headerColor: '#2563EB',
    fill: '#FFFFFF',
    stroke: '#CBD5E1',
    strokeWidth: 1.5,
    cornerRadius: 8,
  },
  text: {
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: 400,
    align: 'left',
    color: '#1C2430',
    backgroundColor: null,
    padding: 8,
  },
  container: {
    fill: 'rgba(241, 245, 249, 0.55)',
    stroke: '#94A3B8',
    strokeWidth: 1.5,
    strokeStyle: 'dashed',
    cornerRadius: 12,
    padding: 24,
  },
};

export const DEFAULT_PERSISTED_TOOL_DEFAULTS: PersistedToolDefaults = {
  activeTool: DEFAULT_TOOL_STATE.activeTool,
  lastInkTool: DEFAULT_TOOL_STATE.lastInkTool,
  eraser: DEFAULT_TOOL_STATE.eraser,
  laser: DEFAULT_TOOL_STATE.laser,
  shape: DEFAULT_TOOL_STATE.shape,
  line: DEFAULT_TOOL_STATE.line,
  arrow: DEFAULT_TOOL_STATE.arrow,
  connector: DEFAULT_TOOL_STATE.connector,
  node: DEFAULT_TOOL_STATE.node,
  text: DEFAULT_TOOL_STATE.text,
  container: DEFAULT_TOOL_STATE.container,
};
