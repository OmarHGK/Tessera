/**
 * Pure TypeScript Image Dimension & MIME Detection
 *
 * Parses PNG, JPEG, WebP (VP8 / VP8L / VP8X), GIF, and SVG headers without
 * any native dependencies.
 */

import path from 'node:path';

export interface ImageDimensions {
  width: number;
  height: number;
}

export function inferMimeType(fileName: string, data?: Uint8Array): string {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    case '.bmp':
      return 'image/bmp';
    case '.ico':
      return 'image/x-icon';
    case '.pdf':
      return 'application/pdf';
    case '.tessera':
    case '.json':
      return 'application/json';
    default:
      break;
  }

  if (data && data.byteLength >= 4) {
    if (
      data.byteLength >= 8 &&
      data[0] === 0x89 &&
      data[1] === 0x50 &&
      data[2] === 0x4e &&
      data[3] === 0x47
    ) {
      return 'image/png';
    }
    if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      data.byteLength >= 12 &&
      ascii(data, 0, 4) === 'RIFF' &&
      ascii(data, 8, 4) === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (
      data.byteLength >= 6 &&
      (ascii(data, 0, 6) === 'GIF87a' || ascii(data, 0, 6) === 'GIF89a')
    ) {
      return 'image/gif';
    }
    if (data.byteLength >= 4 && ascii(data, 0, 4) === '%PDF') {
      return 'application/pdf';
    }
    const snippet = Buffer.from(
      data.subarray(0, Math.min(data.byteLength, 512)),
    )
      .toString('utf8')
      .trimStart();
    if (snippet.startsWith('<svg') || (snippet.startsWith('<?xml') && snippet.includes('<svg'))) {
      return 'image/svg+xml';
    }
  }

  return 'application/octet-stream';
}

export function extensionForMimeType(mimeType: string, fileName?: string): string {
  const existingExt = fileName ? path.extname(fileName).toLowerCase() : '';
  if (existingExt && /^\.[a-z0-9]{1,8}$/.test(existingExt)) {
    return existingExt;
  }
  switch (mimeType.toLowerCase()) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    case 'image/svg+xml':
      return '.svg';
    case 'application/pdf':
      return '.pdf';
    case 'application/json':
      return '.json';
    default:
      return '.bin';
  }
}

/**
 * Detects pixel dimensions for PNG, JPEG, WebP, GIF, and SVG buffers.
 * Returns `{ width: 0, height: 0 }` for non-image or unrecognized payloads.
 */
export function detectImageDimensions(
  data: Uint8Array,
  mimeType?: string,
): ImageDimensions {
  if (!data || data.byteLength === 0) {
    return { width: 0, height: 0 };
  }

  const png = parsePngDimensions(data);
  if (png) return png;

  const jpeg = parseJpegDimensions(data);
  if (jpeg) return jpeg;

  const webp = parseWebpDimensions(data);
  if (webp) return webp;

  const gif = parseGifDimensions(data);
  if (gif) return gif;

  if (!mimeType || mimeType === 'image/svg+xml' || mimeType === 'application/octet-stream') {
    const svg = parseSvgDimensions(data);
    if (svg) return svg;
  }

  return { width: 0, height: 0 };
}

function ascii(buf: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(buf[offset + i] ?? 0);
  }
  return out;
}

function readUInt16BE(buf: Uint8Array, offset: number): number {
  return ((buf[offset] << 8) | buf[offset + 1]) >>> 0;
}

function readUInt16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] | (buf[offset + 1] << 8)) >>> 0;
}

function readUInt32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function parsePngDimensions(data: Uint8Array): ImageDimensions | null {
  if (data.byteLength < 24) return null;
  // 8-byte PNG signature
  if (
    data[0] !== 0x89 ||
    data[1] !== 0x50 ||
    data[2] !== 0x4e ||
    data[3] !== 0x47 ||
    data[4] !== 0x0d ||
    data[5] !== 0x0a ||
    data[6] !== 0x1a ||
    data[7] !== 0x0a
  ) {
    return null;
  }
  // IHDR chunk should start at offset 12
  if (ascii(data, 12, 4) !== 'IHDR') {
    return null;
  }
  const width = readUInt32BE(data, 16);
  const height = readUInt32BE(data, 20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseJpegDimensions(data: Uint8Array): ImageDimensions | null {
  if (data.byteLength < 4 || data[0] !== 0xff || data[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 3 < data.byteLength) {
    // Skip padding 0xFF bytes
    if (data[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < data.byteLength && data[offset] === 0xff) {
      offset++;
    }
    if (offset >= data.byteLength) break;
    const marker = data[offset++];

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    // Start of scan: image data follows, no more SOF headers
    if (marker === 0xda) {
      break;
    }

    if (offset + 2 > data.byteLength) break;
    const segmentLength = readUInt16BE(data, offset);
    if (segmentLength < 2 || offset + segmentLength > data.byteLength) {
      break;
    }

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof && segmentLength >= 7 && offset + 7 <= data.byteLength) {
      const height = readUInt16BE(data, offset + 3);
      const width = readUInt16BE(data, offset + 5);
      if (width > 0 && height > 0) {
        return { width, height };
      }
    }

    offset += segmentLength;
  }
  return null;
}

function parseWebpDimensions(data: Uint8Array): ImageDimensions | null {
  if (
    data.byteLength < 16 ||
    ascii(data, 0, 4) !== 'RIFF' ||
    ascii(data, 8, 4) !== 'WEBP'
  ) {
    return null;
  }
  const chunk = ascii(data, 12, 4);

  if (chunk === 'VP8X' && data.byteLength >= 30) {
    const widthMinus1 = data[24] | (data[25] << 8) | (data[26] << 16);
    const heightMinus1 = data[27] | (data[28] << 8) | (data[29] << 16);
    return { width: widthMinus1 + 1, height: heightMinus1 + 1 };
  }

  if (chunk === 'VP8 ' && data.byteLength >= 30) {
    // Lossy VP8 bitstream frame tag: signature 0x9D 0x01 0x2A at offset 23
    if (data[23] === 0x9d && data[24] === 0x01 && data[25] === 0x2a) {
      const width = readUInt16LE(data, 26) & 0x3fff;
      const height = readUInt16LE(data, 28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }

  if (chunk === 'VP8L' && data.byteLength >= 25) {
    // Lossless VP8L signature 0x2F at offset 20
    if (data[20] === 0x2f) {
      const b0 = data[21];
      const b1 = data[22];
      const b2 = data[23];
      const b3 = data[24];
      const width = (b0 | ((b1 & 0x3f) << 8)) + 1;
      const height = (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }

  return null;
}

function parseGifDimensions(data: Uint8Array): ImageDimensions | null {
  if (data.byteLength < 10) return null;
  const header = ascii(data, 0, 6);
  if (header !== 'GIF87a' && header !== 'GIF89a') return null;
  const width = readUInt16LE(data, 6);
  const height = readUInt16LE(data, 8);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseSvgLength(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.endsWith('%')) return null;
  const match = /^([0-9]*\.?[0-9]+)\s*(px|pt|cm|mm|in|pc)?$/i.exec(trimmed);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (match[2] ?? 'px').toLowerCase();
  switch (unit) {
    case 'pt':
      return Math.round((value * 96) / 72);
    case 'pc':
      return Math.round(value * 16);
    case 'in':
      return Math.round(value * 96);
    case 'cm':
      return Math.round((value * 96) / 2.54);
    case 'mm':
      return Math.round((value * 96) / 25.4);
    default:
      return Math.round(value);
  }
}

function parseSvgDimensions(data: Uint8Array): ImageDimensions | null {
  const sampleLen = Math.min(data.byteLength, 8192);
  const text = Buffer.from(data.subarray(0, sampleLen)).toString('utf8');
  const svgTagMatch = /<svg\b([^>]*)>/i.exec(text);
  if (!svgTagMatch) return null;
  const attrs = svgTagMatch[1];

  const widthMatch = /\bwidth\s*=\s*["']([^"']+)["']/i.exec(attrs);
  const heightMatch = /\bheight\s*=\s*["']([^"']+)["']/i.exec(attrs);
  const width = parseSvgLength(widthMatch?.[1]);
  const height = parseSvgLength(heightMatch?.[1]);

  if (width && height) {
    return { width, height };
  }

  const viewBoxMatch = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(attrs);
  if (viewBoxMatch) {
    const parts = viewBoxMatch[1]
      .trim()
      .split(/[\s,]+/)
      .map((s) => Number.parseFloat(s));
    if (
      parts.length === 4 &&
      Number.isFinite(parts[2]) &&
      Number.isFinite(parts[3]) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      return {
        width: width ?? Math.round(parts[2]),
        height: height ?? Math.round(parts[3]),
      };
    }
  }

  return null;
}
