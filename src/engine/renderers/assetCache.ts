/**
 * Tessera Async Asset Image Cache
 *
 * Bridges local asset IDs (`tessera-asset://<id>` or data URLs from
 * `getTesseraAPI().assets`) into synchronous Canvas 2D `HTMLImageElement`
 * lookups, notifying listeners whenever an image finishes loading so the
 * viewport redraws automatically.
 */

import { getTesseraAPI } from '../../services/tesseraClient';
import type { AssetImageSource } from '../types';

type CacheEntry =
  | { status: 'loading' }
  | { status: 'loaded'; image: AssetImageSource }
  | { status: 'error' };

export class AssetImageCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly listeners = new Set<(assetId: string) => void>();

  subscribe(listener: (assetId: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(assetId: string): void {
    for (const listener of this.listeners) {
      listener(assetId);
    }
  }

  /** Pre-populates an asset image synchronously (useful for exports & tests). */
  set(assetId: string, image: AssetImageSource): void {
    this.entries.set(assetId, { status: 'loaded', image });
    this.notify(assetId);
  }

  /** Returns true if an asset previously failed to load. */
  isError(assetId: string): boolean {
    return this.entries.get(assetId)?.status === 'error';
  }

  /**
   * Synchronous lookup for Canvas 2D renderers. Returns the loaded image if
   * ready, or `null` while triggering a one-time async load in the background.
   */
  get(assetId: string): AssetImageSource | null {
    if (!assetId) return null;
    const existing = this.entries.get(assetId);
    if (existing) {
      return existing.status === 'loaded' ? existing.image : null;
    }

    if (typeof Image === 'undefined') {
      return null;
    }

    this.entries.set(assetId, { status: 'loading' });
    void this.loadAsset(assetId);
    return null;
  }

  private async loadAsset(assetId: string): Promise<void> {
    try {
      const api = getTesseraAPI();
      let src = await api.assets.getAssetUrl(assetId);
      if (!src) {
        src = await api.assets.readAsDataUrl(assetId);
      }
      if (!src) {
        this.entries.set(assetId, { status: 'error' });
        this.notify(assetId);
        return;
      }

      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.entries.set(assetId, { status: 'loaded', image: img });
        this.notify(assetId);
      };
      img.onerror = async () => {
        // Fallback to data URL if custom protocol failed
        try {
          const dataUrl = await api.assets.readAsDataUrl(assetId);
          if (dataUrl && dataUrl !== src) {
            const fallbackImg = new Image();
            fallbackImg.onload = () => {
              this.entries.set(assetId, { status: 'loaded', image: fallbackImg });
              this.notify(assetId);
            };
            fallbackImg.onerror = () => {
              this.entries.set(assetId, { status: 'error' });
              this.notify(assetId);
            };
            fallbackImg.src = dataUrl;
            return;
          }
        } catch {
          // fall through to error state
        }
        this.entries.set(assetId, { status: 'error' });
        this.notify(assetId);
      };
      img.src = src;
    } catch {
      this.entries.set(assetId, { status: 'error' });
      this.notify(assetId);
    }
  }

  invalidate(assetId: string): void {
    this.entries.delete(assetId);
  }

  clear(): void {
    this.entries.clear();
  }
}
