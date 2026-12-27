// SPDX-License-Identifier: GPL-3.0-or-later
import type { Block } from '../blocks/library';
import type { State } from '../model/blockstates';
import { NORMALS, type Direction } from '../model/directions';

export interface Position {
  x: number;
  y: number;
  z: number;
}

export interface Cell {
  block: Block;
  state: State;
}

export const BUILD_HEIGHT = 64;
export const MIN_SIZE = 3;
export const MAX_SIZE = 64;

const SPAN = 1024;
const HALF = SPAN / 2;

/** Packs a position into one number, for use as a map key. */
export function keyOf(x: number, y: number, z: number): number {
  return (x + HALF) + (y + HALF) * SPAN + (z + HALF) * SPAN * SPAN;
}

export function positionOf(key: number): Position {
  return {
    x: (key % SPAN) - HALF,
    y: (Math.floor(key / SPAN) % SPAN) - HALF,
    z: Math.floor(key / (SPAN * SPAN)) - HALF,
  };
}

export function step(p: Position, d: Direction, n = 1): Position {
  const [x, y, z] = NORMALS[d];
  return { x: p.x + x * n, y: p.y + y * n, z: p.z + z * n };
}

/** Pseudo-random but fixed number for a position, to vary grass and stone. */
export function seedOf(x: number, y: number, z: number): number {
  let h = Math.imul(x, 3129871) ^ Math.imul(z, 116129781) ^ y;
  h = Math.imul(h, h) * 42317861 + Math.imul(h, 11);
  return (h >>> 16) & 0x7fff;
}

/**
 * The blocks on the platform. The platform itself is the layer at y = -1: a checkerboard like the
 * one in Create's ponder scenes, which cannot be broken.
 */
export class World {
  private readonly cells = new Map<number, Cell>();
  private readonly listeners = new Set<(changed: readonly number[] | null) => void>();
  private width = 0;
  /** The two blocks of the checkerboard. */
  private plate: [Cell, Cell] | null = null;

  constructor(size: number) {
    this.width = size;
  }

  get size(): number {
    return this.width;
  }

  /** Lowest x and z on the platform. It stays centred when it grows. */
  get min(): number {
    return -Math.floor(this.width / 2);
  }

  get max(): number {
    return this.min + this.width - 1;
  }

  get count(): number {
    return this.cells.size;
  }

  setPlate(plate: [Cell, Cell] | null): void {
    this.plate = plate;
    this.emit(null);
  }

  resize(size: number): void {
    const next = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(size)));
    if (next === this.width) return;
    this.width = next;
    this.emit(null);
  }

  onPlatform(x: number, z: number): boolean {
    return x >= this.min && x <= this.max && z >= this.min && z <= this.max;
  }

  /** True where blocks may be placed. */
  isBuildable({ x, y, z }: Position): boolean {
    return y >= 0 && y < BUILD_HEIGHT && this.onPlatform(x, z);
  }

  get(x: number, y: number, z: number): Cell | undefined {
    if (y === -1 && this.plate && this.onPlatform(x, z)) {
      return this.plate[(((x - this.min + z - this.min) % 2) + 2) % 2];
    }
    return this.cells.get(keyOf(x, y, z));
  }

  at(p: Position): Cell | undefined {
    return this.get(p.x, p.y, p.z);
  }

  /** Applies several changes at once and tells listeners about them. */
  apply(changes: Iterable<readonly [key: number, cell: Cell | undefined]>): void {
    const changed: number[] = [];
    for (const [key, cell] of changes) {
      if (cell) this.cells.set(key, cell);
      else this.cells.delete(key);
      changed.push(key);
    }
    if (changed.length) this.emit(changed);
  }

  entries(): IterableIterator<[number, Cell]> {
    return this.cells.entries();
  }

  /** Calls back with the changed positions, or null when everything may have changed. */
  onChange(listener: (changed: readonly number[] | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(changed: readonly number[] | null): void {
    for (const listener of this.listeners) listener(changed);
  }
}
