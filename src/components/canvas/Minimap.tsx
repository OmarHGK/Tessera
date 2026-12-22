import { Maximize2, X } from 'lucide-react';
import { useCallback, useEffect, useRef } from 'react';
import type { MinimapTransform } from '../../engine';
import { getCanvasController } from '../../store/canvasBridge';
import { useWorkspaceStore } from '../../store/workspaceStore';

const MINIMAP_W = 196;
const MINIMAP_H = 128;

export function Minimap() {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const camera = useWorkspaceStore((s) => s.camera);
  const isDrawing = useWorkspaceStore((s) => s.isDrawing);
  const minimapVisible = useWorkspaceStore((s) => s.minimapVisible);
  const toggleMinimap = useWorkspaceStore((s) => s.toggleMinimap);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const transformRef = useRef<MinimapTransform | null>(null);
  const draggingRef = useRef(false);
  const docTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDocIdRef = useRef<string | null>(null);

  const drawMinimap = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeDocument) return;

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const targetW = Math.round(MINIMAP_W * dpr);
    const targetH = Math.round(MINIMAP_H * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const controller = getCanvasController();
    if (controller) {
      const transform = controller.renderMinimap(canvas, {
        paddingPx: 10,
        viewportStrokeColor: '#2563eb',
        viewportFillColor: 'rgba(37, 99, 235, 0.14)',
      });
      if (transform) {
        transformRef.current = transform;
        return;
      }
    }

    // Fallback overview render if controller hasn't mounted/returned transform
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = activeDocument.background.backgroundColor;
    ctx.fillRect(0, 0, MINIMAP_W, MINIMAP_H);

    const objects = Object.values(activeDocument.objects);
    let minX = camera.x - 500;
    let minY = camera.y - 350;
    let maxX = camera.x + 500;
    let maxY = camera.y + 350;
    for (const o of objects) {
      minX = Math.min(minX, o.x);
      minY = Math.min(minY, o.y);
      maxX = Math.max(maxX, o.x + o.width);
      maxY = Math.max(maxY, o.y + o.height);
    }
    const spanW = Math.max(100, maxX - minX);
    const spanH = Math.max(100, maxY - minY);
    const pad = 10;
    const scale = Math.min(
      (MINIMAP_W - pad * 2) / spanW,
      (MINIMAP_H - pad * 2) / spanH,
    );
    const offsetX = pad + (MINIMAP_W - pad * 2 - spanW * scale) / 2 - minX * scale;
    const offsetY = pad + (MINIMAP_H - pad * 2 - spanH * scale) / 2 - minY * scale;

    ctx.fillStyle = 'rgba(100, 116, 139, 0.45)';
    for (const o of objects) {
      ctx.fillRect(
        o.x * scale + offsetX,
        o.y * scale + offsetY,
        Math.max(2, o.width * scale),
        Math.max(2, o.height * scale),
      );
    }

    const vpW = 900 / Math.max(0.05, camera.zoom);
    const vpH = 600 / Math.max(0.05, camera.zoom);
    const vx = (camera.x - vpW / 2) * scale + offsetX;
    const vy = (camera.y - vpH / 2) * scale + offsetY;
    const vw = vpW * scale;
    const vh = vpH * scale;

    ctx.fillStyle = 'rgba(37, 99, 235, 0.14)';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.25;
    ctx.fillRect(vx, vy, vw, vh);
    ctx.strokeRect(vx, vy, vw, vh);
    ctx.restore();

    transformRef.current = {
      worldBounds: { x: minX, y: minY, width: spanW, height: spanH },
      scale,
      offsetX,
      offsetY,
      viewportRect: { x: vx, y: vy, width: vw, height: vh },
      minimapToWorld: (pt) => ({
        x: (pt.x - offsetX) / scale,
        y: (pt.y - offsetY) / scale,
      }),
    };
  }, [activeDocument, camera]);

  // Camera-only updates hit the offscreen scene cache and stay instant via rAF
  useEffect(() => {
    if (!minimapVisible || !activeDocument) return;
    const frame = requestAnimationFrame(drawMinimap);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minimapVisible, camera]);

  // Document updates are debounced and deferred while actively drawing
  useEffect(() => {
    if (!minimapVisible || !activeDocument) return;
    if (docTimerRef.current !== null) {
      clearTimeout(docTimerRef.current);
      docTimerRef.current = null;
    }

    if (lastDocIdRef.current !== activeDocument.id) {
      lastDocIdRef.current = activeDocument.id;
      const frame = requestAnimationFrame(drawMinimap);
      return () => cancelAnimationFrame(frame);
    }

    if (isDrawing) return;

    docTimerRef.current = setTimeout(() => {
      docTimerRef.current = null;
      requestAnimationFrame(drawMinimap);
    }, 1500);

    return () => {
      if (docTimerRef.current !== null) {
        clearTimeout(docTimerRef.current);
        docTimerRef.current = null;
      }
    };
  }, [minimapVisible, activeDocument, isDrawing, drawMinimap]);

  if (!activeDocument || !minimapVisible) return null;

  const panToPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const transform = transformRef.current;
    const controller = getCanvasController();
    if (!canvas || !transform || !controller) return;
    const rect = canvas.getBoundingClientRect();
    const localX = ((clientX - rect.left) / rect.width) * MINIMAP_W;
    const localY = ((clientY - rect.top) / rect.height) * MINIMAP_H;
    const worldPt = transform.minimapToWorld({ x: localX, y: localY });
    controller.panToWorld(worldPt);
  };

  return (
    <div
      className="tessera-float absolute right-4 bottom-4 hidden overflow-hidden rounded-[var(--radius-md)] sm:block"
      style={{ zIndex: 'var(--z-canvas-hud)', width: MINIMAP_W + 2 }}
      aria-label="Board Minimap"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)]">
        <span>Overview</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Fit board to view (Shift+1)"
            onClick={() => getCanvasController()?.fitToContent()}
            className="rounded-[3px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Maximize2 size={10.5} />
          </button>
          <button
            type="button"
            title="Hide minimap"
            onClick={toggleMinimap}
            className="rounded-[3px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={11} />
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        style={{ width: MINIMAP_W, height: MINIMAP_H }}
        className="block cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(e) => {
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            // Ignore synthetic or non-active pointer IDs
          }
          draggingRef.current = true;
          panToPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          panToPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          try {
            e.currentTarget.releasePointerCapture?.(e.pointerId);
          } catch {
            // Ignore if pointer capture was not active
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
      />
    </div>
  );
}
