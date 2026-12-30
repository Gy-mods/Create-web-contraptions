// SPDX-License-Identifier: GPL-3.0-or-later
import type { Box, Look } from '../blocks/looks';
import { DOWN, EAST, NORTH, SOUTH, UP, WEST, type Direction, type Vec3 } from '../model/directions';
import { BUILD_HEIGHT, type Cell, type Position, type World } from './world';

export interface Hit {
  position: Position;
  face: Direction;
  /** Height of the hit within the block, 0 to 1. */
  height: number;
  /** The point that was hit, measured from the block's lower corner. */
  at: Vec3;
  distance: number;
}

/** Paper-thin things get a little depth, so the pointer can find them. */
const THIN = 0.01;

/** Distance at which a ray enters a box, and through which side. Null when it misses. */
export function hitBox(origin: Readonly<Vec3>, dir: Readonly<Vec3>, box: Box, x: number, y: number, z: number): { distance: number; face: Direction } | null {
  const offset = [x, y, z];
  let near = -Infinity;
  let far = Infinity;
  let axis = 0;
  for (let a = 0; a < 3; a++) {
    let low = box.min[a] + offset[a];
    let high = box.max[a] + offset[a];
    if (high - low < THIN) {
      low -= THIN / 2;
      high += THIN / 2;
    }
    if (Math.abs(dir[a]) < 1e-12) {
      if (origin[a] < low || origin[a] > high) return null;
      continue;
    }
    const t1 = (low - origin[a]) / dir[a];
    const t2 = (high - origin[a]) / dir[a];
    const enter = Math.min(t1, t2);
    if (enter > near) {
      near = enter;
      axis = a;
    }
    far = Math.min(far, Math.max(t1, t2));
  }
  if (near > far || near < 0) return null;
  const backwards = dir[axis] > 0;
  const face = axis === 0 ? (backwards ? WEST : EAST) : axis === 1 ? (backwards ? DOWN : UP) : backwards ? NORTH : SOUTH;
  return { distance: near, face };
}

/**
 * Finds the first block along a ray by walking from cell to cell.
 *
 * @param oversized blocks whose model reaches into other cells, such as water wheels.
 */
export function raycast(
  origin: Readonly<Vec3>, dir: Readonly<Vec3>, world: World,
  look: (cell: Cell, x: number, y: number, z: number) => Look,
  oversized: Iterable<readonly [Position, Cell]> = [],
): Hit | null {
  let best: Hit | null = null;
  const test = (cell: Cell, x: number, y: number, z: number): void => {
    for (const box of look(cell, x, y, z).boxes) {
      const hit = hitBox(origin, dir, box, x, y, z);
      if (hit && (!best || hit.distance < best.distance)) {
        const at: Vec3 = [x, y, z].map((corner, a) => origin[a] + dir[a] * hit.distance - corner) as Vec3;
        best = { position: { x, y, z }, face: hit.face, height: at[1], at, distance: hit.distance };
      }
    }
  };
  for (const [p, cell] of oversized) test(cell, p.x, p.y, p.z);

  // Jump to where the ray enters the build area, then step through it.
  const area: Box = { min: [world.min, -1, world.min], max: [world.max + 1, BUILD_HEIGHT, world.max + 1] };
  const inside = origin.every((o, a) => o > area.min[a] && o < area.max[a]);
  const entry = inside ? 0 : hitBox(origin, dir, area, 0, 0, 0)?.distance;
  if (entry === undefined) return best;

  const start = origin.map((o, a) => Math.min(area.max[a] - 1e-6, Math.max(area.min[a] + 1e-6, o + dir[a] * (entry + 1e-6))));
  const at = start.map(Math.floor);
  const move = dir.map((d) => (d > 0 ? 1 : -1));
  const perCell = dir.map((d) => (Math.abs(d) < 1e-12 ? Infinity : Math.abs(1 / d)));
  const next = at.map((c, a) => (Math.abs(dir[a]) < 1e-12 ? Infinity : (c + (dir[a] > 0 ? 1 : 0) - origin[a]) / dir[a]));

  for (let i = 0; i < 512; i++) {
    const cell = world.get(at[0], at[1], at[2]);
    if (cell) test(cell, at[0], at[1], at[2]);
    const axis = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2;
    // Nothing in later cells can be closer than their border.
    const found = best as Hit | null;
    if (found && found.distance <= next[axis]) break;
    at[axis] += move[axis];
    next[axis] += perCell[axis];
    if (at[axis] < area.min[axis] || at[axis] >= area.max[axis]) break;
  }
  return best;
}
