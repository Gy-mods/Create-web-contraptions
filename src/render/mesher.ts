// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { joinedTexture } from '../blocks/connected';
import { hides, type Face, type Look } from '../blocks/looks';
import { blockTint } from '../blocks/tints';
import { NORMALS, nearestDirection, opposite, type Direction } from '../model/directions';
import { around, rotation, transformPoint, transformVector } from '../model/mat';
import type { Spin } from '../model/types';
import type { Cell } from '../world/world';
import type { Atlas } from './atlas';
import { restAngle } from './rotors';

/** Brightness that a solid block leaves in the corners around it. */
const CORNER = 0.2;

/** Everything the mesher needs to know about the blocks around the one it draws. */
export interface MeshSource {
  cell(x: number, y: number, z: number): Cell | undefined;
  look(cell: Cell, x: number, y: number, z: number): Look;
}

/** Where the faces of a block go. */
export interface Target {
  opaque: FaceBuffer;
  translucent: FaceBuffer;
  /** For parts that turn. Without it they are drawn standing still. */
  moving?: {
    opaque: FaceBuffer;
    translucent: FaceBuffer;
    /** The number under which the graphics card finds the angle of a part. */
    slot(cell: Cell, x: number, y: number, z: number, spin: Spin): number;
  };
}

/** A texture coordinate as a 16 bit number. */
const share = (uv: number): number => Math.round(Math.min(1, Math.max(0, uv)) * 65535);

/** Growing vertex buffers for one geometry. */
export class FaceBuffer {
  private position = new Float32Array(1024 * 12);
  private normal = new Int8Array(1024 * 16);
  private uv = new Float32Array(1024 * 8);
  /** The part of the texture a face shows: lowest and highest u and v. */
  private bounds = new Uint16Array(1024 * 16);
  private color = new Uint8Array(1024 * 16);
  private sprite = new Float32Array(1024 * 4);
  private index = new Uint32Array(1024 * 6);
  /** For parts that turn: their middle, and which angle and axis they turn with. */
  private spin: Float32Array;
  /** Middle of each face, to sort see-through ones by distance. */
  centers: number[] = [];
  count = 0;

  constructor(private readonly moving = false) {
    this.spin = new Float32Array(moving ? 1024 * 16 : 0);
  }

  /**
   * @param light brightness of the four corners.
   * @param solid true for faces whose alpha channel does not matter.
   */
  add(face: Face, x: number, y: number, z: number, sprite: number, light: readonly number[], tint: readonly number[], solid: boolean, spin?: Spin, slot = 0): void {
    const n = this.count++;
    if (n * 12 >= this.position.length) this.grow();
    const { pos, uv, normal, normals } = face;
    // Parts that turn get their brightness while drawing, by the way they point at that moment.
    const flags = this.moving ? (solid ? 85 : 0) + (face.shade ? 170 : 0) : solid ? 255 : 0;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let [lowU, lowV, highU, highV] = [1, 1, 0, 0];
    for (let i = 0; i < 8; i += 2) {
      if (uv[i] < lowU) lowU = uv[i];
      if (uv[i] > highU) highU = uv[i];
      if (uv[i + 1] < lowV) lowV = uv[i + 1];
      if (uv[i + 1] > highV) highV = uv[i + 1];
    }
    for (let i = 0; i < 4; i++) {
      const v = n * 4 + i;
      const px = pos[i * 3] + x;
      const py = pos[i * 3 + 1] + y;
      const pz = pos[i * 3 + 2] + z;
      this.position[v * 3] = px;
      this.position[v * 3 + 1] = py;
      this.position[v * 3 + 2] = pz;
      cx += px / 4;
      cy += py / 4;
      cz += pz / 4;
      for (let a = 0; a < 3; a++) this.normal[v * 4 + a] = (this.moving && normals ? normals[i * 3 + a] : normal[a]) * 127;
      if (spin) {
        this.spin[v * 4] = x + spin.pivot[0];
        this.spin[v * 4 + 1] = y + spin.pivot[1];
        this.spin[v * 4 + 2] = z + spin.pivot[2];
        this.spin[v * 4 + 3] = slot * 4 + AXES.indexOf(spin.axis);
      }
      this.uv[v * 2] = uv[i * 2];
      this.uv[v * 2 + 1] = uv[i * 2 + 1];
      this.bounds[v * 4] = share(lowU);
      this.bounds[v * 4 + 1] = share(lowV);
      this.bounds[v * 4 + 2] = share(highU);
      this.bounds[v * 4 + 3] = share(highV);
      for (let c = 0; c < 3; c++) this.color[v * 4 + c] = Math.min(255, Math.round(light[i] * tint[c] * 255));
      this.color[v * 4 + 3] = flags;
      this.sprite[v] = sprite;
    }
    // Split along the diagonal that keeps corner shadows even.
    const order = light[0] + light[2] >= light[1] + light[3] ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0];
    for (let i = 0; i < 6; i++) this.index[n * 6 + i] = n * 4 + order[i];
    this.centers.push(cx, cy, cz);
  }

  private grow(): void {
    const twice = <T extends Float32Array | Uint8Array | Int8Array | Uint16Array | Uint32Array>(a: T): T => {
      const b = new (a.constructor as new (n: number) => T)(a.length * 2);
      b.set(a);
      return b;
    };
    this.position = twice(this.position);
    this.normal = twice(this.normal);
    this.uv = twice(this.uv);
    this.bounds = twice(this.bounds);
    this.color = twice(this.color);
    this.sprite = twice(this.sprite);
    this.index = twice(this.index);
    this.spin = twice(this.spin);
  }

  /** Copies the collected faces into a geometry. */
  toGeometry(): THREE.BufferGeometry {
    const vertices = this.count * 4;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.position.slice(0, vertices * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.normal.slice(0, vertices * 4), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, vertices * 2), 2));
    g.setAttribute('bounds', new THREE.BufferAttribute(this.bounds.slice(0, vertices * 4), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.color.slice(0, vertices * 4), 4, true));
    g.setAttribute('sprite', new THREE.BufferAttribute(this.sprite.slice(0, vertices), 1));
    if (this.moving) g.setAttribute('spin', new THREE.BufferAttribute(this.spin.slice(0, vertices * 4), 4));
    g.setIndex(new THREE.BufferAttribute(this.index.slice(0, this.count * 6), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Brightness of a face by the way it points: tops are bright, bottoms dark. */
export function directionalLight(x: number, y: number, z: number): number {
  return x * x * 0.6 + z * z * 0.8 + y * y * (y > 0 ? 1 : 0.5);
}

const WHITE = [1, 1, 1] as const;
const BRIGHT = [1, 1, 1, 1] as const;
/** The order in which the shader knows them. */
const AXES: readonly Spin['axis'][] = ['x', 'y', 'z', 'slide'];

/** Adds all visible faces of one block. */
export function addBlock(cell: Cell, x: number, y: number, z: number, source: MeshSource, atlas: Atlas, { opaque, translucent, moving }: Target): void {
  const look = source.look(cell, x, y, z);
  const slots = moving ? look.spins.map((spin) => moving.slot(cell, x, y, z, spin)) : [];
  for (const face of look.faces) {
    const spin = look.spins[face.move];
    if (!spin && isHidden(face, cell, x, y, z, source)) continue;
    const tint = blockTint(cell.block.id, face.tint, cell.state);
    const color = face.color ? (tint ? [tint[0] * face.color[0], tint[1] * face.color[1], tint[2] * face.color[2]] : face.color) : (tint ?? WHITE);
    const texture = face.connection ? joinedTexture(face.connection, cell, x, y, z, source) : face.texture;
    const sprite = atlas.indexOf(texture);
    const clear = face.layer === 'translucent';
    if (spin && moving) {
      (clear ? moving.translucent : moving.opaque).add(face, x, y, z, sprite, BRIGHT, color, face.layer === 'solid', spin, slots[face.move]);
      continue;
    }
    const placed = spin ? atRest(face, spin, x, y, z) : face;
    (clear ? translucent : opaque).add(placed, x, y, z, sprite, lightOf(placed, x, y, z, source), color, face.layer === 'solid');
  }
}

/** A face of a part that turns, in the position it has while nothing turns it. */
function atRest(face: Face, spin: Spin, x: number, y: number, z: number): Face {
  const angle = restAngle(spin, x, y, z);
  if (!angle || spin.axis === 'slide') return face;
  const turn = around(rotation(spin.axis, angle), ...spin.pivot);
  const each = (list: readonly number[], move: typeof transformPoint): number[] => [0, 3, 6, 9].flatMap((i) => move(turn, list[i], list[i + 1], list[i + 2]));
  return { ...face, pos: each(face.pos, transformPoint), normal: transformVector(turn, ...face.normal), normals: face.normals && each(face.normals, transformVector) };
}

/** True for faces that lie against another block and cannot be seen. */
function isHidden(face: Face, cell: Cell, x: number, y: number, z: number, source: MeshSource): boolean {
  const side = face.cull >= 0 ? face.cull : face.side;
  if (side < 0) return false;
  const n = NORMALS[side];
  const other = source.cell(x + n[0], y + n[1], z + n[2]);
  if (!other) return false;
  const look = source.look(other, x + n[0], y + n[1], z + n[2]);
  // Only complete cubes hide what is behind them. You can look into or past everything else.
  if (look.solid) return true;
  if (other.block !== cell.block) return false;
  // There are no walls inside a tank.
  if (cell.state._group !== undefined && cell.state._group === other.state._group) return true;
  // Glass and windows of one kind melt into a single piece, leaves do not.
  return (face.layer !== 'solid' || look.clear) && !!face.area && face.side === side
    && hides(look.covered[opposite(side as Direction)], face.area) && !/leaves$/.test(cell.block.path);
}

function lightOf(face: Face, x: number, y: number, z: number, source: MeshSource): number[] {
  const { normals, normal } = face;
  if (!face.shade) return [1, 1, 1, 1];
  if (normals) return [0, 3, 6, 9].map((i) => directionalLight(normals[i], normals[i + 1], normals[i + 2]));
  const light = directionalLight(normal[0], normal[1], normal[2]);
  const flat = Math.abs(normal[0]) + Math.abs(normal[1]) + Math.abs(normal[2]) < 1.001;
  if (!face.ao || !flat) return [light, light, light, light];
  return cornerShadows(face, x, y, z, source).map((s) => s * light);
}

/** Darkens the corners of a face next to solid blocks, the way smooth lighting does in the game. */
function cornerShadows(face: Face, x: number, y: number, z: number, source: MeshSource): number[] {
  const d = nearestDirection(...face.normal);
  const n = NORMALS[d];
  const main = n[0] ? 0 : n[1] ? 1 : 2;
  const a = main === 0 ? 1 : 0;
  const b = main === 2 ? 1 : 2;
  // A face on the border is lit by the air in front of it, one further in by the air around it.
  const base = [x, y, z];
  if (face.side >= 0) base[main] += n[main];

  const shade = (da: number, db: number): number => {
    const p = [...base];
    p[a] += da;
    p[b] += db;
    const c = source.cell(p[0], p[1], p[2]);
    return c && source.look(c, p[0], p[1], p[2]).occludes ? CORNER : 1;
  };
  const sides = [shade(-1, 0), shade(1, 0), shade(0, -1), shade(0, 1)];
  if (sides[0] + sides[1] + sides[2] + sides[3] === 4) {
    const corners = [shade(-1, -1), shade(1, -1), shade(-1, 1), shade(1, 1)];
    if (corners[0] + corners[1] + corners[2] + corners[3] === 4) return [1, 1, 1, 1];
  }
  const corner = (da: -1 | 1, db: -1 | 1): number => {
    const s = sides[da < 0 ? 0 : 1];
    const t = sides[db < 0 ? 2 : 3];
    // Two solid neighbours hide the block behind the corner completely.
    const c = s < 1 && t < 1 ? CORNER : shade(da, db);
    return (1 + s + t + c) / 4;
  };
  const [c00, c10, c01, c11] = [corner(-1, -1), corner(1, -1), corner(-1, 1), corner(1, 1)];
  return [0, 1, 2, 3].map((i) => {
    const u = Math.min(1, Math.max(0, face.pos[i * 3 + a]));
    const v = Math.min(1, Math.max(0, face.pos[i * 3 + b]));
    return c00 * (1 - u) * (1 - v) + c10 * u * (1 - v) + c01 * (1 - u) * v + c11 * u * v;
  });
}
