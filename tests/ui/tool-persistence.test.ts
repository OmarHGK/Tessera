import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import {
  createDefaultPenPinnedColors,
  DEFAULT_TOOL_STATE,
} from '../../src/types/tools';

describe('Tool & Options Configuration Persistence', () => {
  beforeEach(() => {
    window.tessera = createBrowserTesseraAPI({ persist: false });
    useSettingsStore.setState({
      settings: {
        ...(JSON.parse(JSON.stringify(DEFAULT_APP_SETTINGS)) as typeof DEFAULT_APP_SETTINGS),
        penPinnedColors: createDefaultPenPinnedColors(),
      },
      resolvedTheme: 'light',
      loaded: false,
      loading: false,
      error: null,
      migratingStorage: false,
    });
    useWorkspaceStore.setState({
      toolState: {
        ...DEFAULT_TOOL_STATE,
        pens: JSON.parse(JSON.stringify(DEFAULT_TOOL_STATE.pens)),
        penPinnedColors: createDefaultPenPinnedColors(),
      },
      sidebarOpen: true,
      sidebarWidth: 264,
      inspectorOpen: true,
      inspectorWidth: 276,
      minimapVisible: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('persists pen streamline/smoothing/size, text fontSize, eraser, laser, and UI layout and re-hydrates them', async () => {
    const ws = useWorkspaceStore.getState();

    ws.setActiveTool('fountain');
    ws.updatePenSettings('fountain', {
      streamline: 0.78,
      smoothing: 0.82,
      size: 6.4,
      color: '#0F766E',
      opacity: 0.88,
      taper: { start: 0.4, end: 0.6 },
    });
    ws.updateTextDefaults({
      fontSize: 28,
      fontFamily: 'JetBrains Mono',
      fontWeight: 600,
    });
    ws.updateEraserSettings({ mode: 'object', size: 32, eraseInkOnly: false });
    ws.updateLaserSettings({ color: '#3B82F6', size: 9, fadeDurationMs: 1800 });
    ws.setSidebarOpen(false);
    ws.setInspectorWidth(340);
    ws.setMinimapVisible(false);

    // Flush debounced settings queue immediately
    await ws.flushPendingSettings();

    // Verify persisted API payload
    const persisted = await window.tessera!.settings.get();
    expect(persisted.toolDefaults.activeTool).toBe('fountain');
    expect(persisted.toolDefaults.lastInkTool).toBe('fountain');
    expect(persisted.penDefaults.fountain.streamline).toBeCloseTo(0.78);
    expect(persisted.penDefaults.fountain.smoothing).toBeCloseTo(0.82);
    expect(persisted.penDefaults.fountain.size).toBeCloseTo(6.4);
    expect(persisted.penDefaults.fountain.color).toBe('#0F766E');
    expect(persisted.penDefaults.fountain.taper.end).toBeCloseTo(0.6);
    expect(persisted.toolDefaults.text.fontSize).toBe(28);
    expect(persisted.toolDefaults.text.fontFamily).toBe('JetBrains Mono');
    expect(persisted.toolDefaults.eraser.mode).toBe('object');
    expect(persisted.toolDefaults.eraser.size).toBe(32);
    expect(persisted.toolDefaults.eraser.eraseInkOnly).toBe(false);
    expect(persisted.toolDefaults.laser.color).toBe('#3B82F6');
    expect(persisted.toolDefaults.laser.size).toBe(9);
    expect(persisted.toolDefaults.laser.fadeDurationMs).toBe(1800);
    expect(persisted.sidebarBehavior.defaultOpen).toBe(false);
    expect(persisted.sidebarBehavior.inspectorWidth).toBe(340);
    expect(persisted.canvasDefaults.showMinimap).toBe(false);

    // Simulate fresh app restart: reset in-memory workspaceStore and reload from API
    useWorkspaceStore.setState({
      toolState: {
        ...DEFAULT_TOOL_STATE,
        pens: JSON.parse(JSON.stringify(DEFAULT_TOOL_STATE.pens)),
        penPinnedColors: createDefaultPenPinnedColors(),
      },
      sidebarOpen: true,
      inspectorWidth: 276,
      minimapVisible: true,
    });

    const reloaded = await useSettingsStore.getState().loadSettings();
    useWorkspaceStore.getState().hydrateFromSettings(reloaded);

    const after = useWorkspaceStore.getState();
    expect(after.toolState.activeTool).toBe('fountain');
    expect(after.toolState.pens.fountain.streamline).toBeCloseTo(0.78);
    expect(after.toolState.pens.fountain.smoothing).toBeCloseTo(0.82);
    expect(after.toolState.pens.fountain.size).toBeCloseTo(6.4);
    expect(after.toolState.text.fontSize).toBe(28);
    expect(after.toolState.eraser.size).toBe(32);
    expect(after.toolState.laser.color).toBe('#3B82F6');
    expect(after.sidebarOpen).toBe(false);
    expect(after.inspectorWidth).toBe(340);
    expect(after.minimapVisible).toBe(false);
  });

  it('resets live toolState back to defaults on resetSettings()', async () => {
    const ws = useWorkspaceStore.getState();
    ws.updatePenSettings('ballpoint', { streamline: 0.9, smoothing: 0.95 });
    ws.updateTextDefaults({ fontSize: 42 });
    await ws.flushPendingSettings();

    await useSettingsStore.getState().resetSettings();

    const after = useWorkspaceStore.getState();
    expect(after.toolState.pens.ballpoint.streamline).toBe(
      DEFAULT_APP_SETTINGS.penDefaults.ballpoint.streamline,
    );
    expect(after.toolState.pens.ballpoint.smoothing).toBe(
      DEFAULT_APP_SETTINGS.penDefaults.ballpoint.smoothing,
    );
    expect(after.toolState.text.fontSize).toBe(
      DEFAULT_APP_SETTINGS.toolDefaults.text.fontSize,
    );
  });

  it('does not persist transient focus mode sidebar/inspector collapses', async () => {
    const ws = useWorkspaceStore.getState();
    ws.setSidebarOpen(true);
    ws.setInspectorOpen(true);
    await ws.flushPendingSettings();

    ws.toggleFocusMode();
    expect(useWorkspaceStore.getState().sidebarOpen).toBe(false);
    expect(useWorkspaceStore.getState().inspectorOpen).toBe(false);

    await ws.flushPendingSettings();
    const persisted = await window.tessera!.settings.get();
    expect(persisted.sidebarBehavior.defaultOpen).toBe(true);
    expect(persisted.sidebarBehavior.inspectorOpen).toBe(true);
  });
});
