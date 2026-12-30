// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeEach, describe, expect, it } from 'vitest';
import type { Game } from '../src/app/game';
import { joinedTexture } from '../src/blocks/connected';
import { stateKey } from '../src/blocks/looks';
import { EAST, SOUTH, UP, type Direction } from '../src/model/directions';
import type { Atlas } from '../src/render/atlas';
import { FaceBuffer, addBlock, type MeshSource } from '../src/render/mesher';
import { Editor } from '../src/world/editor';
import { World, keyOf } from '../src/world/world';
import { makePng, pack, solidPng, testGame } from './helpers';

type Rgba = [number, number, number, number];
type Sides = Partial<Record<'up' | 'down' | 'left' | 'right', boolean>>;
const BORDER: Rgba = [250, 200, 80, 255];
const INSIDE: Rgba = [60, 40, 30, 255];

/** A sheet of pictures with a border on every side that is not open. Null leaves a gap. */
function sheet(perRow: number, open: (n: number) => Sides | null, inside = INSIDE): Uint8Array {
  const size = perRow * 16;
  return makePng(size, size, 8, 6, Array.from({ length: size }, (_, y) => [0, ...Array.from({ length: size }, (_, x): Rgba => {
    const o = open(Math.floor(y / 16) * perRow + Math.floor(x / 16));
    if (!o) return [0, 0, 0, 0];
    const [u, v] = [x % 16, y % 16];
    return (u < 2 && !o.left) || (u > 13 && !o.right) || (v < 2 && !o.up) || (v > 13 && !o.down) ? BORDER : inside;
  }).flat()]));
}

const cube = (texture: string, ends = texture): object => ({
  parent: 'minecraft:block/cube_all',
  textures: { all: texture, ends },
  elements: [{
    from: [0, 0, 0], to: [16, 16, 16],
    faces: Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((d) => [d, { texture: d === 'up' || d === 'down' ? '#ends' : '#all', cullface: d }])),
  }],
});
const always = (model: string): object => ({ variants: { '': { model } } });
const flags = ['true', 'false'];
const shapes = ['plain', 'window', 'window_nw', 'window_ne', 'window_sw', 'window_se'];
const none = (): Sides => ({});

const ADDON = pack({
  // Eight by eight pictures. The normal texture is the first one.
  'assets/gears/textures/block/gold_casing.png': sheet(1, none),
  'assets/gears/textures/block/gold_casing_connected.png': sheet(8, none),
  // Two by two, for windows that join upwards: none, up, down, both.
  'assets/gears/textures/block/tall_window.png': sheet(1, none, [60, 40, 30, 0]),
  'assets/gears/textures/block/tall_window_connected.png': sheet(2, (n) => ({ up: n % 2 === 1, down: n > 1 }), [60, 40, 30, 0]),
  // Two by two again, but sideways and in another order: none, both, right, left.
  'assets/gears/textures/block/layered.png': sheet(1, none),
  'assets/gears/textures/block/layered_connected.png': sheet(2, (n) => ({ left: n === 1 || n === 3, right: n === 1 || n === 2 })),
  // A sheet that has nothing to do with the texture it is named after.
  'assets/gears/textures/block/odd.png': solidPng(16, [255, 255, 255, 255]),
  'assets/gears/textures/block/odd_connected.png': sheet(8, none),
  // This one has no picture for two in a row.
  'assets/gears/textures/block/gappy.png': sheet(1, none),
  'assets/gears/textures/block/gappy_connected.png': sheet(8, (n) => (n === 8 ? null : {})),
  'assets/gears/textures/block/tank.png': sheet(1, none),
  'assets/gears/textures/block/tank_connected.png': sheet(4, none),
  'assets/gears/textures/block/box_small.png': sheet(1, none),
  'assets/gears/textures/block/box_medium.png': sheet(4, none),
  'assets/gears/textures/block/box_large.png': sheet(4, none),

  'assets/gears/models/block/gold_casing.json': cube('gears:block/gold_casing'),
  'assets/gears/models/block/tall_window.json': cube('gears:block/tall_window', 'minecraft:block/plain'),
  'assets/gears/models/block/layered.json': cube('gears:block/layered'),
  'assets/gears/models/block/odd.json': cube('gears:block/odd'),
  'assets/gears/models/block/gappy.json': cube('gears:block/gappy'),
  'assets/gears/models/block/tank.json': cube('gears:block/tank'),
  'assets/gears/models/block/box.json': cube('gears:block/box_small'),

  'assets/gears/blockstates/gold_casing.json': always('gears:block/gold_casing'),
  'assets/gears/blockstates/gold_encased_shaft.json': always('gears:block/gold_casing'),
  'assets/gears/blockstates/gold_gearbox.json': always('gears:block/gold_casing'),
  'assets/gears/blockstates/tall_window.json': always('gears:block/tall_window'),
  'assets/gears/blockstates/layered.json': always('gears:block/layered'),
  'assets/gears/blockstates/odd.json': always('gears:block/odd'),
  'assets/gears/blockstates/gappy.json': always('gears:block/gappy'),
  'assets/gears/blockstates/tank.json': { variants: Object.fromEntries(flags.flatMap((b) => shapes.flatMap((s) => flags.map((t) => [`bottom=${b},shape=${s},top=${t}`, { model: 'gears:block/tank' }])))) },
  'assets/gears/blockstates/vault.json': { variants: Object.fromEntries(['x', 'z'].flatMap((a) => flags.map((l) => [`axis=${a},large=${l}`, { model: 'gears:block/box', y: a === 'x' ? 90 : 0 }]))) },
});

describe('blocks that join into larger ones', () => {
  let game: Game;
  let world: World;
  let editor: Editor;
  let source: MeshSource;

  beforeEach(() => {
    game = testGame(ADDON);
    world = new World(16);
    editor = new Editor(world, game.library, game.looks);
    source = { cell: (x, y, z) => world.get(x, y, z), look: (cell) => game.looks.get(cell.block, cell.state) };
  });

  const put = (name: string, x: number, y: number, z: number, state: Record<string, string> = {}): void => {
    const block = game.library.block(`gears:${name}`)!;
    const cell = { block, state: { ...block.defaultState, ...state } };
    // Through the editor, so that the neighbours find out.
    (editor as unknown as { commit(plan: Map<number, typeof cell>): void }).commit(new Map([[keyOf(x, y, z), cell]]));
  };
  const textureOf = (x: number, y: number, z: number, side: Direction = SOUTH): string => {
    const cell = world.get(x, y, z)!;
    const face = game.looks.get(cell.block, cell.state).faces.find((f) => f.side === side)!;
    return face.connection ? joinedTexture(face.connection, cell, x, y, z, source) : face.texture;
  };
  /** The number of the picture on a side of a block, or null when it has its normal texture. */
  const picture = (x: number, y: number, z: number, side: Direction = SOUTH): number | null => {
    const [, n] = textureOf(x, y, z, side).split('#');
    return n === undefined ? null : Number(n);
  };
  const at = (x: number, y: number, z: number): string => {
    const { block, state: { _group, ...state } } = world.get(x, y, z)!;
    return stateKey(block.path, state);
  };
  const facesAt = (x: number, y: number, z: number): number => {
    const [opaque, translucent] = [new FaceBuffer(), new FaceBuffer()];
    addBlock(world.get(x, y, z)!, x, y, z, source, { indexOf: () => 0 } as unknown as Atlas, { opaque, translucent });
    return opaque.count + translucent.count;
  };

  it('picks the picture for every arrangement of casings', () => {
    put('gold_casing', 0, 0, 0);
    expect(picture(0, 0, 0)).toBe(0);
    put('gold_casing', 1, 0, 0);
    expect([picture(0, 0, 0), picture(1, 0, 0)]).toEqual([16, 8]);
    put('gold_casing', 0, 1, 0);
    // Joined above and to the right, but not at the corner in between.
    expect(picture(0, 0, 0)).toBe(17);
    put('gold_casing', 1, 1, 0);
    expect(picture(0, 0, 0)).toBe(20);
    for (const [x, y] of [[2, 0], [2, 1], [0, 2], [1, 2]]) put('gold_casing', x, y, 0);
    expect(picture(1, 1, 0)).toBe(53);
    put('gold_casing', 2, 2, 0);
    expect(picture(1, 1, 0)).toBe(54);
  });

  it('works on all sides', () => {
    put('gold_casing', 0, 0, 0);
    put('gold_casing', 0, 0, 1);
    // Seen from above north is up, and seen from the east it is to the right.
    expect([picture(0, 0, 0, UP), picture(0, 0, 1, UP)]).toEqual([2, 1]);
    expect([picture(0, 0, 0, EAST), picture(0, 0, 1, EAST)]).toEqual([8, 16]);
  });

  it('keeps the border in an inner corner', () => {
    put('gold_casing', 0, 0, 0);
    put('gold_casing', 1, 0, 0);
    put('gold_casing', 1, 0, 1);
    expect(picture(0, 0, 0)).toBe(0);
  });

  it('joins encased blocks with their casing, but not machines', () => {
    put('gold_casing', 0, 0, 0);
    put('gold_encased_shaft', 1, 0, 0);
    expect([picture(0, 0, 0), picture(1, 0, 0)]).toEqual([16, 8]);
    put('gold_gearbox', -1, 0, 0);
    expect([picture(-1, 0, 0), picture(0, 0, 0)]).toEqual([null, 16]);
  });

  it('reads the order of small sheets from their pictures', () => {
    for (const y of [0, 1, 2]) put('tall_window', 0, y, 0);
    put('tall_window', 1, 0, 0);
    expect([0, 1, 2].map((y) => picture(0, y, 0))).toEqual([1, 3, 2]);
    expect(picture(1, 0, 0)).toBe(0);
    for (const x of [0, 1, 2]) put('layered', x, 0, 4);
    expect([0, 1, 2].map((x) => picture(x, 0, 4))).toEqual([2, 1, 3]);
  });

  it('leaves out sheets that do not belong to the texture', () => {
    put('odd', 0, 0, 0);
    expect(picture(0, 0, 0)).toBeNull();
  });

  it('keeps the normal texture where a sheet has a gap', () => {
    put('gappy', 0, 0, 0);
    put('gappy', 1, 0, 0);
    expect([textureOf(0, 0, 0), textureOf(1, 0, 0)]).toEqual(['gears:block/gappy_connected#16', 'gears:block/gappy']);
  });

  it('hides everything between two windows, but nothing behind them', () => {
    put('tall_window', 0, 0, 0);
    put('tall_window', 0, 1, 0);
    expect([facesAt(0, 0, 0), facesAt(0, 1, 0)]).toEqual([5, 5]);
    put('gold_casing', 1, 0, 0);
    expect(facesAt(1, 0, 0)).toBe(6);
    // The casing does hide the side of the window that touches it.
    expect(facesAt(0, 0, 0)).toBe(4);
  });

  it('forms tanks with windows in the right places', () => {
    put('tank', 0, 0, 0);
    expect(at(0, 0, 0)).toBe('tank[bottom=true,shape=window,top=true]');
    for (const [x, z] of [[1, 0], [0, 1], [1, 1]]) put('tank', x, 0, z);
    expect(at(0, 0, 0)).toBe('tank[bottom=true,shape=window_nw,top=true]');
    expect(at(1, 0, 1)).toBe('tank[bottom=true,shape=window_se,top=true]');
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) put('tank', x, 1, z);
    expect(at(0, 0, 0)).toBe('tank[bottom=true,shape=window_nw,top=false]');
    expect(at(1, 1, 0)).toBe('tank[bottom=false,shape=window_ne,top=true]');
    // Without one corner there is no large tank any more.
    editor.remove({ x: 0, y: 0, z: 0 });
    expect(at(1, 0, 1)).toBe('tank[bottom=true,shape=window,top=true]');
    editor.undo();
    expect(at(1, 0, 1)).toBe('tank[bottom=true,shape=window_se,top=false]');
  });

  it('does not join tanks that only stand next to each other', () => {
    for (const x of [0, 1, 2, 3]) for (const z of [0, 1]) put('tank', x, 0, z);
    // Two tanks of two by two: joined up to the middle, a border in between.
    const tiles = [0, 1, 2, 3].map((x) => picture(x, 0, 1)! % 4);
    expect(tiles).toEqual([1, 3, 1, 3]);
    expect(world.get(1, 0, 1)!.state._group).not.toBe(world.get(2, 0, 1)!.state._group);
  });

  it('splits long vaults, also when one is added at the far end', () => {
    for (const x of [0, 1, 2, 3]) put('vault', x, 0, 0, { axis: 'x' });
    const groups = (): number[] => {
      const names = [-1, 0, 1, 2, 3].map((x) => world.get(x, 0, 0)?.state._group);
      return names.map((n) => names.indexOf(n));
    };
    // A vault of one by one can be three long.
    expect(groups()).toEqual([0, 1, 1, 1, 4]);
    put('vault', -1, 0, 0, { axis: 'x' });
    expect(groups()).toEqual([0, 0, 0, 3, 3]);
  });

  it('knows large vaults', () => {
    for (let i = 0; i < 9; i++) put('vault', 0, Math.floor(i / 3), i % 3, { axis: 'x' });
    expect(at(0, 1, 1)).toBe('vault[axis=x,large=true]');
    editor.remove({ x: 0, y: 2, z: 2 });
    expect(at(0, 1, 1)).toBe('vault[axis=x,large=false]');
  });

  it('keeps a state chosen by hand', () => {
    put('tank', 0, 0, 0);
    put('tank', 0, 1, 0);
    editor.setState({ x: 0, y: 0, z: 0 }, { ...world.get(0, 0, 0)!.state, shape: 'plain' });
    expect(at(0, 0, 0)).toBe('tank[bottom=true,shape=plain,top=false]');
  });
});
