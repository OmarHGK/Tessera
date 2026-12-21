import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { CanvasViewport, type CanvasController } from '../../src/engine';
import { computeBackgroundPrimitives } from '../../src/export/geometry';
import { computeExportBounds, computePdfPreviewInfo, PX_PER_MM } from '../../src/export/pagination';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useLibraryStore } from '../../src/store/libraryStore';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';
import {
  PAPER_MARGIN_PRESETS,
  PAPER_SIZE_DIMENSIONS_PX,
} from '../../src/types/document';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import { DEFAULT_TOOL_STATE } from '../../src/types/tools';
import {
  areBoardBackgroundsEqual,
  createEmptyBoardDocument,
  createPaperLayout,
  describeBoardBackground,
  getEffectivePaperLayout,
  getInitialPaperCamera,
  getPaperPageRects,
  getPaperTotalBounds,
  normalizeBoardBackground,
  clampCameraToPaper,
} from '../../src/utils/documentFactory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function resetStores() {
  useLibraryStore.setState({
    tree: { notebooks: [], favorites: [], recentBoards: [], totalBoards: 0 },
    loading: false,
    error: null,
    activeNotebookId: null,
    activeSectionId: null,
    activeBoardId: null,
    searchQuery: '',
    searchResults: [],
    searching: false,
    favoritesCollapsed: false,
    recentsCollapsed: false,
    collapsedNotebooks: {},
    collapsedSections: {},
  });

  useSettingsStore.setState({
    settings: { ...DEFAULT_APP_SETTINGS },
    resolvedTheme: 'light',
    loaded: false,
    loading: false,
    error: null,
    migratingStorage: false,
  });

  useWorkspaceStore.setState({
    activeDocument: null,
    activeBoardMeta: null,
    loadingBoard: false,
    loadError: null,
    recoveryNotice: null,
    saveStatus: 'saved',
    lastSavedAt: null,
    saveError: null,
    isDirty: false,
    isDrawing: false,
    autosaveDebounceMs: 100,
    selectedObjectIds: [],
    activeModal: null,
    exportModalContext: null,
    confirmDialog: null,
    toasts: [],
  });
}

describe('Fixed-Margin Notebook Paper Mode', () => {
  it('computes paper geometry, margins, multi-page bounds, camera clamping, and background equality accurately', () => {
    const paper = createPaperLayout({ size: 'a4', orientation: 'portrait', pageCount: 3 });
    expect(paper.width).toBe(PAPER_SIZE_DIMENSIONS_PX.a4.width);
    expect(paper.height).toBe(PAPER_SIZE_DIMENSIONS_PX.a4.height);
    expect(paper.margins).toEqual(PAPER_MARGIN_PRESETS.standard);

    const pages = getPaperPageRects(paper);
    expect(pages).toHaveLength(3);
    expect(pages[0].sheet).toEqual({
      x: -paper.width / 2,
      y: 0,
      width: paper.width,
      height: paper.height,
    });
    expect(pages[0].content).toEqual({
      x: -paper.width / 2 + paper.margins.left,
      y: paper.margins.top,
      width: paper.width - paper.margins.left - paper.margins.right,
      height: paper.height - paper.margins.top - paper.margins.bottom,
    });
    expect(pages[1].sheet.y).toBe(paper.height + paper.pageGap);

    const total = getPaperTotalBounds(paper);
    expect(total.height).toBe(3 * paper.height + 2 * paper.pageGap);

    const clampedCam = clampCameraToPaper({ x: 99999, y: -99999, zoom: 1 }, paper);
    expect(clampedCam.x).toBeLessThan(99999);
    expect(clampedCam.y).toBeGreaterThan(-99999);

    const paperDoc = createEmptyBoardDocument({
      title: '',
      presetId: 'lecture-notes',
      layoutMode: 'paper',
      paper: { size: 'letter', orientation: 'landscape', pageCount: 2 },
    });
    expect(paperDoc.title).toBe('Untitled Paper');
    expect(paperDoc.background.layoutMode).toBe('paper');
    expect(paperDoc.background.marginGuides).toBe(true);
    expect(paperDoc.background.paper?.width).toBe(PAPER_SIZE_DIMENSIONS_PX.letter.height);
    expect(paperDoc.background.paper?.height).toBe(PAPER_SIZE_DIMENSIONS_PX.letter.width);
    expect(paperDoc.camera).toEqual(getInitialPaperCamera(paperDoc.background.paper!));
    expect(describeBoardBackground(paperDoc.background)).toContain('LETTER Paper');

    const normalized = normalizeBoardBackground(paperDoc.background);
    expect(normalized?.layoutMode).toBe('paper');
    expect(normalized?.paper).toEqual(paperDoc.background.paper);

    const infiniteDoc = createEmptyBoardDocument({
      title: '',
      presetId: 'lecture-notes',
      layoutMode: 'infinite',
    });
    expect(infiniteDoc.title).toBe('Untitled Board');
    expect(getEffectivePaperLayout(infiniteDoc.background)).toBeNull();
    expect(areBoardBackgroundsEqual(paperDoc.background, infiniteDoc.background)).toBe(false);
    expect(areBoardBackgroundsEqual(paperDoc.background, { ...paperDoc.background })).toBe(true);
  });

  it('produces per-page PDF pagination and paper-aligned margin primitives for Paper documents', () => {
    const paperDoc = createEmptyBoardDocument({
      title: 'Multi-Page Notes',
      presetId: 'lecture-notes',
      layoutMode: 'paper',
      paper: { size: 'a4', orientation: 'portrait', pageCount: 2 },
    });

    const bounds = computeExportBounds(paperDoc, 'entire-board');
    expect(bounds).toEqual(getPaperTotalBounds(paperDoc.background.paper!));

    const preview = computePdfPreviewInfo(paperDoc, {
      format: 'pdf',
      scope: 'entire-board',
      layoutMode: 'whiteboard',
      paperSize: 'A4',
      orientation: 'portrait',
      includeBackground: true,
      marginMm: 0,
    });
    expect(preview.pageCount).toBe(2);
    expect(preview.pageRects).toHaveLength(2);
    expect(preview.resolvedOrientation).toBe('portrait');
    expect(preview.pageWidthMm).toBeCloseTo(paperDoc.background.paper!.width / PX_PER_MM, 3);
    expect(preview.pageHeightMm).toBeCloseTo(paperDoc.background.paper!.height / PX_PER_MM, 3);

    const prims = computeBackgroundPrimitives(
      paperDoc.background,
      getPaperPageRects(paperDoc.background.paper!)[0].sheet,
    );
    expect(prims.lines.length).toBeGreaterThan(5);
  });

  it('persists layoutMode and paper config across browserBridge reload', async () => {
    const api = createBrowserTesseraAPI({ persist: false });
    const tree = await api.library.getTree();
    const nbId = tree.notebooks[0].notebook.id;

    const paperMeta = await api.library.createBoard({
      notebookId: nbId,
      title: 'Lecture 1',
      layoutMode: 'paper',
      paper: { size: 'b5', pageCount: 2 },
    });
    expect(paperMeta.layoutMode).toBe('paper');

    const loaded = await api.board.load(paperMeta.id);
    expect(loaded.document.background.layoutMode).toBe('paper');
    expect(loaded.document.background.paper?.size).toBe('b5');
    expect(loaded.document.background.paper?.pageCount).toBe(2);

    const dup = await api.library.duplicateBoard({ boardId: paperMeta.id });
    expect(dup.layoutMode).toBe('paper');
  });

  describe('CanvasViewport & End-to-End UI Flows', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      window.tessera = createBrowserTesseraAPI({ persist: false });
      document.documentElement.dataset.theme = 'light';
      resetStores();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      vi.restoreAllMocks();
    });

    it('rejects strokes started outside the paper desk and clamps in-progress strokes to sheet bounds', () => {
      const paperDoc = createEmptyBoardDocument({
        id: 'paper-clamp-test',
        title: 'Clamped Paper',
        presetId: 'lecture-notes',
        layoutMode: 'paper',
        paper: { size: 'a4', orientation: 'portrait', pageCount: 1 },
      });
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 1200,
        height: 800,
        right: 1200,
        bottom: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      const controllerRef = { current: null as CanvasController | null };
      const onDocChange = vi.fn();

      act(() => {
        root.render(
          <CanvasViewport
            ref={(c) => {
              controllerRef.current = c;
            }}
            document={paperDoc}
            toolState={DEFAULT_TOOL_STATE}
            onDocumentChange={onDocChange}
          />,
        );
      });

      const viewport = container.querySelector('[data-tessera-viewport="true"]') as HTMLElement;
      const fire = (type: string, clientX: number, clientY: number) => {
        const ev = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
        Object.defineProperties(ev, {
          pointerId: { value: 1 },
          pointerType: { value: 'pen' },
          clientX: { value: clientX },
          clientY: { value: clientY },
          button: { value: 0 },
          buttons: { value: type === 'pointerup' ? 0 : 1 },
          pressure: { value: 0.5 },
          tiltX: { value: 0 },
          tiltY: { value: 0 },
          twist: { value: 0 },
        });
        act(() => {
          viewport.dispatchEvent(ev);
        });
      };

      // Default mock viewport size is 1200x800, camera.x = 0 -> paper left edge is at screenX = 600 - 397 = 203.
      // Click on gray desk far left (clientX = 50) -> ignored, zero strokes created
      fire('pointerdown', 50, 200);
      fire('pointermove', 120, 240);
      fire('pointerup', 120, 240);
      expect(onDocChange).not.toHaveBeenCalled();

      // Click inside paper (clientX = 600, clientY = 300) and drag past right desk (clientX = 1180)
      fire('pointerdown', 600, 300);
      fire('pointermove', 1180, 320);
      fire('pointerup', 1180, 320);
      expect(onDocChange).toHaveBeenCalledTimes(1);
      const savedDoc = controllerRef.current!.getDocument();
      const ids = Object.keys(savedDoc.objects);
      expect(ids).toHaveLength(1);
      const stroke = savedDoc.objects[ids[0]];
      const sheet = getPaperPageRects(paperDoc.background.paper!)[0].sheet;
      expect(stroke.x + stroke.width).toBeLessThanOrEqual(sheet.x + sheet.width + 2);
    });

    it('lets users choose between New Board and New Paper, adds pages, switches presets preserving paper mode, with zero emojis', async () => {
      await act(async () => {
        root.render(<App />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      // Open New dropdown and pick New Paper
      const newBtn = container.querySelector<HTMLButtonElement>(
        'aside button[aria-label="New board or paper"]',
      );
      expect(newBtn).toBeTruthy();
      await act(async () => {
        newBtn!.click();
      });

      const newPaperItem = Array.from(
        container.querySelectorAll<HTMLButtonElement>('aside [role="menuitem"]'),
      ).find((b) => b.textContent?.includes('New Paper'));
      expect(newPaperItem).toBeTruthy();
      await act(async () => {
        newPaperItem!.click();
        await new Promise((r) => setTimeout(r, 50));
      });

      const paperDoc = useWorkspaceStore.getState().activeDocument;
      expect(paperDoc?.background.layoutMode).toBe('paper');
      expect(paperDoc?.background.paper?.size).toBe('a4');
      expect(paperDoc?.background.paper?.pageCount).toBe(1);
      expect(container.querySelector('[aria-label="Paper format badge"]')?.textContent).toContain('Paper');

      // Dismiss inline rename cleanly
      const renameInput = container.querySelector('input[aria-label="Rename board"]');
      if (renameInput) {
        await act(async () => {
          renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        });
      }

      // Click Add Page in ViewportControls HUD
      const addPageHudBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Add paper page"]',
      );
      expect(addPageHudBtn).toBeTruthy();
      await act(async () => {
        addPageHudBtn!.click();
      });
      expect(useWorkspaceStore.getState().activeDocument?.background.paper?.pageCount).toBe(2);
      expect(container.querySelector('[aria-label="Paper pages indicator"]')?.textContent).toContain('2 pages');

      // Open Surface Inspector -> verify Fixed Paper controls and that switching presets keeps paper mode
      const surfaceTab = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Surface',
      );
      await act(async () => {
        surfaceTab!.click();
      });

      const letterBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim().toLowerCase() === 'letter',
      );
      expect(letterBtn).toBeTruthy();
      await act(async () => {
        letterBtn!.click();
      });
      expect(useWorkspaceStore.getState().activeDocument?.background.paper?.size).toBe('letter');

      const mathPresetBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Mathematics'),
      );
      await act(async () => {
        mathPresetBtn!.click();
      });
      const afterPreset = useWorkspaceStore.getState().activeDocument?.background;
      expect(afterPreset?.type).toBe('graph');
      expect(afterPreset?.layoutMode).toBe('paper');
      expect(afterPreset?.paper?.size).toBe('letter');
      expect(afterPreset?.paper?.pageCount).toBe(2);

      // Zero emojis anywhere in UI
      expect(/\p{Extended_Pictographic}/u.test(container.textContent ?? '')).toBe(false);
    });
  });
});
