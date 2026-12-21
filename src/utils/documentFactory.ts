/**
 * Tessera Document Factory & Pure Utilities
 *
 * Shared read-only helper functions for creating valid Schema v1 BoardDocuments,
 * generating persistent UUIDs, and resolving background presets.
 */

import {
  BUILT_IN_BACKGROUND_PRESETS,
  DEFAULT_BOARD_BACKGROUND,
  DEFAULT_CAMERA,
  DEFAULT_PAPER_BACKGROUND,
  DOCUMENT_SCHEMA_VERSION,
  type BackgroundPreset,
  type BackgroundTexture,
  type BackgroundType,
  type BoardBackground,
  type BoardDocument,
  type BoardLayer,
  type CanvasLayoutMode,
  type PaperLayoutConfig,
} from '../types/document';
import {
  arePaperLayoutsEqual,
  createPaperLayout,
  getInitialPaperCamera,
  normalizePaperLayout,
  normalizePaperTemplateBackground,
  stripPaperLayoutFromBackground,
} from './paperLayout';

export {
  arePaperLayoutsEqual,
  clampCameraToPaper,
  clampPointToBounds,
  createPaperBackground,
  createPaperLayout,
  detectPaperMarginPreset,
  findNearestPaperPage,
  findPaperPageAtPoint,
  getEffectivePaperLayout,
  getInitialPaperCamera,
  getPaperFillCamera,
  getPaperPageRects,
  getPaperTotalBounds,
  isPaperBackground,
  normalizePaperLayout,
  normalizePaperTemplateBackground,
  resolvePaperSizeDimensions,
  stripPaperLayoutFromBackground,
  type PaperPageRect,
} from './paperLayout';

const VALID_BACKGROUND_TYPES = new Set<BackgroundType>([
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
]);

const VALID_BACKGROUND_TEXTURES = new Set<BackgroundTexture>([
  'none',
  'paper-subtle',
  'cotton',
  'drafting',
  'blueprint-grain',
]);

const VALID_IMAGE_MODES = new Set<'tile' | 'contain' | 'cover' | 'center'>([
  'tile',
  'contain',
  'cover',
  'center',
]);

const BACKGROUND_TYPE_LABELS: Record<BackgroundType, string> = {
  blank: 'Blank',
  ruled: 'Ruled',
  'narrow-ruled': 'Narrow Ruled',
  graph: 'Graph',
  dotted: 'Dotted',
  isometric: 'Isometric',
  hexagonal: 'Hexagonal',
  engineering: 'Engineering',
  blueprint: 'Blueprint',
  image: 'Custom Image',
};

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC4122 v4 fallback for environments without crypto.randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function resolveBackgroundPreset(
  presetId?: string,
  customPresets: readonly BackgroundPreset[] = [],
): BoardBackground {
  if (!presetId) {
    return { ...DEFAULT_BOARD_BACKGROUND };
  }
  const all = [...BUILT_IN_BACKGROUND_PRESETS, ...customPresets];
  const found = all.find((p) => p.id === presetId);
  return found ? { ...found.background } : { ...DEFAULT_BOARD_BACKGROUND };
}

export function isCompleteBoardBackground(
  value: unknown,
): value is BoardBackground {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const bg = value as Record<string, unknown>;
  return (
    typeof bg.type === 'string' &&
    VALID_BACKGROUND_TYPES.has(bg.type as BackgroundType) &&
    typeof bg.backgroundColor === 'string' &&
    typeof bg.gridColor === 'string' &&
    typeof bg.gridOpacity === 'number' &&
    Number.isFinite(bg.gridOpacity) &&
    typeof bg.gridSpacing === 'number' &&
    Number.isFinite(bg.gridSpacing) &&
    typeof bg.gridThickness === 'number' &&
    Number.isFinite(bg.gridThickness) &&
    typeof bg.majorGridInterval === 'number' &&
    Number.isFinite(bg.majorGridInterval) &&
    typeof bg.gridVisible === 'boolean' &&
    typeof bg.marginGuides === 'boolean' &&
    typeof bg.marginColor === 'string' &&
    typeof bg.texture === 'string' &&
    VALID_BACKGROUND_TEXTURES.has(bg.texture as BackgroundTexture)
  );
}

/**
 * Validates and normalizes an unknown serialized/partial BoardBackground.
 * Returns undefined if the input is not a valid object or lacks a recognized `type`
 * and `backgroundColor`, allowing legacy or corrupted entries to degrade safely.
 */
export function normalizeBoardBackground(
  raw: unknown,
  fallback: BoardBackground = DEFAULT_BOARD_BACKGROUND,
): BoardBackground | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  if (
    typeof src.type !== 'string' ||
    !VALID_BACKGROUND_TYPES.has(src.type as BackgroundType) ||
    typeof src.backgroundColor !== 'string' ||
    src.backgroundColor.trim().length === 0
  ) {
    return undefined;
  }

  const clamp = (val: unknown, def: number, min: number, max: number): number =>
    typeof val === 'number' && Number.isFinite(val)
      ? Math.max(min, Math.min(max, val))
      : def;

  const normalized: BoardBackground = {
    type: src.type as BackgroundType,
    backgroundColor: src.backgroundColor.trim(),
    gridColor:
      typeof src.gridColor === 'string' && src.gridColor.trim().length > 0
        ? src.gridColor.trim()
        : fallback.gridColor,
    gridOpacity: clamp(src.gridOpacity, fallback.gridOpacity, 0, 1),
    gridSpacing: clamp(src.gridSpacing, fallback.gridSpacing, 4, 256),
    gridThickness: clamp(src.gridThickness, fallback.gridThickness, 0.25, 16),
    majorGridInterval: Math.round(
      clamp(src.majorGridInterval, fallback.majorGridInterval, 0, 64),
    ),
    gridVisible:
      typeof src.gridVisible === 'boolean'
        ? src.gridVisible
        : src.type !== 'blank',
    marginGuides:
      typeof src.marginGuides === 'boolean'
        ? src.marginGuides
        : fallback.marginGuides,
    marginColor:
      typeof src.marginColor === 'string' && src.marginColor.trim().length > 0
        ? src.marginColor.trim()
        : fallback.marginColor,
    texture:
      typeof src.texture === 'string' &&
      VALID_BACKGROUND_TEXTURES.has(src.texture as BackgroundTexture)
        ? (src.texture as BackgroundTexture)
        : fallback.texture,
  };

  if (src.backgroundImageAssetId === null || typeof src.backgroundImageAssetId === 'string') {
    normalized.backgroundImageAssetId = src.backgroundImageAssetId;
  }
  if (
    typeof src.backgroundImageMode === 'string' &&
    VALID_IMAGE_MODES.has(src.backgroundImageMode as 'tile' | 'contain' | 'cover' | 'center')
  ) {
    normalized.backgroundImageMode = src.backgroundImageMode as
      | 'tile'
      | 'contain'
      | 'cover'
      | 'center';
  }
  if (typeof src.backgroundImageOpacity === 'number' && Number.isFinite(src.backgroundImageOpacity)) {
    normalized.backgroundImageOpacity = Math.max(0, Math.min(1, src.backgroundImageOpacity));
  }
  if (typeof src.majorGridColor === 'string' && src.majorGridColor.trim().length > 0) {
    normalized.majorGridColor = src.majorGridColor.trim();
  }
  if (typeof src.majorGridOpacity === 'number' && Number.isFinite(src.majorGridOpacity)) {
    normalized.majorGridOpacity = Math.max(0, Math.min(1, src.majorGridOpacity));
  }
  if (typeof src.marginOffset === 'number' && Number.isFinite(src.marginOffset)) {
    normalized.marginOffset = src.marginOffset;
  }
  if (typeof src.presetId === 'string' && src.presetId.trim().length > 0) {
    normalized.presetId = src.presetId.trim();
  }
  if (src.layoutMode === 'paper') {
    normalized.layoutMode = 'paper';
    normalized.paper = normalizePaperLayout(src.paper);
  } else if (src.layoutMode === 'infinite') {
    normalized.layoutMode = 'infinite';
  }

  return normalized;
}

export function resolveNotebookDefaultBackground(
  notebook: { defaultBackground?: BoardBackground } | null | undefined,
  appDefault: BoardBackground = DEFAULT_BOARD_BACKGROUND,
): BoardBackground {
  const source = notebook?.defaultBackground ?? appDefault;
  return stripPaperLayoutFromBackground(source);
}

export function resolveNotebookDefaultPaperBackground(
  notebook: { defaultPaperBackground?: BoardBackground } | null | undefined,
  appDefaultPaper: BoardBackground = DEFAULT_PAPER_BACKGROUND,
): BoardBackground {
  const source = notebook?.defaultPaperBackground ?? appDefaultPaper;
  return normalizePaperTemplateBackground(source);
}

export function areBoardBackgroundSurfacesEqual(
  a: BoardBackground | null | undefined,
  b: BoardBackground | null | undefined,
): boolean {
  if (!a || !b) return false;
  return areBoardBackgroundsEqual(
    stripPaperLayoutFromBackground(a),
    stripPaperLayoutFromBackground(b),
  );
}

export function arePaperTemplatesEqual(
  a: BoardBackground | null | undefined,
  b: BoardBackground | null | undefined,
): boolean {
  if (!a || !b) return false;
  return areBoardBackgroundsEqual(
    normalizePaperTemplateBackground(a),
    normalizePaperTemplateBackground(b),
  );
}

export function areBoardBackgroundsEqual(
  a: BoardBackground | null | undefined,
  b: BoardBackground | null | undefined,
): boolean {
  if (!a || !b) return false;
  const normColor = (c?: string) => (c ?? '').trim().toLowerCase();
  if (a.type !== b.type) return false;
  if (normColor(a.backgroundColor) !== normColor(b.backgroundColor)) return false;
  if (a.gridVisible !== b.gridVisible) return false;
  if (a.gridVisible && a.type !== 'blank') {
    if (normColor(a.gridColor) !== normColor(b.gridColor)) return false;
    if (Math.abs(a.gridOpacity - b.gridOpacity) > 1e-4) return false;
    if (a.gridSpacing !== b.gridSpacing) return false;
    if (Math.abs(a.gridThickness - b.gridThickness) > 1e-4) return false;
    if (a.majorGridInterval !== b.majorGridInterval) return false;
    if (a.majorGridInterval > 1) {
      if (normColor(a.majorGridColor) !== normColor(b.majorGridColor)) return false;
      if (Math.abs((a.majorGridOpacity ?? 0) - (b.majorGridOpacity ?? 0)) > 1e-4) {
        return false;
      }
    }
  }
  if (a.marginGuides !== b.marginGuides) return false;
  if (a.marginGuides) {
    if (normColor(a.marginColor) !== normColor(b.marginColor)) return false;
    if ((a.marginOffset ?? -380) !== (b.marginOffset ?? -380)) return false;
  }
  if (a.texture !== b.texture) return false;
  if (a.type === 'image') {
    if ((a.backgroundImageAssetId ?? null) !== (b.backgroundImageAssetId ?? null)) {
      return false;
    }
    if ((a.backgroundImageMode ?? 'contain') !== (b.backgroundImageMode ?? 'contain')) {
      return false;
    }
    if (Math.abs((a.backgroundImageOpacity ?? 1) - (b.backgroundImageOpacity ?? 1)) > 1e-4) {
      return false;
    }
  }
  if ((a.layoutMode ?? 'infinite') !== (b.layoutMode ?? 'infinite')) {
    return false;
  }
  if (a.layoutMode === 'paper') {
    if (!arePaperLayoutsEqual(a.paper, b.paper)) {
      return false;
    }
  }
  return true;
}

export function describeBoardBackground(
  bg: BoardBackground,
  customPresets: readonly BackgroundPreset[] = [],
): string {
  const allPresets = [...BUILT_IN_BACKGROUND_PRESETS, ...customPresets];
  const isPaper = bg.layoutMode === 'paper';
  const baseBg: BoardBackground = isPaper
    ? { ...bg, layoutMode: undefined, paper: undefined }
    : bg;
  const paperSuffix = isPaper
    ? ` · ${(bg.paper?.size ?? 'a4').toUpperCase()} Paper`
    : '';
  if (baseBg.presetId) {
    const byId = allPresets.find((p) => p.id === baseBg.presetId);
    if (byId && areBoardBackgroundsEqual(baseBg, byId.background)) {
      return `${byId.name}${paperSuffix}`;
    }
  }
  const byMatch = allPresets.find((p) => areBoardBackgroundsEqual(baseBg, p.background));
  if (byMatch) {
    return `${byMatch.name}${paperSuffix}`;
  }
  return `Custom ${BACKGROUND_TYPE_LABELS[bg.type] ?? bg.type}${paperSuffix}`;
}

export function createDefaultLayer(): BoardLayer {
  return {
    id: 'layer-default',
    name: 'Layer 1',
    visible: true,
    locked: false,
    opacity: 1,
    order: 0,
  };
}

export interface CreateBoardDocumentOptions {
  id?: string;
  title: string;
  background?: Partial<BoardBackground>;
  presetId?: string;
  layoutMode?: CanvasLayoutMode;
  paper?: Partial<PaperLayoutConfig>;
  /** Notebook or app default background used when no explicit presetId or complete background is passed. */
  defaultBackground?: BoardBackground;
  customPresets?: readonly BackgroundPreset[];
  tags?: string[];
  now?: string;
}

export function createEmptyBoardDocument(
  options: CreateBoardDocumentOptions,
): BoardDocument {
  const now = options.now ?? new Date().toISOString();
  let background: BoardBackground;
  if (options.presetId) {
    const presetBg = resolveBackgroundPreset(options.presetId, options.customPresets);
    background = {
      ...presetBg,
      ...(options.background ?? {}),
    };
  } else if (isCompleteBoardBackground(options.background)) {
    background = { ...options.background };
  } else {
    const baseBg = options.defaultBackground
      ? { ...options.defaultBackground }
      : { ...DEFAULT_BOARD_BACKGROUND };
    background = {
      ...baseBg,
      ...(options.background ?? {}),
    };
  }

  const effectiveLayoutMode: CanvasLayoutMode =
    options.layoutMode ??
    (background.layoutMode === 'paper' ? 'paper' : 'infinite');

  if (effectiveLayoutMode === 'paper') {
    const wasAlreadyPaper = background.layoutMode === 'paper';
    const paper = createPaperLayout({
      ...(background.paper ?? {}),
      ...(options.paper ?? {}),
    });
    background = {
      ...background,
      layoutMode: 'paper',
      paper,
      marginGuides:
        options.background?.marginGuides ??
        (wasAlreadyPaper ? background.marginGuides : true),
    };
  } else if (options.layoutMode === 'infinite') {
    background = stripPaperLayoutFromBackground(background);
  }

  const isPaper = background.layoutMode === 'paper' && Boolean(background.paper);
  const initialCamera = isPaper
    ? getInitialPaperCamera(background.paper!)
    : { ...DEFAULT_CAMERA };

  return {
    schemaVersion: DOCUMENT_SCHEMA_VERSION,
    id: options.id ?? createId(),
    title: options.title.trim() || (isPaper ? 'Untitled Paper' : 'Untitled Board'),
    createdAt: now,
    updatedAt: now,
    camera: initialCamera,
    background,
    objects: {},
    objectOrder: [],
    layers: [createDefaultLayer()],
    metadata: {
      tags: options.tags ? [...options.tags] : [],
      objectCount: 0,
    },
  };
}

/**
 * Computes a deterministic hex hash string in browser or Node environments.
 * Uses Web Crypto SHA-256 when available, with a deterministic FNV-1a 64-bit fallback.
 */
export async function computeChecksumHex(payload: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0xdeadbeef ^ payload.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (
    (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
  );
}
