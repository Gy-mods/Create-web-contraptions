// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { partsFor } from '../src/blocks/parts';
import { placementState } from '../src/blocks/placement';
import { DOWN, EAST, SOUTH, UP, type Vec3 } from '../src/model/directions';
import { transformVector, type Mat } from '../src/model/mat';
import { Editor } from '../src/world/editor';
import { World, keyOf } from '../src/world/world';
import { pack, testGame } from './helpers';
import recorded from './fixtures/aeronautics.json';

/*
 * The fixture says where every code-drawn part of Create Aeronautics 1.3.3 sits. It was recorded by
 * running the mod's own renderers and writing down each part's transform instead of drawing it.
 */
const cases = Object.entries(recorded as unknown as Record<string, [model: string, place: number[] | string][]>);

const stateOf = (text: string): Record<string, string> => Object.fromEntries(text.split(',').filter(Boolean).map((p) => p.split('=')));
/** Shafts look the same from both ends, so only their axis counts. */
const axisOfShaft = (m: Mat): string => 'xyz'[transformVector(m, 0, 1, 0).findIndex((v) => Math.abs(v) > 0.9)];

type Placed = [model: string, place: readonly number[] | string];
/** The recording is rounded to three digits. */
const same = ([model, place]: Placed, [other, there]: Placed): boolean =>
  model === other && (typeof place === 'string' || typeof there === 'string'
    ? place === there
    : place.every((v, i) => Math.abs(v - there[i]) < 0.002));
const without = (parts: Placed[], others: Placed[]): Placed[] => parts.filter((p) => !others.some((o) => same(p, o)));

describe('the moving parts of Create Aeronautics', () => {
  it('sit where the mod draws them', () => {
    expect(cases.length).toBeGreaterThan(200);
    for (const [name, parts] of cases) {
      const [, namespace, path, properties] = /^(\w+):(\w+)\[(.*)\]$/.exec(name)!;
      const state = stateOf(properties);
      let mine = partsFor(namespace, path, state)!
        .map(({ model, transform }): Placed => [model, model === 'create:block/shaft' ? axisOfShaft(transform) : transform]);
      let real: Placed[] = parts;
      // Two things differ on purpose, see the comments in partsAeronautics.ts.
      if (path === 'auger_cog') {
        expect(mine[0]).toEqual(['create:block/shaft', state.axis]);
        mine = mine.slice(1);
      } else if (path === 'smart_propeller' && state.ceiling === 'true') {
        [mine, real] = [mine, real].map((all) => all.filter(([model]) => model !== 'create:block/shaft_half'));
      }
      expect(without(real, mine), `${name}: missing`).toEqual([]);
      expect(without(mine, real), `${name}: too many`).toEqual([]);
    }
  });

  it('are left out where the mod has none', () => {
    expect(partsFor('simulated', 'rope_connector', {})).toEqual([]);
    expect(partsFor('gears', 'rope_connector', {})).toBeNull();
  });
});

describe('placing Aeronautics blocks', () => {
  const facings = ['north', 'east', 'south', 'west', 'up', 'down'];
  const plate = { model: 'minecraft:block/plate' };
  const variants = (...lists: string[][]): object => ({
    variants: Object.fromEntries(lists.reduce<string[]>((all, list) => (all.length ? all.flatMap((a) => list.map((b) => `${a},${b}`)) : list), []).map((k) => [k, plate])),
  });
  const list = (name: string, values: string[]): string[] => values.map((v) => `${name}=${v}`);
  const game = testGame(pack({
    'assets/simulated/blockstates/docking_connector.json': variants(list('facing', facings), list('powered', ['true', 'false'])),
    'assets/simulated/blockstates/iron_handle.json': variants(list('axis_along_first', ['true', 'false']), list('facing', facings)),
    'assets/simulated/blockstates/auger_shaft.json': variants(list('axis', ['x', 'y', 'z']), list('east', ['true', 'false']), list('section', ['front', 'end', 'single']), list('up', ['true', 'false'])),
    'assets/create/blockstates/chute.json': variants(list('facing', ['down', 'north'])),
    'assets/create/blockstates/brass_funnel.json': variants(list('facing', facings)),
    'assets/simulated/blockstates/white_nameplate.json': variants(list('facing', facings.slice(0, 4)), list('position', ['left', 'middle', 'right', 'single'])),
  }));
  const block = (name: string): NonNullable<ReturnType<typeof game.library.block>> => game.library.block(`simulated:${name}`)!;
  const NORTHWARDS: Vec3 = [0.1, -0.4, -1];

  it('turns them like the game', () => {
    expect(placementState(block('docking_connector'), { look: NORTHWARDS, face: UP, height: 0 })).toMatchObject({ facing: 'south', powered: 'false' });
    expect(placementState(block('iron_handle'), { look: NORTHWARDS, face: DOWN, height: 0 })).toEqual({ facing: 'down', axis_along_first: 'true' });
    expect(placementState(block('iron_handle'), { look: [1, -0.4, 0.1], face: UP, height: 0 })).toEqual({ facing: 'up', axis_along_first: 'false' });
  });

  it('joins augers and nameplates in a row', () => {
    const world = new World(9);
    const editor = new Editor(world, game.library, game.looks);
    const stone = game.library.block('minecraft:stone')!;
    world.apply([-1, 0, 1].map((x) => [keyOf(x, 0, -1), { block: stone, state: {} }] as const));
    for (const x of [-1, 0, 1]) editor.place({ position: { x, y: 0, z: -1 }, face: SOUTH, look: NORTHWARDS, height: 0.5 }, block('white_nameplate'));
    // Read from the front, so the first one is on the left.
    expect([-1, 0, 1].map((x) => world.get(x, 0, 0)!.state.position)).toEqual(['left', 'middle', 'right']);

    for (const y of [2, 3, 4]) world.apply([[keyOf(0, y, 0), { block: block('auger_shaft'), state: { axis: 'y', section: 'single' } }]]);
    editor.remove({ x: 0, y: 2, z: 0 });
    editor.undo();
    editor.place({ position: { x: 0, y: 4, z: 0 }, face: UP, look: [0.1, -1, 0], height: 1 }, block('auger_shaft'));
    expect([4, 5].map((y) => world.get(0, y, 0)!.state.section)).toEqual(['middle', 'front']);

    // A funnel has to be attached to the auger, just standing next to it is not enough.
    const auger = (): Record<string, string> => world.get(0, 5, 0)!.state;
    expect(auger()).toMatchObject({ east: 'false', up: 'false' });
    const funnel = game.library.block('create:brass_funnel')!;
    editor.place({ position: { x: 0, y: 5, z: 0 }, face: EAST, look: [-1, -0.2, 0.1], height: 0.5 }, funnel);
    expect(world.get(1, 5, 0)!.state.facing).toBe('east');
    expect(auger()).toMatchObject({ east: 'true', up: 'false' });
    editor.place({ position: { x: 0, y: 5, z: 0 }, face: UP, look: [0.1, -1, 0], height: 1 }, game.library.block('create:chute')!);
    expect(auger()).toMatchObject({ east: 'true', up: 'true' });
    editor.remove({ x: 1, y: 5, z: 0 });
    expect(auger()).toMatchObject({ east: 'false', up: 'true' });
  });
});
