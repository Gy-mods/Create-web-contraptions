// SPDX-License-Identifier: GPL-3.0-or-later
import type { Vec3 } from './directions';
import { IDENTITY, around, chain, multiply, rotation, scaling, translation, type Mat } from './mat';

/**
 * Reads the `transform` block NeoForge allows in model files. It moves, turns and scales the whole
 * model, before the blockstate rotation.
 */
export function parseRootTransform(json: unknown): Mat | null {
  if (Array.isArray(json)) return matrix(json);
  if (!json || typeof json !== 'object') return null;
  const o = json as Record<string, unknown>;
  if (o.matrix) return matrix(o.matrix);

  const move = numbers(o.translation, 3) ?? [0, 0, 0];
  const size = typeof o.scale === 'number' ? [o.scale, o.scale, o.scale] : (numbers(o.scale, 3) ?? [1, 1, 1]);
  const m = chain(
    translation(move[0], move[1], move[2]),
    parseRotation(o.rotation ?? o.left_rotation),
    scaling(size[0], size[1], size[2]),
    parseRotation(o.right_rotation ?? o['post-rotation']),
  );
  return around(m, ...origin(o.origin));
}

function origin(value: unknown): Vec3 {
  if (value === 'center') return [0.5, 0.5, 0.5];
  if (value === 'corner') return [0, 0, 0];
  // The odd default is NeoForge's own.
  return (numbers(value, 3) as Vec3 | null) ?? [1, 1, 1];
}

/** Rotations come as `[x, y, z]` degrees, a quaternion, `{ "y": 90 }`, or a list of the latter. */
function parseRotation(value: unknown): Mat {
  if (Array.isArray(value) && value.length && typeof value[0] === 'object') return value.map(parseRotation).reduce(multiply);
  const euler = numbers(value, 3);
  if (euler) return chain(rotation('x', euler[0]), rotation('y', euler[1]), rotation('z', euler[2]));
  const q = numbers(value, 4);
  if (q) return quaternion(q[0], q[1], q[2], q[3]);
  if (value && typeof value === 'object') {
    const [axis, degrees] = Object.entries(value)[0] ?? [];
    if (axis === 'x' || axis === 'y' || axis === 'z') return rotation(axis, Number(degrees) || 0);
  }
  return IDENTITY;
}

export function quaternion(x: number, y: number, z: number, w: number): Mat {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
  ];
}

function matrix(value: unknown): Mat | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const rows = value.map((r) => numbers(r, 4));
  return rows.every((r) => r) ? (rows.flat() as unknown as Mat) : null;
}

function numbers(value: unknown, length: number): number[] | null {
  return Array.isArray(value) && value.length === length && value.every((v) => typeof v === 'number') ? value : null;
}
