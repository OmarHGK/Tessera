/**
 * Tessera Interactive Minimap Renderer
 *
 * Renders a scaled live overview of the infinite board alongside the current
 * viewport rectangle, returning a `MinimapTransform` so clicks & drags pan
 * the main canvas cleanly.
 */

import type { BoardDocument, Bounds, Camera, Point } from '../types/document';
import { getEffectivePaperLayout, getPaperTotalBounds } from '../utils/paperLayout';
import { getViewportWorldBounds } from './camera';
import { computeDocumentBounds, expandBounds, unionBounds } from './geometry';
import { renderBoardToCanvas } from './renderers/objectRenderer';
import type {
  AssetImageResolver,
  MinimapRenderOptions,
  MinimapTransform,
  ViewportSize,
} from './types';

interface CachedMinimapScene {
  objectsRef: BoardDocument['objects'];
  objectOrderRef: BoardDocument['objectOrder'];
  backgroundRef: BoardDocument['background'];
  worldBoundsKey: string;
  cssW: number;
  cssH: number;
  dpr: number;
  canvas: HTMLCanvasElement;
}

const minimapSceneCache = new WeakMap<HTMLCanvasElement, CachedMinimapScene>();

export function renderBoardMinimap(
  canvas: HTMLCanvasElement,
  doc: BoardDocument,
  camera: Camera,
  viewport: ViewportSize,
  resolveImage?: AssetImageResolver,
  options?: MinimapRenderOptions,
): MinimapTransform | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  if (cssW <= 0 || cssH <= 0) return null;

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const vpBounds = getViewportWorldBounds(camera, viewport);
  const docBounds = computeDocumentBounds(doc, 120);
  const paper = getEffectivePaperLayout(doc.background);
  const paperBounds = paper ? expandBounds(getPaperTotalBounds(paper), 40) : null;
  const combined =
    unionBounds([docBounds, paperBounds, vpBounds]) ??
    expandBounds(vpBounds, 200);

  // Ensure minimum world span so minimap looks calm on empty boards
  const minW = Math.max(combined.width, 1200);
  const minH = Math.max(combined.height, 800);
  const worldBounds: Bounds = {
    x: combined.x + combined.width * 0.5 - minW * 0.5,
    y: combined.y + combined.height * 0.5 - minH * 0.5,
    width: minW,
    height: minH,
  };

  const pad = options?.paddingPx ?? 10;
  const availW = Math.max(1, cssW - pad * 2);
  const availH = Math.max(1, cssH - pad * 2);
  const scale = Math.min(availW / worldBounds.width, availH / worldBounds.height);

  const contentW = worldBounds.width * scale;
  const contentH = worldBounds.height * scale;
  const offsetX = (cssW - contentW) * 0.5;
  const offsetY = (cssH - contentH) * 0.5;

  const miniCamera: Camera = {
    x: worldBounds.x + worldBounds.width * 0.5,
    y: worldBounds.y + worldBounds.height * 0.5,
    zoom: scale,
  };

  const worldBoundsKey = `${Math.round(worldBounds.x)}:${Math.round(worldBounds.y)}:${Math.round(worldBounds.width)}:${Math.round(worldBounds.height)}`;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  // Blit cached board scene offscreen when only camera changed
  let renderedFromCache = false;
  if (typeof document !== 'undefined') {
    const cached = minimapSceneCache.get(canvas);
    const cacheHit =
      cached &&
      cached.objectsRef === doc.objects &&
      cached.objectOrderRef === doc.objectOrder &&
      cached.backgroundRef === doc.background &&
      cached.worldBoundsKey === worldBoundsKey &&
      cached.cssW === cssW &&
      cached.cssH === cssH &&
      cached.dpr === dpr;

    if (cacheHit && cached) {
      ctx.drawImage(cached.canvas, 0, 0, cssW, cssH);
      renderedFromCache = true;
    } else {
      const offscreen =
        cached && cached.canvas.width === targetW && cached.canvas.height === targetH
          ? cached.canvas
          : document.createElement('canvas');
      if (offscreen.width !== targetW) offscreen.width = targetW;
      if (offscreen.height !== targetH) offscreen.height = targetH;
      const offCtx = offscreen.getContext('2d');
      if (offCtx) {
        offCtx.save();
        offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        offCtx.clearRect(0, 0, cssW, cssH);
        renderBoardToCanvas(offCtx, doc, miniCamera, { width: cssW, height: cssH }, {
          includeBackground: false,
          transparent: false,
          resolveImage,
          quality: 'balanced',
        });
        offCtx.restore();
        minimapSceneCache.set(canvas, {
          objectsRef: doc.objects,
          objectOrderRef: doc.objectOrder,
          backgroundRef: doc.background,
          worldBoundsKey,
          cssW,
          cssH,
          dpr,
          canvas: offscreen,
        });
        ctx.drawImage(offscreen, 0, 0, cssW, cssH);
        renderedFromCache = true;
      }
    }
  }

  if (!renderedFromCache) {
    renderBoardToCanvas(ctx, doc, miniCamera, { width: cssW, height: cssH }, {
      includeBackground: false,
      transparent: false,
      resolveImage,
      quality: 'balanced',
    });
  }

  // Current viewport frame overlay
  const vpRect: Bounds = {
    x: (vpBounds.x - miniCamera.x) * scale + cssW * 0.5,
    y: (vpBounds.y - miniCamera.y) * scale + cssH * 0.5,
    width: vpBounds.width * scale,
    height: vpBounds.height * scale,
  };

  ctx.fillStyle = options?.viewportFillColor ?? 'rgba(37, 99, 235, 0.12)';
  ctx.strokeStyle = options?.viewportStrokeColor ?? '#2563EB';
  ctx.lineWidth = 1.5;
  ctx.fillRect(vpRect.x, vpRect.y, vpRect.width, vpRect.height);
  ctx.strokeRect(vpRect.x, vpRect.y, vpRect.width, vpRect.height);
  ctx.restore();

  return {
    worldBounds,
    scale,
    offsetX,
    offsetY,
    viewportRect: vpRect,
    minimapToWorld: (pt: Point): Point => ({
      x: (pt.x - cssW * 0.5) / scale + miniCamera.x,
      y: (pt.y - cssH * 0.5) / scale + miniCamera.y,
    }),
  };
}
