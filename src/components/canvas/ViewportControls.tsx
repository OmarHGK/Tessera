import {
  Crosshair,
  FilePlus2,
  Magnet,
  Map as MapIcon,
  Maximize,
  RotateCcw,
  Scan,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getCanvasController } from '../../store/canvasBridge';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { MAX_PAPER_PAGES, getEffectivePaperLayout } from '../../utils/paperLayout';
import { Kbd } from '../common/UiPrimitives';

export function ViewportControls() {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const camera = useWorkspaceStore((s) => s.camera);
  const cursorWorld = useWorkspaceStore((s) => s.cursorWorld);
  const selectedObjectIds = useWorkspaceStore((s) => s.selectedObjectIds);
  const minimapVisible = useWorkspaceStore((s) => s.minimapVisible);
  const toggleMinimap = useWorkspaceStore((s) => s.toggleMinimap);

  const canvasDefaults = useSettingsStore((s) => s.settings.canvasDefaults);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (
        zoomMenuRef.current &&
        !zoomMenuRef.current.contains(e.target as Node)
      ) {
        setZoomMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, []);

  if (!activeDocument) return null;

  const zoomPercent = Math.round(camera.zoom * 100);
  const paper = getEffectivePaperLayout(activeDocument.background);

  const handleAddPaperPage = () => {
    if (!paper || paper.pageCount >= MAX_PAPER_PAGES) return;
    const nextPaper = { ...paper, pageCount: paper.pageCount + 1 };
    const controller = getCanvasController();
    if (controller) {
      controller.updateBackground({ paper: nextPaper }, { label: 'Add Paper Page' });
    } else {
      useWorkspaceStore.getState().updateActiveBoardBackground({ paper: nextPaper });
    }
  };

  return (
    <div
      className="pointer-events-none absolute bottom-4 left-4 flex flex-col items-start gap-1.5"
      style={{ zIndex: 'var(--z-canvas-hud)' }}
    >
      {/* Fixed Paper Page Indicator & Quick Add Page */}
      {paper && (
        <div
          aria-label="Paper pages indicator"
          className="tessera-float pointer-events-auto inline-flex h-6 items-center gap-1.5 rounded-[var(--radius-md)] pr-1 pl-2 text-[10.5px] text-[var(--text-secondary)]"
        >
          <span className="font-mono-tech font-medium">
            {paper.size.toUpperCase()} · {paper.pageCount}{' '}
            {paper.pageCount === 1 ? 'page' : 'pages'}
          </span>
          <button
            type="button"
            disabled={paper.pageCount >= MAX_PAPER_PAGES}
            onClick={handleAddPaperPage}
            title="Append a new fixed-margin page"
            aria-label="Add paper page"
            className="inline-flex h-4.5 items-center gap-0.5 rounded-[4px] bg-[var(--accent-soft)] px-1.5 text-[10px] font-medium text-[var(--accent-primary)] transition-colors hover:bg-[var(--accent-primary)] hover:text-white disabled:opacity-40"
          >
            <FilePlus2 size={10} />
            <span>Add Page</span>
          </button>
        </div>
      )}

      {/* Live World Coordinates Readout (stacked above controls so it never collides with bottom-center dock) */}
      {canvasDefaults.showCoordinates && (
        <div
          className="tessera-float font-mono-tech pointer-events-auto inline-flex h-6 items-center gap-1.5 rounded-[var(--radius-md)] px-2 text-[10.5px] text-[var(--text-secondary)]"
          title="Cursor world coordinates"
        >
          <Crosshair size={11} className="text-[var(--text-tertiary)]" />
          <span>
            {cursorWorld
              ? `${Math.round(cursorWorld.x)}, ${Math.round(cursorWorld.y)}`
              : `${Math.round(camera.x)}, ${Math.round(camera.y)}`}
          </span>
        </div>
      )}

      <div className="flex items-center gap-1.5">
        {/* Zoom Control Pill + Menu */}
        <div className="pointer-events-auto relative" ref={zoomMenuRef}>
        <div className="tessera-float flex items-center rounded-[var(--radius-md)] p-0.5">
          <button
            type="button"
            title="Zoom Out (Ctrl+-)"
            aria-label="Zoom out"
            onClick={() => getCanvasController()?.zoomOut()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ZoomOut size={13} />
          </button>

          <button
            type="button"
            onClick={() => setZoomMenuOpen((v) => !v)}
            title="Zoom options"
            className="font-mono-tech h-6 min-w-[48px] rounded-[5px] px-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            {zoomPercent}%
          </button>

          <button
            type="button"
            title="Zoom In (Ctrl+=)"
            aria-label="Zoom in"
            onClick={() => getCanvasController()?.zoomIn()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ZoomIn size={13} />
          </button>
        </div>

        {zoomMenuOpen && (
          <div
            className="tessera-float absolute bottom-full left-0 mb-2 w-[212px] rounded-[var(--radius-md)] py-1"
            style={{ zIndex: 'var(--z-popover)' }}
          >
            <button
              type="button"
              onClick={() => {
                getCanvasController()?.zoomIn();
                setZoomMenuOpen(false);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <span className="flex items-center gap-2">
                <ZoomIn size={13} className="text-[var(--text-secondary)]" />
                <span>Zoom In</span>
              </span>
              <Kbd>Ctrl+=</Kbd>
            </button>
            <button
              type="button"
              onClick={() => {
                getCanvasController()?.zoomOut();
                setZoomMenuOpen(false);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <span className="flex items-center gap-2">
                <ZoomOut size={13} className="text-[var(--text-secondary)]" />
                <span>Zoom Out</span>
              </span>
              <Kbd>Ctrl+-</Kbd>
            </button>
            <button
              type="button"
              onClick={() => {
                getCanvasController()?.resetView();
                setZoomMenuOpen(false);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <span className="flex items-center gap-2">
                <RotateCcw size={13} className="text-[var(--text-secondary)]" />
                <span>{paper ? 'Zoom to Fill' : 'Reset to 100%'}</span>
              </span>
              <Kbd>Ctrl+0</Kbd>
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => {
                getCanvasController()?.fitToContent();
                setZoomMenuOpen(false);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <span className="flex items-center gap-2">
                <Maximize size={13} className="text-[var(--text-secondary)]" />
                <span>Fit to Content</span>
              </span>
              <Kbd>Shift+1</Kbd>
            </button>
            <button
              type="button"
              disabled={selectedObjectIds.length === 0}
              onClick={() => {
                getCanvasController()?.zoomToSelection();
                setZoomMenuOpen(false);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              <span className="flex items-center gap-2">
                <Scan size={13} className="text-[var(--text-secondary)]" />
                <span>Zoom to Selection</span>
              </span>
              <Kbd>Shift+2</Kbd>
            </button>
          </div>
        )}
      </div>

      {/* Snap-to-Grid & Minimap Quick Toggles */}
      <div className="tessera-float pointer-events-auto flex items-center gap-0.5 rounded-[var(--radius-md)] p-0.5">
        <button
          type="button"
          title={
            canvasDefaults.snapToGrid
              ? 'Snap to Grid: On'
              : 'Snap to Grid: Off'
          }
          aria-label="Toggle snap to grid"
          aria-pressed={canvasDefaults.snapToGrid}
          onClick={() =>
            void updateSettings({
              canvasDefaults: { snapToGrid: !canvasDefaults.snapToGrid },
            })
          }
          className={`inline-flex h-6 w-6 items-center justify-center rounded-[5px] transition-colors ${
            canvasDefaults.snapToGrid
              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Magnet size={13} />
        </button>

        <button
          type="button"
          title={minimapVisible ? 'Hide Minimap' : 'Show Minimap'}
          aria-label="Toggle minimap"
          aria-pressed={minimapVisible}
          onClick={toggleMinimap}
          className={`inline-flex h-6 w-6 items-center justify-center rounded-[5px] transition-colors ${
            minimapVisible
              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <MapIcon size={13} />
        </button>
      </div>
      </div>
    </div>
  );
}
