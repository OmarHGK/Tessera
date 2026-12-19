import { create } from 'zustand';
import { getTesseraAPI } from '../services/tesseraClient';
import type { BackgroundPreset, BoardBackground } from '../types/document';
import type { DeepPartial } from '../types/ipc';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type AppTheme,
} from '../types/settings';
import { createId } from '../utils/documentFactory';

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
  changeStorageLocation: (
    newPath: string,
    migrateExisting: boolean,
  ) => Promise<{ storageLocation: string; migratedFiles: number }>;
  syncSystemTheme: () => void;
}

let systemThemeCleanup: (() => void) | null = null;

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  settings: DEFAULT_APP_SETTINGS,
  resolvedTheme: resolveAppTheme(DEFAULT_APP_SETTINGS.appTheme),
  loaded: false,
  loading: false,
  error: null,
  migratingStorage: false,

  loadSettings: async () => {
    set({ loading: true, error: null });
    try {
      const api = getTesseraAPI();
      const settings = await api.settings.get();
      const resolvedTheme = applyThemeToDocument(settings.appTheme);
      set({ settings, resolvedTheme, loaded: true, loading: false });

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
      const updated = await api.settings.update(patch);
      const resolvedTheme = applyThemeToDocument(updated.appTheme);
      set({ settings: updated, resolvedTheme });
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
    try {
      const api = getTesseraAPI();
      const reset = await api.settings.reset();
      const resolvedTheme = applyThemeToDocument(reset.appTheme);
      set({ settings: reset, resolvedTheme });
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
