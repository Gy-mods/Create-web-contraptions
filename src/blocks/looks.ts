// SPDX-License-Identifier: GPL-3.0-or-later
import { INVISIBLE_TEXTURE, regionTransparency, type Textures, type Transparency } from '../assets/textures';
import { RPM, SIGNAL } from '../kinetics/kinds';
import { MISSING_TEXTURE, borderSide, type Baker } from '../model/bake';
import { countAlternatives, selectModels, type ModelRef, type State } from '../model/blockstates';
import type { Direction } from '../model/directions';
import { blockRotation, centered, scaling } from '../model/mat';
import { resolveTexture, type Model, type ModelLoader } from '../model/models';
import type { ElementJson, Quad, Spin } from '../model/types';
import { Sheets, canConnect, reachOf, type Connection } from './connected';
import type { Block } from './library';
import { partsFor, wholeSpin } from './parts';

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

/** A quad with everything the renderer wants to know about it. */
export interface Face extends Quad {
  layer: Transparency;
  /** The block side this face lies on exactly, or -1. */
  side: number;
  /** For faces on a side: the area they cover, as 16 rows of 16 bits. Null when not a simple rectangle. */
  area: Uint16Array | null;
  /** Set when the texture can join that of the next block. */
  connection?: Connection;
  /** Number of the movement in the look's `spins`, for faces that move while the block turns. */
  move: number;
}

/** How one block state looks, ready to be placed anywhere. */
export interface Look {
  faces: Face[];
  /** Boxes to point at with the mouse, in block units. */
  boxes: Box[];
  bounds: Box;
  /** Per side: the area where this block touches its neighbour. */
  covered: (Uint16Array | null)[];
  /** True for full, solid cubes. Nothing behind them can be seen. */
  solid: boolean;
  /** True for full cubes that you can look into, such as glass and windows. */
  clear: boolean;
  /** True for blocks that darken the corners around them. */
  occludes: boolean;
  /** The planes in which this block can join its neighbours, with the borders it reaches there. */
  joining: Map<string, number>;
  /** The different ways in which parts of the block move. */
  spins: Spin[];
}

const FULL_ROW = 0xffff;
/** With more boxes than this, one box around everything is good enough. */
const MAX_BOXES = 48;

/** Blocks whose see-through pixels the game blends. All others get hard edges. */
const BLENDED = /^(ice|frosted_ice|slime_block|honey_block|nether_portal|tinted_glass|\w*stained_glass(_pane)?|water|bubble_column)$/;

export class Looks {
  /** The random variations of every state seen so far. */
  private readonly cache = new Map<string, (Look | undefined)[]>();
  /** Finds the same without writing out the state again. */
  private readonly known = new WeakMap<State, { block: Block; looks: (Look | undefined)[] }>();
  private readonly sheets: Sheets;

  constructor(private readonly models: ModelLoader, private readonly baker: Baker, private readonly textures: Textures) {
    this.sheets = new Sheets(textures);
  }

  /**
   * How a block looks in a state. `seed` picks between the random variations that some blocks, such
   * as grass, have.
   */
  get(block: Block, state: State, seed = 0): Look {
    let entry = this.known.get(state);
    if (entry?.block !== block) this.known.set(state, (entry = { block, looks: this.variations(block, state) }));
    const { looks } = entry;
    const pick = looks.length > 1 ? seed % looks.length : 0;
    return (looks[pick] ??= this.finish(block, state, this.quads(block, state, pick)));
  }

  private variations(block: Block, state: State): (Look | undefined)[] {
    const key = stateKey(block.id, visibleState(state));
    let looks = this.cache.get(key);
    if (!looks) {
      looks = new Array(block.blockstates ? countAlternatives(block.blockstates, state) : 1).fill(undefined);
      this.cache.set(key, looks);
    }
    return looks;
  }

  private quads(block: Block, state: State, seed: number): Quad[] {
    const { template } = block;
    const out: Quad[] = template ? template.build(state) : [];
    if (template && !template.extra) return out;

    const refs = block.blockstates ? selectModels(block.blockstates, state, seed) : [];
    for (const ref of refs) this.baker.bake(this.models.get(ref.model), blockRotation(ref.x, ref.y), ref.uvLock, out);

    const whole = wholeSpin(block.namespace, block.path, state);
    if (whole) {
      for (let i = 0; i < out.length; i++) out[i] = { ...out[i], cull: -1, ao: false, spin: isShaft(out[i], whole) ? { ...whole, by: 'block', rest: 'even' } : whole };
    }

    const parts = partsFor(block.namespace, block.path, state);
    if (parts) {
      for (const { model, transform, color, flat, spin } of parts) {
        // Addons with their own kind of a machine often have their own parts for it.
        const own = `${block.namespace}:block/${block.path}/${model.slice(model.lastIndexOf('/') + 1)}`;
        const used = [own, model].find((m) => this.models.exists(m));
        if (!used) continue;
        const start = out.length;
        this.baker.bake(this.models.get(used), transform, false, out);
        for (let i = start; i < out.length; i++) {
          // Moving parts are drawn on their own in the game: nothing hides or darkens them.
          out[i] = { ...out[i], cull: -1, ao: false, color: color ?? out[i].color, shade: out[i].shade && !flat, spin };
          if (spin?.axis === 'slide') out[i] = this.onRoll(out[i]);
        }
      }
    } else if (block.namespace !== 'minecraft' && block.namespace !== 'create' && refs.length === 1 && block.blockstates?.exclusive) {
      this.addPartsFromItem(block, refs[0], out);
    }

    if (!out.length) {
      const deep = state._deep === 'true';
      // No blockstate file at all: the addon this block came from is not loaded.
      if (!block.blockstates) this.baker.bakeCube(MISSING_TEXTURE, out);
      else this.addFallback(block, refs, deep, out);
    }
    return out;
  }

  /** Belts have a second texture with their pattern twice in a row, to slide along. */
  private onRoll(quad: Quad): Quad {
    const texture = `${quad.texture.replace(/_offset$/, '')}_scroll`;
    if (!this.textures.has(texture)) return { ...quad, spin: undefined };
    return { ...quad, texture, uv: quad.uv.map((v, i) => (i % 2 ? v / 2 : v)) };
  }

  private itemModel(block: Block): Model | null {
    const id = `${block.namespace}:item/${block.path}`;
    return this.models.exists(id) ? this.models.get(id) : null;
  }

  /**
   * Addons draw moving parts from code too, and we cannot run that. But the item in the inventory
   * nearly always shows the complete machine, so whatever the item has on top of the block model
   * must be the missing parts.
   */
  private addPartsFromItem(block: Block, ref: { model: string; x: number; y: number }, out: Quad[]): void {
    const item = this.itemModel(block);
    const model = this.models.get(ref.model);
    if (item?.shape.type !== 'elements' || model.shape.type !== 'elements') return;
    const known = new Set(model.shape.elements.map(elementKey));
    const extra = item.shape.elements.filter((e) => !known.delete(elementKey(e)));
    if (!extra.length || known.size) return;
    const start = out.length;
    this.baker.bake({ ...item, shape: { type: 'elements', elements: extra } }, blockRotation(ref.x, ref.y), false, out);
    for (let i = start; i < out.length; i++) out[i] = { ...out[i], cull: -1, ao: false };
  }

  /** For blocks without any model: liquids, and blocks drawn completely from code. */
  private addFallback(block: Block, refs: readonly ModelRef[], deep: boolean, out: Quad[]): void {
    const particle = refs.map((r) => resolveTexture(this.models.get(r.model), '#particle')).find((t) => t && this.textures.has(t));
    const item = this.itemModel(block);
    if (item && item.shape.type !== 'missing' && item.shape.type !== 'empty') {
      // Flat items stand in the middle of the block at half size, like a sign saying what is here.
      const flat = item.shape.type === 'generated';
      this.baker.bake(item, flat || !refs[0] ? centered(scaling(flat ? 0.5 : 1)) : blockRotation(refs[0].x, refs[0].y), false, out);
    } else if (particle && /still|fluid|liquid|flow/.test(`${particle} ${block.path}`)) {
      liquid(particle, deep, out, /^minecraft:(water|bubble_column)$/.test(block.id) ? 0 : -1);
    } else {
      // Helper blocks of the game's code. A dashed cube shows that something is there.
      this.baker.bakeCube(INVISIBLE_TEXTURE, out);
    }
  }

  private finish(block: Block, state: State, quads: Quad[]): Look {
    const opaque: (Uint16Array | null)[] = [null, null, null, null, null, null];
    const covered: (Uint16Array | null)[] = [null, null, null, null, null, null];
    const boxes = new Map<number, Box>();
    const bounds: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };

    const spins: Spin[] = [];
    const numbers = new Map<string, number>();
    const moveOf = (spin: Spin | undefined): number => {
      if (!spin) return -1;
      const key = JSON.stringify(spin);
      let move = numbers.get(key);
      if (move === undefined) numbers.set(key, (move = spins.push(spin) - 1));
      return move;
    };

    const faces = quads.map((quad): Face => {
      const layer = quad.layer === 'translucent' ? 'translucent' : this.layerOf(block, quad);
      const side = borderSide(quad.pos, quad.normal);
      const area = side < 0 ? null : areaOf(quad.pos, side as Direction);
      if (area) {
        merge(covered, side, area);
        if (layer === 'solid') merge(opaque, side, area);
      }
      let box = boxes.get(quad.group);
      if (!box) boxes.set(quad.group, (box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
      for (let i = 0; i < 12; i++) {
        const v = quad.pos[i];
        const a = i % 3;
        if (v < box.min[a]) box.min[a] = v;
        if (v > box.max[a]) box.max[a] = v;
        if (v < bounds.min[a]) bounds.min[a] = v;
        if (v > bounds.max[a]) bounds.max[a] = v;
      }
      return { ...quad, layer, side, area, move: moveOf(quad.spin) };
    });

    const joining: Look['joining'] = new Map();
    if (canConnect(block, state, faces)) {
      for (const face of faces) {
        face.connection = this.sheets.connect(face, block, state);
        if (face.connection) joining.set(face.connection.plane, (joining.get(face.connection.plane) ?? 0) | reachOf(face.pos));
      }
    }

    const solid = opaque.every(isFull);
    const clear = !solid && covered.some((area, side) => isFull(area) && !isFull(opaque[side]));
    const occludes = solid || (/leaves$/.test(block.path) && covered.every(isFull));
    return { faces, boxes: boxes.size > MAX_BOXES ? [bounds] : [...boxes.values()], bounds, covered, solid, clear, occludes, joining, spins };
  }

  private layerOf(block: Block, quad: Quad): Transparency {
    const { uv } = quad;
    const found = regionTransparency(
      this.textures.get(quad.texture),
      Math.min(uv[0], uv[2], uv[4], uv[6]), Math.min(uv[1], uv[3], uv[5], uv[7]),
      Math.max(uv[0], uv[2], uv[4], uv[6]), Math.max(uv[1], uv[3], uv[5], uv[7]),
    );
    if (found !== 'translucent') return found;
    // Some vanilla textures have half see-through pixels that the game never blends.
    return block.namespace === 'minecraft' && !BLENDED.test(block.path) ? 'cutout' : 'translucent';
  }
}

/** The entries of a state that change how the block looks. Others say what it belongs to, or how fast it turns. */
export function visibleState(state: State): State {
  const { _group, [RPM]: _rpm, [SIGNAL]: _signal, ...visible } = state;
  return visible;
}

/** The thin square bar in the middle of a cogwheel. It lines up with the shafts next to it, not with the teeth. */
function isShaft({ pos }: Quad, { axis }: Spin): boolean {
  const along = 'xyz'.indexOf(axis);
  return pos.every((v, i) => i % 3 === along || (v > 0.37 && v < 0.63));
}

export function stateKey(id: string, state: State): string {
  const names = Object.keys(state).sort();
  return names.length ? `${id}[${names.map((n) => `${n}=${state[n]}`).join(',')}]` : id;
}

/** Elements are the same when they have the same box. Textures may differ between item and block. */
function elementKey(e: ElementJson): string {
  const turn = e.rotation?.angle ? [e.rotation.axis, e.rotation.angle, e.rotation.origin] : 0;
  return JSON.stringify([e.from, e.to, turn]);
}

/** A block of liquid, a little lower than a full block unless there is more of it above. */
function liquid(texture: string, deep: boolean, out: Quad[], tint: number): void {
  const top = deep ? 1 : 14 / 16;
  const side = [0, 1 - top, 0, 1, 1, 1, 1, 1 - top];
  const full = [0, 0, 0, 1, 1, 1, 1, 0];
  const add = (pos: number[], uv: number[], normal: [number, number, number], cull: number): void => {
    out.push({ pos, uv, texture, normal, cull, tint, shade: true, ao: false, group: 0 });
  };
  add([0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1], full, [0, -1, 0], 0);
  add([0, top, 0, 0, top, 1, 1, top, 1, 1, top, 0], full, [0, 1, 0], -1);
  add([1, top, 0, 1, 0, 0, 0, 0, 0, 0, top, 0], side, [0, 0, -1], 2);
  add([0, top, 1, 0, 0, 1, 1, 0, 1, 1, top, 1], side, [0, 0, 1], 3);
  add([0, top, 0, 0, 0, 0, 0, 0, 1, 0, top, 1], side, [-1, 0, 0], 4);
  add([1, top, 1, 1, 0, 1, 1, 0, 0, 1, top, 0], side, [1, 0, 0], 5);
}

/** The area a quad covers on a side, in a 16 by 16 grid. Null unless it is an upright rectangle. */
function areaOf(pos: readonly number[], side: Direction): Uint16Array | null {
  const [a, b] = side < 2 ? [0, 2] : side < 4 ? [0, 1] : [2, 1];
  const us = [pos[a], pos[3 + a], pos[6 + a], pos[9 + a]];
  const vs = [pos[b], pos[3 + b], pos[6 + b], pos[9 + b]];
  const u0 = Math.min(...us);
  const u1 = Math.max(...us);
  const v0 = Math.min(...vs);
  const v1 = Math.max(...vs);
  for (let i = 0; i < 4; i++) {
    const onU = Math.abs(us[i] - u0) < 1e-4 || Math.abs(us[i] - u1) < 1e-4;
    const onV = Math.abs(vs[i] - v0) < 1e-4 || Math.abs(vs[i] - v1) < 1e-4;
    if (!onU || !onV) return null;
  }
  const from = Math.max(0, Math.ceil(u0 * 16 - 1e-3));
  const to = Math.min(16, Math.floor(u1 * 16 + 1e-3));
  const first = Math.max(0, Math.ceil(v0 * 16 - 1e-3));
  const last = Math.min(16, Math.floor(v1 * 16 + 1e-3));
  const rows = new Uint16Array(16);
  if (to > from) for (let v = first; v < last; v++) rows[v] = ((1 << to) - (1 << from)) & FULL_ROW;
  return rows;
}

function merge(target: (Uint16Array | null)[], side: number, area: Uint16Array): void {
  const rows = (target[side] ??= new Uint16Array(16));
  for (let i = 0; i < 16; i++) rows[i] |= area[i];
}

export function isFull(area: Uint16Array | null): boolean {
  return !!area && area.every((row) => row === FULL_ROW);
}

/** True when `cover` hides all of `area`. */
export function hides(cover: Uint16Array | null, area: Uint16Array): boolean {
  if (!cover) return false;
  for (let i = 0; i < 16; i++) if (area[i] & ~cover[i]) return false;
  return true;
}
