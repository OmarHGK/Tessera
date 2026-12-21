import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolInspector } from '../../src/components/inspector/ToolInspector';
import { CanvasToolbar } from '../../src/components/toolbar/CanvasToolbar';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useWorkspaceStore } from '../../src/store/workspaceStore';
import { DEFAULT_APP_SETTINGS } from '../../src/types/settings';
import {
  createDefaultPenPinnedColors,
  DEFAULT_PEN_PINNED_COLORS,
  DEFAULT_TOOL_STATE,
} from '../../src/types/tools';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Per-Pen Pinned Colors UI (CanvasToolbar & ToolInspector)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.tessera = createBrowserTesseraAPI({ persist: false });
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_APP_SETTINGS,
        penPinnedColors: createDefaultPenPinnedColors(),
      },
      resolvedTheme: 'light',
      loaded: true,
      loading: false,
      error: null,
      migratingStorage: false,
    });
    useWorkspaceStore.setState({
      activeDocument: createEmptyBoardDocument({ title: 'Pen Test Board' }),
      selectedObjectIds: [],
      toolState: {
        ...DEFAULT_TOOL_STATE,
        activeTool: 'ballpoint',
        lastInkTool: 'ballpoint',
        pens: structuredClone(DEFAULT_TOOL_STATE.pens),
        penPinnedColors: createDefaultPenPinnedColors(),
      },
    });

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

  it('shows each pen type’s own pinned colors immediately on switch and allows editing, adding, removing, and resetting from CanvasToolbar', async () => {
    await act(async () => {
      root.render(
        <>
          <CanvasToolbar onImportImage={() => {}} onImportPdf={() => {}} />
          <ToolInspector />
        </>,
      );
    });

    // 1. Ballpoint shows its own default pinned colors
    const quickBar = container.querySelector('[data-testid="ink-quick-bar"]')!;
    expect(quickBar).toBeTruthy();
    expect(
      quickBar.querySelector('button[aria-label*="Ballpoint pinned color #1C2430"]'),
    ).toBeTruthy();

    // 2. Switching to Highlighter immediately shows Highlighter's pinned colors
    await act(async () => {
      useWorkspaceStore.getState().setActiveTool('highlighter');
    });
    expect(
      container.querySelector(
        '[data-testid="ink-quick-bar"] button[aria-label*="Highlight pinned color #FACC15"]',
      ),
    ).toBeTruthy();
    expect(
      container.querySelector(
        '[data-testid="inspector-pen-pinned-swatches"] button[aria-label*="Highlight pinned color #FACC15"]',
      ),
    ).toBeTruthy();

    // 3. Open pinned colors popover in CanvasToolbar
    const editToolbarBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit Highlight pinned colors"]',
    );
    expect(editToolbarBtn).toBeTruthy();
    await act(async () => {
      editToolbarBtn!.click();
    });

    const editor = container.querySelector(
      '[data-testid="pen-pinned-colors-editor"]',
    )!;
    expect(editor).toBeTruthy();
    // Enforce zero emoji
    expect(/\p{Extended_Pictographic}/u.test(editor.textContent ?? '')).toBe(
      false,
    );

    // 4. Edit active slot 0 (#FACC15 -> #22C55E) via hex input; active stroke color updates too
    const hexInput = editor.querySelector<HTMLInputElement>(
      'input[aria-label="Pinned slot hex value"]',
    )!;
    expect(hexInput.value).toBe('#FACC15');
    await act(async () => {
      hexInput.focus();
      setInputValue(hexInput, '#22C55E');
      hexInput.blur();
    });

    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter[0],
    ).toBe('#22C55E');
    expect(useWorkspaceStore.getState().toolState.pens.highlighter.color).toBe(
      '#22C55E',
    );
    // Ballpoint pinned colors are completely untouched
    expect(
      useSettingsStore.getState().settings.penPinnedColors.ballpoint,
    ).toEqual([...DEFAULT_PEN_PINNED_COLORS.ballpoint]);

    // 5. Add a new pinned color slot
    const countBeforeAdd =
      useSettingsStore.getState().settings.penPinnedColors.highlighter.length;
    const addBtn = editor.querySelector<HTMLButtonElement>(
      'button[aria-label="Add pinned color for Highlight"]',
    )!;
    await act(async () => {
      addBtn.click();
    });
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter.length,
    ).toBe(countBeforeAdd + 1);

    // 6. Remove a slot
    const removeBtn = editor.querySelector<HTMLButtonElement>(
      'button[aria-label^="Remove pinned color slot"]',
    )!;
    await act(async () => {
      removeBtn.click();
    });
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter.length,
    ).toBe(countBeforeAdd);

    // 7. Reset highlighter pinned colors back to defaults
    const resetBtn = editor.querySelector<HTMLButtonElement>(
      'button[aria-label="Reset Highlight pinned colors"]',
    )!;
    await act(async () => {
      resetBtn.click();
    });
    expect(
      useSettingsStore.getState().settings.penPinnedColors.highlighter,
    ).toEqual([...DEFAULT_PEN_PINNED_COLORS.highlighter]);
  });

  it('cancels hex edits on Escape without committing and keeps the toolbar popover open', async () => {
    await act(async () => {
      root.render(
        <>
          <CanvasToolbar onImportImage={() => {}} onImportPdf={() => {}} />
          <ToolInspector />
        </>,
      );
    });

    // 1. Open pinned colors popover in CanvasToolbar
    const editToolbarBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit Ballpoint pinned colors"]',
    )!;
    await act(async () => {
      editToolbarBtn.click();
    });

    const slotHexInput = container.querySelector<HTMLInputElement>(
      '[data-testid="pen-pinned-colors-editor"] input[aria-label="Pinned slot hex value"]',
    )!;
    expect(slotHexInput.value).toBe('#1C2430');

    // Type shorthand `#f00` (valid on blur, not auto-committed on change) and press Escape
    await act(async () => {
      slotHexInput.focus();
      setInputValue(slotHexInput, '#f00');
      slotHexInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    // Must revert instead of committing #FF0000, and keep the popover mounted
    expect(
      useSettingsStore.getState().settings.penPinnedColors.ballpoint[0],
    ).toBe('#1C2430');
    expect(slotHexInput.value).toBe('#1C2430');
    expect(
      container.querySelector('[data-testid="pen-pinned-colors-editor"]'),
    ).toBeTruthy();

    // 2. Also verify Escape cancels ToolInspector Ink Color hex input without committing
    const inkHexInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Ink Color hex color"]',
    )!;
    expect(inkHexInput.value).toBe('#1C2430');

    await act(async () => {
      inkHexInput.focus();
      setInputValue(inkHexInput, '0f0');
      inkHexInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(useWorkspaceStore.getState().toolState.pens.ballpoint.color).toBe(
      '#1C2430',
    );
    expect(inkHexInput.value).toBe('#1C2430');
  });

  it('edits pinned colors inline in ToolInspector and disables removal at minimum of 1', async () => {
    // Start fountain pen with 2 pinned colors to test minimum-1 enforcement
    await act(async () => {
      await useSettingsStore
        .getState()
        .setPenPinnedColors('fountain', ['#17253B', '#0F766E']);
      useWorkspaceStore.getState().setActiveTool('fountain');
    });

    await act(async () => {
      root.render(<ToolInspector />);
    });

    const editBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit Fountain pinned colors in inspector"]',
    )!;
    expect(editBtn).toBeTruthy();

    await act(async () => {
      editBtn.click();
    });

    const editor = container.querySelector(
      '[data-testid="pen-pinned-colors-editor"]',
    )!;
    expect(editor).toBeTruthy();

    // Select slot 2 (#0F766E, inactive since fountain active color is #17253B)
    const slot2Btn = editor.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit pinned slot 2 (#0F766E)"]',
    )!;
    await act(async () => {
      slot2Btn.click();
    });

    // Edit slot 2 via native color picker -> active fountain color stays #17253B
    const colorInput = editor.querySelector<HTMLInputElement>(
      'input[type="color"]',
    )!;
    await act(async () => {
      setInputValue(colorInput, '#9333ea');
    });
    expect(useSettingsStore.getState().settings.penPinnedColors.fountain).toEqual(
      ['#17253B', '#9333EA'],
    );
    expect(useWorkspaceStore.getState().toolState.pens.fountain.color).toBe(
      '#17253B',
    );

    // Remove slot 2 -> 1 slot left -> remove button becomes disabled
    const removeBtn = editor.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove pinned color slot 2"]',
    )!;
    expect(removeBtn.disabled).toBe(false);
    await act(async () => {
      removeBtn.click();
    });

    expect(useSettingsStore.getState().settings.penPinnedColors.fountain).toEqual(
      ['#17253B'],
    );
    const remainingRemoveBtn = editor.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove pinned color slot 1"]',
    )!;
    expect(remainingRemoveBtn.disabled).toBe(true);
  });
});
