/**
 * Bootstrap Pointer Configuration (`<userData>/bootstrap.json`)
 *
 * Persists the user's chosen `storageLocation` across application restarts
 * without hardcoding paths inside the app bundle.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './fsUtils';

export interface BootstrapConfig {
  schemaVersion: 1;
  storageLocation: string;
  updatedAt: string;
}

const BOOTSTRAP_FILE_NAME = 'bootstrap.json';

export function getBootstrapFilePath(userDataPath: string): string {
  return path.join(userDataPath, BOOTSTRAP_FILE_NAME);
}

/**
 * Resolves the active storage root directory from `<userData>/bootstrap.json`,
 * falling back to `defaultStorageRoot` on first run or unreadable config.
 */
export async function resolveBootstrapStorageRoot(
  userDataPath: string,
  defaultStorageRoot: string,
): Promise<string> {
  const filePath = getBootstrapFilePath(userDataPath);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BootstrapConfig>;
    if (
      parsed &&
      typeof parsed.storageLocation === 'string' &&
      parsed.storageLocation.trim().length > 0
    ) {
      return path.resolve(parsed.storageLocation);
    }
  } catch {
    // Missing or invalid bootstrap.json: fall back cleanly to defaultStorageRoot
  }
  return path.resolve(defaultStorageRoot);
}

/**
 * Atomically writes `<userData>/bootstrap.json` pointing to `storageLocation`.
 */
export async function saveBootstrapStorageRoot(
  userDataPath: string,
  storageLocation: string,
): Promise<void> {
  const config: BootstrapConfig = {
    schemaVersion: 1,
    storageLocation: path.resolve(storageLocation),
    updatedAt: new Date().toISOString(),
  };
  await writeFileAtomic(
    getBootstrapFilePath(userDataPath),
    JSON.stringify(config, null, 2),
  );
}
