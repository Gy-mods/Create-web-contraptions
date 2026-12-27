// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import type { Texture, Textures } from '../assets/textures';

/** Sprites start on multiples of this, so that shrunken copies of the atlas never mix neighbours. */
const GRID = 16;
const FIRST_SIZE = 1024;
const TABLE_WIDTH = 256;

interface Sprite {
  texture: Texture;
  /** Top left corner of every frame. */
  frames: [x: number, y: number][];
}

interface Shelf {
  y: number;
  height: number;
  x: number;
}

/**
 * Collects the textures of all placed blocks in one big image, because the GPU draws much faster
 * without switching textures.
 *
 * Next to it sits a small table with the place of each sprite. Animated textures only change their
 * entry in that table; neither the image nor the blocks have to be updated.
 */
export class Atlas {
  /** Shared by the materials. */
  readonly uniforms = {
    uAtlas: { value: null as THREE.DataTexture | null },
    uAtlasSize: { value: 1 },
    uSprites: { value: null as THREE.DataTexture | null },
  };

  private size = FIRST_SIZE;
  private pixels = new Uint8Array(FIRST_SIZE * FIRST_SIZE * 4);
  private readonly sprites: Sprite[] = [];
  private readonly ids = new Map<string, number>();
  private shelves: Shelf[] = [];
  private bottom = 0;
  private table = new Float32Array(TABLE_WIDTH * 2 * 4);
  private imageDirty = true;
  private tableDirty = true;
  /** Called when an animation moved on and the picture has to be drawn again. */
  onAnimate: (() => void) | null = null;

  constructor(private readonly textures: Textures, private readonly maxSize: number) {}

  /** The number of a texture's sprite. Adds the texture when it is new. */
  indexOf(id: string): number {
    let index = this.ids.get(id);
    if (index === undefined) {
      index = this.sprites.length;
      const texture = this.textures.get(id);
      this.ids.set(id, index);
      this.sprites.push({ texture, frames: this.addFrames(texture) });
      this.writeEntry(index, 0, 0, 0);
    }
    return index;
  }

  /** Moves animations to a point in time, given in game ticks. */
  animate(ticks: number): void {
    let changed = false;
    this.sprites.forEach(({ texture }, index) => {
      const { animation } = texture;
      if (!animation) return;
      const total = animation.frames.reduce((n, f) => n + f.time, 0);
      let at = ticks % total;
      let i = 0;
      while (at >= animation.frames[i].time) at -= animation.frames[i++].time;
      const now = animation.frames[i];
      const next = animation.frames[(i + 1) % animation.frames.length];
      changed = this.writeEntry(index, now.index, next.index, animation.interpolate ? at / now.time : 0) || changed;
    });
    if (changed) this.onAnimate?.();
  }

  /** Sends changes to the GPU. Call before drawing. */
  upload(): void {
    if (this.imageDirty) {
      this.imageDirty = false;
      const old = this.uniforms.uAtlas.value;
      if (old && old.image.width === this.size) old.needsUpdate = true;
      else {
        old?.dispose();
        const t = new THREE.DataTexture(this.pixels, this.size, this.size, THREE.RGBAFormat, THREE.UnsignedByteType);
        t.magFilter = THREE.LinearFilter;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.generateMipmaps = true;
        t.needsUpdate = true;
        this.uniforms.uAtlas.value = t;
        this.uniforms.uAtlasSize.value = this.size;
      }
    }
    if (this.tableDirty) {
      this.tableDirty = false;
      const height = this.table.length / 4 / TABLE_WIDTH;
      const old = this.uniforms.uSprites.value;
      if (old && old.image.height === height) old.needsUpdate = true;
      else {
        old?.dispose();
        const t = new THREE.DataTexture(this.table, TABLE_WIDTH, height, THREE.RGBAFormat, THREE.FloatType);
        t.needsUpdate = true;
        this.uniforms.uSprites.value = t;
      }
    }
  }

  dispose(): void {
    this.uniforms.uAtlas.value?.dispose();
    this.uniforms.uSprites.value?.dispose();
  }

  /** Each sprite has two rows in the table: its place and size, then the next frame and the blend. */
  private writeEntry(index: number, frame: number, nextFrame: number, blend: number): boolean {
    const column = index % TABLE_WIDTH;
    const row = Math.floor(index / TABLE_WIDTH) * 2;
    const needed = (row + 2) * TABLE_WIDTH * 4;
    if (needed > this.table.length) {
      const grown = new Float32Array(Math.max(needed, this.table.length * 2));
      grown.set(this.table);
      this.table = grown;
    }
    const { texture, frames } = this.sprites[index];
    const [x, y] = frames[frame] ?? frames[0];
    const [nx, ny] = frames[nextFrame] ?? frames[0];
    const a = (row * TABLE_WIDTH + column) * 4;
    const b = a + TABLE_WIDTH * 4;
    const t = this.table;
    if (t[a] === x && t[a + 1] === y && t[a + 2] === texture.width && t[b] === nx && t[b + 1] === ny && t[b + 2] === blend) return false;
    t[a] = x;
    t[a + 1] = y;
    t[a + 2] = texture.width;
    t[a + 3] = texture.height;
    t[b] = nx;
    t[b + 1] = ny;
    t[b + 2] = blend;
    this.tableDirty = true;
    return true;
  }

  private addFrames(texture: Texture): [number, number][] {
    // Only animations need more than the first frame.
    const count = texture.animation ? texture.frameCount : 1;
    return Array.from({ length: count }, (_, i) => {
      const place = this.allocate(texture.width, texture.height);
      if (place) this.copy(texture, i, ...place);
      return place ?? [0, 0];
    });
  }

  private allocate(width: number, height: number): [number, number] | null {
    const w = Math.ceil(width / GRID) * GRID;
    const h = Math.ceil(height / GRID) * GRID;
    for (;;) {
      const shelf = this.shelves.find((s) => s.height === h && s.x + w <= this.size);
      if (shelf) {
        shelf.x += w;
        return [shelf.x - w, shelf.y];
      }
      if (w <= this.size && this.bottom + h <= this.size) {
        this.shelves.push({ y: this.bottom, height: h, x: 0 });
        this.bottom += h;
        continue;
      }
      if (this.size * 2 > this.maxSize) {
        console.warn('The texture atlas is full.');
        return null;
      }
      this.grow();
    }
  }

  private grow(): void {
    const bigger = new Uint8Array(this.size * this.size * 16);
    for (let y = 0; y < this.size; y++) bigger.set(this.pixels.subarray(y * this.size * 4, (y + 1) * this.size * 4), y * this.size * 8);
    this.pixels = bigger;
    this.size *= 2;
    this.imageDirty = true;
  }

  /** Copies one frame, and repeats its last row and column up to the next grid line. */
  private copy({ width, height, pixels }: Texture, frame: number, x0: number, y0: number): void {
    const w = Math.ceil(width / GRID) * GRID;
    const h = Math.ceil(height / GRID) * GRID;
    for (let y = 0; y < h; y++) {
      const from = (frame * height + Math.min(y, height - 1)) * width * 4;
      const to = ((y0 + y) * this.size + x0) * 4;
      this.pixels.set(pixels.subarray(from, from + width * 4), to);
      for (let x = width; x < w; x++) this.pixels.copyWithin(to + x * 4, to + (width - 1) * 4, to + width * 4);
    }
    this.imageDirty = true;
  }
}
