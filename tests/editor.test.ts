// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeEach, describe, expect, it } from 'vitest';
import type { Game } from '../src/app/game';
import { stateKey } from '../src/blocks/looks';
import { DOWN, EAST, NORTH, SOUTH, UP, type Direction, type Vec3 } from '../src/model/directions';
import { Editor } from '../src/world/editor';
import { raycast } from '../src/world/raycast';
import { restoreWorld, saveWorld } from '../src/world/save';
import { World, keyOf, positionOf } from '../src/world/world';
import { pack, testGame } from './helpers';

const TO_NORTH: Vec3 = [0.1, -0.5, -1];
const TO_EAST: Vec3 = [1, -0.5, 0.1];

describe('building', () => {
  let game: Game;
  let world: World;
  let editor: Editor;

  beforeEach(() => {
    game = testGame();
    world = new World(9);
    const plate = (id: string): { block: NonNullable<ReturnType<Game['library']['block']>>; state: object } => ({ block: game.library.block(id)!, state: {} });
    world.setPlate([plate('minecraft:white_concrete') as never, plate('minecraft:snow_block') as never]);
    editor = new Editor(world, game.library, game.looks);
  });

  const at = (x: number, y: number, z: number): string | null => {
    const cell = world.get(x, y, z);
    return cell ? stateKey(cell.block.id, cell.state).replace('minecraft:', '') : null;
  };
  const place = (id: string, x: number, y: number, z: number, face: Direction = UP, look = TO_NORTH, height = 0.2): boolean =>
    editor.place({ position: { x, y, z }, face, look, height }, game.library.block(`minecraft:${id}`)!);

  it('stands blocks on the platform, but not next to it', () => {
    expect(place('stone', 0, -1, 0)).toBe(true);
    expect(at(0, 0, 0)).toBe('stone');
    expect(place('stone', 4, -1, 4, EAST)).toBe(false);
    expect(place('stone', 0, -1, 0, DOWN)).toBe(false);
  });

  it('turns blocks the way the game does', () => {
    place('furnace', 0, -1, 0);
    place('oak_stairs', 2, -1, 0, UP, TO_EAST);
    place('oak_log', 0, 0, 0, EAST);
    expect(at(0, 0, 0)).toBe('furnace[facing=south]');
    expect(at(2, 0, 0)).toBe('oak_stairs[facing=east,half=bottom,shape=straight]');
    expect(at(1, 0, 0)).toBe('oak_log[axis=x]');
  });

  it('hangs stairs and slabs from the upper half of a side', () => {
    place('stone', 0, -1, 0);
    place('oak_slab', 0, 0, 0, SOUTH, TO_NORTH, 0.8);
    place('oak_stairs', 0, 0, 0, NORTH, [0, -0.5, 1], 0.8);
    expect(at(0, 0, 1)).toBe('oak_slab[type=top]');
    expect(at(0, 0, -1)).toBe('oak_stairs[facing=south,half=top,shape=straight]');
  });

  it('puts torches on walls', () => {
    place('stone', 0, -1, 0);
    place('torch', 0, 0, 0, SOUTH);
    place('torch', 0, 0, 0, UP);
    expect(at(0, 0, 1)).toBe('wall_torch[facing=south]');
    expect(at(0, 1, 0)).toBe('torch');
  });

  it('makes a full block out of two slabs', () => {
    place('oak_slab', 0, -1, 0);
    place('oak_slab', 0, 0, 0, UP);
    expect(at(0, 0, 0)).toBe('oak_slab[type=double]');
    expect(at(0, 1, 0)).toBeNull();
  });

  it('joins fences with each other and with full blocks', () => {
    place('oak_fence', 0, -1, 0);
    place('oak_fence', 1, -1, 0);
    place('stone', 0, -1, 1);
    expect(at(0, 0, 0)).toBe('oak_fence[east=true,north=false,south=true,west=false]');
    editor.remove({ x: 1, y: 0, z: 0 });
    expect(at(0, 0, 0)).toBe('oak_fence[east=false,north=false,south=true,west=false]');
  });

  it('bends stairs around corners', () => {
    place('oak_stairs', 0, -1, 0, UP, TO_NORTH);
    place('oak_stairs', 0, -1, -1, UP, TO_EAST);
    expect(at(0, 0, 0)).toBe('oak_stairs[facing=north,half=bottom,shape=outer_right]');
  });

  it('places and breaks both halves of a door', () => {
    place('oak_door', 0, -1, 0);
    expect(at(0, 1, 0)).toBe('oak_door[facing=north,half=upper,hinge=left,open=false]');
    const door = world.get(0, 1, 0)!;
    editor.setState({ x: 0, y: 1, z: 0 }, { ...door.state, open: 'true' });
    expect(at(0, 0, 0)).toBe('oak_door[facing=north,half=lower,hinge=left,open=true]');
    editor.remove({ x: 0, y: 1, z: 0 });
    expect(world.count).toBe(0);
  });

  it('needs room for the second half', () => {
    place('stone', 0, -1, 0);
    place('stone', 0, 0, 0);
    editor.remove({ x: 0, y: 0, z: 0 });
    expect(place('oak_door', 0, -1, 0)).toBe(false);
  });

  it('undoes and redoes, joined neighbours included', () => {
    place('oak_fence', 0, -1, 0);
    place('oak_fence', 1, -1, 0);
    editor.undo();
    expect(at(0, 0, 0)).toBe('oak_fence[east=false,north=false,south=false,west=false]');
    editor.redo();
    expect(at(0, 0, 0)).toBe('oak_fence[east=true,north=false,south=false,west=false]');
    editor.clear();
    expect(world.count).toBe(0);
    editor.undo();
    expect(world.count).toBe(2);
  });

  it('turns placed blocks with the wrench', () => {
    place('furnace', 0, -1, 0);
    editor.rotate({ x: 0, y: 0, z: 0 });
    expect(at(0, 0, 0)).toBe('furnace[facing=west]');
    place('stone', 2, -1, 0);
    expect(editor.rotate({ x: 2, y: 0, z: 0 })).toBe(false);
  });

  it('never breaks the platform', () => {
    expect(editor.remove({ x: 0, y: -1, z: 0 })).toBe(false);
    expect(at(0, -1, 0)).toBe('white_concrete');
  });

  it('finds the block and the side under the pointer', () => {
    place('oak_slab', 0, -1, 0);
    const look = (cell: Parameters<Game['looks']['get']> extends [infer B, infer S, ...unknown[]] ? { block: B; state: S } : never) => game.looks.get(cell.block, cell.state);
    expect(raycast([0.5, 5, 0.5], [0, -1, 0], world, look)).toMatchObject({ position: { x: 0, y: 0, z: 0 }, face: UP, distance: 4.5, height: 0.5 });
    expect(raycast([0.5, 0.25, 5], [0, 0, -1], world, look)).toMatchObject({ position: { x: 0, y: 0, z: 0 }, face: SOUTH, height: 0.25 });
    // Over the slab, down to the platform behind it.
    expect(raycast([0.5, 0.8, 1.2], [0, -0.4, -0.6], world, look)).toMatchObject({ position: { x: 0, y: 0, z: 0 }, face: UP });
    expect(raycast([20, 5, 20], [0, -1, 0], world, look)).toBeNull();
  });

  it('remembers a build, even when an addon is missing for a while', () => {
    const addon = pack({
      'assets/gears/blockstates/gear.json': { variants: { 'axis=x': { model: 'gears:block/gear' }, 'axis=y': { model: 'gears:block/gear' } } },
      'assets/gears/models/block/gear.json': { parent: 'minecraft:block/plain' },
    });
    const withAddon = testGame(addon);
    const gear = withAddon.library.block('gears:gear')!;
    world.apply([[keyOf(1, 2, -3), { block: gear, state: { axis: 'x' } }]]);
    const saved = JSON.parse(JSON.stringify(saveWorld(world)));

    const without = new World(5);
    restoreWorld(without, saved, game.library);
    expect(without.size).toBe(9);
    expect(without.get(1, 2, -3)!.block.id).toBe('gears:gear');
    expect(game.looks.get(without.get(1, 2, -3)!.block, {}).faces).toHaveLength(6);

    const again = new World(5);
    restoreWorld(again, saveWorld(without), withAddon.library);
    expect(again.get(1, 2, -3)).toEqual({ block: gear, state: { axis: 'x' } });
  });
});

describe('positions', () => {
  it('survive being packed into a number', () => {
    for (const p of [{ x: 0, y: 0, z: 0 }, { x: -32, y: -1, z: 31 }, { x: 40, y: 63, z: -40 }]) expect(positionOf(keyOf(p.x, p.y, p.z))).toEqual(p);
  });
});
