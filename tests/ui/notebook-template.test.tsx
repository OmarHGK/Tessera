import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useLibraryStore } from '../../src/store/libraryStore';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';
import {
  BUILT_IN_BACKGROUND_PRESETS,
  DEFAULT_BOARD_BACKGROUND,
  type BoardBackground,
} from '../../src/types/document';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import {
  areBoardBackgroundsEqual,
  createEmptyBoardDocument,
  describeBoardBackground,
  normalizeBoardBackground,
} from '../../src/utils/documentFactory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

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

describe('Per-Notebook Default Board Templates — Bridge, Store & UI', () => {
  it('validates, compares, describes, and avoids leaking fields when overriding complete templates', () => {
    const blueprint = BUILT_IN_BACKGROUND_PRESETS.find(
      (p) => p.id === 'dark-blueprint',
    )!.background;
    const minimal = BUILT_IN_BACKGROUND_PRESETS.find(
      (p) => p.id === 'minimal-whiteboard',
    )!.background;

    expect(normalizeBoardBackground(null)).toBeUndefined();
    expect(normalizeBoardBackground({ type: 'invalid', backgroundColor: '#fff' })).toBeUndefined();
    expect(normalizeBoardBackground(blueprint)).toEqual(blueprint);

    expect(areBoardBackgroundsEqual(blueprint, { ...blueprint })).toBe(true);
    expect(
      areBoardBackgroundsEqual(blueprint, { ...blueprint, gridSpacing: 40 }),
    ).toBe(false);
    expect(describeBoardBackground(blueprint)).toBe('Dark Blueprint');
    expect(
      describeBoardBackground({ ...blueprint, gridSpacing: 40, presetId: undefined }),
    ).toBe('Custom Blueprint');

    // Explicit complete background override must NOT inherit optional fields (marginOffset/majorGridColor) from notebook default
    const overriddenDoc = createEmptyBoardDocument({
      title: 'Clean Board',
      defaultBackground: blueprint,
      background: minimal,
    });
    expect(overriddenDoc.background).toEqual(minimal);
    expect(overriddenDoc.background.majorGridColor).toBeUndefined();
    expect(overriddenDoc.background.marginOffset).toBeUndefined();
  });

  it('persists notebook default templates across browserBridge reload and handles legacy localStorage entries', async () => {
    const storageKey = 'tessera.test.notebook.template.v1';
    const memoryStorage = new Map<string, string>();
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'localStorage',
    );
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => memoryStorage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memoryStorage.set(k, String(v));
        },
        removeItem: (k: string) => {
          memoryStorage.delete(k);
        },
        clear: () => {
          memoryStorage.clear();
        },
        key: (index: number) => Array.from(memoryStorage.keys())[index] ?? null,
        get length() {
          return memoryStorage.size;
        },
      },
    });

    try {
      const engBg = BUILT_IN_BACKGROUND_PRESETS.find(
        (p) => p.id === 'engineering',
      )!.background;
      const lectureBg = BUILT_IN_BACKGROUND_PRESETS.find(
        (p) => p.id === 'lecture-notes',
      )!.background;

      const api1 = createBrowserTesseraAPI({ persist: true, storageKey });
      const nb = await api1.library.createNotebook({
        name: 'Circuit Lab',
        icon: 'cpu',
        defaultBackground: engBg,
      });
      expect(nb.defaultBackground).toEqual(engBg);

      const b1 = await api1.library.createBoard({
        notebookId: nb.id,
        title: 'Op-Amp Stage',
      });
      expect((await api1.board.load(b1.id)).document.background).toEqual(engBg);

      // Override single board at creation -> does not affect notebook default
      const bOverride = await api1.library.createBoard({
        notebookId: nb.id,
        title: 'Meeting Notes',
        background: lectureBg,
      });
      expect((await api1.board.load(bOverride.id)).document.background).toEqual(
        lectureBg,
      );

      // Reload from localStorage
      const api2 = createBrowserTesseraAPI({ persist: true, storageKey });
      const tree2 = await api2.library.getTree();
      const reloadedNb = tree2.notebooks.find((n) => n.notebook.id === nb.id)?.notebook;
      expect(reloadedNb?.defaultBackground).toEqual(engBg);

      const b2 = await api2.library.createBoard({
        notebookId: nb.id,
        title: 'Filter Design',
      });
      expect((await api2.board.load(b2.id)).document.background).toEqual(engBg);

      // Clear notebook default back to null -> falls back to app default
      const cleared = await api2.library.updateNotebook(nb.id, {
        defaultBackground: null,
      });
      expect(cleared.defaultBackground).toBeUndefined();
      const bFallback = await api2.library.createBoard({
        notebookId: nb.id,
        title: 'App Default Fallback',
      });
      expect((await api2.board.load(bFallback.id)).document.background).toEqual(
        DEFAULT_BOARD_BACKGROUND,
      );

      // Simulate legacy localStorage state where a notebook has no defaultBackground and another has corrupt data
      const raw = JSON.parse(window.localStorage.getItem(storageKey)!) as {
        notebooks: Array<Record<string, unknown>>;
      };
      raw.notebooks.push({
        id: 'legacy-browser-nb',
        name: 'Legacy Browser NB',
        icon: 'book',
        accentColor: '#2563EB',
        sortOrder: 99,
        collapsed: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        defaultBackground: { invalid: true },
      });
      window.localStorage.setItem(storageKey, JSON.stringify(raw));

      const api3 = createBrowserTesseraAPI({ persist: true, storageKey });
      const legacyTree = await api3.library.getTree();
      const legacyNb = legacyTree.notebooks.find(
        (n) => n.notebook.id === 'legacy-browser-nb',
      )?.notebook;
      expect(legacyNb).toBeTruthy();
      expect(legacyNb?.defaultBackground).toBeUndefined();

      const bLegacy = await api3.library.createBoard({
        notebookId: 'legacy-browser-nb',
        title: 'Board In Legacy Browser NB',
      });
      expect((await api3.board.load(bLegacy.id)).document.background).toEqual(
        DEFAULT_BOARD_BACKGROUND,
      );
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      } else {
        delete (window as unknown as Record<string, unknown>).localStorage;
      }
    }
  });

  describe('UI End-to-End Flows (Sidebar & SurfaceInspector)', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      window.tessera = createBrowserTesseraAPI({ persist: false });
      document.documentElement.dataset.theme = 'light';
      resetStores();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        () => null,
      );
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

    it('lets users create a notebook with a default template, inherit it on new boards, override one board, and promote to notebook default from SurfaceInspector', async () => {
      await act(async () => {
        root.render(<App />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      // 1. Open New Notebook modal in Sidebar
      const newNbBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="New Notebook"]',
      );
      expect(newNbBtn).toBeTruthy();
      await act(async () => {
        newNbBtn!.click();
      });

      const dialog = container.querySelector('[role="dialog"][aria-label="Create Notebook"]');
      expect(dialog).toBeTruthy();
      expect(/\p{Extended_Pictographic}/u.test(dialog!.textContent ?? '')).toBe(false);

      // Choose "Dark Blueprint" as the notebook's default board template
      const blueprintChoice = Array.from(dialog!.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Dark Blueprint'),
      );
      expect(blueprintChoice).toBeTruthy();
      await act(async () => {
        blueprintChoice!.click();
      });

      // Submit creation
      const createNbSubmit = Array.from(dialog!.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Create Notebook',
      );
      expect(createNbSubmit).toBeTruthy();
      await act(async () => {
        createNbSubmit!.click();
        await new Promise((r) => setTimeout(r, 40));
      });

      const createdNb = useLibraryStore
        .getState()
        .tree.notebooks.find((n) => n.notebook.name === 'Notebook 2')?.notebook;
      expect(createdNb).toBeTruthy();
      expect(createdNb?.defaultBackground?.type).toBe('blueprint');

      // 2. Create Board A in Notebook 2 via the Board/Paper choice menu -> automatically inherits Dark Blueprint
      const newBoardInNb2 = container.querySelector<HTMLButtonElement>(
        'button[aria-label="New board in Notebook 2"]',
      );
      expect(newBoardInNb2).toBeTruthy();
      await act(async () => {
        newBoardInNb2!.click();
      });
      const menuNewBoardA = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((b) => b.textContent?.includes('New Board (Infinite Canvas)'));
      expect(menuNewBoardA).toBeTruthy();
      await act(async () => {
        menuNewBoardA!.click();
        await new Promise((r) => setTimeout(r, 50));
      });

      const boardAId = useWorkspaceStore.getState().activeDocument?.id;
      expect(boardAId).toBeTruthy();
      expect(useWorkspaceStore.getState().activeDocument?.background.type).toBe(
        'blueprint',
      );

      // 3. Open Surface Inspector -> shows "Notebook Default" badge
      const surfaceTabBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Surface',
      );
      expect(surfaceTabBtn).toBeTruthy();
      await act(async () => {
        surfaceTabBtn!.click();
      });

      const nbDefaultCard = container.querySelector(
        '[aria-label="Notebook default template"]',
      );
      expect(nbDefaultCard?.textContent).toContain('Notebook 2');
      expect(nbDefaultCard?.textContent).toContain('Notebook Default');
      expect(nbDefaultCard?.textContent).toContain('Dark Blueprint');

      // 4. Change ONLY Board A to "Engineering" -> shows "Board Override" and "Set as Notebook Default"
      const engPresetBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Engineering'),
      );
      expect(engPresetBtn).toBeTruthy();
      await act(async () => {
        engPresetBtn!.click();
      });

      expect(useWorkspaceStore.getState().activeDocument?.background.type).toBe(
        'engineering',
      );
      expect(nbDefaultCard?.textContent).toContain('Board Override');
      expect(nbDefaultCard?.textContent).toContain('Set as Notebook Default');

      // Save Board A cleanly
      await act(async () => {
        await useWorkspaceStore.getState().flushSave();
      });

      // 5. Create Board B in Notebook 2 -> STILL inherits Dark Blueprint (Board A's override did NOT change notebook default)
      await act(async () => {
        newBoardInNb2!.click();
      });
      const menuNewBoardB = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((b) => b.textContent?.includes('New Board (Infinite Canvas)'));
      expect(menuNewBoardB).toBeTruthy();
      await act(async () => {
        menuNewBoardB!.click();
        await new Promise((r) => setTimeout(r, 50));
      });

      const boardBId = useWorkspaceStore.getState().activeDocument?.id;
      expect(boardBId).not.toBe(boardAId);
      expect(useWorkspaceStore.getState().activeDocument?.background.type).toBe(
        'blueprint',
      );

      // 6. Switch Board B to custom modified Mathematics and click "Set as Notebook Default"
      const mathPresetBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Mathematics'),
      );
      expect(mathPresetBtn).toBeTruthy();
      await act(async () => {
        mathPresetBtn!.click();
      });
      await act(async () => {
        useWorkspaceStore.getState().updateActiveBoardBackground({
          gridSpacing: 36,
          presetId: undefined,
        } as Partial<BoardBackground>);
      });

      const setDefaultBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>(
          '[aria-label="Notebook default template"] button',
        ),
      ).find((b) => b.textContent?.includes('Set as Notebook Default'));
      expect(setDefaultBtn).toBeTruthy();
      await act(async () => {
        setDefaultBtn!.click();
        await new Promise((r) => setTimeout(r, 40));
      });

      // Badge updates to Notebook Default, and Board C inherits the custom 36px graph template
      expect(
        container.querySelector('[aria-label="Notebook default template"]')?.textContent,
      ).toContain('Notebook Default');

      await act(async () => {
        newBoardInNb2!.click();
      });
      const menuNewBoardC = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((b) => b.textContent?.includes('New Board (Infinite Canvas)'));
      expect(menuNewBoardC).toBeTruthy();
      await act(async () => {
        menuNewBoardC!.click();
        await new Promise((r) => setTimeout(r, 50));
      });

      const boardCDoc = useWorkspaceStore.getState().activeDocument;
      expect(boardCDoc?.background.type).toBe('graph');
      expect(boardCDoc?.background.gridSpacing).toBe(36);

      // Verify Board A kept its Engineering override untouched!
      const loadedBoardA = await window.tessera!.board.load(boardAId!);
      expect(loadedBoardA.document.background.type).toBe('engineering');

      // Zero emojis across entire rendered workspace
      expect(/\p{Extended_Pictographic}/u.test(container.textContent ?? '')).toBe(
        false,
      );
    });
  });
});
