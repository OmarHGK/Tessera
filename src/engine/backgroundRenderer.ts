/**
 * Tessera Canvas Background Renderer (Layer 1)
 *
 * Zoom-adaptive crisp rendering for all 10 BoardBackground types:
 * `blank`, `ruled`, `narrow-ruled`, `graph`, `dotted`, `isometric`,
 * `hexagonal`, `engineering`, `blueprint`, and `image`.
 *
 * Strictly independent of App Light/Dark chrome theme. Uses relative ctx
 * transforms (`save/restore`) so HiDPI & high-scale PNG/PDF previews work
 * automatically without clobbering caller canvas scaling.
 */

import type {
  BackgroundTexture,
  BoardBackground,
  Camera,
  PaperLayoutConfig,
} from '../types/document';
import {
  getEffectivePaperLayout,
  getPaperPageRects,
  type PaperPageRect,
} from '../utils/paperLayout';
import { getViewportWorldBounds, worldToScreen } from './camera';
import { isDarkColor } from './strokes/strokeRenderer';
import type { BackgroundRenderOptions, ViewportSize } from './types';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

// ---------------------------------------------------------------------------
// Cached Procedural Paper / Drafting Grain Texture
// ---------------------------------------------------------------------------

const texturePatternCache = new Map<string, CanvasPattern | null>();

function hashNoise(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function getBackgroundTexturePattern(
  ctx: CanvasRenderingContext2D,
  texture: BackgroundTexture,
  darkBg: boolean,
): CanvasPattern | null {
  if (texture === 'none') return null;
  if (typeof document === 'undefined' || typeof ctx.createPattern !== 'function') {
    return null;
  }

  const key = `${texture}|${darkBg ? 'd' : 'l'}`;
  if (texturePatternCache.has(key)) {
    return texturePatternCache.get(key) ?? null;
  }

  const size = 128;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tCtx = tile.getContext('2d');
  if (!tCtx || typeof tCtx.createImageData !== 'function') {
    return null;
  }

  const img = tCtx.createImageData(size, size);
  const data = img.data;

  const isLightGrain = darkBg || texture === 'blueprint-grain';
  const baseVal = isLightGrain ? 220 : 40;
  const strength =
    texture === 'paper-subtle'
      ? 0.032
      : texture === 'cotton'
        ? 0.055
        : texture === 'drafting'
          ? 0.042
          : 0.05; // blueprint-grain

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const n = hashNoise(x, y, 17);
      // Cotton adds gentle horizontal/vertical fiber weave
      const fiber =
        texture === 'cotton'
          ? (Math.sin(x * 0.45) * 0.2 + Math.sin(y * 0.35) * 0.2) * 0.5 + 0.5
          : 0.5;
      const alpha = Math.round(clamp((n * 0.75 + fiber * 0.25) * strength, 0, 0.14) * 255);
      data[idx] = baseVal;
      data[idx + 1] = baseVal;
      data[idx + 2] = baseVal;
      data[idx + 3] = alpha;
    }
  }

  tCtx.putImageData(img, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  texturePatternCache.set(key, pattern);
  return pattern;
}

/**
 * Computes an adaptive grid step & minor-line fade factor so grids never
 * collapse into solid moiré at low zoom levels while staying mathematically
 * anchored to world origin `(0, 0)`.
 */
function resolveAdaptiveSpacing(
  baseSpacing: number,
  zoom: number,
  majorInterval: number,
): { minorSpacing: number; majorSpacing: number; minorFade: number } {
  const safeBase = Math.max(4, baseSpacing || 24);
  const factor = majorInterval > 1 ? majorInterval : 2;
  let minorSpacing = safeBase;

  // Step up cleanly when screen spacing becomes too dense
  while (minorSpacing * zoom < 8 && minorSpacing < safeBase * 64) {
    minorSpacing *= factor;
  }

  const screenMinor = minorSpacing * zoom;
  const minorFade = clamp((screenMinor - 6) / 10, 0.12, 1);
  const majorSpacing = majorInterval > 1 ? minorSpacing * majorInterval : 0;

  return { minorSpacing, majorSpacing, minorFade };
}

function drawHorizontalLines(
  ctx: CanvasRenderingContext2D,
  worldBounds: { x: number; y: number; width: number; height: number },
  camera: Camera,
  viewport: ViewportSize,
  spacing: number,
  majorInterval: number,
  minorColor: string,
  minorAlpha: number,
  majorColor: string,
  majorAlpha: number,
  lineWidth: number,
): void {
  const startIndex = Math.floor(worldBounds.y / spacing) - 1;
  const endIndex = Math.ceil((worldBounds.y + worldBounds.height) / spacing) + 1;
  if (endIndex - startIndex > 2000) return;

  ctx.save();
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.strokeStyle = minorColor;
  ctx.globalAlpha = minorAlpha;
  ctx.beginPath();

  const majorYs: number[] = [];
  for (let i = startIndex; i <= endIndex; i++) {
    const wy = i * spacing;
    const sy = Math.round(worldToScreen({ x: 0, y: wy }, camera, viewport).y) + 0.5;
    if (majorInterval > 1 && i % majorInterval === 0) {
      majorYs.push(sy);
    } else {
      ctx.moveTo(0, sy);
      ctx.lineTo(viewport.width, sy);
    }
  }
  ctx.stroke();

  if (majorYs.length > 0) {
    ctx.strokeStyle = majorColor;
    ctx.globalAlpha = majorAlpha;
    ctx.lineWidth = Math.max(0.75, lineWidth * 1.45);
    ctx.beginPath();
    for (const sy of majorYs) {
      ctx.moveTo(0, sy);
      ctx.lineTo(viewport.width, sy);
    }
    ctx.stroke();
  }

  ctx.restore();
}

function drawOrthogonalGrid(
  ctx: CanvasRenderingContext2D,
  worldBounds: { x: number; y: number; width: number; height: number },
  camera: Camera,
  viewport: ViewportSize,
  spacing: number,
  majorInterval: number,
  minorColor: string,
  minorAlpha: number,
  majorColor: string,
  majorAlpha: number,
  lineWidth: number,
  drawCrosshairs: boolean,
): void {
  const startX = Math.floor(worldBounds.x / spacing) - 1;
  const endX = Math.ceil((worldBounds.x + worldBounds.width) / spacing) + 1;
  const startY = Math.floor(worldBounds.y / spacing) - 1;
  const endY = Math.ceil((worldBounds.y + worldBounds.height) / spacing) + 1;

  if (endX - startX > 1500 || endY - startY > 1500) return;

  const majorXs: number[] = [];
  const majorYs: number[] = [];

  ctx.save();
  ctx.strokeStyle = minorColor;
  ctx.globalAlpha = minorAlpha;
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.beginPath();

  for (let ix = startX; ix <= endX; ix++) {
    const sx = Math.round(worldToScreen({ x: ix * spacing, y: 0 }, camera, viewport).x) + 0.5;
    if (majorInterval > 1 && ix % majorInterval === 0) {
      majorXs.push(sx);
    } else {
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, viewport.height);
    }
  }
  for (let iy = startY; iy <= endY; iy++) {
    const sy = Math.round(worldToScreen({ x: 0, y: iy * spacing }, camera, viewport).y) + 0.5;
    if (majorInterval > 1 && iy % majorInterval === 0) {
      majorYs.push(sy);
    } else {
      ctx.moveTo(0, sy);
      ctx.lineTo(viewport.width, sy);
    }
  }
  ctx.stroke();

  if (majorXs.length > 0 || majorYs.length > 0) {
    ctx.strokeStyle = majorColor;
    ctx.globalAlpha = majorAlpha;
    ctx.lineWidth = Math.max(0.85, lineWidth * 1.45);
    ctx.beginPath();
    for (const sx of majorXs) {
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, viewport.height);
    }
    for (const sy of majorYs) {
      ctx.moveTo(0, sy);
      ctx.lineTo(viewport.width, sy);
    }
    ctx.stroke();

    // Blueprint crosshair accents at major intersections
    if (drawCrosshairs && majorXs.length * majorYs.length <= 2500) {
      ctx.globalAlpha = clamp(majorAlpha * 1.4, 0, 0.85);
      ctx.lineWidth = Math.max(1, lineWidth * 1.3);
      ctx.beginPath();
      const arm = 3.5;
      for (const sx of majorXs) {
        for (const sy of majorYs) {
          ctx.moveTo(sx - arm, sy);
          ctx.lineTo(sx + arm, sy);
          ctx.moveTo(sx, sy - arm);
          ctx.lineTo(sx, sy + arm);
        }
      }
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawDottedGrid(
  ctx: CanvasRenderingContext2D,
  worldBounds: { x: number; y: number; width: number; height: number },
  camera: Camera,
  viewport: ViewportSize,
  spacing: number,
  majorInterval: number,
  minorColor: string,
  minorAlpha: number,
  majorColor: string,
  majorAlpha: number,
  thickness: number,
): void {
  const startX = Math.floor(worldBounds.x / spacing) - 1;
  const endX = Math.ceil((worldBounds.x + worldBounds.width) / spacing) + 1;
  const startY = Math.floor(worldBounds.y / spacing) - 1;
  const endY = Math.ceil((worldBounds.y + worldBounds.height) / spacing) + 1;

  if ((endX - startX) * (endY - startY) > 40000) return;

  const baseR = clamp(thickness * Math.sqrt(Math.min(2.2, Math.max(0.45, camera.zoom))), 0.8, 3.2);
  const majorR = Math.min(4.2, baseR * 1.45);

  ctx.save();
  ctx.fillStyle = minorColor;
  ctx.globalAlpha = minorAlpha;
  ctx.beginPath();

  const majorPoints: Array<[number, number]> = [];
  for (let ix = startX; ix <= endX; ix++) {
    const sx = worldToScreen({ x: ix * spacing, y: 0 }, camera, viewport).x;
    const isMajorX = majorInterval > 1 && ix % majorInterval === 0;
    for (let iy = startY; iy <= endY; iy++) {
      const sy = worldToScreen({ x: 0, y: iy * spacing }, camera, viewport).y;
      if (isMajorX && iy % majorInterval === 0) {
        majorPoints.push([sx, sy]);
      } else {
        ctx.moveTo(sx + baseR, sy);
        ctx.arc(sx, sy, baseR, 0, Math.PI * 2);
      }
    }
  }
  ctx.fill();

  if (majorPoints.length > 0) {
    ctx.fillStyle = majorColor;
    ctx.globalAlpha = majorAlpha;
    ctx.beginPath();
    for (const [sx, sy] of majorPoints) {
      ctx.moveTo(sx + majorR, sy);
      ctx.arc(sx, sy, majorR, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  ctx.restore();
}

function drawIsometricGrid(
  ctx: CanvasRenderingContext2D,
  worldBounds: { x: number; y: number; width: number; height: number },
  camera: Camera,
  viewport: ViewportSize,
  spacing: number,
  color: string,
  alpha: number,
  lineWidth: number,
): void {
  const cos30 = Math.sqrt(3) / 2;
  const tan30 = 1 / Math.sqrt(3);
  const dx = spacing * cos30;

  const minX = worldBounds.x;
  const maxX = worldBounds.x + worldBounds.width;
  const minY = worldBounds.y;
  const maxY = worldBounds.y + worldBounds.height;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.beginPath();

  // Family 1: Vertical lines at x = k * dx
  const startCol = Math.floor(minX / dx) - 1;
  const endCol = Math.ceil(maxX / dx) + 1;
  if (endCol - startCol <= 1200) {
    for (let k = startCol; k <= endCol; k++) {
      const sx = worldToScreen({ x: k * dx, y: 0 }, camera, viewport).x;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, viewport.height);
    }
  }

  // Family 2 (+30 deg): y - tan30 * x = k * spacing
  const c2Min = minY - tan30 * maxX;
  const c2Max = maxY - tan30 * minX;
  const k2Start = Math.floor(c2Min / spacing) - 1;
  const k2End = Math.ceil(c2Max / spacing) + 1;
  if (k2End - k2Start <= 1200) {
    for (let k = k2Start; k <= k2End; k++) {
      const c = k * spacing;
      const p1 = worldToScreen({ x: minX, y: tan30 * minX + c }, camera, viewport);
      const p2 = worldToScreen({ x: maxX, y: tan30 * maxX + c }, camera, viewport);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
    }
  }

  // Family 3 (-30 deg): y + tan30 * x = k * spacing
  const c3Min = minY + tan30 * minX;
  const c3Max = maxY + tan30 * maxX;
  const k3Start = Math.floor(c3Min / spacing) - 1;
  const k3End = Math.ceil(c3Max / spacing) + 1;
  if (k3End - k3Start <= 1200) {
    for (let k = k3Start; k <= k3End; k++) {
      const c = k * spacing;
      const p1 = worldToScreen({ x: minX, y: -tan30 * minX + c }, camera, viewport);
      const p2 = worldToScreen({ x: maxX, y: -tan30 * maxX + c }, camera, viewport);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
    }
  }

  ctx.stroke();
  ctx.restore();
}

function drawHexagonalGrid(
  ctx: CanvasRenderingContext2D,
  worldBounds: { x: number; y: number; width: number; height: number },
  camera: Camera,
  viewport: ViewportSize,
  spacing: number,
  color: string,
  alpha: number,
  lineWidth: number,
): void {
  // Pointy-top regular hexagon tessellation with outer radius R = spacing
  const R = spacing;
  const hexW = Math.sqrt(3) * R;
  const rowH = 1.5 * R;

  const startRow = Math.floor((worldBounds.y - R) / rowH) - 1;
  const endRow = Math.ceil((worldBounds.y + worldBounds.height + R) / rowH) + 1;
  const startCol = Math.floor((worldBounds.x - hexW) / hexW) - 1;
  const endCol = Math.ceil((worldBounds.x + worldBounds.width + hexW) / hexW) + 1;

  if ((endRow - startRow) * (endCol - startCol) > 16000) return;

  // Precompute 6 unit pointy-top offsets scaled by R * camera.zoom
  const screenR = R * camera.zoom;
  const offsets: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    offsets.push([Math.cos(angle) * screenR, Math.sin(angle) * screenR]);
  }

  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.beginPath();

  // Draw only the 3 unique edges per hex (edges 0->1, 1->2, 2->3) to avoid double-stroking shared edges!
  for (let row = startRow; row <= endRow; row++) {
    const cy = row * rowH;
    const xShift = (row & 1) !== 0 ? hexW * 0.5 : 0;
    for (let col = startCol; col <= endCol; col++) {
      const cx = col * hexW + xShift;
      const center = worldToScreen({ x: cx, y: cy }, camera, viewport);
      ctx.moveTo(center.x + offsets[0][0], center.y + offsets[0][1]);
      ctx.lineTo(center.x + offsets[1][0], center.y + offsets[1][1]);
      ctx.lineTo(center.x + offsets[2][0], center.y + offsets[2][1]);
      ctx.lineTo(center.x + offsets[3][0], center.y + offsets[3][1]);
    }
  }

  ctx.stroke();
  ctx.restore();
}

function drawBackgroundImage(
  ctx: CanvasRenderingContext2D,
  background: BoardBackground,
  camera: Camera,
  viewport: ViewportSize,
  options?: BackgroundRenderOptions,
): void {
  const assetId = background.backgroundImageAssetId;
  if (!assetId || !options?.resolveImage) return;
  const img = options.resolveImage(assetId);
  if (!img) return;

  const imgW =
    'naturalWidth' in img && img.naturalWidth > 0 ? img.naturalWidth : img.width;
  const imgH =
    'naturalHeight' in img && img.naturalHeight > 0 ? img.naturalHeight : img.height;
  if (imgW <= 0 || imgH <= 0) return;

  const mode = background.backgroundImageMode ?? 'contain';
  const opacity = clamp(background.backgroundImageOpacity ?? 1, 0, 1);

  ctx.save();
  ctx.globalAlpha = opacity;

  if (mode === 'tile') {
    ctx.translate(viewport.width * 0.5, viewport.height * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    const pattern = ctx.createPattern(img, 'repeat');
    if (pattern) {
      const wb = getViewportWorldBounds(camera, viewport);
      ctx.fillStyle = pattern;
      ctx.fillRect(wb.x, wb.y, wb.width, wb.height);
    }
  } else if (mode === 'center') {
    ctx.translate(viewport.width * 0.5, viewport.height * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    ctx.drawImage(img, -imgW * 0.5, -imgH * 0.5, imgW, imgH);
  } else {
    // 'contain' or 'cover' framed cleanly against viewport
    const scaleX = viewport.width / imgW;
    const scaleY = viewport.height / imgH;
    const scale = mode === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    ctx.drawImage(
      img,
      (viewport.width - drawW) * 0.5,
      (viewport.height - drawH) * 0.5,
      drawW,
      drawH,
    );
  }

  ctx.restore();
}

function drawPaperSurfaceToCanvas(
  ctx: CanvasRenderingContext2D,
  background: BoardBackground,
  paper: PaperLayoutConfig,
  camera: Camera,
  viewport: ViewportSize,
  options?: BackgroundRenderOptions,
): void {
  const darkPaper = isDarkColor(background.backgroundColor || '#FAF9F7');
  // 1. Calm desk surround
  ctx.fillStyle = darkPaper ? '#0C121B' : '#E6E8EC';
  ctx.fillRect(0, 0, viewport.width, viewport.height);

  const worldBounds = getViewportWorldBounds(camera, viewport);
  const pages = getPaperPageRects(paper);
  const totalPages = pages.length;

  const baseSpacing = Math.max(6, background.gridSpacing || 24);
  const majorInterval = Math.max(0, Math.floor(background.majorGridInterval || 0));
  const minorColor = background.gridColor || '#8B9CB0';
  const majorColor = background.majorGridColor || minorColor;
  const baseOpacity = clamp(background.gridOpacity ?? 0.25, 0, 1);
  const baseMajorOpacity = clamp(
    background.majorGridOpacity ?? Math.min(1, baseOpacity * 1.55),
    0,
    1,
  );
  const thickness = clamp(background.gridThickness || 1, 0.4, 5);
  const isRuled = background.type === 'ruled' || background.type === 'narrow-ruled';

  const texturePattern =
    background.texture && background.texture !== 'none'
      ? getBackgroundTexturePattern(ctx, background.texture, darkPaper)
      : null;

  const toScreenRect = (b: { x: number; y: number; width: number; height: number }) => {
    const tl = worldToScreen({ x: b.x, y: b.y }, camera, viewport);
    return {
      x: tl.x,
      y: tl.y,
      w: b.width * camera.zoom,
      h: b.height * camera.zoom,
    };
  };

  for (const page of pages) {
    const { sheet, content } = page;
    // Viewport cull offscreen pages
    if (
      sheet.x + sheet.width < worldBounds.x - 40 ||
      sheet.x > worldBounds.x + worldBounds.width + 40 ||
      sheet.y + sheet.height < worldBounds.y - 40 ||
      sheet.y > worldBounds.y + worldBounds.height + 40
    ) {
      continue;
    }

    const sRect = toScreenRect(sheet);
    const cRect = toScreenRect(content);

    // Subtle elevation shadow + crisp outer border
    ctx.save();
    ctx.shadowColor = darkPaper ? 'rgba(0, 0, 0, 0.45)' : 'rgba(15, 23, 42, 0.14)';
    ctx.shadowBlur = Math.max(4, Math.min(20, 14 * camera.zoom));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, Math.min(6, 3 * camera.zoom));
    ctx.fillStyle = background.backgroundColor || '#FAF9F7';
    ctx.fillRect(sRect.x, sRect.y, sRect.w, sRect.h);
    ctx.restore();

    // Clip everything inside the physical sheet
    ctx.save();
    ctx.beginPath();
    ctx.rect(sRect.x, sRect.y, sRect.w, sRect.h);
    ctx.clip();

    // Paper surface fill
    ctx.fillStyle = background.backgroundColor || '#FAF9F7';
    ctx.fillRect(sRect.x, sRect.y, sRect.w, sRect.h);

    // Optional grain texture clipped to paper
    if (texturePattern) {
      ctx.fillStyle = texturePattern;
      ctx.fillRect(sRect.x, sRect.y, sRect.w, sRect.h);
    }

    // Optional background image clipped to sheet
    if (background.type === 'image' || background.backgroundImageAssetId) {
      drawPaperBackgroundImage(ctx, background, sRect, options);
    }

    // Pattern / ruling inside sheet / margins
    if (background.gridVisible && background.type !== 'blank' && background.type !== 'image') {
      if (isRuled) {
        const lineSpacing =
          background.type === 'narrow-ruled'
            ? Math.max(8, baseSpacing * 0.72)
            : baseSpacing;
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          lineSpacing,
          camera.zoom,
          majorInterval,
        );
        ctx.save();
        ctx.lineWidth = Math.max(
          0.5,
          background.type === 'narrow-ruled' ? thickness * 0.9 : thickness,
        );
        const startY = content.y + minorSpacing;
        const endY = content.y + content.height + 0.5;
        let idx = 1;
        for (let wy = startY; wy <= endY && idx <= 2000; wy += minorSpacing, idx++) {
          const sy = Math.round(worldToScreen({ x: 0, y: wy }, camera, viewport).y) + 0.5;
          const isMajor = majorInterval > 1 && idx % majorInterval === 0;
          ctx.strokeStyle = isMajor ? majorColor : minorColor;
          ctx.globalAlpha = isMajor ? baseMajorOpacity : baseOpacity * minorFade;
          ctx.beginPath();
          ctx.moveTo(sRect.x, sy);
          ctx.lineTo(sRect.x + sRect.w, sy);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // Non-ruled patterns clip to content area when marginGuides are shown,
        // otherwise full sheet, anchored at content origin so lines match margins.
        const patternClip = background.marginGuides ? cRect : sRect;
        const patternBounds = background.marginGuides ? content : sheet;
        ctx.save();
        ctx.beginPath();
        ctx.rect(patternClip.x, patternClip.y, patternClip.w, patternClip.h);
        ctx.clip();
        drawPaperAnchoredPattern(
          ctx,
          background,
          patternBounds,
          patternClip,
          camera,
          viewport,
          baseSpacing,
          majorInterval,
          minorColor,
          majorColor,
          baseOpacity,
          baseMajorOpacity,
          thickness,
        );
        ctx.restore();
      }
    }

    // Fixed margin guides
    if (background.marginGuides) {
      drawPaperMarginGuides(ctx, background, page, sRect, cRect);
    }

    ctx.restore();

    // Crisp hairline sheet border
    ctx.save();
    ctx.strokeStyle = darkPaper ? 'rgba(148, 163, 184, 0.28)' : 'rgba(15, 23, 42, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(sRect.x + 0.5, sRect.y + 0.5, Math.max(0, sRect.w - 1), Math.max(0, sRect.h - 1));
    ctx.restore();

    // Subtle desk page label below bottom edge
    if (camera.zoom >= 0.28) {
      const label = totalPages > 1 ? `Page ${page.pageIndex + 1} of ${totalPages}` : 'Page 1';
      ctx.save();
      ctx.font = '500 11px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = darkPaper ? 'rgba(148, 163, 184, 0.65)' : 'rgba(71, 85, 105, 0.72)';
      ctx.fillText(label, sRect.x + sRect.w * 0.5, sRect.y + sRect.h + 8);
      ctx.restore();
    }
  }
}

function drawPaperBackgroundImage(
  ctx: CanvasRenderingContext2D,
  background: BoardBackground,
  sheetRect: { x: number; y: number; w: number; h: number },
  options?: BackgroundRenderOptions,
): void {
  const assetId = background.backgroundImageAssetId;
  if (!assetId || !options?.resolveImage) return;
  const img = options.resolveImage(assetId);
  if (!img) return;
  const imgW = 'naturalWidth' in img && img.naturalWidth > 0 ? img.naturalWidth : img.width;
  const imgH = 'naturalHeight' in img && img.naturalHeight > 0 ? img.naturalHeight : img.height;
  if (imgW <= 0 || imgH <= 0) return;

  const mode = background.backgroundImageMode ?? 'contain';
  const opacity = clamp(background.backgroundImageOpacity ?? 1, 0, 1);

  ctx.save();
  ctx.globalAlpha = opacity;
  if (mode === 'tile') {
    const pattern = ctx.createPattern(img, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(sheetRect.x, sheetRect.y, sheetRect.w, sheetRect.h);
    }
  } else if (mode === 'center') {
    ctx.drawImage(
      img,
      sheetRect.x + (sheetRect.w - imgW) * 0.5,
      sheetRect.y + (sheetRect.h - imgH) * 0.5,
      imgW,
      imgH,
    );
  } else {
    const scaleX = sheetRect.w / imgW;
    const scaleY = sheetRect.h / imgH;
    const scale = mode === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    ctx.drawImage(
      img,
      sheetRect.x + (sheetRect.w - drawW) * 0.5,
      sheetRect.y + (sheetRect.h - drawH) * 0.5,
      drawW,
      drawH,
    );
  }
  ctx.restore();
}

function drawPaperAnchoredPattern(
  ctx: CanvasRenderingContext2D,
  background: BoardBackground,
  area: { x: number; y: number; width: number; height: number },
  areaScreen: { x: number; y: number; w: number; h: number },
  camera: Camera,
  viewport: ViewportSize,
  baseSpacing: number,
  majorInterval: number,
  minorColor: string,
  majorColor: string,
  baseOpacity: number,
  baseMajorOpacity: number,
  thickness: number,
): void {
  const effectiveMajor =
    background.type === 'engineering' || background.type === 'blueprint'
      ? majorInterval > 1
        ? majorInterval
        : 5
      : majorInterval;
  const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
    baseSpacing,
    camera.zoom,
    effectiveMajor,
  );

  if (background.type === 'graph' || background.type === 'engineering' || background.type === 'blueprint') {
    const maxCols = Math.ceil(area.width / minorSpacing) + 1;
    const maxRows = Math.ceil(area.height / minorSpacing) + 1;
    if (maxCols > 1500 || maxRows > 1500) return;

    const majorXs: number[] = [];
    const majorYs: number[] = [];
    ctx.save();
    ctx.strokeStyle = minorColor;
    ctx.globalAlpha = baseOpacity * minorFade;
    ctx.lineWidth = Math.max(0.5, thickness);
    ctx.beginPath();

    for (let ix = 0; ix <= maxCols; ix++) {
      const wx = area.x + ix * minorSpacing;
      if (wx > area.x + area.width + 0.5) break;
      const sx = Math.round(worldToScreen({ x: wx, y: 0 }, camera, viewport).x) + 0.5;
      if (effectiveMajor > 1 && ix % effectiveMajor === 0) {
        majorXs.push(sx);
      } else {
        ctx.moveTo(sx, areaScreen.y);
        ctx.lineTo(sx, areaScreen.y + areaScreen.h);
      }
    }
    for (let iy = 0; iy <= maxRows; iy++) {
      const wy = area.y + iy * minorSpacing;
      if (wy > area.y + area.height + 0.5) break;
      const sy = Math.round(worldToScreen({ x: 0, y: wy }, camera, viewport).y) + 0.5;
      if (effectiveMajor > 1 && iy % effectiveMajor === 0) {
        majorYs.push(sy);
      } else {
        ctx.moveTo(areaScreen.x, sy);
        ctx.lineTo(areaScreen.x + areaScreen.w, sy);
      }
    }
    ctx.stroke();

    if (majorXs.length > 0 || majorYs.length > 0) {
      ctx.strokeStyle = majorColor;
      ctx.globalAlpha = baseMajorOpacity;
      ctx.lineWidth = Math.max(0.85, thickness * 1.45);
      ctx.beginPath();
      for (const sx of majorXs) {
        ctx.moveTo(sx, areaScreen.y);
        ctx.lineTo(sx, areaScreen.y + areaScreen.h);
      }
      for (const sy of majorYs) {
        ctx.moveTo(areaScreen.x, sy);
        ctx.lineTo(areaScreen.x + areaScreen.w, sy);
      }
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (background.type === 'dotted') {
    const cols = Math.floor(area.width / minorSpacing);
    const rows = Math.floor(area.height / minorSpacing);
    if ((cols + 1) * (rows + 1) > 40000) return;
    const baseR = clamp(thickness * Math.sqrt(Math.min(2.2, Math.max(0.45, camera.zoom))), 0.8, 3.2);
    const majorR = Math.min(4.2, baseR * 1.45);
    const majorPoints: Array<[number, number]> = [];
    ctx.save();
    ctx.fillStyle = minorColor;
    ctx.globalAlpha = baseOpacity * minorFade;
    ctx.beginPath();
    for (let ix = 0; ix <= cols; ix++) {
      const sx = worldToScreen({ x: area.x + ix * minorSpacing, y: 0 }, camera, viewport).x;
      const isMajorX = effectiveMajor > 1 && ix % effectiveMajor === 0;
      for (let iy = 0; iy <= rows; iy++) {
        const sy = worldToScreen({ x: 0, y: area.y + iy * minorSpacing }, camera, viewport).y;
        if (isMajorX && iy % effectiveMajor === 0) {
          majorPoints.push([sx, sy]);
        } else {
          ctx.moveTo(sx + baseR, sy);
          ctx.arc(sx, sy, baseR, 0, Math.PI * 2);
        }
      }
    }
    ctx.fill();
    if (majorPoints.length > 0) {
      ctx.fillStyle = majorColor;
      ctx.globalAlpha = baseMajorOpacity;
      ctx.beginPath();
      for (const [sx, sy] of majorPoints) {
        ctx.moveTo(sx + majorR, sy);
        ctx.arc(sx, sy, majorR, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (background.type === 'isometric') {
    drawIsometricGrid(ctx, area, camera, viewport, minorSpacing, minorColor, baseOpacity * minorFade, thickness);
    return;
  }

  if (background.type === 'hexagonal') {
    drawHexagonalGrid(ctx, area, camera, viewport, minorSpacing, minorColor, baseOpacity * minorFade, thickness);
  }
}

function drawPaperMarginGuides(
  ctx: CanvasRenderingContext2D,
  background: BoardBackground,
  _page: PaperPageRect,
  sRect: { x: number; y: number; w: number; h: number },
  cRect: { x: number; y: number; w: number; h: number },
): void {
  const marginColor = background.marginColor || '#D47B7B';
  const isRuled = background.type === 'ruled' || background.type === 'narrow-ruled';

  ctx.save();
  if (isRuled) {
    // Classic vertical left notebook margin rule spanning full sheet height
    const leftX = Math.round(cRect.x) + 0.5;
    ctx.strokeStyle = marginColor;
    ctx.globalAlpha = 0.58;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(leftX, sRect.y);
    ctx.lineTo(leftX, sRect.y + sRect.h);
    ctx.stroke();

    // Subtle double-rule accent
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.moveTo(leftX + 3, sRect.y);
    ctx.lineTo(leftX + 3, sRect.y + sRect.h);
    ctx.stroke();

    // Top header rule across full sheet width
    const topY = Math.round(cRect.y) + 0.5;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(sRect.x, topY);
    ctx.lineTo(sRect.x + sRect.w, topY);
    ctx.stroke();

    // Subtle dashed right and bottom margin guides
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    const rightX = Math.round(cRect.x + cRect.w) + 0.5;
    const bottomY = Math.round(cRect.y + cRect.h) + 0.5;
    ctx.beginPath();
    ctx.moveTo(rightX, sRect.y);
    ctx.lineTo(rightX, sRect.y + sRect.h);
    ctx.moveTo(sRect.x, bottomY);
    ctx.lineTo(sRect.x + sRect.w, bottomY);
    ctx.stroke();
  } else {
    const isDraftingFrame =
      background.type === 'engineering' || background.type === 'blueprint';
    ctx.strokeStyle = marginColor;
    ctx.globalAlpha = isDraftingFrame ? 0.52 : 0.34;
    ctx.lineWidth = isDraftingFrame ? 1.15 : 1;
    if (!isDraftingFrame) {
      ctx.setLineDash([5, 4]);
    }
    ctx.strokeRect(
      Math.round(cRect.x) + 0.5,
      Math.round(cRect.y) + 0.5,
      Math.max(0, Math.round(cRect.w)),
      Math.max(0, Math.round(cRect.h)),
    );
  }
  ctx.restore();
}

/**
 * Renders a complete `BoardBackground` onto `ctx` within `(0, 0, viewport.width, viewport.height)`.
 */
export function renderBackgroundToCanvas(
  ctx: CanvasRenderingContext2D,
  background: BoardBackground,
  camera: Camera,
  viewport: ViewportSize,
  options?: BackgroundRenderOptions,
): void {
  if (viewport.width <= 0 || viewport.height <= 0) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, viewport.width, viewport.height);
  ctx.clip();

  const paper = getEffectivePaperLayout(background);
  if (paper) {
    drawPaperSurfaceToCanvas(ctx, background, paper, camera, viewport, options);
    ctx.restore();
    return;
  }

  // 1. Base surface fill
  ctx.fillStyle = background.backgroundColor || '#FAF9F7';
  ctx.fillRect(0, 0, viewport.width, viewport.height);

  // 2. Subtle procedural paper/drafting grain texture
  if (background.texture && background.texture !== 'none') {
    const pattern = getBackgroundTexturePattern(
      ctx,
      background.texture,
      isDarkColor(background.backgroundColor),
    );
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, viewport.width, viewport.height);
    }
  }

  // 3. Optional custom background image
  if (background.type === 'image' || background.backgroundImageAssetId) {
    drawBackgroundImage(ctx, background, camera, viewport, options);
  }

  // 4. Zoom-adaptive grid pattern
  const worldBounds = getViewportWorldBounds(camera, viewport);
  const baseSpacing = Math.max(6, background.gridSpacing || 24);
  const majorInterval = Math.max(0, Math.floor(background.majorGridInterval || 0));
  const minorColor = background.gridColor || '#8B9CB0';
  const majorColor = background.majorGridColor || minorColor;
  const baseOpacity = clamp(background.gridOpacity ?? 0.25, 0, 1);
  const baseMajorOpacity = clamp(
    background.majorGridOpacity ?? Math.min(1, baseOpacity * 1.55),
    0,
    1,
  );
  const thickness = clamp(background.gridThickness || 1, 0.4, 5);

  if (background.gridVisible && background.type !== 'blank' && background.type !== 'image') {
    switch (background.type) {
      case 'ruled': {
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          baseSpacing,
          camera.zoom,
          majorInterval,
        );
        drawHorizontalLines(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          majorInterval,
          minorColor,
          baseOpacity * minorFade,
          majorColor,
          baseMajorOpacity,
          thickness,
        );
        break;
      }

      case 'narrow-ruled': {
        const narrowBase = Math.max(8, baseSpacing * 0.72);
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          narrowBase,
          camera.zoom,
          majorInterval,
        );
        drawHorizontalLines(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          majorInterval,
          minorColor,
          baseOpacity * minorFade,
          majorColor,
          baseMajorOpacity,
          Math.max(0.5, thickness * 0.9),
        );
        break;
      }

      case 'graph': {
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          baseSpacing,
          camera.zoom,
          majorInterval,
        );
        drawOrthogonalGrid(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          majorInterval,
          minorColor,
          baseOpacity * minorFade,
          majorColor,
          baseMajorOpacity,
          thickness,
          false,
        );
        break;
      }

      case 'engineering': {
        const engMajor = majorInterval > 1 ? majorInterval : 5;
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          baseSpacing,
          camera.zoom,
          engMajor,
        );
        drawOrthogonalGrid(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          engMajor,
          minorColor,
          baseOpacity * minorFade,
          majorColor,
          baseMajorOpacity,
          thickness,
          false,
        );
        break;
      }

      case 'blueprint': {
        const bpMajor = majorInterval > 1 ? majorInterval : 5;
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          baseSpacing,
          camera.zoom,
          bpMajor,
        );
        drawOrthogonalGrid(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          bpMajor,
          minorColor,
          baseOpacity * minorFade,
          majorColor,
          baseMajorOpacity,
          thickness,
          true,
        );
        break;
      }

      case 'dotted': {
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          baseSpacing,
          camera.zoom,
          majorInterval,
        );
        drawDottedGrid(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          majorInterval,
          minorColor,
          baseOpacity * minorFade,
          majorColor,
          baseMajorOpacity,
          thickness,
        );
        break;
      }

      case 'isometric': {
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          baseSpacing,
          camera.zoom,
          2,
        );
        drawIsometricGrid(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          minorColor,
          baseOpacity * minorFade,
          thickness,
        );
        break;
      }

      case 'hexagonal': {
        const { minorSpacing, minorFade } = resolveAdaptiveSpacing(
          baseSpacing,
          camera.zoom,
          2,
        );
        drawHexagonalGrid(
          ctx,
          worldBounds,
          camera,
          viewport,
          minorSpacing,
          minorColor,
          baseOpacity * minorFade,
          thickness,
        );
        break;
      }
    }
  }

  // 5. Optional vertical margin guide (world-space anchored)
  if (background.marginGuides) {
    const marginWorldX = background.marginOffset ?? -380;
    const screenX = Math.round(worldToScreen({ x: marginWorldX, y: 0 }, camera, viewport).x) + 0.5;
    if (screenX >= -2 && screenX <= viewport.width + 2) {
      ctx.save();
      ctx.strokeStyle = background.marginColor || '#D47B7B';
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(screenX, 0);
      ctx.lineTo(screenX, viewport.height);
      ctx.stroke();

      // Subtle classic double-rule accent for engineering/ruled pads
      if (background.type === 'ruled' || background.type === 'narrow-ruled' || background.type === 'engineering') {
        ctx.globalAlpha = 0.25;
        ctx.beginPath();
        ctx.moveTo(screenX + 3, 0);
        ctx.lineTo(screenX + 3, viewport.height);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  ctx.restore();
}
