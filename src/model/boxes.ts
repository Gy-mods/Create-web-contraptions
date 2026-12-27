// SPDX-License-Identifier: GPL-3.0-or-later
import { DIRECTIONS, DOWN, EAST, NORTH, SOUTH, UP, WEST, type Direction, type Vec3 } from './directions';
import { quadNormal } from './bake';
import { transformPoint, type Mat } from './mat';
import type { Quad } from './types';

export interface BoxSkin {
  /** Texture id. */
  texture: string;
  /** Texture size the coordinates refer to, in pixels. */
  size: [width: number, height: number];
  color?: Vec3;
}

export interface BoxShape {
  /** Top left corner of the unfolded box in the texture. */
  uv: [number, number];
  /** Lowest corner and size, in pixels (sixteenths of a block). */
  from: Vec3;
  dims: Vec3;
  /** Grows the box on all sides without stretching the texture. */
  inflate?: number;
  mirror?: boolean;
  /** Which faces to draw. All when left out. */
  faces?: readonly Direction[];
  /** Shows every face from behind as well, for flat parts such as chains. */
  twoSided?: boolean;
}

/**
 * Adds a box with the unfolded texture layout that Minecraft uses for entities and for blocks such
 * as chests.
 */
export function addBox(out: Quad[], skin: BoxSkin, shape: BoxShape, transform: Mat, group: number): void {
  const [w, h, d] = shape.dims;
  const [u, v] = shape.uv;
  const grow = shape.inflate ?? 0;
  const [x0, y0, z0] = shape.from.map((n) => (n - grow) / 16);
  const [x1, y1, z1] = shape.from.map((n, i) => (n + shape.dims[i] + grow) / 16);
  const [xa, xb] = shape.mirror ? [x1, x0] : [x0, x1];
  const flipped = determinant(transform) < 0 !== !!shape.mirror;

  /** Corners of each face with the texture rectangle [left, top, right, bottom] they get. */
  const faces: Record<Direction, [Vec3[], [number, number, number, number]]> = {
    [DOWN]: [[[xb, y0, z1], [xa, y0, z1], [xa, y0, z0], [xb, y0, z0]], [u + d, v, u + d + w, v + d]],
    [UP]: [[[xb, y1, z0], [xa, y1, z0], [xa, y1, z1], [xb, y1, z1]], [u + d + w, v + d, u + d + w + w, v]],
    [WEST]: [[[xa, y0, z0], [xa, y0, z1], [xa, y1, z1], [xa, y1, z0]], [u, v + d, u + d, v + d + h]],
    [NORTH]: [[[xb, y0, z0], [xa, y0, z0], [xa, y1, z0], [xb, y1, z0]], [u + d, v + d, u + d + w, v + d + h]],
    [EAST]: [[[xb, y0, z1], [xb, y0, z0], [xb, y1, z0], [xb, y1, z1]], [u + d + w, v + d, u + d + w + d, v + d + h]],
    [SOUTH]: [[[xa, y0, z1], [xb, y0, z1], [xb, y1, z1], [xa, y1, z1]], [u + d + w + d, v + d, u + d + w + d + w, v + d + h]],
  };

  for (const side of shape.faces ?? DIRECTIONS) {
    const [corners, [left, top, right, bottom]] = faces[side];
    const s = left / skin.size[0];
    const t = top / skin.size[1];
    const s2 = right / skin.size[0];
    const t2 = bottom / skin.size[1];
    const points = corners.map((c) => transformPoint(transform, ...c));
    const uvs = [[s2, t], [s, t], [s, t2], [s2, t2]];
    if (flipped) {
      points.reverse();
      uvs.reverse();
    }
    const pos = points.flat();
    const normal = quadNormal(pos);
    if (!normal) continue;
    const face: Quad = { pos, uv: uvs.flat(), texture: skin.texture, normal, cull: -1, tint: -1, color: skin.color, shade: true, ao: true, group };
    out.push(face);
    if (shape.twoSided) {
      out.push({ ...face, pos: points.reverse().flat(), uv: uvs.reverse().flat(), normal: normal.map((n) => -n || 0) as Vec3 });
    }
  }
}

function determinant(m: Mat): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}
