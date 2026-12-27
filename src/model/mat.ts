// SPDX-License-Identifier: GPL-3.0-or-later
import { NORMALS, nearestDirection, type Direction, type Vec3 } from './directions';

/** Affine transform: rows of a 3x3 matrix, each followed by its translation. */
export type Mat = readonly [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

export const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** `multiply(a, b)` applies `b` first, then `a`. */
export function multiply(a: Mat, b: Mat): Mat {
  const o = new Array<number>(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0);
    }
  }
  return o as unknown as Mat;
}

/** Applies the transforms from right to left, like a matrix product. */
export function chain(...mats: Mat[]): Mat {
  return mats.reduce(multiply);
}

export function translation(x: number, y: number, z: number): Mat {
  return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
}

export function scaling(x: number, y = x, z = x): Mat {
  return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
}

function sinCos(degrees: number): [number, number] {
  // Exact values for right angles keep block faces exactly on block borders.
  const quarter = degrees / 90;
  if (Number.isInteger(quarter)) {
    const q = ((quarter % 4) + 4) % 4;
    return [[0, 1, 0, -1][q], [1, 0, -1, 0][q]];
  }
  const r = (degrees * Math.PI) / 180;
  return [Math.sin(r), Math.cos(r)];
}

export function rotationX(degrees: number): Mat {
  const [s, c] = sinCos(degrees);
  return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0];
}

export function rotationY(degrees: number): Mat {
  const [s, c] = sinCos(degrees);
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0];
}

export function rotationZ(degrees: number): Mat {
  const [s, c] = sinCos(degrees);
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0];
}

export function rotation(axis: 'x' | 'y' | 'z', degrees: number): Mat {
  return axis === 'x' ? rotationX(degrees) : axis === 'y' ? rotationY(degrees) : rotationZ(degrees);
}

/** Applies `m` around a pivot point instead of the origin. */
export function around(m: Mat, x: number, y: number, z: number): Mat {
  return chain(translation(x, y, z), m, translation(-x, -y, -z));
}

/** Applies `m` around the centre of a block. */
export function centered(m: Mat): Mat {
  return around(m, 0.5, 0.5, 0.5);
}

/** The rotation a blockstate file asks for with `x` and `y`. */
export function blockRotation(x: number, y: number): Mat {
  return x || y ? centered(multiply(rotationY(-y), rotationX(-x))) : IDENTITY;
}

export function transformPoint(m: Mat, x: number, y: number, z: number): Vec3 {
  return [
    m[0] * x + m[1] * y + m[2] * z + m[3],
    m[4] * x + m[5] * y + m[6] * z + m[7],
    m[8] * x + m[9] * y + m[10] * z + m[11],
  ];
}

export function transformVector(m: Mat, x: number, y: number, z: number): Vec3 {
  return [
    m[0] * x + m[1] * y + m[2] * z,
    m[4] * x + m[5] * y + m[6] * z,
    m[8] * x + m[9] * y + m[10] * z,
  ];
}

/** Where a direction points after the transform. */
export function transformDirection(m: Mat, d: Direction): Direction {
  if (m === IDENTITY) return d;
  const n = NORMALS[d];
  return nearestDirection(...transformVector(m, n[0], n[1], n[2]));
}

export function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
}

export function cross(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The shortest rotation (around the origin) that turns one direction into another. */
export function rotateTo(from: Direction, to: Direction): Mat {
  if (from === to) return IDENTITY;
  const a = NORMALS[from];
  if ((from ^ 1) === to) {
    // Half a turn has no unique axis. Turn around an axis at right angles, vertical where possible.
    return a[1] === 0 ? rotationY(180) : rotationX(180);
  }
  const axis = cross(a, NORMALS[to]);
  const [x, y, z] = axis;
  // A quarter turn around a unit axis.
  return [x * x, x * y - z, x * z + y, 0, x * y + z, y * y, y * z - x, 0, x * z - y, y * z + x, z * z, 0];
}
