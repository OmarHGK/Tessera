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
  DOCUMENT_SCHEMA_VERSION,
  type BackgroundPreset,
  type BoardBackground,
  type BoardDocument,
  type BoardLayer,
} from '../types/document';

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
  customPresets?: readonly BackgroundPreset[];
  tags?: string[];
  now?: string;
}

export function createEmptyBoardDocument(
  options: CreateBoardDocumentOptions,
): BoardDocument {
  const now = options.now ?? new Date().toISOString();
  const baseBg = resolveBackgroundPreset(options.presetId, options.customPresets);
  const background: BoardBackground = {
    ...baseBg,
    ...(options.background ?? {}),
  };

  return {
    schemaVersion: DOCUMENT_SCHEMA_VERSION,
    id: options.id ?? createId(),
    title: options.title.trim() || 'Untitled Board',
    createdAt: now,
    updatedAt: now,
    camera: { ...DEFAULT_CAMERA },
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
