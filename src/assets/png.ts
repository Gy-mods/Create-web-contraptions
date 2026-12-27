// SPDX-License-Identifier: GPL-3.0-or-later
import { unzlibSync } from 'fflate';

/** Straight (non-premultiplied) RGBA pixels, top row first. */
export interface Image {
  width: number;
  height: number;
  data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Samples per pixel for each PNG colour type. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Adam7 passes: x start, y start, x step, y step. */
const ADAM7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
];

/**
 * Decodes a PNG synchronously.
 *
 * Browsers can decode PNGs too, but only asynchronously and through a canvas, and privacy modes add
 * noise to pixels read back from a canvas. Minecraft textures are tiny, so decoding them here keeps
 * the whole model pipeline synchronous and the colours exact.
 */
export function decodePng(bytes: Uint8Array): Image {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error('Not a PNG file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let width = 0;
  let height = 0;
  let depth = 8;
  let type = 6;
  let interlaced = false;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const idat: Uint8Array[] = [];

  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (name === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      depth = body[8];
      type = body[9];
      interlaced = body[12] === 1;
    } else if (name === 'PLTE') palette = body;
    else if (name === 'tRNS') transparency = body;
    else if (name === 'IDAT') idat.push(body);
    else if (name === 'IEND') break;
    at += 12 + length;
  }

  const channels = CHANNELS[type];
  if (!width || !height || !channels) throw new Error('Broken PNG header');
  if (width * height > 64 * 1024 * 1024) throw new Error('PNG is too large');

  const raw = unzlibSync(concat(idat));
  const out = new Uint8Array(width * height * 4);
  const bitsPerPixel = channels * depth;
  const stride = Math.max(1, bitsPerPixel >> 3);
  const passes = interlaced ? ADAM7 : [[0, 0, 1, 1]];
  let offset = 0;

  for (const [x0, y0, dx, dy] of passes) {
    const w = Math.ceil((width - x0) / dx);
    const h = Math.ceil((height - y0) / dy);
    if (w <= 0 || h <= 0) continue;
    const rowBytes = (w * bitsPerPixel + 7) >> 3;
    let previous: Uint8Array = new Uint8Array(rowBytes);
    for (let y = 0; y < h; y++) {
      const filter = raw[offset];
      const row = raw.subarray(offset + 1, offset + 1 + rowBytes);
      offset += 1 + rowBytes;
      unfilter(filter, row, previous, stride);
      if (type === 6 && depth === 8 && !interlaced) out.set(row, y * width * 4);
      else {
        for (let x = 0; x < w; x++) {
          writePixel(out, ((y0 + y * dy) * width + x0 + x * dx) * 4, row, x, depth, type, palette, transparency);
        }
      }
      previous = row;
    }
  }
  return { width, height, data: out };
}

function unfilter(filter: number, row: Uint8Array, up: Uint8Array, stride: number): void {
  const n = row.length;
  switch (filter) {
    case 0:
      return;
    case 1:
      for (let i = stride; i < n; i++) row[i] += row[i - stride];
      return;
    case 2:
      for (let i = 0; i < n; i++) row[i] += up[i];
      return;
    case 3:
      for (let i = 0; i < n; i++) row[i] += ((i >= stride ? row[i - stride] : 0) + up[i]) >> 1;
      return;
    case 4:
      for (let i = 0; i < n; i++) {
        const a = i >= stride ? row[i - stride] : 0;
        const b = up[i];
        const c = i >= stride ? up[i - stride] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      return;
    default:
      throw new Error(`Unknown PNG filter ${filter}`);
  }
}

function writePixel(
  out: Uint8Array, at: number, row: Uint8Array, x: number, depth: number, type: number,
  palette: Uint8Array | null, trns: Uint8Array | null,
): void {
  switch (type) {
    case 0: {
      const v = sample(row, x, depth);
      out[at] = out[at + 1] = out[at + 2] = toByte(v, depth);
      out[at + 3] = trns && v === colorKey(trns, 0) ? 0 : 255;
      return;
    }
    case 2: {
      const r = sample(row, x * 3, depth);
      const g = sample(row, x * 3 + 1, depth);
      const b = sample(row, x * 3 + 2, depth);
      out[at] = toByte(r, depth);
      out[at + 1] = toByte(g, depth);
      out[at + 2] = toByte(b, depth);
      out[at + 3] = trns && r === colorKey(trns, 0) && g === colorKey(trns, 1) && b === colorKey(trns, 2) ? 0 : 255;
      return;
    }
    case 3: {
      const i = sample(row, x, depth);
      if (!palette) throw new Error('PNG palette is missing');
      out[at] = palette[i * 3];
      out[at + 1] = palette[i * 3 + 1];
      out[at + 2] = palette[i * 3 + 2];
      out[at + 3] = trns && i < trns.length ? trns[i] : 255;
      return;
    }
    case 4:
      out[at] = out[at + 1] = out[at + 2] = toByte(sample(row, x * 2, depth), depth);
      out[at + 3] = toByte(sample(row, x * 2 + 1, depth), depth);
      return;
    default:
      for (let i = 0; i < 4; i++) out[at + i] = toByte(sample(row, x * 4 + i, depth), depth);
  }
}

/** Raw sample number `i` of a row, before scaling to 8 bits. */
function sample(row: Uint8Array, i: number, depth: number): number {
  if (depth === 8) return row[i];
  if (depth === 16) return (row[i * 2] << 8) | row[i * 2 + 1];
  const shift = 8 - depth - (i * depth) % 8;
  return (row[(i * depth) >> 3] >> shift) & ((1 << depth) - 1);
}

function toByte(v: number, depth: number): number {
  return depth === 8 ? v : depth === 16 ? v >> 8 : Math.round((v * 255) / ((1 << depth) - 1));
}

/** The one colour that counts as see-through in images without an alpha channel. */
function colorKey(trns: Uint8Array, i: number): number {
  return (trns[i * 2] << 8) | trns[i * 2 + 1];
}

function concat(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
