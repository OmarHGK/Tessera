/**
 * Pure-Node Supersampled Icon Generator for Tessera
 *
 * Generates crisp anti-aliased geometric tessellation icons matching `public/tessera-icon.svg`:
 *   - `build/icon.png` (512x512 RGBA PNG)
 *   - `build/icon.ico` (multi-size Windows ICO containing 16, 32, 48, 64, 128, 256 px PNG frames)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const buildDir = path.join(root, 'build');

// ---------------------------------------------------------------------------
// Minimal CRC32 + PNG & ICO Encoders (zero dependencies)
// ---------------------------------------------------------------------------

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(entries) {
  // ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes * count) + PNG payloads
  const headerSize = 6 + entries.length * 16;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(entries.length, 4);

  let offset = headerSize;
  const payloads = [];
  entries.forEach((entry, idx) => {
    const base = 6 + idx * 16;
    header[base] = entry.size >= 256 ? 0 : entry.size;
    header[base + 1] = entry.size >= 256 ? 0 : entry.size;
    header[base + 2] = 0; // palette colors
    header[base + 3] = 0; // reserved
    header.writeUInt16LE(1, base + 4); // planes
    header.writeUInt16LE(32, base + 6); // bpp
    header.writeUInt32LE(entry.png.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += entry.png.length;
    payloads.push(entry.png);
  });

  return Buffer.concat([header, ...payloads]);
}

// ---------------------------------------------------------------------------
// 2D SDF Geometric Tessellation Renderer (256x256 Design Space, 4x4 SSAA)
// ---------------------------------------------------------------------------

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const C_BG = hexRgb('#151922');
const C_BG_BORDER = hexRgb('#2A3242');
const C_COBALT = hexRgb('#2563EB');
const C_COBALT_HI = hexRgb('#3B82F6');
const C_SLATE_TOP = hexRgb('#232B3A');
const C_SLATE_TOP_STROKE = hexRgb('#4F86F7');
const C_SLATE_BOT = hexRgb('#1D2330');
const C_SLATE_BOT_STROKE = hexRgb('#5C6B82');
const C_GRID_DOT = hexRgb('#64748B');
const C_LIGHT_TILE = hexRgb('#E8EDF3');
const C_INK_MARK = hexRgb('#151922');

function blendOver(dst, r, g, b, a) {
  const srcA = Math.max(0, Math.min(1, a));
  if (srcA <= 0) return;
  const dstA = dst[3];
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  dst[0] = (r * srcA + dst[0] * dstA * (1 - srcA)) / outA;
  dst[1] = (g * srcA + dst[1] * dstA * (1 - srcA)) / outA;
  dst[2] = (b * srcA + dst[2] * dstA * (1 - srcA)) / outA;
  dst[3] = outA;
}

function coverage(dist, pxWidth) {
  return Math.max(0, Math.min(1, 0.5 - dist / pxWidth));
}

function sampleDesign(x, y, pxWidth) {
  // Subtle outer silhouette (rounded square tile)
  const bgDist = sdRoundedBox(x, y, 128, 128, 122, 122, 54);
  if (bgDist > pxWidth) {
    return [0, 0, 0, 0];
  }

  const col = [0, 0, 0, 0];
  const bgCov = coverage(bgDist, pxWidth);

  // Subtle vertical studio shading on dark charcoal housing
  const gradT = Math.max(0, Math.min(1, y / 256));
  const bgR = C_BG[0] + (1 - gradT) * 10;
  const bgG = C_BG[1] + (1 - gradT) * 12;
  const bgB = C_BG[2] + (1 - gradT) * 16;
  blendOver(col, bgR, bgG, bgB, bgCov);

  // Crisp subtle 1.5px inner rim highlight
  const rimDist = Math.abs(bgDist + 2) - 1.5;
  blendOver(col, C_BG_BORDER[0], C_BG_BORDER[1], C_BG_BORDER[2], coverage(rimDist, pxWidth) * 0.7 * bgCov);

  // Tile 1 (Top-Left): Primary Cobalt Accent Tile
  const t1 = sdRoundedBox(x, y, 78, 78, 38, 38, 14);
  const t1Cov = coverage(t1, pxWidth);
  if (t1Cov > 0) {
    const tGrad = Math.max(0, Math.min(1, (x + y - 80) / 140));
    blendOver(
      col,
      C_COBALT_HI[0] * (1 - tGrad) + C_COBALT[0] * tGrad,
      C_COBALT_HI[1] * (1 - tGrad) + C_COBALT[1] * tGrad,
      C_COBALT_HI[2] * (1 - tGrad) + C_COBALT[2] * tGrad,
      t1Cov,
    );
  }

  // Tile 2 (Top-Right): Architectural Blueprint Tile with cobalt stroke & subtle grid cross
  const t2 = sdRoundedBox(x, y, 174, 78, 42, 38, 14);
  blendOver(col, C_SLATE_TOP[0], C_SLATE_TOP[1], C_SLATE_TOP[2], coverage(t2, pxWidth));
  const t2Stroke = Math.abs(t2 + 2.2) - 2.2;
  blendOver(col, C_SLATE_TOP_STROKE[0], C_SLATE_TOP_STROKE[1], C_SLATE_TOP_STROKE[2], coverage(t2Stroke, pxWidth));

  // Subtle architectural crosshair inside Tile 2
  const crossH = sdSegment(x, y, 152, 78, 196, 78) - 2.0;
  const crossV = sdSegment(x, y, 174, 58, 174, 98) - 2.0;
  blendOver(col, C_SLATE_TOP_STROKE[0], C_SLATE_TOP_STROKE[1], C_SLATE_TOP_STROKE[2], coverage(Math.min(crossH, crossV), pxWidth) * 0.45);

  // Tile 3 (Bottom-Left): Drafting Grid Tile with 4 crisp precision dots
  const t3 = sdRoundedBox(x, y, 82, 174, 42, 42, 14);
  blendOver(col, C_SLATE_BOT[0], C_SLATE_BOT[1], C_SLATE_BOT[2], coverage(t3, pxWidth));
  const t3Stroke = Math.abs(t3 + 2.2) - 2.2;
  blendOver(col, C_SLATE_BOT_STROKE[0], C_SLATE_BOT_STROKE[1], C_SLATE_BOT_STROKE[2], coverage(t3Stroke, pxWidth));
  for (const dx of [-14, 14]) {
    for (const dy of [-14, 14]) {
      const dotDist = Math.hypot(x - (82 + dx), y - (174 + dy)) - 3.6;
      blendOver(col, C_GRID_DOT[0], C_GRID_DOT[1], C_GRID_DOT[2], coverage(dotDist, pxWidth) * 0.85);
    }
  }

  // Tile 4 (Bottom-Right): Crisp Studio Paper Tile with technical pen stroke mark
  const t4 = sdRoundedBox(x, y, 178, 174, 38, 42, 14);
  blendOver(col, C_LIGHT_TILE[0], C_LIGHT_TILE[1], C_LIGHT_TILE[2], coverage(t4, pxWidth));

  // Precision angular vector mark inside Tile 4
  const s1 = sdSegment(x, y, 157, 178, 173, 161) - 5.2;
  const s2 = sdSegment(x, y, 173, 161, 197, 185) - 5.2;
  const markDist = Math.min(s1, s2);
  blendOver(col, C_INK_MARK[0], C_INK_MARK[1], C_INK_MARK[2], coverage(markDist, pxWidth));

  return col;
}

function renderIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 48 ? 4 : 3;
  const designPerPx = 256 / size;
  const aaWidth = Math.max(designPerPx * 0.9, 0.75);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const ux = ((px + (sx + 0.5) / ss) / size) * 256;
          const uy = ((py + (sy + 0.5) / ss) / size) * 256;
          const [sr, sg, sb, sa] = sampleDesign(ux, uy, aaWidth);
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }
      const samples = ss * ss;
      const outA = a / samples;
      const idx = (py * size + px) * 4;
      if (outA > 1e-4) {
        rgba[idx] = Math.round(Math.max(0, Math.min(255, r / a)));
        rgba[idx + 1] = Math.round(Math.max(0, Math.min(255, g / a)));
        rgba[idx + 2] = Math.round(Math.max(0, Math.min(255, b / a)));
        rgba[idx + 3] = Math.round(Math.max(0, Math.min(255, outA * 255)));
      }
    }
  }
  return rgba;
}

async function main() {
  await fs.mkdir(buildDir, { recursive: true });

  const icon512Png = encodePng(512, 512, renderIconRgba(512));
  await fs.writeFile(path.join(buildDir, 'icon.png'), icon512Png);

  const icoSizes = [16, 32, 48, 64, 128, 256];
  const entries = icoSizes.map((size) => ({
    size,
    png: encodePng(size, size, renderIconRgba(size)),
  }));
  const icoBuffer = encodeIco(entries);
  await fs.writeFile(path.join(buildDir, 'icon.ico'), icoBuffer);

  console.log(
    `[tessera] Generated build/icon.png (${icon512Png.length} bytes) and build/icon.ico (${icoBuffer.length} bytes, sizes: ${icoSizes.join(',')})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
