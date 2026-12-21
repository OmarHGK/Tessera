/**
 * Persistent Local Settings Store (`<storageRoot>/Settings/settings.json`)
 *
 * Atomically loads/saves AppSettings merged safely with DEFAULT_APP_SETTINGS.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_BOARD_BACKGROUND,
  DEFAULT_PAPER_BACKGROUND,
} from '../../src/types/document';
import type { DeepPartial } from '../../src/types/ipc';
import {
  DEFAULT_APP_SETTINGS,
  SETTINGS_SCHEMA_VERSION,
  type AppSettings,
} from '../../src/types/settings';
import { sanitizePenPinnedColors } from '../../src/types/tools';
import {
  normalizeBoardBackground,
  normalizePaperTemplateBackground,
  stripPaperLayoutFromBackground,
} from '../../src/utils/documentFactory';
import {
  formatFilenameTimestamp,
  pathExists,
  writeFileAtomic,
} from './fsUtils';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function deepMerge<T extends Record<string, unknown>>(
  base: T,
  patch: DeepPartial<T> | Record<string, unknown>,
): T {
  const result: Record<string, unknown> = structuredClone(base);
  for (const key of Object.keys(patch)) {
    const patchVal = (patch as Record<string, unknown>)[key];
    if (patchVal === undefined) continue;
    const baseVal = result[key];
    if (isPlainRecord(patchVal) && isPlainRecord(baseVal)) {
      result[key] = deepMerge(baseVal, patchVal);
    } else {
      result[key] = structuredClone(patchVal);
    }
  }
  return result as T;
}

export function getSettingsFilePath(storageRoot: string): string {
  return path.join(storageRoot, 'Settings', 'settings.json');
}

export function normalizeSettings(
  raw: unknown,
  storageRoot: string,
): AppSettings {
  const defaults = structuredClone(DEFAULT_APP_SETTINGS);
  const merged = isPlainRecord(raw)
    ? (deepMerge(
        defaults as unknown as Record<string, unknown>,
        raw,
      ) as unknown as AppSettings)
    : defaults;

  const normalizedBoardDefault = normalizeBoardBackground(
    merged.defaultBackground,
    DEFAULT_BOARD_BACKGROUND,
  );
  const normalizedPaperDefault = normalizeBoardBackground(
    merged.defaultPaperBackground,
    DEFAULT_PAPER_BACKGROUND,
  );

  return {
    ...merged,
    defaultBackground: stripPaperLayoutFromBackground(
      normalizedBoardDefault ?? DEFAULT_BOARD_BACKGROUND,
    ),
    defaultPaperBackground: normalizePaperTemplateBackground(
      normalizedPaperDefault ?? DEFAULT_PAPER_BACKGROUND,
    ),
    penPinnedColors: sanitizePenPinnedColors(merged.penPinnedColors),
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    storageLocation: path.resolve(storageRoot),
  };
}

export async function loadSettingsFromDisk(
  storageRoot: string,
): Promise<AppSettings> {
  const filePath = getSettingsFilePath(storageRoot);
  if (!(await pathExists(filePath))) {
    const fresh = normalizeSettings({}, storageRoot);
    await saveSettingsToDisk(storageRoot, fresh);
    return fresh;
  }

  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) {
      throw new Error('Settings JSON root must be an object');
    }
    return normalizeSettings(parsed, storageRoot);
  } catch {
    // Preserve corrupt settings file before falling back to safe defaults
    const backupName = `settings.corrupt-${formatFilenameTimestamp()}.json`;
    const corruptDest = path.join(storageRoot, 'Settings', backupName);
    await fs.copyFile(filePath, corruptDest).catch(() => {});

    const fallback = normalizeSettings({}, storageRoot);
    await saveSettingsToDisk(storageRoot, fallback);
    return fallback;
  }
}

export async function saveSettingsToDisk(
  storageRoot: string,
  settings: AppSettings,
): Promise<AppSettings> {
  const normalized: AppSettings = {
    ...structuredClone(settings),
    penPinnedColors: sanitizePenPinnedColors(settings.penPinnedColors),
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    storageLocation: path.resolve(storageRoot),
  };
  await writeFileAtomic(
    getSettingsFilePath(storageRoot),
    JSON.stringify(normalized, null, 2),
  );
  return normalized;
}
