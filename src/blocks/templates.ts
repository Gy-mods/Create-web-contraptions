// SPDX-License-Identifier: GPL-3.0-or-later
import { addBox, type BoxShape, type BoxSkin } from '../model/boxes';
import type { State } from '../model/blockstates';
import { DOWN, EAST, NORTH, NORMALS, SOUTH, UP, WEST, directionFromName, opposite, type Direction, type Vec3 } from '../model/directions';
import { IDENTITY, centered, chain, rotationX, rotationY, rotationZ, scaling, translation, type Mat } from '../model/mat';
import type { Quad } from '../model/types';
import type { Property } from './properties';

/*
 * Minecraft draws some blocks from code instead of model files. These templates rebuild them from
 * boxes, with the sizes and texture layouts the game uses.
 */

/** Hand-built shape of a block that the game draws from code. */
export interface Template {
  properties: Property[];
  build(state: State): Quad[];
  /** True when this comes on top of the block's normal model. */
  extra?: boolean;
}

const FACING_4: Property = { name: 'facing', values: ['north', 'south', 'west', 'east'] };
const FACING_6: Property = { name: 'facing', values: ['north', 'east', 'south', 'west', 'up', 'down'] };
const ROTATION: Property = { name: 'rotation', values: Array.from({ length: 16 }, (_, i) => String(i)) };

/** Dye colours as the game uses them for banners. */
export const DYES: Record<string, number> = {
  white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da, yellow: 0xfed83d, lime: 0x80c71f,
  pink: 0xf38baa, gray: 0x474f52, light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa,
  brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21,
};

export function rgb(color: number): Vec3 {
  return [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
}

/** Minecraft's yaw for a direction: south is 0, west is 90. */
function yaw(d: Direction): number {
  return d === SOUTH ? 0 : d === WEST ? 90 : d === NORTH ? 180 : d === EAST ? 270 : 0;
}

function facing(state: State): Direction {
  const d = directionFromName(state.facing);
  return d < 0 ? NORTH : (d as Direction);
}

type Part = [shape: BoxShape, pose?: Mat];

function build(skin: BoxSkin, transform: Mat, parts: Part[], out: Quad[] = []): Quad[] {
  const first = out.length ? out[out.length - 1].group + 1 : 0;
  parts.forEach(([shape, pose], i) => addBox(out, skin, shape, pose ? chain(transform, pose) : transform, first + i));
  return out;
}

/** Offset in pixels plus turns in degrees, applied in the game's z, y, x order. */
function pose(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Mat {
  return chain(translation(x / 16, y / 16, z / 16), rotationZ(rz), rotationY(ry), rotationX(rx));
}

function chest(texture: string, double: boolean): Template {
  return {
    properties: double ? [FACING_4, { name: 'type', values: ['single', 'left', 'right'] }] : [FACING_4],
    build(state) {
      const side = state.type === 'left' || state.type === 'right' ? state.type : '';
      const x = side === 'left' ? 0 : 1;
      const w = side ? 15 : 14;
      const lock: BoxShape = side
        ? { uv: [0, 0], from: [side === 'left' ? 0 : 15, -2, 14], dims: [1, 4, 1] }
        : { uv: [0, 0], from: [7, -2, 14], dims: [2, 4, 1] };
      return build(
        { texture: `minecraft:entity/chest/${texture}${side && `_${side}`}`, size: [64, 64] },
        centered(rotationY(-yaw(facing(state)))),
        [
          [{ uv: [0, 19], from: [x, 0, 1], dims: [w, 10, 14] }],
          [{ uv: [0, 0], from: [x, 0, 0], dims: [w, 5, 14] }, pose(0, 9, 1)],
          [lock, pose(0, 9, 1)],
        ],
      );
    },
  };
}

function bed(color: string): Template {
  return {
    properties: [FACING_4, { name: 'part', values: ['head', 'foot'] }],
    build(state) {
      const transform = chain(
        translation(0, 0.5625, 0),
        rotationX(90),
        centered(rotationZ(180 + yaw(facing(state)))),
      );
      const head = state.part === 'head';
      const leg = (uv: [number, number], from: Vec3, turn: number): Part => [{ uv, from, dims: [3, 3, 3] }, pose(0, 0, 0, 90, 0, turn)];
      return build({ texture: `minecraft:entity/bed/${color}`, size: [64, 64] }, transform, [
        [{ uv: [0, head ? 0 : 22], from: [0, 0, 0], dims: [16, 16, 6] }],
        ...(head
          ? [leg([50, 6], [0, 6, 0], 90), leg([50, 18], [-16, 6, 0], 180)]
          : [leg([50, 0], [0, 6, -16], 0), leg([50, 12], [-16, 6, -16], 270)]),
      ]);
    },
  };
}

function shulkerBox(color: string): Template {
  const turns: Record<Direction, Mat> = {
    [DOWN]: rotationX(180),
    [UP]: IDENTITY,
    [NORTH]: chain(rotationX(90), rotationZ(180)),
    [SOUTH]: rotationX(90),
    [WEST]: chain(rotationX(90), rotationZ(90)),
    [EAST]: chain(rotationX(90), rotationZ(-90)),
  };
  return {
    properties: [FACING_6],
    build(state) {
      const transform = chain(translation(0.5, 0.5, 0.5), turns[facing(state)], scaling(1, -1, -1), translation(0, 0.5, 0));
      return build({ texture: `minecraft:entity/shulker/shulker${color && `_${color}`}`, size: [64, 64] }, transform, [
        [{ uv: [0, 0], from: [-8, -16, -8], dims: [16, 12, 16] }],
        [{ uv: [0, 28], from: [-8, -8, -8], dims: [16, 8, 16] }],
      ]);
    },
  };
}

function sign(wood: string, wall: boolean): Template {
  return {
    properties: [wall ? FACING_4 : ROTATION],
    build(state) {
      const turn = wall ? yaw(facing(state)) : Number(state.rotation) * 22.5;
      const s = 2 / 3;
      const transform = chain(
        translation(0.5, 0.5, 0.5),
        rotationY(-turn),
        wall ? translation(0, -0.3125, -0.4375) : IDENTITY,
        scaling(s, -s, -s),
      );
      const parts: Part[] = [[{ uv: [0, 0], from: [-12, -14, -1], dims: [24, 12, 2] }]];
      if (!wall) parts.push([{ uv: [0, 14], from: [-1, -2, -1], dims: [2, 14, 2] }]);
      return build({ texture: `minecraft:entity/signs/${wood}`, size: [64, 32] }, transform, parts);
    },
  };
}

function hangingSign(wood: string, wall: boolean): Template {
  return {
    properties: wall ? [FACING_4] : [ROTATION, { name: 'attached', values: ['true', 'false'] }],
    build(state) {
      const turn = wall ? yaw(facing(state)) : Number(state.rotation) * 22.5;
      const transform = chain(translation(0.5, 0.625, 0.5), rotationY(-turn), scaling(1, -1, -1));
      const parts: Part[] = [[{ uv: [0, 12], from: [-7, 0, -1], dims: [14, 10, 2] }]];
      if (wall) parts.push([{ uv: [0, 0], from: [-8, -6, -2], dims: [16, 2, 4] }]);
      if (state.attached === 'true') parts.push([{ uv: [14, 6], from: [-6, -6, 0], dims: [12, 6, 0], twoSided: true }]);
      else {
        for (const x of [-5, 5]) {
          for (const angle of [-45, 45]) {
            parts.push([{ uv: [angle < 0 ? 0 : 6, 6], from: [-1.5, 0, 0], dims: [3, 6, 0], twoSided: true }, pose(x, -6, 0, 0, angle)]);
          }
        }
      }
      return build({ texture: `minecraft:entity/signs/hanging/${wood}`, size: [64, 32] }, transform, parts);
    },
  };
}

function banner(color: string, wall: boolean): Template {
  return {
    properties: [wall ? FACING_4 : ROTATION],
    build(state) {
      const turn = wall ? yaw(facing(state)) : Number(state.rotation) * 22.5;
      const s = 2 / 3;
      const transform = chain(
        translation(0.5, wall ? -1 / 6 : 0.5, 0.5),
        rotationY(-turn),
        wall ? translation(0, -0.3125, -0.4375) : IDENTITY,
        scaling(s, -s, -s),
      );
      const wood: BoxSkin = { texture: 'minecraft:entity/banner_base', size: [64, 64] };
      const bar: Part = [{ uv: [0, 42], from: [-10, -32, -1], dims: [20, 2, 2] }];
      const pole: Part = [{ uv: [44, 0], from: [-1, -30, -1], dims: [2, 42, 2] }];
      const out = build(wood, transform, wall ? [bar] : [bar, pole]);
      // The cloth hangs very slightly tilted, like the game's at rest.
      return build(
        { texture: 'minecraft:entity/banner/base', size: [64, 64], color: rgb(DYES[color]) },
        transform,
        [[{ uv: [0, 0], from: [-10, 0, -2], dims: [20, 40, 1] }, pose(0, -32, 0, -2.25)]],
        out,
      );
    },
  };
}

interface HeadShape {
  texture: string;
  size: [number, number];
  parts: Part[];
}

const SKULL: Part = [{ uv: [0, 0], from: [-4, -8, -4], dims: [8, 8, 8] }];
const HAT: Part = [{ uv: [32, 0], from: [-4, -8, -4], dims: [8, 8, 8], inflate: 0.25 }];
const HEADS: Record<string, HeadShape> = {
  skeleton: { texture: 'skeleton/skeleton', size: [64, 32], parts: [SKULL] },
  wither_skeleton: { texture: 'skeleton/wither_skeleton', size: [64, 32], parts: [SKULL] },
  creeper: { texture: 'creeper/creeper', size: [64, 32], parts: [SKULL] },
  zombie: { texture: 'zombie/zombie', size: [64, 64], parts: [SKULL, HAT] },
  player: { texture: 'player/wide/steve', size: [64, 64], parts: [SKULL, HAT] },
  piglin: {
    texture: 'piglin/piglin',
    size: [64, 64],
    parts: [
      [{ uv: [0, 0], from: [-5, -8, -4], dims: [10, 8, 8] }],
      [{ uv: [31, 1], from: [-2, -4, -5], dims: [4, 4, 1] }],
      [{ uv: [2, 4], from: [2, -2, -5], dims: [1, 2, 1] }],
      [{ uv: [2, 0], from: [-3, -2, -5], dims: [1, 2, 1] }],
      [{ uv: [51, 6], from: [0, 0, -2], dims: [1, 5, 4] }, pose(4.5, -6, 0, 0, 0, -30)],
      [{ uv: [39, 6], from: [-1, 0, -2], dims: [1, 5, 4] }, pose(-4.5, -6, 0, 0, 0, 30)],
    ],
  },
  dragon: {
    texture: 'enderdragon/dragon',
    size: [256, 256],
    parts: ([
      [{ uv: [176, 44], from: [-6, -1, -24], dims: [12, 5, 16] }],
      [{ uv: [112, 30], from: [-8, -8, -10], dims: [16, 16, 16] }],
      [{ uv: [0, 0], from: [-5, -12, -4], dims: [2, 4, 6], mirror: true }],
      [{ uv: [112, 0], from: [-5, -3, -22], dims: [2, 2, 4], mirror: true }],
      [{ uv: [0, 0], from: [3, -12, -4], dims: [2, 4, 6] }],
      [{ uv: [112, 0], from: [3, -3, -22], dims: [2, 2, 4] }],
      [{ uv: [176, 65], from: [-6, 0, -16], dims: [12, 4, 16] }, pose(0, 4, -8, 11.5)],
      // The whole head is drawn at three quarters of its size.
    ] as Part[]).map(([shape, p]) => [shape, chain(translation(0, -0.374375, 0), scaling(0.75), p ?? IDENTITY)]),
  },
};

function head(kind: string, wall: boolean): Template | undefined {
  const shape = HEADS[kind];
  return shape && {
    properties: [wall ? FACING_4 : ROTATION],
    build(state) {
      let place = translation(0.5, 0, 0.5);
      let turn = Number(state.rotation) * 22.5;
      if (wall) {
        const d = facing(state);
        const n = NORMALS[d];
        place = translation(0.5 - n[0] * 0.25, 0.25, 0.5 - n[2] * 0.25);
        turn = yaw(opposite(d));
      }
      return build({ texture: `minecraft:entity/${shape.texture}`, size: shape.size }, chain(place, scaling(-1, -1, 1), rotationY(turn)), shape.parts);
    },
  };
}

const DECORATED_POT: Template = {
  properties: [FACING_4],
  build(state) {
    const transform = chain(translation(0.5, 0, 0.5), rotationY(180 - yaw(facing(state))), translation(-0.5, 0, -0.5));
    const base: BoxSkin = { texture: 'minecraft:entity/decorated_pot/decorated_pot_base', size: [32, 32] };
    const side: BoxSkin = { texture: 'minecraft:entity/decorated_pot/decorated_pot_side', size: [16, 16] };
    const neck = pose(0, 37, 16, 180);
    const lid: BoxShape = { uv: [-14, 13], from: [0, 0, 0], dims: [14, 0, 14] };
    const wall: BoxShape = { uv: [1, 0], from: [0, 0, 0], dims: [14, 16, 0], faces: [NORTH] };
    const out = build(base, transform, [
      [{ uv: [0, 0], from: [4, 17, 4], dims: [8, 3, 8], inflate: -0.1 }, neck],
      [{ uv: [0, 5], from: [5, 20, 5], dims: [6, 1, 6], inflate: 0.2 }, neck],
      [{ ...lid, faces: [UP] }, pose(1, 16, 1)],
      [{ ...lid, faces: [DOWN] }, pose(1, 0, 1)],
    ]);
    return build(side, transform, [
      [wall, pose(15, 16, 1, 0, 0, 180)],
      [wall, pose(1, 16, 1, 0, -90, 180)],
      [wall, pose(15, 16, 15, 0, 90, 180)],
      [wall, pose(1, 16, 15, 180)],
    ], out);
  },
};

const CONDUIT: Template = {
  properties: [],
  build: () => build(
    { texture: 'minecraft:entity/conduit/base', size: [32, 16] },
    translation(0.5, 0.5, 0.5),
    [[{ uv: [0, 0], from: [-3, -3, -3], dims: [6, 6, 6] }]],
  ),
};

const BELL: Template = {
  properties: [],
  extra: true,
  build: () => build({ texture: 'minecraft:entity/bell/bell_body', size: [32, 32] }, IDENTITY, [
    [{ uv: [0, 0], from: [5, 6, 5], dims: [6, 7, 6] }],
    [{ uv: [0, 13], from: [4, 4, 4], dims: [8, 2, 8] }],
  ]),
};

const ENCHANTING_TABLE: Template = {
  properties: [],
  extra: true,
  build() {
    // A closed book, floating the way it does when nobody is near.
    const transform = chain(translation(0.5, 0.85, 0.5), rotationY(-30), rotationZ(80));
    return build({ texture: 'minecraft:entity/enchanting_table_book', size: [64, 32] }, transform, [
      [{ uv: [0, 0], from: [-6, -5, -0.005], dims: [6, 10, 0.005] }, pose(0, 0, -1, 0, 180)],
      [{ uv: [16, 0], from: [0, -5, -0.005], dims: [6, 10, 0.005] }, pose(0, 0, 1)],
      [{ uv: [12, 0], from: [-1, -5, 0], dims: [2, 10, 0.005] }, pose(0, 0, 0, 0, 90)],
      [{ uv: [0, 10], from: [0, -4, -0.99], dims: [5, 8, 1] }],
      [{ uv: [12, 10], from: [0, -4, -0.01], dims: [5, 8, 1] }],
    ]);
  },
};

/** Portals show a moving starfield in the game. Here they are a still patch of it. */
function portal(from: Vec3, dims: Vec3): Template {
  const stars: BoxSkin = { texture: 'minecraft:entity/end_portal', size: [64, 64], color: [0.35, 0.6, 0.75] };
  return {
    properties: [],
    build: () => build(stars, IDENTITY, [[{ uv: [0, 0], from, dims }]]).map((q) => ({ ...q, shade: false, ao: false })),
  };
}

const FIXED: Record<string, Template> = {
  chest: chest('normal', true),
  trapped_chest: chest('trapped', true),
  ender_chest: chest('ender', false),
  shulker_box: shulkerBox(''),
  decorated_pot: DECORATED_POT,
  conduit: CONDUIT,
  bell: BELL,
  enchanting_table: ENCHANTING_TABLE,
  end_portal: portal([0, 6, 0], [16, 6, 16]),
  end_gateway: portal([0, 0, 0], [16, 16, 16]),
};

export function templateFor(id: string): Template | undefined {
  if (!id.startsWith('minecraft:')) return undefined;
  const path = id.slice('minecraft:'.length);
  if (path in FIXED) return FIXED[path];

  let m = /^(\w+)_bed$/.exec(path);
  if (m) return bed(m[1]);
  m = /^(\w+)_shulker_box$/.exec(path);
  if (m) return shulkerBox(m[1]);
  m = /^(\w+?)_(wall_)?hanging_sign$/.exec(path);
  if (m) return hangingSign(m[1], !!m[2]);
  m = /^(\w+?)_(wall_)?sign$/.exec(path);
  if (m) return sign(m[1], !!m[2]);
  m = /^(\w+?)_(wall_)?banner$/.exec(path);
  if (m && m[1] in DYES) return banner(m[1], !!m[2]);
  m = /^(\w+?)_(wall_)?(head|skull)$/.exec(path);
  if (m) return head(m[1], !!m[2]);
  return undefined;
}

const SHIELD: Part[] = [
  [{ uv: [0, 0], from: [-6, -11, -2], dims: [12, 22, 1] }],
  [{ uv: [26, 0], from: [-1, -3, -1], dims: [2, 6, 6] }],
];

/** Items the game draws from code. Coordinates are the same as for blocks. */
export function itemTemplate(id: string): Quad[] | undefined {
  if (id === 'minecraft:shield') {
    return build({ texture: 'minecraft:entity/shield_base_nopattern', size: [64, 64] }, scaling(1, -1, -1), SHIELD);
  }
  const template = templateFor(id);
  if (!template || template.extra) return undefined;
  if (/_bed$/.test(id)) {
    const foot = template.build({ facing: 'south', part: 'foot' });
    for (const q of foot) for (let i = 2; i < 12; i += 3) q.pos[i] -= 1;
    return [...template.build({ facing: 'south', part: 'head' }), ...foot.map((q) => ({ ...q, group: q.group + 3 }))];
  }
  return template.build({
    facing: /shulker_box$/.test(id) ? 'up' : /decorated_pot$/.test(id) ? 'north' : 'south',
    rotation: /_(head|skull)$/.test(id) ? '8' : '0',
    type: 'single',
  });
}
