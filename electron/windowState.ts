/**
 * Window Bounds & State Persistence (`<userData>/window-state.json`)
 *
 * Saves and restores Electron main window size, position (clamped to active
 * display workAreas so disconnected monitors never hide the window off-screen),
 * and maximized state across restarts.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface WindowWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized: boolean;
}

export const DEFAULT_WINDOW_WIDTH = 1440;
export const DEFAULT_WINDOW_HEIGHT = 920;
export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 620;

const WINDOW_STATE_FILE_NAME = 'window-state.json';

export function getWindowStateFilePath(userDataPath: string): string {
  return path.join(userDataPath, WINDOW_STATE_FILE_NAME);
}

function isVisibleOnAnyDisplay(
  bounds: { x: number; y: number; width: number; height: number },
  displays: readonly { workArea: WindowWorkArea }[],
): boolean {
  if (displays.length === 0) return true;
  const minOverlapX = 100;
  const minOverlapY = 80;
  return displays.some(({ workArea }) => {
    const overlapX =
      Math.min(bounds.x + bounds.width, workArea.x + workArea.width) -
      Math.max(bounds.x, workArea.x);
    const overlapY =
      Math.min(bounds.y + bounds.height, workArea.y + workArea.height) -
      Math.max(bounds.y, workArea.y);
    return overlapX >= minOverlapX && overlapY >= minOverlapY;
  });
}

export function loadWindowState(
  userDataPath: string,
  displays: readonly { workArea: WindowWorkArea }[],
): WindowState {
  const defaults: WindowState = {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    isMaximized: false,
  };
  const filePath = getWindowStateFilePath(userDataPath);
  if (!existsSync(filePath)) {
    return defaults;
  }

  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowState>;
    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width)
        ? Math.max(MIN_WINDOW_WIDTH, Math.round(parsed.width))
        : DEFAULT_WINDOW_WIDTH;
    const height =
      typeof parsed.height === 'number' && Number.isFinite(parsed.height)
        ? Math.max(MIN_WINDOW_HEIGHT, Math.round(parsed.height))
        : DEFAULT_WINDOW_HEIGHT;
    const isMaximized = Boolean(parsed.isMaximized);

    const hasPosition =
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y);

    if (hasPosition) {
      const x = Math.round(parsed.x!);
      const y = Math.round(parsed.y!);
      if (isVisibleOnAnyDisplay({ x, y, width, height }, displays)) {
        return { x, y, width, height, isMaximized };
      }
    }

    return { width, height, isMaximized };
  } catch {
    return defaults;
  }
}

export function saveWindowStateSync(
  userDataPath: string,
  state: WindowState,
): void {
  try {
    const filePath = getWindowStateFilePath(userDataPath);
    const dir = path.dirname(filePath);
    mkdirSync(dir, { recursive: true });
    const sanitized: WindowState = {
      ...(typeof state.x === 'number' && Number.isFinite(state.x)
        ? { x: Math.round(state.x) }
        : {}),
      ...(typeof state.y === 'number' && Number.isFinite(state.y)
        ? { y: Math.round(state.y) }
        : {}),
      width: Math.max(MIN_WINDOW_WIDTH, Math.round(state.width)),
      height: Math.max(MIN_WINDOW_HEIGHT, Math.round(state.height)),
      isMaximized: Boolean(state.isMaximized),
    };
    const json = JSON.stringify(sanitized, null, 2);
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, json, 'utf8');
    try {
      renameSync(tmpPath, filePath);
    } catch {
      writeFileSync(filePath, json, 'utf8');
    }
  } catch {
    // Never prevent app shutdown if window state cannot be persisted
  }
}
