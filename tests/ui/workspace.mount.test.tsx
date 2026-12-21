import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { evaluateLocalPressureCurve } from '../../src/components/common/PressureCurveEditor';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useLibraryStore } from '../../src/store/libraryStore';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';

// Enable React 19 act() support in Vitest jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('Tessera Workspace UI Mount & Interactions', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.tessera = createBrowserTesseraAPI({ persist: false });
    document.documentElement.dataset.theme = 'light';

    // Silence jsdom's unimplemented getContext stderr warning cleanly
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

  it('mounts the complete desktop workspace cleanly with zero emojis and strict theme independence', async () => {
    await act(async () => {
      root.render(<App />);
    });

    // Wait for async bootstrap (settings + library tree + initial board)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const text = container.textContent ?? '';
    expect(text).toContain('Tessera');
    expect(text).toContain('Welcome Canvas');
    expect(text).toContain('Notebooks');
    expect(text).toContain('100%');
    expect(text).toContain('Surface');

    // Enforce ZERO emoji anywhere in the rendered UI
    expect(/\p{Extended_Pictographic}/u.test(text)).toBe(false);

    // Verify strict theme independence: toggling app theme never alters board background
    const initialBoardBg =
      useWorkspaceStore.getState().activeDocument?.background.backgroundColor;
    expect(initialBoardBg).toBeTruthy();

    await act(async () => {
      await useSettingsStore.getState().setTheme('dark');
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(
      useWorkspaceStore.getState().activeDocument?.background.backgroundColor,
    ).toBe(initialBoardBg);

    // Verify tool keyboard shortcuts switch active tool cleanly
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }));
    });
    expect(useWorkspaceStore.getState().toolState.activeTool).toBe('select');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }));
    });
    expect(useWorkspaceStore.getState().toolState.activeTool).toBe('fountain');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }));
    });
    expect(useWorkspaceStore.getState().toolState.activeTool).toBe('connector');

    // Verify Inspector Surface tab renders presets and applies Dark Blueprint
    const surfaceBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Surface',
    );
    expect(surfaceBtn).toBeTruthy();
    await act(async () => {
      surfaceBtn!.click();
    });
    expect(container.textContent).toContain('Dark Blueprint');
    expect(container.textContent).toContain('Isometric');
    expect(container.textContent).toContain('Hexagonal');

    const blueprintBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Dark Blueprint'),
    );
    expect(blueprintBtn).toBeTruthy();
    await act(async () => {
      blueprintBtn!.click();
    });
    expect(
      useWorkspaceStore.getState().activeDocument?.background.type,
    ).toBe('blueprint');

    // Verify Settings, Export, Backups, and Import PDF modals mount cleanly
    await act(async () => {
      useWorkspaceStore.getState().openSettingsModal('drawing');
    });
    expect(container.textContent).toContain('Hardware Stylus Diagnostics');

    await act(async () => {
      useWorkspaceStore.getState().openExportModal({ initialTab: 'pdf' });
    });
    expect(container.textContent).toContain('Live Page Preview');
    expect(container.textContent).toContain('.tessera Backup');

    await act(async () => {
      useWorkspaceStore.getState().openModal('backups');
    });
    expect(container.textContent).toContain('Backups & File Integrity');

    await act(async () => {
      useWorkspaceStore.getState().openImportPdfModal();
    });
    expect(container.textContent).toContain('Import PDF Pages onto Board');

    await act(async () => {
      useWorkspaceStore.getState().closeModal();
    });

    // Verify crash recovery banner appears when recoveryNotice is active
    await act(async () => {
      useWorkspaceStore.setState({
        recoveryNotice: {
          boardId: useLibraryStore.getState().activeBoardId ?? 'b1',
          message: 'Restored from verified snapshot after file corruption.',
        },
      });
    });
    expect(container.textContent).toContain('Crash Recovery Active');
  });

  it('enforces QA Pass 1 regressions: coordinates gating, TopBar reactivity, single rename input, hex typing, and Ctrl+N / Ctrl+Shift+\\', async () => {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    // 1. Coordinates HUD strictly gated on showCoordinates even when cursorWorld updates
    await act(async () => {
      useWorkspaceStore.getState().setCursorWorld({ x: 345, y: -120 });
    });
    expect(
      container.querySelector('[title="Cursor world coordinates"]'),
    ).toBeNull();

    await act(async () => {
      await useSettingsStore
        .getState()
        .updateSettings({ canvasDefaults: { showCoordinates: true } });
    });
    expect(
      container.querySelector('[title="Cursor world coordinates"]')?.textContent,
    ).toContain('345, -120');

    // 2. TopBar favorite star & breadcrumb reactively update on libraryStore mutations
    const favBtn = container.querySelector<HTMLButtonElement>(
      'header button[aria-label*="favorites"]',
    );
    expect(favBtn?.getAttribute('aria-label')).toBe('Remove from favorites');
    await act(async () => {
      favBtn!.click();
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(
      container
        .querySelector<HTMLButtonElement>(
          'header button[aria-label*="favorites"]',
        )
        ?.getAttribute('aria-label'),
    ).toBe('Add to favorites');

    // 3. Creating a new board via the New dropdown mounts exactly ONE inline rename input (never duplicated in Recent/Favorites)
    const newMenuBtn = container.querySelector<HTMLButtonElement>(
      'aside button[aria-label="New board or paper"]',
    );
    expect(newMenuBtn).toBeTruthy();
    await act(async () => {
      newMenuBtn!.click();
    });
    const newBoardItem = Array.from(
      container.querySelectorAll<HTMLButtonElement>('aside [role="menuitem"]'),
    ).find((b) => b.textContent?.includes('New Board'));
    expect(newBoardItem).toBeTruthy();
    await act(async () => {
      newBoardItem!.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    const sidebarRenameInputs = container.querySelectorAll(
      'aside[aria-label="Tessera Library Sidebar"] input[aria-label="Rename board"]',
    );
    expect(sidebarRenameInputs.length).toBe(1);

    // Dismiss rename cleanly
    await act(async () => {
      sidebarRenameInputs[0].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    // 4. ColorSwatchPicker hex input allows partial typing/backspacing without snapping back
    const hexInput = container.querySelector<HTMLInputElement>(
      'input[aria-label*="hex color"]',
    );
    expect(hexInput).toBeTruthy();
    const nativeValueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      hexInput!.focus();
      nativeValueSetter?.call(hexInput, '#2563');
      hexInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(hexInput!.value).toBe('#2563');
    await act(async () => {
      nativeValueSetter?.call(hexInput, '#0F766E');
      hexInput!.dispatchEvent(new Event('input', { bubbles: true }));
      hexInput!.blur();
    });
    expect(hexInput!.value).toBe('#0F766E');

    // 5. Ctrl+Shift+\ (US keyboard produces key='|', code='Backslash') toggles inspector; Ctrl+N creates a board
    const inspectorBefore = useWorkspaceStore.getState().inspectorOpen;
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: '|',
          code: 'Backslash',
          ctrlKey: true,
          shiftKey: true,
        }),
      );
    });
    expect(useWorkspaceStore.getState().inspectorOpen).toBe(!inspectorBefore);

    const boardsBefore = useLibraryStore.getState().tree.totalBoards;
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }),
      );
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(useLibraryStore.getState().tree.totalBoards).toBe(boardsBefore + 1);
  });

  it('evaluates gamma and cubic bezier pressure curves monotonically within bounds', () => {
    const gammaCurve = {
      mode: 'gamma' as const,
      gamma: 1.5,
      minPressure: 0.1,
      maxPressure: 0.9,
    };
    expect(evaluateLocalPressureCurve(0, gammaCurve)).toBeCloseTo(0.1, 4);
    expect(evaluateLocalPressureCurve(1, gammaCurve)).toBeCloseTo(0.9, 4);
    expect(evaluateLocalPressureCurve(0.5, gammaCurve)).toBeLessThan(0.5);

    const bezierCurve = {
      mode: 'bezier' as const,
      gamma: 1.0,
      minPressure: 0.05,
      maxPressure: 1.0,
      points: [
        { x: 0, y: 0 },
        { x: 0.25, y: 0.6 },
        { x: 0.75, y: 0.9 },
        { x: 1, y: 1 },
      ] as [
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
        { x: number; y: number },
      ],
    };
    expect(evaluateLocalPressureCurve(0, bezierCurve)).toBeCloseTo(0.05, 2);
    expect(evaluateLocalPressureCurve(1, bezierCurve)).toBeCloseTo(1.0, 2);
    expect(evaluateLocalPressureCurve(0.5, bezierCurve)).toBeGreaterThan(0.5);
  });
});
