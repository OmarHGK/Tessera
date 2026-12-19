/**
 * Color parsing & formatting helpers for SVG, PDF, and Canvas 2D export.
 */

export interface RgbaColor {
  /** Red channel in [0, 1]. */
  r: number;
  /** Green channel in [0, 1]. */
  g: number;
  /** Blue channel in [0, 1]. */
  b: number;
  /** Alpha channel in [0, 1]. */
  a: number;
}

const NAMED_COLORS: Record<string, string> = {
  transparent: '#00000000',
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  navy: '#000080',
  teal: '#008080',
  orange: '#ffa500',
  purple: '#800080',
  slate: '#64748b',
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Parses common CSS color strings (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`,
 * `rgb()`, `rgba()`, `transparent`, `none`, named colors) into normalized `[0..1]` RGBA.
 * Returns `null` for `'none'` or empty/unparseable values.
 */
export function parseCssColor(input: string | null | undefined): RgbaColor | null {
  if (!input) return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed || trimmed === 'none') return null;

  const mapped = NAMED_COLORS[trimmed] ?? trimmed;

  if (mapped.startsWith('#')) {
    const hex = mapped.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) : 255;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r: r / 255, g: g / 255, b: b / 255, a: a / 255 };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r: r / 255, g: g / 255, b: b / 255, a: a / 255 };
    }
    return null;
  }

  const rgbMatch = mapped.match(
    /^rgba?\(\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)\s*[,\s]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/,
  );
  if (rgbMatch) {
    const parseChannel = (token: string): number =>
      token.endsWith('%')
        ? clamp01(parseFloat(token) / 100)
        : clamp01(parseFloat(token) / 255);
    const r = parseChannel(rgbMatch[1]);
    const g = parseChannel(rgbMatch[2]);
    const b = parseChannel(rgbMatch[3]);
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%')
        ? clamp01(parseFloat(rgbMatch[4]) / 100)
        : clamp01(parseFloat(rgbMatch[4]));
    }
    return { r, g, b, a };
  }

  return null;
}

export function rgbaToHex(color: RgbaColor): string {
  const toHex = (n: number): string =>
    Math.round(clamp01(n) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}

export function isVisibleColor(input: string | null | undefined): boolean {
  const parsed = parseCssColor(input);
  return parsed !== null && parsed.a > 0.001;
}

export function isDarkColor(input: string | null | undefined): boolean {
  const c = parseCssColor(input);
  if (!c) return false;
  const luminance = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return luminance < 0.45;
}
