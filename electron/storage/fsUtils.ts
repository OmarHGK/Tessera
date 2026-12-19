/**
 * Atomic Filesystem, Checksum, and Concurrency Utilities for Tessera Storage
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BoardDocument } from '../../src/types/document';

const WINDOWS_RETRYABLE_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

function isNodeError(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Lightweight per-key async mutex to serialize overlapping writes to the same
 * board file, settings file, or global storage relocation.
 */
export class AsyncKeyedLock {
  private readonly queues = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    this.queues.set(key, tail);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.queues.get(key) === tail) {
        this.queues.delete(key);
      }
    }
  }
}

/**
 * Computes a lowercase hex SHA-256 digest of a UTF-8 string or binary buffer.
 */
export function sha256Hex(data: string | Uint8Array): string {
  const hash = crypto.createHash('sha256');
  if (typeof data === 'string') {
    hash.update(data, 'utf8');
  } else {
    hash.update(data);
  }
  return hash.digest('hex');
}

/**
 * Produces a deterministic checksum over a BoardDocument's payload excluding
 * `metadata.checksum` itself so checksum verification is self-consistent
 * regardless of JSON indentation or top-level key ordering.
 */
export function computeDocumentChecksum(doc: BoardDocument): string {
  const rawMetadata = doc.metadata ?? { tags: [] };
  const metadataKeys = Object.keys(rawMetadata)
    .filter((k) => k !== 'checksum')
    .sort();
  const normalizedMetadata: Record<string, unknown> = {};
  for (const key of metadataKeys) {
    const val = (rawMetadata as unknown as Record<string, unknown>)[key];
    if (val !== undefined) {
      normalizedMetadata[key] = val;
    }
  }

  const canonicalPayload = {
    schemaVersion: doc.schemaVersion,
    id: doc.id,
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    camera: doc.camera,
    background: doc.background,
    objects: doc.objects,
    objectOrder: doc.objectOrder,
    layers: doc.layers,
    metadata: normalizedMetadata,
  };

  return sha256Hex(JSON.stringify(canonicalPayload));
}

/**
 * Atomically writes data to `targetPath` using:
 *   `<target>.<pid>.<ts>.<rand>.tmp` -> write -> `fsync` -> close -> `fs.rename`
 * Retries transient Windows EPERM/EBUSY rename locks briefly.
 */
export async function writeFileAtomic(
  targetPath: string,
  data: string | Uint8Array,
): Promise<number> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });

  const rand = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${rand}.tmp`;
  const buffer =
    typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);

  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(tmpPath, 'w');
    await handle.writeFile(buffer);
    await handle.sync();
    await handle.close();
    handle = null;

    await renameWithRetry(tmpPath, targetPath);
    return buffer.byteLength;
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

/**
 * Renames a file with short Windows-safe retries and cross-device EXDEV fallback.
 */
export async function renameWithRetry(
  sourcePath: string,
  destPath: string,
  maxAttempts = 5,
): Promise<void> {
  await fs.mkdir(path.dirname(destPath), { recursive: true });

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fs.rename(sourcePath, destPath);
      return;
    } catch (err) {
      if (isNodeError(err) && err.code === 'EXDEV') {
        const data = await fs.readFile(sourcePath);
        await writeFileAtomic(destPath, data);
        await fs.unlink(sourcePath).catch(() => {});
        return;
      }
      if (
        attempt < maxAttempts &&
        isNodeError(err) &&
        err.code &&
        WINDOWS_RETRYABLE_CODES.has(err.code)
      ) {
        await sleep(25 * attempt);
        continue;
      }
      throw err;
    }
  }
}

/**
 * Checks whether a path exists on disk.
 */
export async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts a relative path to POSIX forward slashes for consistent DB storage.
 */
export function toPosixPath(p: string): string {
  return p.split(path.sep).join('/');
}

/**
 * Resolves a stored relative POSIX path safely inside `storageRoot`.
 * Throws if path escapes `storageRoot`.
 */
export function resolveInsideRoot(storageRoot: string, relativePath: string): string {
  const normalizedRoot = path.resolve(storageRoot);
  const resolved = path.resolve(normalizedRoot, relativePath);
  const rel = path.relative(normalizedRoot, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Unsafe storage path outside root: ${relativePath}`);
  }
  return resolved;
}

/**
 * Checks whether `candidate` is equal to or nested inside `parentDir`.
 */
export function isSubpathOrSame(parentDir: string, candidate: string): boolean {
  const normParent = path.resolve(parentDir);
  const normCandidate = path.resolve(candidate);
  const rel = path.relative(normParent, normCandidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Removes stale `*.tmp` files left behind by interrupted atomic writes.
 */
export async function cleanupStaleTempFiles(rootDir: string): Promise<number> {
  let removed = 0;
  const subdirs = ['Library', 'Assets', 'Backups', 'Settings'];

  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.tmp')) {
        try {
          await fs.unlink(fullPath);
          removed++;
        } catch {
          // Ignore locked temp files
        }
      }
    }
  };

  for (const sub of subdirs) {
    await walk(path.join(rootDir, sub));
  }
  return removed;
}

/**
 * Formats an ISO timestamp for safe use inside Windows filenames.
 */
export function formatFilenameTimestamp(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

/**
 * Recursively copies all files from `sourceDir` to `destDir`, skipping `.tmp` files,
 * and verifies that every copied file matches the source byte size.
 */
export async function copyDirectoryVerified(
  sourceDir: string,
  destDir: string,
): Promise<number> {
  if (!(await pathExists(sourceDir))) {
    return 0;
  }
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  let copiedCount = 0;

  for (const entry of entries) {
    if (entry.name.endsWith('.tmp')) continue;
    const srcPath = path.join(sourceDir, entry.name);
    const dstPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      copiedCount += await copyDirectoryVerified(srcPath, dstPath);
    } else if (entry.isFile()) {
      await copyFileVerified(srcPath, dstPath);
      copiedCount++;
    }
  }
  return copiedCount;
}

/**
 * Copies a single file and verifies destination byte size matches source.
 */
export async function copyFileVerified(
  sourcePath: string,
  destPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  const srcStat = await fs.stat(sourcePath);
  await fs.copyFile(sourcePath, destPath);
  const dstStat = await fs.stat(destPath);
  if (dstStat.size !== srcStat.size) {
    throw new Error(
      `File verification failed for "${destPath}": expected ${srcStat.size} bytes, got ${dstStat.size}`,
    );
  }
}

/**
 * Sanitizes a filename so it is safe on Windows and free of path traversal characters.
 */
export function sanitizeFileName(rawName: string, fallback = 'asset.bin'): string {
  const base = path.basename(rawName).trim();
  const cleaned = base
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}
