import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useLibraryStore } from '../../src/store/libraryStore';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';
import {
  BUILT_IN_BACKGROUND_PRESETS,
  type TextObject,
} from '../../src/types/document';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import {
  createDefaultPenPinnedColors,
  DEFAULT_PEN_PINNED_COLORS,
  DEFAULT_PEN_SETTINGS,
  DEFAULT_TOOL_STATE,
  INK_TOOLS,
  MAX_PEN_PINNED_COLORS,
  MIN_PEN_PINNED_COLORS,
} from '../../src/types/tools';

function resetAllStores() {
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
    settings: {
      ...DEFAULT_APP_SETTINGS,
      penPinnedColors: createDefaultPenPinnedColors(),
    },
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
    toolState: {
      ...DEFAULT_TOOL_STATE,
      pens: { ...DEFAULT_TOOL_STATE.pens },
      penPinnedColors: createDefaultPenPinnedColors(),
    },
    selectedObjectIds: [],
    activeModal: null,
    exportModalContext: null,
    confirmDialog: null,
    toasts: [],
  });
}

describe('Tessera Zustand Stores', () => {
  beforeEach(() => {
    window.tessera = createBrowserTesseraAPI({ persist: false });
    document.documentElement.dataset.theme = 'light';
    resetAllStores();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('manages notebook, optional section, direct board CRUD, moves, and search', async () => {
    const lib = useLibraryStore.getState();
    const initialTree = await lib.loadTree();
    expect(initialTree.notebooks.length).toBe(1);
    expect(initialTree.totalBoards).toBe(1);

    // Create a second notebook with custom icon & accent color
    const engNb = await lib.createNotebook({
      name: 'Systems Engineering',
      icon: 'cpu',
      accentColor: '#0F766E',
    });
    expect(engNb.icon).toBe('cpu');
    expect(engNb.accentColor).toBe('#0F766E');

    // Create an optional section inside the new notebook
    const sec = await lib.createSection({
      notebookId: engNb.id,
      name: 'Architecture',
    });

    // Create a direct board (sectionId: null) and a sectioned board
    const directBoard = await lib.createBoard({
      notebookId: engNb.id,
      sectionId: null,
      title: 'Direct Scratchpad',
    });
    const sectionBoard = await lib.createBoard({
      notebookId: engNb.id,
      sectionId: sec.id,
      title: 'Pipeline Diagram',
      tags: ['infra'],
    });

    let tree = useLibraryStore.getState().tree;
    const engGroup = tree.notebooks.find((n) => n.notebook.id === engNb.id);
    expect(engGroup?.directBoards.map((b) => b.id)).toContain(directBoard.id);
    expect(
      engGroup?.sections
        .find((s) => s.section.id === sec.id)
        ?.boards.map((b) => b.id),
    ).toContain(sectionBoard.id);

    // Move direct board into section, and move sectioned board out to notebook root
    await lib.moveBoard({
      boardId: directBoard.id,
      targetNotebookId: engNb.id,
      targetSectionId: sec.id,
    });
    await lib.moveBoard({
      boardId: sectionBoard.id,
      targetNotebookId: engNb.id,
      targetSectionId: null,
    });

    tree = useLibraryStore.getState().tree;
    const updatedGroup = tree.notebooks.find((n) => n.notebook.id === engNb.id);
    expect(updatedGroup?.directBoards.map((b) => b.id)).toContain(
      sectionBoard.id,
    );
    expect(
      updatedGroup?.sections
        .find((s) => s.section.id === sec.id)
        ?.boards.map((b) => b.id),
    ).toContain(directBoard.id);

    // Duplicate & toggle favorite
    const dup = await lib.duplicateBoard({
      boardId: sectionBoard.id,
      newTitle: 'Pipeline Diagram v2',
    });
    await lib.toggleFavorite(dup.id);
    expect(
      useLibraryStore
        .getState()
        .tree.favorites.some((f) => f.id === dup.id),
    ).toBe(true);

    // Live search
    await lib.setSearchQuery('Pipeline');
    expect(useLibraryStore.getState().searchResults.length).toBeGreaterThanOrEqual(
      2,
    );
    lib.clearSearch();
    expect(useLibraryStore.getState().searchQuery).toBe('');

    // Deleting a section with moveBoardsToNotebook = true preserves its boards at root
    await lib.deleteSection(sec.id, true);
    const afterSecDelete = useLibraryStore
      .getState()
      .tree.notebooks.find((n) => n.notebook.id === engNb.id);
    expect(afterSecDelete?.sections.length).toBe(0);
    expect(afterSecDelete?.directBoards.map((b) => b.id)).toContain(
      directBoard.id,
    );
  });

  it('handles autosave state transitions without interrupting active drawing and preserves objects on preset change', async () => {
    const tree = await useLibraryStore.getState().loadTree();
    const boardId = tree.notebooks[0].directBoards[0].id;

    const ws = useWorkspaceStore.getState();
    ws.setAutosaveDebounceMs(300);
    await ws.openBoard(boardId);

    expect(useWorkspaceStore.getState().activeDocument?.id).toBe(boardId);
    expect(useWorkspaceStore.getState().saveStatus).toBe('saved');

    // Add an object to the document
    const doc = useWorkspaceStore.getState().activeDocument!;
    const textObj: TextObject = {
      id: 'obj-text-1',
      type: 'text',
      x: 100,
      y: 120,
      width: 220,
      height: 48,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      content: 'Architecture Note',
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 500,
      align: 'left',
      color: '#1C2430',
      backgroundColor: null,
      padding: 8,
      autoHeight: true,
    };

    // Simulate active drawing: autosave must NOT interrupt drawing
    vi.useFakeTimers();
    useWorkspaceStore.getState().setIsDrawing(true);
    useWorkspaceStore.getState().applyDocumentChange({
      ...doc,
      objects: { [textObj.id]: textObj },
      objectOrder: [textObj.id],
    });
    expect(useWorkspaceStore.getState().saveStatus).toBe('unsaved');
    expect(useWorkspaceStore.getState().isDirty).toBe(true);

    vi.advanceTimersByTime(600);
    // Still unsaved because drawing is active
    expect(useWorkspaceStore.getState().saveStatus).toBe('unsaved');

    // Finish drawing and flush immediately
    useWorkspaceStore.getState().setIsDrawing(false);
    vi.useRealTimers();
    await useWorkspaceStore.getState().flushSave();

    expect(useWorkspaceStore.getState().saveStatus).toBe('saved');
    expect(useWorkspaceStore.getState().isDirty).toBe(false);
    expect(useWorkspaceStore.getState().activeBoardMeta?.objectCount).toBe(1);

    // Apply Dark Blueprint preset: objects MUST remain intact!
    const blueprint = BUILT_IN_BACKGROUND_PRESETS.find(
      (p) => p.id === 'dark-blueprint',
    )!;
    useWorkspaceStore
      .getState()
      .setActiveBoardBackground(blueprint.background);

    const updatedDoc = useWorkspaceStore.getState().activeDocument!;
    expect(updatedDoc.background.type).toBe('blueprint');
    expect(updatedDoc.background.backgroundColor).toBe('#162130');
    expect(updatedDoc.objects[textObj.id]?.type).toBe('text');
    expect(updatedDoc.objectOrder).toEqual([textObj.id]);
  });

  it('persists app theme independently of canvas background and manages custom background presets', async () => {
    const settingsStore = useSettingsStore.getState();
    await settingsStore.loadSettings();

    await settingsStore.setTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');

    await settingsStore.setTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(useSettingsStore.getState().resolvedTheme).toBe('light');

    // Add and persist a custom background preset
    const custom = await settingsStore.addCustomBackgroundPreset(
      'Warm Studio Grid',
      'Custom warm isometric paper',
      {
        ...BUILT_IN_BACKGROUND_PRESETS[1].background,
        type: 'isometric',
        backgroundColor: '#FAF5EB',
      },
    );
    expect(custom.category).toBe('custom');
    expect(
      useSettingsStore
        .getState()
        .settings.customBackgroundPresets.some((p) => p.id === custom.id),
    ).toBe(true);

    // Delete custom preset
    await settingsStore.deleteCustomBackgroundPreset(custom.id);
    expect(
      useSettingsStore
        .getState()
        .settings.customBackgroundPresets.some((p) => p.id === custom.id),
    ).toBe(false);

    // Change storage location
    const migrated = await settingsStore.changeStorageLocation(
      'D:/MyTesseraVault',
      true,
    );
    expect(migrated.storageLocation).toBe('D:/MyTesseraVault');
    expect(useSettingsStore.getState().settings.storageLocation).toBe(
      'D:/MyTesseraVault',
    );
  });

  it('manages editable per-pen-type pinned colors, active stroke sync, bounds, and selective reset', async () => {
    const settingsStore = useSettingsStore.getState();
    await settingsStore.loadSettings();

    // Every pen type initializes with its own defaults starting with its default pen color
    for (const tool of INK_TOOLS) {
      const pinned = useSettingsStore.getState().settings.penPinnedColors[tool];
      expect(pinned.length).toBeGreaterThanOrEqual(MIN_PEN_PINNED_COLORS);
      expect(pinned).toEqual([...DEFAULT_PEN_PINNED_COLORS[tool]]);
      expect(pinned[0].toUpperCase()).toBe(
        DEFAULT_PEN_SETTINGS[tool].color.toUpperCase(),
      );
      expect(useWorkspaceStore.getState().toolState.penPinnedColors[tool]).toEqual(
        pinned,
      );
    }

    // Editing slot 0 (which matches active ballpoint color) updates active stroke color live
    expect(useWorkspaceStore.getState().toolState.pens.ballpoint.color).toBe(
      '#1C2430',
    );
    await settingsStore.updatePenPinnedColor('ballpoint', 0, '#0f766e');
    expect(
      useSettingsStore.getState().settings.penPinnedColors.ballpoint[0],
    ).toBe('#0F766E');
    expect(
      useWorkspaceStore.getState().toolState.penPinnedColors.ballpoint[0],
    ).toBe('#0F766E');
    expect(useWorkspaceStore.getState().toolState.pens.ballpoint.color).toBe(
      '#0F766E',
    );

    // Editing an INACTIVE slot does NOT overwrite the active stroke color
    await settingsStore.updatePenPinnedColor('ballpoint', 1, '#abc');
    expect(
      useSettingsStore.getState().settings.penPinnedColors.ballpoint[1],
    ).toBe('#AABBCC');
    expect(useWorkspaceStore.getState().toolState.pens.ballpoint.color).toBe(
      '#0F766E',
    );

    // Other pen types remain completely independent
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter,
    ).toEqual([...DEFAULT_PEN_PINNED_COLORS.highlighter]);

    // Adding a pinned color to highlighter appends and persists
    const initialHlLen = DEFAULT_PEN_PINNED_COLORS.highlighter.length;
    await settingsStore.addPenPinnedColor('highlighter', '#ff00aa');
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter,
    ).toHaveLength(initialHlLen + 1);
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter[
        initialHlLen
      ],
    ).toBe('#FF00AA');

    // Invalid hex color is safely ignored
    await settingsStore.addPenPinnedColor('highlighter', 'not-a-hex');
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter,
    ).toHaveLength(initialHlLen + 1);

    // Enforces MAX_PEN_PINNED_COLORS upper bound
    for (let i = 0; i < MAX_PEN_PINNED_COLORS + 4; i++) {
      await settingsStore.addPenPinnedColor(
        'marker',
        `#${String(i).padStart(2, '0')}AA55`,
      );
    }
    expect(
      useSettingsStore.getState().settings.penPinnedColors.marker,
    ).toHaveLength(MAX_PEN_PINNED_COLORS);

    // Enforces MIN_PEN_PINNED_COLORS (1) lower bound when removing
    await settingsStore.setPenPinnedColors('pencil', ['#112233', '#445566']);
    await settingsStore.removePenPinnedColor('pencil', 1);
    expect(useSettingsStore.getState().settings.penPinnedColors.pencil).toEqual([
      '#112233',
    ]);
    await settingsStore.removePenPinnedColor('pencil', 0);
    expect(useSettingsStore.getState().settings.penPinnedColors.pencil).toEqual([
      '#112233',
    ]);

    // Resetting one pen type restores ONLY that pen type
    await settingsStore.resetPenPinnedColors('ballpoint');
    expect(
      useSettingsStore.getState().settings.penPinnedColors.ballpoint,
    ).toEqual([...DEFAULT_PEN_PINNED_COLORS.ballpoint]);
    expect(
      useSettingsStore.getState().settings.penPinnedColors.pencil,
    ).toEqual(['#112233']);
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter,
    ).toContain('#FF00AA');

    // Full settings reset restores all pen types and syncs workspaceStore
    await settingsStore.resetSettings();
    for (const tool of INK_TOOLS) {
      expect(
        useSettingsStore.getState().settings.penPinnedColors[tool],
      ).toEqual([...DEFAULT_PEN_PINNED_COLORS[tool]]);
      expect(
        useWorkspaceStore.getState().toolState.penPinnedColors[tool],
      ).toEqual([...DEFAULT_PEN_PINNED_COLORS[tool]]);
    }
  });
});
