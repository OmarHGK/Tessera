/**
 * Tessera API Client Accessor
 *
 * Returns the native Electron preload bridge (`window.tessera`) when running in
 * the desktop shell, or lazily initializes and attaches the browser fallback bridge
 * when running in Vite dev server, Vitest, or Playwright browser contexts.
 */

import type { TesseraAPI } from '../types/ipc';
import { createBrowserTesseraAPI } from './browserBridge';

let fallbackInstance: TesseraAPI | null = null;

export function getTesseraAPI(): TesseraAPI {
  if (typeof window !== 'undefined' && window.tessera) {
    return window.tessera;
  }
  if (!fallbackInstance) {
    fallbackInstance = createBrowserTesseraAPI({ persist: true });
    if (typeof window !== 'undefined') {
      window.tessera = fallbackInstance;
    }
  }
  return fallbackInstance;
}

export function isDesktopRuntime(): boolean {
  return getTesseraAPI().runtime === 'electron';
}
