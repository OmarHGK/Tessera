/**
 * BoardDocument Schema v1 Validation, Search Text Extraction & Deep UUID Cloning
 */

import {
  DOCUMENT_SCHEMA_VERSION,
  type BoardBackground,
  type BoardDocument,
  type CanvasObject,
} from '../../src/types/document';
import { SETTINGS_SCHEMA_VERSION } from '../../src/types/settings';
import {
  INK_TOOLS,
  MAX_PEN_PINNED_COLORS,
  MIN_PEN_PINNED_COLORS,
  normalizeHexColor,
} from '../../src/types/tools';
import {
  createId,
  normalizeBoardBackground,
} from '../../src/utils/documentFactory';

export interface DocumentValidationResult {
  valid: boolean;
  error?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates that an unknown parsed JSON value conforms to Tessera Schema v1.
 */
export function validateBoardDocument(value: unknown): DocumentValidationResult {
  if (!isPlainObject(value)) {
    return { valid: false, error: 'Document root must be a JSON object' };
  }

  if (value.schemaVersion !== DOCUMENT_SCHEMA_VERSION) {
    return {
      valid: false,
      error: `Unsupported schemaVersion: ${String(value.schemaVersion)} (expected ${DOCUMENT_SCHEMA_VERSION})`,
    };
  }

  if (typeof value.id !== 'string' || value.id.trim().length === 0) {
    return { valid: false, error: 'Document missing valid string "id"' };
  }

  if (typeof value.title !== 'string') {
    return { valid: false, error: 'Document missing string "title"' };
  }

  if (!isPlainObject(value.camera)) {
    return { valid: false, error: 'Document missing "camera" object' };
  }
  const { x, y, zoom } = value.camera;
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    typeof y !== 'number' ||
    !Number.isFinite(y) ||
    typeof zoom !== 'number' ||
    !Number.isFinite(zoom) ||
    zoom <= 0
  ) {
    return { valid: false, error: 'Document "camera" has invalid coordinates or zoom' };
  }

  if (!isPlainObject(value.background)) {
    return { valid: false, error: 'Document missing "background" object' };
  }
  if (
    typeof value.background.type !== 'string' ||
    typeof value.background.backgroundColor !== 'string'
  ) {
    return { valid: false, error: 'Document "background" missing type or backgroundColor' };
  }
  if (
    value.background.layoutMode !== undefined &&
    value.background.layoutMode !== 'infinite' &&
    value.background.layoutMode !== 'paper'
  ) {
    return { valid: false, error: 'Document "background.layoutMode" must be "infinite" or "paper"' };
  }

  if (!isPlainObject(value.objects)) {
    return { valid: false, error: 'Document missing "objects" record' };
  }

  if (
    !Array.isArray(value.objectOrder) ||
    !value.objectOrder.every((entry) => typeof entry === 'string')
  ) {
    return { valid: false, error: 'Document missing string[] "objectOrder"' };
  }

  if (!Array.isArray(value.layers)) {
    return { valid: false, error: 'Document missing "layers" array' };
  }

  if (!isPlainObject(value.metadata)) {
    return { valid: false, error: 'Document missing "metadata" object' };
  }
  if (
    value.metadata.tags !== undefined &&
    (!Array.isArray(value.metadata.tags) ||
      !value.metadata.tags.every((t) => typeof t === 'string'))
  ) {
    return { valid: false, error: 'Document "metadata.tags" must be string[]' };
  }

  return { valid: true };
}

/**
 * Extracts searchable plain text from all CanvasObjects and document metadata
 * for SQLite FTS5 / full-text search indexing.
 */
export function extractSearchableText(doc: BoardDocument): string {
  const parts: string[] = [];

  if (doc.metadata?.description) {
    parts.push(doc.metadata.description);
  }
  if (doc.metadata?.author) {
    parts.push(doc.metadata.author);
  }

  const orderedIds = new Set<string>(doc.objectOrder ?? []);
  const allObjects: CanvasObject[] = [];
  for (const id of orderedIds) {
    const obj = doc.objects[id];
    if (obj) allObjects.push(obj);
  }
  for (const [id, obj] of Object.entries(doc.objects)) {
    if (!orderedIds.has(id) && obj) {
      allObjects.push(obj);
    }
  }

  for (const obj of allObjects) {
    switch (obj.type) {
      case 'text':
        if (obj.content) parts.push(obj.content);
        break;
      case 'shape':
      case 'line':
      case 'arrow':
      case 'connector':
        if (obj.label?.text) parts.push(obj.label.text);
        break;
      case 'node':
        if (obj.title) parts.push(obj.title);
        if (obj.subtitle) parts.push(obj.subtitle);
        if (obj.body) parts.push(obj.body);
        if (obj.tags?.length) parts.push(obj.tags.join(' '));
        if (obj.ports?.length) {
          for (const port of obj.ports) {
            if (port.label) parts.push(port.label);
          }
        }
        break;
      case 'image':
        if (obj.caption) parts.push(obj.caption);
        break;
      case 'container':
        if (obj.title) parts.push(obj.title);
        if (obj.subtitle) parts.push(obj.subtitle);
        break;
      case 'group':
        if (obj.name) parts.push(obj.name);
        break;
      case 'ink':
        break;
    }
  }

  return parts
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0)
    .join('\n');
}

/**
 * Collects every local assetId referenced by a BoardDocument.
 */
export function extractReferencedAssetIds(doc: BoardDocument): Set<string> {
  const refs = new Set<string>();
  if (doc.background?.backgroundImageAssetId) {
    refs.add(doc.background.backgroundImageAssetId);
  }
  if (doc.metadata?.thumbnailAssetId) {
    refs.add(doc.metadata.thumbnailAssetId);
  }
  for (const obj of Object.values(doc.objects ?? {})) {
    if (obj && obj.type === 'image') {
      if (obj.assetId) refs.add(obj.assetId);
      if (obj.sourcePdfAssetId) refs.add(obj.sourcePdfAssetId);
    }
  }
  return refs;
}

/**
 * Deep-clones a BoardDocument with a brand-new board UUID and freshly generated
 * UUIDs for every object, remapping all internal references (`objectOrder`,
 * `groupId`, `containerId`, `childIds`, connector endpoints, custom layerIds).
 */
export function cloneDocumentWithNewIds(
  source: BoardDocument,
  options: {
    newBoardId?: string;
    newTitle?: string;
    now?: string;
  } = {},
): BoardDocument {
  const now = options.now ?? new Date().toISOString();
  const newBoardId = options.newBoardId ?? createId();
  const cloned = structuredClone(source);

  const objectIdMap = new Map<string, string>();
  for (const oldId of Object.keys(cloned.objects)) {
    objectIdMap.set(oldId, createId());
  }

  const layerIdMap = new Map<string, string>();
  const remappedLayers = (cloned.layers ?? []).map((layer) => {
    const nextLayerId = layer.id === 'layer-default' ? 'layer-default' : createId();
    layerIdMap.set(layer.id, nextLayerId);
    return { ...layer, id: nextLayerId };
  });

  const remappedObjects: Record<string, CanvasObject> = {};
  for (const [oldId, obj] of Object.entries(cloned.objects)) {
    const newId = objectIdMap.get(oldId) ?? createId();
    const nextObj: CanvasObject = {
      ...obj,
      id: newId,
      createdAt: now,
      updatedAt: now,
    };

    if (nextObj.layerId && layerIdMap.has(nextObj.layerId)) {
      nextObj.layerId = layerIdMap.get(nextObj.layerId);
    }
    if (nextObj.groupId && objectIdMap.has(nextObj.groupId)) {
      nextObj.groupId = objectIdMap.get(nextObj.groupId);
    }
    if (nextObj.containerId && objectIdMap.has(nextObj.containerId)) {
      nextObj.containerId = objectIdMap.get(nextObj.containerId);
    }

    if (nextObj.type === 'connector') {
      if (nextObj.source.objectId && objectIdMap.has(nextObj.source.objectId)) {
        nextObj.source = {
          ...nextObj.source,
          objectId: objectIdMap.get(nextObj.source.objectId),
        };
      }
      if (nextObj.target.objectId && objectIdMap.has(nextObj.target.objectId)) {
        nextObj.target = {
          ...nextObj.target,
          objectId: objectIdMap.get(nextObj.target.objectId),
        };
      }
    } else if (nextObj.type === 'container' || nextObj.type === 'group') {
      nextObj.childIds = nextObj.childIds.map(
        (childId) => objectIdMap.get(childId) ?? childId,
      );
    }

    remappedObjects[newId] = nextObj;
  }

  const remappedOrder = (cloned.objectOrder ?? [])
    .map((oldId) => objectIdMap.get(oldId))
    .filter((id): id is string => Boolean(id));

  // Include any objects not listed in objectOrder to guarantee consistency
  const orderSet = new Set(remappedOrder);
  for (const newId of Object.keys(remappedObjects)) {
    if (!orderSet.has(newId)) {
      remappedOrder.push(newId);
    }
  }

  const { checksum: _ignored, ...restMetadata } = cloned.metadata ?? { tags: [] };

  return {
    ...cloned,
    schemaVersion: DOCUMENT_SCHEMA_VERSION,
    id: newBoardId,
    title: options.newTitle?.trim() || cloned.title || 'Untitled Board',
    createdAt: now,
    updatedAt: now,
    objects: remappedObjects,
    objectOrder: remappedOrder,
    layers: remappedLayers,
    metadata: {
      ...restMetadata,
      tags: [...(restMetadata.tags ?? [])],
      thumbnailAssetId: null,
      objectCount: Object.keys(remappedObjects).length,
    },
  };
}

/**
 * Validates and normalizes a notebook's persisted `defaultBackground` payload.
 * Returns `undefined` for missing, null, or invalid values so legacy notebooks
 * degrade gracefully to the app default template.
 */
export function validateNotebookDefaultBackground(
  value: unknown,
): BoardBackground | undefined {
  return normalizeBoardBackground(value);
}

// ---------------------------------------------------------------------------
// AppSettings & Pen Pinned Colors Validation
// ---------------------------------------------------------------------------

export interface SettingsValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_APP_THEMES = new Set(['light', 'dark', 'system']);
const VALID_SHAPE_DETECTION_MODES = new Set(['off', 'hold', 'auto']);
const VALID_INK_TOOL_SET = new Set<string>(INK_TOOLS);

/**
 * Validates a `penPinnedColors` record, verifying tool keys, slot bounds
 * (`MIN_PEN_PINNED_COLORS..MAX_PEN_PINNED_COLORS`), and valid `#RGB`/`#RRGGBB` hex colors.
 */
export function validatePenPinnedColors(
  value: unknown,
): SettingsValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(value)) {
    return {
      valid: false,
      errors: ['"penPinnedColors" must be a plain object keyed by pen type'],
    };
  }

  for (const [key, entry] of Object.entries(value)) {
    if (!VALID_INK_TOOL_SET.has(key)) {
      errors.push(`Unknown pen type in "penPinnedColors": "${key}"`);
      continue;
    }
    if (!Array.isArray(entry)) {
      errors.push(`"penPinnedColors.${key}" must be an array of hex color strings`);
      continue;
    }
    if (entry.length < MIN_PEN_PINNED_COLORS) {
      errors.push(
        `"penPinnedColors.${key}" must contain at least ${MIN_PEN_PINNED_COLORS} color`,
      );
    }
    if (entry.length > MAX_PEN_PINNED_COLORS) {
      errors.push(
        `"penPinnedColors.${key}" cannot exceed ${MAX_PEN_PINNED_COLORS} colors`,
      );
    }
    entry.forEach((item, index) => {
      if (normalizeHexColor(item) === null) {
        errors.push(
          `"penPinnedColors.${key}[${index}]" is not a valid hex color: ${String(item)}`,
        );
      }
    });
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validates an unknown parsed settings object.
 * Missing optional fields (such as `penPinnedColors` in legacy settings files)
 * are treated as valid for backward-compatible migration.
 */
export function validateAppSettings(value: unknown): SettingsValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(value)) {
    return { valid: false, errors: ['Settings root must be a JSON object'] };
  }

  if (
    value.schemaVersion !== undefined &&
    value.schemaVersion !== SETTINGS_SCHEMA_VERSION
  ) {
    errors.push(
      `Unsupported settings schemaVersion: ${String(value.schemaVersion)} (expected ${SETTINGS_SCHEMA_VERSION})`,
    );
  }

  if (
    value.appTheme !== undefined &&
    (typeof value.appTheme !== 'string' || !VALID_APP_THEMES.has(value.appTheme))
  ) {
    errors.push(`Invalid "appTheme": ${String(value.appTheme)}`);
  }

  if (value.penPinnedColors !== undefined) {
    const pinnedResult = validatePenPinnedColors(value.penPinnedColors);
    if (!pinnedResult.valid) {
      errors.push(...pinnedResult.errors);
    }
  }

  if (isPlainObject(value.canvasDefaults) && value.canvasDefaults.shapeDetectionMode !== undefined) {
    if (
      typeof value.canvasDefaults.shapeDetectionMode !== 'string' ||
      !VALID_SHAPE_DETECTION_MODES.has(value.canvasDefaults.shapeDetectionMode)
    ) {
      errors.push(
        `Invalid "canvasDefaults.shapeDetectionMode": ${String(value.canvasDefaults.shapeDetectionMode)}`,
      );
    }
  }

  return { valid: errors.length === 0, errors };
}
