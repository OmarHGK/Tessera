/**
 * Keyboard Shortcut Parsing, Formatting & Dynamic Matching
 */

import type { ShortcutAction, ShortcutMap } from '../types/settings';

export interface ParsedShortcutCombo {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

const MODIFIER_KEYS = new Set([
  'control',
  'ctrl',
  'meta',
  'os',
  'command',
  'cmd',
  'shift',
  'alt',
  'altgraph',
]);

function normalizeKeyToken(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'del' || lower === 'delete') return 'delete';
  if (lower === 'esc' || lower === 'escape') return 'escape';
  if (lower === 'space' || lower === ' ') return ' ';
  if (lower === 'backslash') return '\\';
  if (lower === 'plus') return '+';
  if (lower === 'minus') return '-';
  if (lower === 'equal' || lower === 'equals') return '=';
  return lower;
}

function formatKeyToken(e: KeyboardEvent): string | null {
  const lowerKey = e.key.toLowerCase();
  if (MODIFIER_KEYS.has(lowerKey)) return null;

  if (e.code === 'Backslash') return '\\';
  if (e.code === 'Equal') return '=';
  if (e.code === 'Minus') return '-';
  if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
  if (/^F([1-9]|1[0-2])$/.test(e.key)) return e.key.toUpperCase();
  if (e.key === 'Delete') return 'Delete';
  if (e.key === 'Backspace') return 'Backspace';
  if (e.key === 'Enter') return 'Enter';
  if (e.key === 'Tab') return 'Tab';
  if (e.key === ' ') return 'Space';
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    return e.key;
  }
  if (e.key.length === 1) {
    return e.key.toUpperCase();
  }
  return e.key;
}

export function parseShortcutCombo(combo: string): ParsedShortcutCombo | null {
  if (!combo || typeof combo !== 'string') return null;
  const trimmed = combo.trim();
  if (!trimmed) return null;

  const parts: string[] = [];
  let buffer = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '+' && buffer.length > 0) {
      parts.push(buffer);
      buffer = '';
    } else {
      buffer += ch;
    }
  }
  if (buffer.length > 0) parts.push(buffer);

  if (parts.length === 0) return null;

  let ctrl = false;
  let shift = false;
  let alt = false;
  let keyToken = '';

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim().toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast && (p === 'ctrl' || p === 'control' || p === 'cmd' || p === 'meta')) {
      ctrl = true;
    } else if (!isLast && p === 'shift') {
      shift = true;
    } else if (!isLast && p === 'alt') {
      alt = true;
    } else {
      keyToken = normalizeKeyToken(parts[i]);
    }
  }

  if (!keyToken) return null;
  return { ctrl, shift, alt, key: keyToken };
}

export function formatKeyboardEventToCombo(e: KeyboardEvent): string | null {
  const key = formatKeyToken(e);
  if (!key) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.shiftKey) parts.push('Shift');
  if (e.altKey) parts.push('Alt');
  parts.push(key);
  return parts.join('+');
}

function eventMatchesKey(e: KeyboardEvent, targetKey: string, shiftExpected: boolean): boolean {
  const evKey = e.key.toLowerCase();

  if (targetKey === '\\') {
    return e.code === 'Backslash' || evKey === '\\' || (shiftExpected && evKey === '|');
  }
  if (targetKey === '=') {
    return e.code === 'Equal' || evKey === '=' || evKey === '+';
  }
  if (targetKey === '-') {
    return e.code === 'Minus' || evKey === '-' || (shiftExpected && evKey === '_');
  }
  if (targetKey.length === 1 && targetKey >= '0' && targetKey <= '9') {
    return evKey === targetKey || (shiftExpected && e.code === `Digit${targetKey}`);
  }
  if (targetKey.length === 1 && targetKey >= 'a' && targetKey <= 'z') {
    return evKey === targetKey || e.code === `Key${targetKey.toUpperCase()}`;
  }
  return evKey === targetKey;
}

export function matchesShortcutEvent(e: KeyboardEvent, combo: string): boolean {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;

  const evMod = e.ctrlKey || e.metaKey;
  if (evMod !== parsed.ctrl) return false;
  if (e.altKey !== parsed.alt) return false;

  // For Ctrl+= (zoom in), allow Shift+= (+) without forcing user to specify Shift
  const allowOptionalShiftForPlus =
    parsed.ctrl && !parsed.shift && parsed.key === '=' && e.key === '+';
  if (e.shiftKey !== parsed.shift && !allowOptionalShiftForPlus) return false;

  return eventMatchesKey(e, parsed.key, parsed.shift);
}

export function findMatchingShortcutAction(
  e: KeyboardEvent,
  shortcuts: ShortcutMap,
): ShortcutAction | null {
  const entries = Object.entries(shortcuts) as Array<[ShortcutAction, string]>;
  let singleKeyMatch: ShortcutAction | null = null;

  for (const [action, combo] of entries) {
    if (!matchesShortcutEvent(e, combo)) continue;
    const parsed = parseShortcutCombo(combo);
    if (parsed && (parsed.ctrl || parsed.shift || parsed.alt)) {
      return action;
    }
    if (!singleKeyMatch) {
      singleKeyMatch = action;
    }
  }
  return singleKeyMatch;
}

export function normalizeComboForComparison(combo: string): string {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return combo.trim().toLowerCase();
  const parts: string[] = [];
  if (parsed.ctrl) parts.push('ctrl');
  if (parsed.shift) parts.push('shift');
  if (parsed.alt) parts.push('alt');
  parts.push(parsed.key);
  return parts.join('+');
}
