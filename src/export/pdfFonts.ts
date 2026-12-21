/**
 * Offline Bundled WOFF Font Loader for `pdf-lib` + `@pdf-lib/fontkit`
 *
 * Embeds locally bundled `.woff` fonts from `@fontsource/inter` and
 * `@fontsource/jetbrains-mono` (never `.woff2`, which fontkit v1.1.1 does not
 * parse). Works offline in Vite/Electron renderer builds AND headless Node/Vitest
 * environments, with graceful fallback to PDF StandardFonts if needed.
 */

import fontkit from '@pdf-lib/fontkit';
import { StandardFonts, type PDFDocument, type PDFFont } from 'pdf-lib';

import interRegularAsset from '@fontsource/inter/files/inter-latin-400-normal.woff?inline';
import interSemiBoldAsset from '@fontsource/inter/files/inter-latin-600-normal.woff?inline';
import interItalicAsset from '@fontsource/inter/files/inter-latin-400-italic.woff?inline';
import monoRegularAsset from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff?inline';
import monoSemiBoldAsset from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff?inline';

export interface PdfFontSet {
  sansRegular: PDFFont;
  sansBold: PDFFont;
  sansItalic: PDFFont;
  monoRegular: PDFFont;
  monoBold: PDFFont;
}

interface FontSpec {
  key: keyof PdfFontSet;
  assetUrl: string;
  nodePackagePath: string;
  fallback: StandardFonts;
}

const FONT_SPECS: readonly FontSpec[] = [
  {
    key: 'sansRegular',
    assetUrl: interRegularAsset,
    nodePackagePath: '@fontsource/inter/files/inter-latin-400-normal.woff',
    fallback: StandardFonts.Helvetica,
  },
  {
    key: 'sansBold',
    assetUrl: interSemiBoldAsset,
    nodePackagePath: '@fontsource/inter/files/inter-latin-600-normal.woff',
    fallback: StandardFonts.HelveticaBold,
  },
  {
    key: 'sansItalic',
    assetUrl: interItalicAsset,
    nodePackagePath: '@fontsource/inter/files/inter-latin-400-italic.woff',
    fallback: StandardFonts.HelveticaOblique,
  },
  {
    key: 'monoRegular',
    assetUrl: monoRegularAsset,
    nodePackagePath:
      '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff',
    fallback: StandardFonts.Courier,
  },
  {
    key: 'monoBold',
    assetUrl: monoSemiBoldAsset,
    nodePackagePath:
      '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff',
    fallback: StandardFonts.CourierBold,
  },
];

const cachedFontBytes = new Map<string, Uint8Array | null>();

function decodeDataUrlToBytes(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;
  const payload = dataUrl.slice(commaIdx + 1);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(payload, 'base64'));
  }
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function fetchUrlAsBytes(url: string): Promise<Uint8Array | null> {
  if (typeof fetch === 'function') {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return new Uint8Array(await res.arrayBuffer());
      }
    } catch {
      // Fall through to XHR fallback (e.g. file:// in Electron)
    }
  }
  if (typeof XMLHttpRequest !== 'undefined') {
    return await new Promise<Uint8Array | null>((resolve) => {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.responseType = 'arraybuffer';
        xhr.onload = () => {
          if (xhr.response instanceof ArrayBuffer && xhr.response.byteLength > 0) {
            resolve(new Uint8Array(xhr.response));
          } else {
            resolve(null);
          }
        };
        xhr.onerror = () => resolve(null);
        xhr.send();
      } catch {
        resolve(null);
      }
    });
  }
  return null;
}

async function loadFontBytes(spec: FontSpec): Promise<Uint8Array | null> {
  if (cachedFontBytes.has(spec.key)) {
    return cachedFontBytes.get(spec.key) ?? null;
  }

  let bytes: Uint8Array | null = null;

  // 1. Inlined data URI (Vite production build / Electron ASAR offline bundle)
  if (typeof spec.assetUrl === 'string' && spec.assetUrl.startsWith('data:')) {
    bytes = decodeDataUrlToBytes(spec.assetUrl);
  }

  // 2. Headless Node / Vitest filesystem lookup inside node_modules
  if (
    !bytes &&
    typeof window === 'undefined' &&
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node)
  ) {
    try {
      const fsMod = ['node', 'fs/promises'].join(':');
      const pathMod = ['node', 'path'].join(':');
      const fs = (await import(/* @vite-ignore */ fsMod)) as typeof import('node:fs/promises');
      const path = (await import(/* @vite-ignore */ pathMod)) as typeof import('node:path');
      const candidates = [
        path.resolve(process.cwd(), 'node_modules', spec.nodePackagePath),
      ];
      if (typeof spec.assetUrl === 'string' && spec.assetUrl.length > 0) {
        const stripped = spec.assetUrl.replace(/^\/+/, '');
        candidates.push(path.resolve(process.cwd(), stripped));
        candidates.push(spec.assetUrl);
      }
      for (const candidate of candidates) {
        try {
          const buf = await fs.readFile(candidate);
          if (buf.byteLength > 0) {
            bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
            break;
          }
        } catch {
          // Try next candidate
        }
      }
    } catch {
      // Ignore dynamic fs import errors outside Node
    }
  }

  // 3. Renderer URL fetch (Vite dev server)
  if (!bytes && typeof spec.assetUrl === 'string' && spec.assetUrl.length > 0) {
    bytes = await fetchUrlAsBytes(spec.assetUrl);
  }

  cachedFontBytes.set(spec.key, bytes);
  return bytes;
}

/**
 * Registers `@pdf-lib/fontkit` on `pdfDoc` and embeds bundled Inter &
 * JetBrains Mono `.woff` fonts, falling back gracefully to standard PDF fonts.
 */
export async function embedTesseraFonts(pdfDoc: PDFDocument): Promise<PdfFontSet> {
  pdfDoc.registerFontkit(fontkit);

  const entries = await Promise.all(
    FONT_SPECS.map(async (spec): Promise<[keyof PdfFontSet, PDFFont]> => {
      const bytes = await loadFontBytes(spec);
      if (bytes && bytes.byteLength > 0) {
        try {
          // Disable OpenType ligatures/contextual alternates so subsetted `.woff`
          // fonts (notably JetBrains Mono `->`, `=>`, `!=`, `<=`, `===`) never
          // dereference stripped ligature glyph slots in `@pdf-lib/fontkit`.
          const embedded = await pdfDoc.embedFont(bytes, {
            subset: true,
            features: { liga: false, calt: false, dlig: false, rlig: false },
          });
          return [spec.key, embedded];
        } catch {
          // Graceful fallback to StandardFonts below
        }
      }
      const fallbackFont = await pdfDoc.embedFont(spec.fallback);
      return [spec.key, fallbackFont];
    }),
  );

  return Object.fromEntries(entries) as unknown as PdfFontSet;
}

export function selectPdfFont(
  fonts: PdfFontSet,
  fontFamily: string | undefined,
  fontWeight: number | undefined,
  fontStyle?: 'normal' | 'italic',
): PDFFont {
  const isMono = Boolean(
    fontFamily && /mono|courier|consolas|fira code|jetbrains/i.test(fontFamily),
  );
  const isBold = (fontWeight ?? 400) >= 600;
  if (isMono) {
    return isBold ? fonts.monoBold : fonts.monoRegular;
  }
  if (fontStyle === 'italic' && !isBold) {
    return fonts.sansItalic;
  }
  return isBold ? fonts.sansBold : fonts.sansRegular;
}

const ASCII_FALLBACK_MAP: Record<string, string> = {
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u2014': '--',
  '\u2013': '-',
  '\u2026': '...',
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2022': '*',
  '\u00A0': ' ',
};

const fontCharSetCache = new WeakMap<PDFFont, Set<number> | null>();

function getFontCharacterSet(font: PDFFont): Set<number> | null {
  if (fontCharSetCache.has(font)) {
    return fontCharSetCache.get(font) ?? null;
  }
  try {
    const chars = font.getCharacterSet();
    const set = Array.isArray(chars) && chars.length > 0 ? new Set<number>(chars) : null;
    fontCharSetCache.set(font, set);
    return set;
  } catch {
    fontCharSetCache.set(font, null);
    return null;
  }
}

/**
 * Ensures text can be encoded by the chosen `PDFFont` without throwing OR
 * rendering missing-glyph tofu boxes (`▯`) for codepoints absent from a
 * font's subset (e.g., arrows, symbols, or emoji).
 */
export function sanitizeTextForPdfFont(text: string, font: PDFFont): string {
  if (!text) return '';
  const charSet = getFontCharacterSet(font);

  let normalized = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (charSet && !charSet.has(cp)) {
      const mapped = ASCII_FALLBACK_MAP[ch];
      if (mapped) {
        normalized += mapped;
      } else if (ch === '\n' || ch === '\r' || ch === '\t') {
        normalized += ch;
      } else {
        normalized += '?';
      }
    } else {
      normalized += ch;
    }
  }

  try {
    font.encodeText(normalized);
    return normalized;
  } catch {
    let fallbackStr = normalized;
    for (const [k, v] of Object.entries(ASCII_FALLBACK_MAP)) {
      if (fallbackStr.includes(k)) {
        fallbackStr = fallbackStr.split(k).join(v);
      }
    }
    try {
      font.encodeText(fallbackStr);
      return fallbackStr;
    } catch {
      let safe = '';
      for (const ch of fallbackStr) {
        try {
          font.encodeText(ch);
          safe += ch;
        } catch {
          safe += '?';
        }
      }
      return safe;
    }
  }
}
