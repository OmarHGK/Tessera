import { create } from 'zustand';
import { getTesseraAPI } from '../services/tesseraClient';
import {
  DEFAULT_BOARD_BACKGROUND,
  DEFAULT_PAPER_BACKGROUND,
  type BackgroundPreset,
  type BoardBackground,
  type InkToolPreset,
} from '../types/document';
import type { DeepPartial } from '../types/ipc';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type AppTheme,
} from '../types/settings';
import {
  createDefaultPenPinnedColors,
  DEFAULT_PEN_PINNED_COLORS,
  INK_TOOLS,
  MAX_PEN_PINNED_COLORS,
  MIN_PEN_PINNED_COLORS,
  normalizeHexColor,
  sanitizePenPinnedColors,
  sanitizePenPinnedColorsForTool,
  type PenPinnedColorsMap,
  type PenToolSettings,
} from '../types/tools';
import {
  createId,
  normalizeBoardBackground,
  normalizePaperTemplateBackground,
  stripPaperLayoutFromBackground,
} from '../utils/documentFactory';
import {
  registerSettingsPatchPersister,
  useWorkspaceStore,
} from './workspaceStore';

export type ResolvedTheme = 'light' | 'dark';

function getSystemTheme(): ResolvedTheme {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function'
  ) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return 'light';
}

export function resolveAppTheme(theme: AppTheme): ResolvedTheme {
  return theme === 'system' ? getSystemTheme() : theme;
}

export function applyThemeToDocument(theme: AppTheme): ResolvedTheme {
  const resolved = resolveAppTheme(theme);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
  }
  return resolved;
}

function normalizeClientSettings(raw: AppSettings): AppSettings {
  const boardDefault = normalizeBoardBackground(
    raw?.defaultBackground,
    DEFAULT_BOARD_BACKGROUND,
  );
  const paperDefault = normalizeBoardBackground(
    raw?.defaultPaperBackground,
    DEFAULT_PAPER_BACKGROUND,
  );

  const penDefaults = {} as Record<InkToolPreset, PenToolSettings>;
  for (const tool of INK_TOOLS) {
    const defPen = DEFAULT_APP_SETTINGS.penDefaults[tool];
    const rawPen = raw?.penDefaults?.[tool];
    penDefaults[tool] = {
      ...defPen,
      ...(rawPen ?? {}),
      pressureCurve: {
        ...defPen.pressureCurve,
        ...(rawPen?.pressureCurve ?? {}),
      },
      taper: {
        ...defPen.taper,
        ...(rawPen?.taper ?? {}),
      },
    };
  }

  const defTd = DEFAULT_APP_SETTINGS.toolDefaults;
  const rawTd = raw?.toolDefaults;

  return {
    ...DEFAULT_APP_SETTINGS,
    ...raw,
    canvasDefaults: {
      ...DEFAULT_APP_SETTINGS.canvasDefaults,
      ...(raw?.canvasDefaults ?? {}),
    },
    penDefaults,
    toolDefaults: {
      ...defTd,
      ...(rawTd ?? {}),
      eraser: { ...defTd.eraser, ...(rawTd?.eraser ?? {}) },
      laser: { ...defTd.laser, ...(rawTd?.laser ?? {}) },
      shape: { ...defTd.shape, ...(rawTd?.shape ?? {}) },
      line: { ...defTd.line, ...(rawTd?.line ?? {}) },
      arrow: { ...defTd.arrow, ...(rawTd?.arrow ?? {}) },
      connector: { ...defTd.connector, ...(rawTd?.connector ?? {}) },
      node: { ...defTd.node, ...(rawTd?.node ?? {}) },
      text: { ...defTd.text, ...(rawTd?.text ?? {}) },
      container: { ...defTd.container, ...(rawTd?.container ?? {}) },
    },
    pressureSensitivity: {
      ...DEFAULT_APP_SETTINGS.pressureSensitivity,
      ...(raw?.pressureSensitivity ?? {}),
      globalCurve: {
        ...DEFAULT_APP_SETTINGS.pressureSensitivity.globalCurve,
        ...(raw?.pressureSensitivity?.globalCurve ?? {}),
      },
    },
    shortcuts: {
      ...DEFAULT_APP_SETTINGS.shortcuts,
      ...(raw?.shortcuts ?? {}),
    },
    backupSettings: {
      ...DEFAULT_APP_SETTINGS.backupSettings,
      ...(raw?.backupSettings ?? {}),
    },
    exportPreferences: {
      ...DEFAULT_APP_SETTINGS.exportPreferences,
      ...(raw?.exportPreferences ?? {}),
    },
    sidebarBehavior: {
      ...DEFAULT_APP_SETTINGS.sidebarBehavior,
      ...(raw?.sidebarBehavior ?? {}),
    },
    zoomBehavior: {
      ...DEFAULT_APP_SETTINGS.zoomBehavior,
      ...(raw?.zoomBehavior ?? {}),
    },
    defaultBackground: stripPaperLayoutFromBackground(
      boardDefault ?? DEFAULT_BOARD_BACKGROUND,
    ),
    defaultPaperBackground: normalizePaperTemplateBackground(
      paperDefault ?? DEFAULT_PAPER_BACKGROUND,
    ),
    penPinnedColors: sanitizePenPinnedColors(raw?.penPinnedColors),
  };
}

export interface SettingsStoreState {
  settings: AppSettings;
  resolvedTheme: ResolvedTheme;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  migratingStorage: boolean;

  loadSettings: () => Promise<AppSettings>;
  updateSettings: (patch: DeepPartial<AppSettings>) => Promise<AppSettings>;
  setTheme: (theme: AppTheme) => Promise<void>;
  cycleTheme: () => Promise<void>;
  resetSettings: () => Promise<AppSettings>;
  addCustomBackgroundPreset: (
    name: string,
    description: string,
    background: BoardBackground,
  ) => Promise<BackgroundPreset>;
  deleteCustomBackgroundPreset: (presetId: string) => Promise<void>;
  setPenPinnedColors: (
    tool: InkToolPreset,
    colors: string[],
  ) => Promise<string[]>;
  updatePenPinnedColor: (
    tool: InkToolPreset,
    index: number,
    color: string,
  ) => Promise<string[]>;
  addPenPinnedColor: (tool: InkToolPreset, color: string) => Promise<string[]>;
  removePenPinnedColor: (
    tool: InkToolPreset,
    index: number,
  ) => Promise<string[]>;
  resetPenPinnedColors: (tool: InkToolPreset) => Promise<string[]>;
  changeStorageLocation: (
    newPath: string,
    migrateExisting: boolean,
  ) => Promise<{ storageLocation: string; migratedFiles: number }>;
  syncSystemTheme: () => void;
}

let systemThemeCleanup: (() => void) | null = null;
let pinnedColorsMutationSeq = 0;

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  settings: {
    ...DEFAULT_APP_SETTINGS,
    penPinnedColors: createDefaultPenPinnedColors(),
  },
  resolvedTheme: resolveAppTheme(DEFAULT_APP_SETTINGS.appTheme),
  loaded: false,
  loading: false,
  error: null,
  migratingStorage: false,

  loadSettings: async () => {
    set({ loading: true, error: null });
    try {
      const api = getTesseraAPI();
      const rawSettings = await api.settings.get();
      const settings = normalizeClientSettings(rawSettings);
      const resolvedTheme = applyThemeToDocument(settings.appTheme);
      set({ settings, resolvedTheme, loaded: true, loading: false });
      useWorkspaceStore
        .getState()
        .hydratePenPinnedColors(settings.penPinnedColors);

      // Attach live system color-scheme listener once
      if (
        !systemThemeCleanup &&
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function'
      ) {
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const listener = () => {
          get().syncSystemTheme();
        };
        media.addEventListener?.('change', listener);
        systemThemeCleanup = () => {
          media.removeEventListener?.('change', listener);
        };
      }

      return settings;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load settings';
      set({ loading: false, error: message });
      throw err;
    }
  },

  updateSettings: async (patch) => {
    set({ error: null });
    try {
      const api = getTesseraAPI();
      const rawUpdated = await api.settings.update(patch);
      const updated = normalizeClientSettings(rawUpdated);
      const resolvedTheme = applyThemeToDocument(updated.appTheme);
      set({ settings: updated, resolvedTheme });
      if (patch.penPinnedColors !== undefined) {
        useWorkspaceStore
          .getState()
          .hydratePenPinnedColors(updated.penPinnedColors);
      }
      return updated;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update settings';
      set({ error: message });
      throw err;
    }
  },

  setTheme: async (theme) => {
    // Apply immediately for responsive feedback
    const resolvedTheme = applyThemeToDocument(theme);
    set((state) => ({
      resolvedTheme,
      settings: { ...state.settings, appTheme: theme },
    }));
    await get().updateSettings({ appTheme: theme });
  },

  cycleTheme: async () => {
    const current = get().resolvedTheme;
    const next: AppTheme = current === 'dark' ? 'light' : 'dark';
    await get().setTheme(next);
  },

  resetSettings: async () => {
    set({ error: null });
    pinnedColorsMutationSeq++;
    try {
      const api = getTesseraAPI();
      const rawReset = await api.settings.reset();
      const reset = normalizeClientSettings(rawReset);
      const resolvedTheme = applyThemeToDocument(reset.appTheme);
      set({ settings: reset, resolvedTheme });
      useWorkspaceStore.getState().hydrateFromSettings(reset);
      return reset;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to reset settings';
      set({ error: message });
      throw err;
    }
  },

  addCustomBackgroundPreset: async (name, description, background) => {
    const preset: BackgroundPreset = {
      id: `custom-${createId()}`,
      name: name.trim() || 'Custom Surface',
      description: description.trim() || 'User-defined canvas background preset',
      category: 'custom',
      background: {
        ...background,
        presetId: undefined,
      },
    };
    preset.background.presetId = preset.id;

    const existing = get().settings.customBackgroundPresets;
    const nextList = [...existing, preset];
    await get().updateSettings({ customBackgroundPresets: nextList });
    return preset;
  },

  deleteCustomBackgroundPreset: async (presetId) => {
    const nextList = get().settings.customBackgroundPresets.filter(
      (p) => p.id !== presetId,
    );
    await get().updateSettings({ customBackgroundPresets: nextList });
  },

  setPenPinnedColors: async (tool, colors) => {
    const sanitizedForTool = sanitizePenPinnedColorsForTool(tool, colors);
    const currentMap = sanitizePenPinnedColors(get().settings.penPinnedColors);
    const nextMap: PenPinnedColorsMap = {
      ...currentMap,
      [tool]: sanitizedForTool,
    };

    const mutationSeq = ++pinnedColorsMutationSeq;

    // Optimistic update for responsive color-picker dragging
    set((state) => ({
      error: null,
      settings: {
        ...state.settings,
        penPinnedColors: nextMap,
      },
    }));
    useWorkspaceStore.getState().setPenPinnedColorsForTool(tool, sanitizedForTool);

    try {
      const api = getTesseraAPI();
      const rawUpdated = await api.settings.update({
        penPinnedColors: nextMap,
      });
      const updated = normalizeClientSettings(rawUpdated);
      if (mutationSeq === pinnedColorsMutationSeq) {
        set({ settings: updated });
        useWorkspaceStore
          .getState()
          .hydratePenPinnedColors(updated.penPinnedColors);
        return updated.penPinnedColors[tool];
      }
      return get().settings.penPinnedColors[tool];
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to save pinned pen colors';
      set({ error: message });
      throw err;
    }
  },

  updatePenPinnedColor: async (tool, index, color) => {
    const currentMap = sanitizePenPinnedColors(get().settings.penPinnedColors);
    const currentColors = currentMap[tool];
    if (index < 0 || index >= currentColors.length) {
      return currentColors;
    }
    const normalized = normalizeHexColor(color);
    if (!normalized) {
      return currentColors;
    }

    const previousColor = currentColors[index];
    const nextColors = currentColors.map((hex, i) =>
      i === index ? normalized : hex,
    );

    // If the edited slot matches the active stroke color for this pen, update it live
    const ws = useWorkspaceStore.getState();
    const activePenColor = ws.toolState.pens[tool]?.color;
    if (
      activePenColor &&
      activePenColor.toUpperCase() === previousColor.toUpperCase()
    ) {
      ws.updatePenSettings(tool, { color: normalized });
    }

    return get().setPenPinnedColors(tool, nextColors);
  },

  addPenPinnedColor: async (tool, color) => {
    const currentMap = sanitizePenPinnedColors(get().settings.penPinnedColors);
    const currentColors = currentMap[tool];
    if (currentColors.length >= MAX_PEN_PINNED_COLORS) {
      return currentColors;
    }
    const normalized = normalizeHexColor(color);
    if (!normalized) {
      return currentColors;
    }
    return get().setPenPinnedColors(tool, [...currentColors, normalized]);
  },

  removePenPinnedColor: async (tool, index) => {
    const currentMap = sanitizePenPinnedColors(get().settings.penPinnedColors);
    const currentColors = currentMap[tool];
    if (
      currentColors.length <= MIN_PEN_PINNED_COLORS ||
      index < 0 ||
      index >= currentColors.length
    ) {
      return currentColors;
    }
    const nextColors = currentColors.filter((_, i) => i !== index);
    return get().setPenPinnedColors(tool, nextColors);
  },

  resetPenPinnedColors: async (tool) => {
    const defaults = [...DEFAULT_PEN_PINNED_COLORS[tool]];
    return get().setPenPinnedColors(tool, defaults);
  },

  changeStorageLocation: async (newPath, migrateExisting) => {
    set({ migratingStorage: true, error: null });
    try {
      const api = getTesseraAPI();
      const result = await api.settings.changeStorageLocation(
        newPath,
        migrateExisting,
      );
      const refreshed = await api.settings.get();
      set({
        settings: refreshed,
        migratingStorage: false,
      });
      return result;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to change storage location';
      set({ migratingStorage: false, error: message });
      throw err;
    }
  },

  syncSystemTheme: () => {
    const { settings } = get();
    if (settings.appTheme === 'system') {
      const resolvedTheme = applyThemeToDocument('system');
      set({ resolvedTheme });
    }
  },
}));

// Register debounced settings patch persistence from workspaceStore without circular imports
registerSettingsPatchPersister((patch) =>
  useSettingsStore.getState().updateSettings(patch),
);
