// SPDX-License-Identifier: GPL-3.0-or-later
import { assetPath, normalizeId } from './ids';
import { decodePng, type Image } from './png';
import type { Resources } from './resources';

export type Transparency = 'solid' | 'cutout' | 'translucent';

export interface Animation {
  /** Which frame to show, and for how many game ticks (1/20 s). */
  frames: { index: number; time: number }[];
  /** Blend from each frame into the next one. */
  interpolate: boolean;
}

export interface Texture {
  id: string;
  /** Size of one frame. */
  width: number;
  height: number;
  /** RGBA pixels of all frames, stacked from top to bottom. */
  pixels: Uint8Array;
  frameCount: number;
  animation?: Animation;
  transparency: Transparency;
  missing: boolean;
}

interface AnimationJson {
  frametime?: number;
  interpolate?: boolean;
  width?: number;
  height?: number;
  frames?: (number | { index: number; time?: number })[];
}

/** A generated texture: a dashed frame for blocks that the game never draws. */
export const INVISIBLE_TEXTURE = 'site:invisible';

/** Below this, a pixel counts as fully see-through. Above `OPAQUE`, as fully solid. */
const CLEAR = 6;
const OPAQUE = 250;

/** Loads and decodes textures on first use. */
export class Textures {
  private readonly cache = new Map<string, Texture>();

  constructor(private readonly resources: Resources) {}

  get(id: string): Texture {
    const key = normalizeId(id);
    let texture = this.cache.get(key);
    if (!texture) {
      texture = key === INVISIBLE_TEXTURE ? invisibleTexture() : (this.load(key) ?? missingTexture(key));
      this.cache.set(key, texture);
    }
    return texture;
  }

  has(id: string): boolean {
    return this.resources.has(assetPath('textures', id, '.png'));
  }

  /** Cuts one picture out of a sheet with `perRow` pictures in each row. Returns the id of the new texture. */
  picture(sheet: string, perRow: number, picture: number): string {
    const key = `${normalizeId(sheet)}#${picture}`;
    if (!this.cache.has(key)) this.cache.set(key, cut(this.get(sheet), key, perRow, picture));
    return key;
  }

  private load(id: string): Texture | null {
    const path = assetPath('textures', id, '.png');
    const bytes = this.resources.bytes(path);
    if (!bytes) return null;
    let image: Image;
    try {
      image = decodePng(bytes);
    } catch {
      this.resources.broken.add(path);
      return null;
    }
    const meta = this.resources.readJson<{ animation?: AnimationJson; fusion?: { type?: string; layout?: string } }>(`${path}.mcmeta`);
    // The Fusion mod keeps connected textures in the texture itself. The first picture is the plain one.
    if (meta?.fusion?.type === 'connecting') return cut(still(id, image), id, meta.fusion.layout === 'simple' ? 4 : 8, 0);
    return meta?.animation ? animated(id, image, meta.animation) : still(id, image);
  }
}

function still(id: string, image: Image): Texture {
  const { width, height, data } = image;
  const transparency = classify(data);
  if (transparency !== 'solid') bleedColors(data, width, height);
  return { id, width, height, pixels: data, frameCount: 1, transparency, missing: false };
}

function animated(id: string, image: Image, meta: AnimationJson): Texture {
  // Frames are square unless the file says otherwise.
  const size = Math.min(image.width, image.height);
  const width = clampSize(meta.width ?? (meta.height ? image.width : size), image.width);
  const height = clampSize(meta.height ?? (meta.width ? image.height : size), image.height);
  const perRow = Math.max(1, Math.floor(image.width / width));
  const count = perRow * Math.max(1, Math.floor(image.height / height));

  const pixels = new Uint8Array(width * height * count * 4);
  for (let f = 0; f < count; f++) {
    const x0 = (f % perRow) * width;
    const y0 = Math.floor(f / perRow) * height;
    for (let y = 0; y < height; y++) {
      const start = ((y0 + y) * image.width + x0) * 4;
      pixels.set(image.data.subarray(start, start + width * 4), (f * height + y) * width * 4);
    }
  }
  const transparency = classify(pixels);
  if (transparency !== 'solid') {
    const frameBytes = width * height * 4;
    for (let f = 0; f < count; f++) bleedColors(pixels.subarray(f * frameBytes, (f + 1) * frameBytes), width, height);
  }

  const time = Math.max(1, Number(meta.frametime) || 1);
  const frames = (meta.frames ?? Array.from({ length: count }, (_, i) => i))
    .map((f) => (typeof f === 'number' ? { index: f, time } : { index: Number(f.index), time: Math.max(1, Number(f.time) || time) }))
    .filter((f) => f.index >= 0 && f.index < count);
  return {
    id, width, height, pixels, frameCount: count, transparency, missing: false,
    animation: frames.length > 1 ? { frames, interpolate: meta.interpolate ?? false } : undefined,
  };
}

function clampSize(size: number, max: number): number {
  return Math.max(1, Math.min(max, Math.floor(size)));
}

function classify(pixels: Uint8Array): Transparency {
  let result: Transparency = 'solid';
  for (let i = 3; i < pixels.length; i += 4) {
    const a = pixels[i];
    if (a >= OPAQUE) continue;
    if (a > CLEAR) return 'translucent';
    result = 'cutout';
  }
  return result;
}

/** How see-through one part of a texture is. Coordinates are 0..1 within the first frame. */
export function regionTransparency(t: Texture, u0: number, v0: number, u1: number, v1: number): Transparency {
  if (t.transparency === 'solid') return 'solid';
  const span = (a: number, b: number, size: number): [number, number] => {
    const low = Math.max(0, Math.min(size - 1, Math.floor(Math.min(a, b) * size + 0.01)));
    return [low, Math.max(low, Math.min(size, Math.ceil(Math.max(a, b) * size - 0.01)) - 1)];
  };
  const [x0, x1] = span(u0, u1, t.width);
  const [y0, y1] = span(v0, v1, t.height);
  let result: Transparency = 'solid';
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const a = t.pixels[(y * t.width + x) * 4 + 3];
      if (a >= OPAQUE) continue;
      if (a > CLEAR) return 'translucent';
      result = 'cutout';
    }
  }
  return result;
}

/**
 * Gives see-through pixels the colour of their neighbours. They stay invisible, but smoothing at
 * the edge of a leaf then blends towards leaf green instead of black.
 */
function bleedColors(pixels: Uint8Array, width: number, height: number): void {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] <= CLEAR) continue;
    r += pixels[i];
    g += pixels[i + 1];
    b += pixels[i + 2];
    n++;
  }
  if (!n) return;
  const average = [r / n, g / n, b / n];
  const source = pixels.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (source[i + 3] > CLEAR) continue;
      let count = 0;
      const sum = [0, 0, 0];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = (ny * width + nx) * 4;
          if (source[j + 3] <= CLEAR) continue;
          count++;
          for (let c = 0; c < 3; c++) sum[c] += source[j + c];
        }
      }
      for (let c = 0; c < 3; c++) pixels[i + c] = count ? sum[c] / count : average[c];
    }
  }
}

function cut(sheet: Texture, id: string, perRow: number, picture: number): Texture {
  const width = Math.max(1, Math.floor(sheet.width / perRow));
  const height = Math.max(1, Math.floor(sheet.height / perRow));
  const left = (picture % perRow) * width;
  const top = Math.floor(picture / perRow) * height;
  const pixels = new Uint8Array(width * height * 4 * sheet.frameCount);
  for (let y = 0; y < height * sheet.frameCount; y++) {
    const from = ((Math.floor(y / height) * sheet.height + top + (y % height)) * sheet.width + left) * 4;
    pixels.set(sheet.pixels.subarray(from, from + width * 4), y * width * 4);
  }
  return { ...sheet, id, width, height, pixels, transparency: classify(pixels) };
}

function invisibleTexture(): Texture {
  const size = 16;
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size; i++) {
    if (Math.floor((i + 1) / 2) % 2) continue;
    for (const at of [i, (size - 1) * size + i, i * size, i * size + size - 1]) pixels.set([150, 160, 190, 255], at * 4);
  }
  return { id: INVISIBLE_TEXTURE, width: size, height: size, pixels, frameCount: 1, transparency: 'cutout', missing: false };
}

/** The purple and black squares everyone knows. */
function missingTexture(id: string): Texture {
  const size = 16;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const purple = x < 8 !== y < 8;
      pixels.set(purple ? [248, 0, 248, 255] : [0, 0, 0, 255], (y * size + x) * 4);
    }
  }
  return { id, width: size, height: size, pixels, frameCount: 1, transparency: 'solid', missing: true };
}
