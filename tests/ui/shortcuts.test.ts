import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUTS, type ShortcutMap } from '../../src/types/settings';
import {
  findMatchingShortcutAction,
  formatKeyboardEventToCombo,
  matchesShortcutEvent,
  parseShortcutCombo,
} from '../../src/utils/shortcuts';

function fakeKeyEvent(init: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? '',
    ctrlKey: Boolean(init.ctrlKey),
    metaKey: Boolean(init.metaKey),
    shiftKey: Boolean(init.shiftKey),
    altKey: Boolean(init.altKey),
  } as unknown as KeyboardEvent;
}

describe('Keyboard Shortcut Parsing & Dynamic Matching', () => {
  it('parses simple, modifier, and punctuation combos accurately', () => {
    expect(parseShortcutCombo('V')).toEqual({
      ctrl: false,
      shift: false,
      alt: false,
      key: 'v',
    });
    expect(parseShortcutCombo('Ctrl+Shift+G')).toEqual({
      ctrl: true,
      shift: true,
      alt: false,
      key: 'g',
    });
    expect(parseShortcutCombo('Ctrl+=')).toEqual({
      ctrl: true,
      shift: false,
      alt: false,
      key: '=',
    });
    expect(parseShortcutCombo('Ctrl+\\')).toEqual({
      ctrl: true,
      shift: false,
      alt: false,
      key: '\\',
    });
    expect(parseShortcutCombo('Ctrl+Shift+\\')).toEqual({
      ctrl: true,
      shift: true,
      alt: false,
      key: '\\',
    });
    expect(parseShortcutCombo('')).toBeNull();
  });

  it('matches keyboard events including Ctrl+=/+ and Ctrl+Shift+\\', () => {
    expect(
      matchesShortcutEvent(
        fakeKeyEvent({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }),
        'Ctrl+=',
      ),
    ).toBe(true);
    expect(
      matchesShortcutEvent(
        fakeKeyEvent({ key: '=', code: 'Equal', ctrlKey: true }),
        'Ctrl+=',
      ),
    ).toBe(true);
    expect(
      matchesShortcutEvent(
        fakeKeyEvent({
          key: '|',
          code: 'Backslash',
          ctrlKey: true,
          shiftKey: true,
        }),
        'Ctrl+Shift+\\',
      ),
    ).toBe(true);
    expect(
      matchesShortcutEvent(
        fakeKeyEvent({ key: 'k', code: 'KeyK' }),
        DEFAULT_SHORTCUTS['tool.laser'],
      ),
    ).toBe(true);
    expect(
      matchesShortcutEvent(
        fakeKeyEvent({ key: 'k', code: 'KeyK', ctrlKey: true }),
        DEFAULT_SHORTCUTS['tool.laser'],
      ),
    ).toBe(false);
  });

  it('respects user-customized shortcut overrides and prioritizes modifier combos', () => {
    const custom: ShortcutMap = {
      ...DEFAULT_SHORTCUTS,
      'tool.laser': 'Q',
      'file.export': 'Ctrl+Alt+X',
    };
    expect(
      findMatchingShortcutAction(
        fakeKeyEvent({ key: 'q', code: 'KeyQ' }),
        custom,
      ),
    ).toBe('tool.laser');
    expect(
      findMatchingShortcutAction(
        fakeKeyEvent({ key: 'k', code: 'KeyK' }),
        custom,
      ),
    ).toBeNull();
    expect(
      findMatchingShortcutAction(
        fakeKeyEvent({ key: 'x', code: 'KeyX', ctrlKey: true, altKey: true }),
        custom,
      ),
    ).toBe('file.export');
    expect(
      findMatchingShortcutAction(
        fakeKeyEvent({ key: 's', code: 'KeyS', ctrlKey: true }),
        custom,
      ),
    ).toBe('file.save');
  });

  it('formats recorded keyboard events into canonical combo strings and ignores bare modifiers', () => {
    expect(
      formatKeyboardEventToCombo(fakeKeyEvent({ key: 'Control', ctrlKey: true })),
    ).toBeNull();
    expect(
      formatKeyboardEventToCombo(fakeKeyEvent({ key: 'Shift', shiftKey: true })),
    ).toBeNull();
    expect(
      formatKeyboardEventToCombo(
        fakeKeyEvent({ key: 'E', code: 'KeyE', ctrlKey: true, shiftKey: true }),
      ),
    ).toBe('Ctrl+Shift+E');
    expect(
      formatKeyboardEventToCombo(
        fakeKeyEvent({ key: 'F11', code: 'F11' }),
      ),
    ).toBe('F11');
    expect(
      formatKeyboardEventToCombo(
        fakeKeyEvent({ key: 'z', code: 'KeyZ', ctrlKey: true }),
      ),
    ).toBe('Ctrl+Z');
  });
});
