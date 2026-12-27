// SPDX-License-Identifier: GPL-3.0-or-later
import type { Texture, Textures } from '../assets/textures';
import type { State } from '../model/blockstates';
import { DIRECTIONS, NORMALS, axisOf, nearestDirection, opposite, type Direction, type Vec3 } from '../model/directions';
import type { Quad } from '../model/types';
import { seedOf, type Cell } from '../world/world';
import type { Block } from './library';
import type { Face, Look } from './looks';

/*
 * Connected textures: casings, windows and tanks next to each other look like one large piece.
 *
 * Create and its addons keep the pictures for this next to the normal texture: `brass_casing.png`
 * has a sheet called `brass_casing_connected.png`. Which picture of the sheet belongs to which
 * neighbours follows from its size, and for the smallest sheets from the pictures themselves. The
 * order in the larger ones comes from Create's code, see LICENSES/Create.txt.
 */

/** The sides on which a face joins its neighbours, seen the way the texture is drawn. */
interface Joined {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  corner(vertical: 'up' | 'down', horizontal: 'left' | 'right'): boolean;
}

/** Tells which picture of a sheet to use. They are numbered row by row. */
type Layout = (joined: Joined) => number;

export interface Sheet {
  /** Pictures per row. */
  size: number;
  layout: Layout;
  /** The texture id of a picture. */
  picture(n: number): string;
}

/** How a face takes part in connected textures. */
export interface Connection {
  /** Nearly always one. With more, every block picks one of them at random. */
  sheets: Sheet[];
  /** Where the face looks, and where the right and the top of its texture point. */
  direction: Direction;
  right: Direction;
  up: Direction;
  /** The same for all faces that can join this one: their texture and the plane they lie in. */
  plane: string;
}

/** Machines that use casing textures but never join them. */
const NEVER = /gearbox|depot|ejector|interface|mechanical_arm|crafter|andesite_tunnel|press$|deposit|vendor|salepoint|mill$|drill|switch|sprinkler|typewriter|sensor|table$|crate$|fragile|motor/;
/** Blocks that join although they are not simple cubes. */
const SHAPED = /encased|casing|chassis|tank$|vessel$|accumulator$|brass_tunnel|scaffold|girder|catwalk|trapdoor|pane$|window|glass|grat(e|ing)|boiler|barrel|chamber|cannon_layer|beam|panel$/;

/** True for blocks whose textures may join those of their neighbours. */
export function canConnect(block: Block, state: State, faces: readonly Face[]): boolean {
  const { path, namespace } = block;
  if (namespace === 'minecraft' || NEVER.test(path)) return false;
  // Scaffolding only forms one piece where it hangs in the air.
  if (/scaffold/.test(path)) return state.bottom === 'true';
  return SHAPED.test(path) || (faces.length <= 12 && faces.every((f) => f.area?.every((row) => row === 0xffff)));
}

/** Finds and remembers the sheets that belong to textures. */
export class Sheets {
  private readonly cache = new Map<string, Sheet | null>();

  constructor(private readonly textures: Textures) {}

  /** How a face joins its neighbours, or undefined when its texture has no sheet. */
  connect(quad: Quad, block: Block, state: State): Connection | undefined {
    const [x, y, z] = quad.normal;
    const direction = nearestDirection(x, y, z);
    const upright = axisOf(direction) !== 'y';
    if (upright && /catwalk/.test(block.path)) return undefined;
    const sheets = this.sheetsFor(quad.texture, upright, block, state);
    const axes = sheets.length ? textureAxes(quad) : null;
    if (!axes) return undefined;
    const offset = x * quad.pos[0] + y * quad.pos[1] + z * quad.pos[2];
    const plane = `${quad.texture} ${[x, y, z, offset].map((v) => Math.round(v * 64)).join(' ')}`;
    return { sheets, direction, plane, ...axes };
  }

  private sheetsFor(texture: string, upright: boolean, block: Block, state: State): Sheet[] {
    const list = (...names: string[]): Sheet[] => names.map((n) => this.find(texture, n)).filter((s) => s !== null);
    // Vaults have one sheet for up to two blocks wide, and another one for three.
    if (state.large !== undefined && texture.endsWith('_small')) {
      const name = texture.replace(/small$/, state.large === 'true' ? 'large' : 'medium');
      return this.textures.has(name) ? [this.sheet(texture, name, 4, rectangle)] : [];
    }
    // `horizontal_framed_glass` looks like `framed_glass` on its own, but its sides join differently.
    const cut = texture.lastIndexOf('/') + 1;
    const name = block.path.replace(/_pane$/, '');
    if (name.endsWith(`_${texture.slice(cut)}`)) {
      const own = list(`${texture.slice(0, cut)}${name}_connected`);
      if (own.length && upright) return own;
      if (own.length && name.startsWith('vertical_')) return [];
    }
    const usual = list(`${texture}_connected`);
    return usual.length || !upright ? usual : list(...[1, 2, 3, 4].map((n) => `${texture}_${n}_connected`));
  }

  private find(texture: string, name: string): Sheet | null {
    const key = `${texture} ${name}`;
    let sheet = this.cache.get(key);
    if (sheet === undefined) {
      const found = this.textures.has(name) ? layoutOf(this.textures.get(texture), this.textures.get(name)) : null;
      this.cache.set(key, (sheet = found && this.sheet(texture, name, ...found)));
    }
    return sheet;
  }

  private sheet(texture: string, name: string, size: number, layout: Layout): Sheet {
    const isSolid = (id: string): boolean => this.textures.get(id).transparency === 'solid';
    const picture = (n: number): string => {
      const id = this.textures.picture(name, size, n);
      // Sheets have gaps where the game never needs a picture. A solid block must not get one of those.
      return isSolid(texture) && !isSolid(id) ? texture : id;
    };
    return { size, layout, picture };
  }
}

/** The sides on which a face reaches the border of its block, as bits numbered like directions. */
export function reachOf(pos: readonly number[]): number {
  let bits = 0;
  for (const d of DIRECTIONS) {
    const axis = d < 2 ? 1 : d < 4 ? 2 : 0;
    const border = d % 2;
    for (let i = axis; i < 12; i += 3) if (Math.abs(pos[i] - border) < 1e-3) bits |= 1 << d;
  }
  return bits;
}

/** For rectangles without inner corners, such as tanks. */
const rectangle: Layout = ({ up, down, left, right }) =>
  (left ? (right ? 2 : 3) : right ? 1 : 0) + 4 * (up ? (down ? 1 : 2) : down ? 0 : 3);
/** For any shape. The only one that also looks at the corners. */
const every: Layout = ({ up, down, left, right, corner }) => {
  const topLeft = up && left && corner('up', 'left');
  const topRight = up && right && corner('up', 'right');
  const bottomLeft = down && left && corner('down', 'left');
  const bottomRight = down && right && corner('down', 'right');
  let x = Number(up) + 2 * Number(down);
  let y = Number(left) + 2 * Number(right);
  const borders = 4 - Number(up) - Number(down) - Number(left) - Number(right);
  if (borders === 0) {
    x += Number(topRight) + 2 * Number(topLeft);
    y += 2 * Number(bottomRight) + Number(bottomLeft);
  } else if (borders === 1) {
    const [first, second, row] = !right ? [bottomLeft, topLeft, 4]
      : !left ? [bottomRight, topRight, 5]
        : !down ? [topLeft, topRight, 6]
          : [bottomLeft, bottomRight, 7];
    if (first || second) {
      y = row;
      x = -1 + Number(first) + 2 * Number(second);
    }
  } else if (borders === 2 && (topLeft || topRight || bottomLeft || bottomRight)) x += 3;
  return x + 8 * y;
};

/** The normal texture has to be in the sheet too. Up to this much difference is fine, out of 255. */
const TOLERANCE = 24;

/** Works out how many pictures a sheet has in a row, and which one is for what. */
function layoutOf(single: Texture, sheet: Texture): [size: number, layout: Layout] | null {
  const n = single.width;
  const size = sheet.width / n;
  if (sheet.width !== sheet.height || n !== single.height || single.missing || ![2, 4, 8].includes(size)) return null;
  if (difference(single, sheet, 0, size === 4 ? 3 * n : 0) > TOLERANCE) return null;
  return [size, size === 8 ? every : size === 4 ? rectangle : smallLayout(sheet, n)];
}

const SIDES = ['up', 'down', 'left', 'right'] as const;
const ORDERS = [[1, 2, 3], [2, 1, 3], [1, 3, 2], [2, 3, 1], [3, 1, 2], [3, 2, 1]];

/**
 * The smallest sheets hold the borderless pictures for either the top and bottom or the left and
 * right, in any order. The right order is the one that opens the borders where neighbours join.
 */
function smallLayout(sheet: Texture, n: number): Layout {
  const opened = [0, 1, 2, 3].map((picture) => SIDES.map((side) => borderChange(sheet, n, picture, side)));
  let best: Layout = () => 0;
  let most = 0;
  for (const [a, b] of [[0, 1], [2, 3]]) {
    for (const [first, second, both] of ORDERS) {
      const wanted = (picture: number, side: number): boolean => (side === a && picture !== second) || (side === b && picture !== first);
      let score = 0;
      for (const picture of [first, second, both]) SIDES.forEach((_, side) => (score += wanted(picture, side) ? opened[picture][side] : -opened[picture][side]));
      if (score <= most) continue;
      most = score;
      best = (joined) => (joined[SIDES[a]] ? (joined[SIDES[b]] ? both : first) : joined[SIDES[b]] ? second : 0);
    }
  }
  return best;
}

/** Average difference between a texture and a picture in its sheet, 0 to 255. */
function difference(single: Texture, sheet: Texture, left: number, top: number): number {
  const n = single.width;
  let sum = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) sum += pixelDifference(single, x, y, sheet, left + x, top + y);
  return sum / (n * n);
}

/** How much a border of a picture in a small sheet differs from the one with all borders. */
function borderChange(sheet: Texture, n: number, picture: number, side: (typeof SIDES)[number]): number {
  const left = (picture % 2) * n;
  const top = Math.floor(picture / 2) * n;
  const depth = Math.max(1, n / 8);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < depth; j++) {
      const k = side === 'left' || side === 'up' ? j : n - 1 - j;
      const [x, y] = side === 'left' || side === 'right' ? [k, i] : [i, k];
      sum += pixelDifference(sheet, x, y, sheet, left + x, top + y);
    }
  }
  return sum / (n * depth);
}

function pixelDifference(a: Texture, ax: number, ay: number, b: Texture, bx: number, by: number): number {
  const i = (ay * a.width + ax) * 4;
  const j = (by * b.width + bx) * 4;
  // The color of see-through pixels does not matter.
  if (a.pixels[i + 3] < 8 && b.pixels[j + 3] < 8) return 0;
  let sum = 0;
  for (let c = 0; c < 4; c++) sum += Math.abs(a.pixels[i + c] - b.pixels[j + c]);
  return sum / 4;
}

/** Where the texture's right and top point, worked out from the corners of the face. */
function textureAxes({ pos, uv }: Quad): { right: Direction; up: Direction } | null {
  const edge = (i: number): Vec3 => [pos[i * 3] - pos[0], pos[i * 3 + 1] - pos[1], pos[i * 3 + 2] - pos[2]];
  const [a, b] = [edge(1), edge(3)];
  const [au, av, bu, bv] = [uv[2] - uv[0], uv[3] - uv[1], uv[6] - uv[0], uv[7] - uv[1]];
  const d = au * bv - bu * av;
  if (Math.abs(d) < 1e-9) return null;
  const right = nearestDirection((a[0] * bv - b[0] * av) / d, (a[1] * bv - b[1] * av) / d, (a[2] * bv - b[2] * av) / d);
  const down = nearestDirection((b[0] * au - a[0] * bu) / d, (b[1] * au - a[1] * bu) / d, (b[2] * au - a[2] * bu) / d);
  return { right, up: opposite(down) };
}

/** What the mesher knows about the blocks around a face. */
interface Surroundings {
  cell(x: number, y: number, z: number): Cell | undefined;
  look(cell: Cell, x: number, y: number, z: number): Look;
}

/** The texture of a face once it has joined its neighbours. */
export function joinedTexture({ sheets, direction, right, up, plane }: Connection, cell: Cell, x: number, y: number, z: number, around: Surroundings): string {
  const sheet = sheets[seedOf(x, y, z) % sheets.length];
  const { block, state } = cell;
  const reach = around.look(cell, x, y, z).joining.get(plane) ?? 0;
  const lengthwise = state.axis !== undefined && (sheet.size < 8 || /chassis/.test(block.path));

  const joins = (...steps: Direction[]): boolean => {
    let [px, py, pz] = [x, y, z];
    for (const d of steps) {
      px += NORMALS[d][0];
      py += NORMALS[d][1];
      pz += NORMALS[d][2];
    }
    const other = around.cell(px, py, pz);
    if (!other) return false;
    // Tanks, vaults and pillars know which blocks they belong to.
    if (state._group !== undefined) return other.block === block && other.state._group === state._group;
    const theirs = around.look(other, px, py, pz).joining.get(plane);
    if (theirs === undefined || !steps.every((d) => (reach >> d) & (theirs >> opposite(d)) & 1)) return false;
    if (lengthwise) return other.state.axis === state.axis;
    // The same kind of block in front makes this an inner corner, which keeps its border.
    const [fx, fy, fz] = NORMALS[direction];
    const cover = around.cell(px + fx, py + fy, pz + fz);
    const look = cover && around.look(cover, px + fx, py + fy, pz + fz);
    return !(look?.joining.has(plane) && look.covered[opposite(direction)]?.every((row) => row === 0xffff));
  };

  const sides = { up, down: opposite(up), left: opposite(right), right };
  return sheet.picture(sheet.layout({
    up: joins(sides.up),
    down: joins(sides.down),
    left: joins(sides.left),
    right: joins(sides.right),
    corner: (v, h) => joins(sides[v], sides[h]),
  }));
}
