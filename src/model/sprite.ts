// SPDX-License-Identifier: GPL-3.0-or-later
import type { Texture } from '../assets/textures';
import type { Vec3 } from './directions';
import { normalize, transformPoint, transformVector, type Mat } from './mat';
import type { Quad } from './types';

/** Flat items are one pixel thick, in the middle of the block. */
const BACK = 7.5 / 16;
const FRONT = 8.5 / 16;

/** Extrudes a texture into a one pixel thick item, the way the game shows flat items. */
export function bakeSprite(texture: Texture, tint: number, transform: Mat, out: Quad[]): void {
  const { width: w, height: h, pixels } = texture;
  const group = out.length ? out[out.length - 1].group : 0;
  const solid = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && pixels[(y * w + x) * 4 + 3] > 25;

  const push = (corners: Vec3[], uv: number[], normal: Vec3): void => {
    out.push({
      pos: corners.flatMap((c) => transformPoint(transform, ...c)),
      uv,
      texture: texture.id,
      normal: normalize(transformVector(transform, ...normal)),
      cull: -1,
      tint,
      shade: true,
      ao: false,
      group,
    });
  };

  push([[0, 1, FRONT], [0, 0, FRONT], [1, 0, FRONT], [1, 1, FRONT]], [0, 0, 0, 1, 1, 1, 1, 0], [0, 0, 1]);
  push([[1, 1, BACK], [1, 0, BACK], [0, 0, BACK], [0, 1, BACK]], [1, 0, 1, 1, 0, 1, 0, 0], [0, 0, -1]);

  /** Calls `emit` for each run of edge pixels along a line. */
  const runs = (length: number, edge: (i: number) => boolean, emit: (start: number, end: number) => void): void => {
    let start = -1;
    for (let i = 0; i <= length; i++) {
      const on = i < length && edge(i);
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        emit(start, i);
        start = -1;
      }
    }
  };

  for (let y = 0; y < h; y++) {
    const top = 1 - y / h;
    const bottom = 1 - (y + 1) / h;
    // Sample the middle of the pixel row, so the rim gets that row's colours.
    const v = (y + 0.5) / h;
    runs(w, (x) => solid(x, y) && !solid(x, y - 1), (a, b) => {
      push([[a / w, top, BACK], [a / w, top, FRONT], [b / w, top, FRONT], [b / w, top, BACK]], [a / w, v, a / w, v, b / w, v, b / w, v], [0, 1, 0]);
    });
    runs(w, (x) => solid(x, y) && !solid(x, y + 1), (a, b) => {
      push([[a / w, bottom, FRONT], [a / w, bottom, BACK], [b / w, bottom, BACK], [b / w, bottom, FRONT]], [a / w, v, a / w, v, b / w, v, b / w, v], [0, -1, 0]);
    });
  }
  for (let x = 0; x < w; x++) {
    const u = (x + 0.5) / w;
    runs(h, (y) => solid(x, y) && !solid(x - 1, y), (a, b) => {
      const l = x / w;
      push([[l, 1 - a / h, BACK], [l, 1 - b / h, BACK], [l, 1 - b / h, FRONT], [l, 1 - a / h, FRONT]], [u, a / h, u, b / h, u, b / h, u, a / h], [-1, 0, 0]);
    });
    runs(h, (y) => solid(x, y) && !solid(x + 1, y), (a, b) => {
      const r = (x + 1) / w;
      push([[r, 1 - a / h, FRONT], [r, 1 - b / h, FRONT], [r, 1 - b / h, BACK], [r, 1 - a / h, BACK]], [u, a / h, u, b / h, u, b / h, u, a / h], [1, 0, 0]);
    });
  }
}
