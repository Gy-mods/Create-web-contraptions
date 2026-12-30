// SPDX-License-Identifier: GPL-3.0-or-later

/** Directions as small integers, in Minecraft's own order. `d ^ 1` is the opposite direction. */
export const DOWN = 0;
export const UP = 1;
export const NORTH = 2;
export const SOUTH = 3;
export const WEST = 4;
export const EAST = 5;

export type Direction = 0 | 1 | 2 | 3 | 4 | 5;
export type Axis = 'x' | 'y' | 'z';
export type Vec3 = [x: number, y: number, z: number];

export const DIRECTIONS: readonly Direction[] = [0, 1, 2, 3, 4, 5];
export const HORIZONTAL: readonly Direction[] = [NORTH, EAST, SOUTH, WEST];
export const DIRECTION_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'] as const;
export const NORMALS: readonly Readonly<Vec3>[] = [
  [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0],
];

export function opposite(d: Direction): Direction {
  return (d ^ 1) as Direction;
}

export function axisOf(d: Direction): Axis {
  return d < 2 ? 'y' : d < 4 ? 'z' : 'x';
}

/** True for the directions in which coordinates grow: up, south and east. */
export function isPositive(d: Direction): boolean {
  return (d & 1) === 1;
}

/** The two directions along an axis, negative one first. */
export function directionsOf(axis: Axis): [Direction, Direction] {
  return axis === 'y' ? [DOWN, UP] : axis === 'z' ? [NORTH, SOUTH] : [WEST, EAST];
}

export function directionFromName(name: string | undefined): Direction | -1 {
  return DIRECTION_NAMES.indexOf(name as (typeof DIRECTION_NAMES)[number]) as Direction | -1;
}

/** Next horizontal direction clockwise, seen from above. */
export function clockwise(d: Direction): Direction {
  const i = HORIZONTAL.indexOf(d);
  return i < 0 ? d : HORIZONTAL[(i + 1) % 4];
}

export function counterClockwise(d: Direction): Direction {
  const i = HORIZONTAL.indexOf(d);
  return i < 0 ? d : HORIZONTAL[(i + 3) % 4];
}

/** The direction closest to a vector. Ties go to the first in Minecraft's order. */
export function nearestDirection(x: number, y: number, z: number): Direction {
  let best: Direction = UP;
  let score = 1e-6;
  for (const d of DIRECTIONS) {
    const n = NORMALS[d];
    const dot = n[0] * x + n[1] * y + n[2] * z;
    if (dot > score + 1e-6) {
      score = dot;
      best = d;
    }
  }
  return best;
}
