// SPDX-License-Identifier: GPL-3.0-or-later
import type { Texture } from '../assets/textures';
import type { Mat } from '../model/mat';

/** A quad ready to be drawn: positions, texture, and one brightness-times-colour per face. */
export interface RasterQuad {
  pos: readonly number[];
  uv: readonly number[];
  texture: Texture;
  color: readonly [number, number, number];
  blend: boolean;
}

/**
 * Draws quads into a small picture without a GPU.
 *
 * Inventory icons are tiny and there are thousands of them, so this is quicker and simpler than
 * keeping a second WebGL context around, and it gives the same pixels in every browser.
 *
 * @param camera maps model space to pixels: x to the right, y down, larger z closer to the viewer.
 * @param samples sub-pixels per side, for smooth edges.
 */
export function rasterize(quads: readonly RasterQuad[], camera: Mat, width: number, height: number, samples: number): Uint8ClampedArray<ArrayBuffer> {
  const w = width * samples;
  const h = height * samples;
  const color = new Float32Array(w * h * 4);
  const depth = new Float32Array(w * h).fill(-Infinity);

  const projected = quads.map((q) => project(q, camera, samples));
  for (const p of projected) if (!p.quad.blend) fill(p, w, h, color, depth);
  projected
    .filter((p) => p.quad.blend)
    .sort((a, b) => a.depth - b.depth)
    .forEach((p) => fill(p, w, h, color, depth));

  const out = new Uint8ClampedArray(width * height * 4);
  const share = 1 / (samples * samples);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy++) {
        let i = ((y * samples + sy) * w + x * samples) * 4;
        for (let sx = 0; sx < samples; sx++, i += 4) {
          r += color[i];
          g += color[i + 1];
          b += color[i + 2];
          a += color[i + 3];
        }
      }
      if (a <= 0) continue;
      const o = (y * width + x) * 4;
      // Colours are multiplied by alpha while blending. Pictures want them plain.
      out[o] = (r / a) * 255;
      out[o + 1] = (g / a) * 255;
      out[o + 2] = (b / a) * 255;
      out[o + 3] = a * share * 255;
    }
  }
  return out;
}

interface Projected {
  quad: RasterQuad;
  /** x, y, z of the four corners in sub-pixels. */
  points: Float64Array;
  depth: number;
}

function project(quad: RasterQuad, m: Mat, samples: number): Projected {
  const points = new Float64Array(12);
  let depth = 0;
  for (let i = 0; i < 12; i += 3) {
    const x = quad.pos[i];
    const y = quad.pos[i + 1];
    const z = quad.pos[i + 2];
    points[i] = (m[0] * x + m[1] * y + m[2] * z + m[3]) * samples;
    points[i + 1] = (m[4] * x + m[5] * y + m[6] * z + m[7]) * samples;
    points[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    depth += points[i + 2];
  }
  return { quad, points, depth };
}

function fill(p: Projected, w: number, h: number, color: Float32Array, depth: Float32Array): void {
  triangle(p, 0, 1, 2, w, h, color, depth);
  triangle(p, 0, 2, 3, w, h, color, depth);
}

function triangle(p: Projected, a: number, b: number, c: number, w: number, h: number, color: Float32Array, depth: Float32Array): void {
  const { points: s, quad } = p;
  const ax = s[a * 3];
  const ay = s[a * 3 + 1];
  const bx = s[b * 3];
  const by = s[b * 3 + 1];
  const cx = s[c * 3];
  const cy = s[c * 3 + 1];
  // Corners run counter-clockwise seen from the front. With y pointing down that gives a negative area.
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (area >= -1e-9) return;

  const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
  const x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
  const y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
  if (x0 > x1 || y0 > y1) return;

  const { texture, uv, blend } = quad;
  const { width: tw, height: th, pixels } = texture;
  const [red, green, blue] = quad.color;
  const k = 1 / area;
  const au = uv[a * 2] * tw;
  const av = uv[a * 2 + 1] * th;
  const bu = uv[b * 2] * tw;
  const bv = uv[b * 2 + 1] * th;
  const cu = uv[c * 2] * tw;
  const cv = uv[c * 2 + 1] * th;
  const az = s[a * 3 + 2];
  const bz = s[b * 3 + 2];
  const cz = s[c * 3 + 2];

  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const wa = ((bx - px) * (cy - py) - (cx - px) * (by - py)) * k;
      const wb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) * k;
      const wc = 1 - wa - wb;
      if (wa < 0 || wb < 0 || wc < 0) continue;

      const i = y * w + x;
      const z = wa * az + wb * bz + wc * cz;
      // A tiny margin lets later faces win ties, so overlays show up on the face below them.
      if (z < depth[i] - 1e-5) continue;

      const tx = Math.min(tw - 1, Math.max(0, Math.floor(wa * au + wb * bu + wc * cu)));
      const ty = Math.min(th - 1, Math.max(0, Math.floor(wa * av + wb * bv + wc * cv)));
      const t = (ty * tw + tx) * 4;
      const alpha = pixels[t + 3] / 255;
      if (alpha < (blend ? 0.01 : 0.1)) continue;

      const o = i * 4;
      const m = blend ? alpha : 1;
      const keep = 1 - m;
      color[o] = (pixels[t] / 255) * red * m + color[o] * keep;
      color[o + 1] = (pixels[t + 1] / 255) * green * m + color[o + 1] * keep;
      color[o + 2] = (pixels[t + 2] / 255) * blue * m + color[o + 2] * keep;
      color[o + 3] = m + color[o + 3] * keep;
      if (!blend) depth[i] = z;
    }
  }
}
