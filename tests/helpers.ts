// SPDX-License-Identifier: GPL-3.0-or-later
import { strToU8, zipSync, zlibSync } from 'fflate';
import { readJar } from '../src/assets/jar';
import { Pack } from '../src/assets/pack';
import { createGame, type Game } from '../src/app/game';

type Files = Record<string, string | object | Uint8Array>;

/** Builds a jar in memory. Objects become JSON files. */
export function makeJar(files: Files): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) =>
    [path, content instanceof Uint8Array ? content : strToU8(typeof content === 'string' ? content : JSON.stringify(content))])));
}

/** A PNG from raw scanlines, without any filtering. */
export function makePng(width: number, height: number, depth: number, type: number, rows: number[][], extra: [string, number[]][] = []): Uint8Array {
  const chunk = (name: string, body: Uint8Array | number[]): number[] => {
    const size = body.length;
    return [size >>> 24, (size >> 16) & 255, (size >> 8) & 255, size & 255, ...strToU8(name), ...body, 0, 0, 0, 0];
  };
  const header = [0, 0, width >> 8, width & 255, 0, 0, height >> 8, height & 255, depth, type, 0, 0, 0];
  const data = zlibSync(new Uint8Array(rows.flat()));
  return new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10,
    ...chunk('IHDR', header), ...extra.flatMap(([name, body]) => chunk(name, body)), ...chunk('IDAT', data), ...chunk('IEND', []),
  ]);
}

/** A square texture of one colour. */
export function solidPng(size: number, rgba: [number, number, number, number]): Uint8Array {
  return makePng(size, size, 8, 6, Array.from({ length: size }, () => [0, ...Array.from({ length: size }, () => rgba).flat()]));
}

const cube = { parent: 'minecraft:block/cube_all', textures: { all: 'minecraft:block/plain' } };
const faces = (texture: string): object => Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((d) => [d, { texture, cullface: d }]));
const box = (from: number[], to: number[]): object => ({ from, to, faces: faces('#all') });
const model = (...elements: object[]): object => ({ textures: { all: 'minecraft:block/plain' }, elements });

const facings = { north: 0, east: 90, south: 180, west: 270 };
const stairs = Object.fromEntries(Object.entries(facings).flatMap(([facing, y]) => ['bottom', 'top'].flatMap((half) =>
  ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right'].map((shape) =>
    [`facing=${facing},half=${half},shape=${shape}`, { model: 'minecraft:block/step', y }]))));
const door = Object.fromEntries(Object.entries(facings).flatMap(([facing, y]) => ['lower', 'upper'].flatMap((half) => ['left', 'right'].flatMap((hinge) =>
  ['true', 'false'].map((open) => [`facing=${facing},half=${half},hinge=${hinge},open=${open}`, { model: 'minecraft:block/plate', y }])))));

/** A tiny stand-in for the game: one block of each kind that the editor treats differently. */
export const BASE_FILES: Files = {
  'version.json': { id: '1.21.1', name: '1.21.1' },
  'assets/minecraft/lang/en_us.json': { 'block.minecraft.stone': 'Stone', 'block.minecraft.oak_log': 'Oak Log', 'item.minecraft.stick': 'Stick' },
  'assets/minecraft/textures/block/plain.png': solidPng(16, [200, 180, 160, 255]),
  'assets/minecraft/textures/block/clear.png': solidPng(16, [80, 160, 255, 120]),
  'assets/minecraft/textures/item/stick.png': solidPng(16, [120, 80, 40, 255]),
  'assets/minecraft/models/block/cube_all.json': { textures: { particle: '#all' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: faces('#all') }] },
  'assets/minecraft/models/block/plain.json': cube,
  'assets/minecraft/models/block/glass.json': { parent: 'minecraft:block/cube_all', textures: { all: 'minecraft:block/clear' } },
  'assets/minecraft/models/block/half.json': model(box([0, 0, 0], [16, 8, 16])),
  'assets/minecraft/models/block/upper.json': model(box([0, 8, 0], [16, 16, 16])),
  'assets/minecraft/models/block/step.json': model(box([0, 0, 0], [16, 8, 16]), box([0, 8, 0], [16, 16, 8])),
  'assets/minecraft/models/block/post.json': model(box([6, 0, 6], [10, 16, 10])),
  'assets/minecraft/models/block/arm.json': model(box([7, 6, 0], [9, 15, 9])),
  'assets/minecraft/models/block/plate.json': model(box([0, 0, 0], [16, 16, 3])),
  'assets/minecraft/models/item/stone.json': { parent: 'minecraft:block/plain' },
  'assets/minecraft/models/item/generated.json': { parent: 'builtin/generated', gui_light: 'front' },
  'assets/minecraft/models/item/stick.json': { parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/stick' } },
  'assets/minecraft/models/item/stick_part.json': { parent: 'minecraft:item/generated', overrides: [{ model: 'minecraft:item/stick_part_2' }] },
  'assets/minecraft/models/item/stick_part_2.json': { parent: 'minecraft:item/stick_part' },
  'assets/minecraft/blockstates/stone.json': { variants: { '': { model: 'minecraft:block/plain' } } },
  'assets/minecraft/blockstates/white_concrete.json': { variants: { '': { model: 'minecraft:block/plain' } } },
  'assets/minecraft/blockstates/snow_block.json': { variants: { '': { model: 'minecraft:block/plain' } } },
  'assets/minecraft/blockstates/glass.json': { variants: { '': { model: 'minecraft:block/glass' } } },
  'assets/minecraft/blockstates/oak_log.json': { variants: { 'axis=x': { model: 'minecraft:block/plain', x: 90, y: 90 }, 'axis=y': { model: 'minecraft:block/plain' }, 'axis=z': { model: 'minecraft:block/plain', x: 90 } } },
  'assets/minecraft/blockstates/furnace.json': { variants: Object.fromEntries(Object.entries(facings).map(([f, y]) => [`facing=${f}`, { model: 'minecraft:block/plain', y }])) },
  'assets/minecraft/blockstates/oak_stairs.json': { variants: stairs },
  'assets/minecraft/blockstates/oak_door.json': { variants: door },
  'assets/minecraft/blockstates/oak_slab.json': { variants: { 'type=bottom': { model: 'minecraft:block/half' }, 'type=top': { model: 'minecraft:block/upper' }, 'type=double': { model: 'minecraft:block/plain' } } },
  'assets/minecraft/blockstates/oak_fence.json': {
    multipart: [
      { apply: { model: 'minecraft:block/post' } },
      ...Object.entries(facings).map(([d, y]) => ({ when: { [d]: 'true' }, apply: { model: 'minecraft:block/arm', y } })),
    ],
  },
  'assets/minecraft/blockstates/torch.json': { variants: { '': { model: 'minecraft:block/post' } } },
  'assets/minecraft/blockstates/wall_torch.json': { variants: Object.fromEntries(Object.entries(facings).map(([f, y]) => [`facing=${f}`, { model: 'minecraft:block/plate', y }])) },
};

export function pack(files: Files, name = 'test.jar'): Pack {
  return new Pack(readJar(makeJar(files), name));
}

export function testGame(...addons: Pack[]): Game {
  return createGame([pack(BASE_FILES, '1.21.1.jar'), ...addons]);
}
