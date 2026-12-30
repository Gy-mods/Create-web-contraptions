// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { Block } from '../src/blocks/library';
import { Rotation } from '../src/kinetics/network';
import { DIRECTION_NAMES, UP, type Direction, type Vec3 } from '../src/model/directions';
import type { State } from '../src/model/blockstates';
import { Rotors, restAngle, speedReading } from '../src/render/rotors';
import { Editor } from '../src/world/editor';
import { World, keyOf, positionOf } from '../src/world/world';
import { pack, testGame } from './helpers';
import recorded from './fixtures/clicks.json';

/*
 * The fixture holds right clicks and what they did, recorded in the real game with Create 6.0.10:
 * the item, the blocks that were there, where the player clicked and looked, and the new blocks.
 */
type Placed = [x: number, y: number, z: number, block: string];
type Click = [x: number, y: number, z: number, face: string, ax: number, ay: number, az: number, yaw: number, pitch: number];
const { blocks, clicks } = recorded as unknown as { blocks: Record<string, Record<string, string[]>>; clicks: [item: string, before: Placed[], clicks: Click[], after: Placed[]][] };

const game = testGame(pack(Object.fromEntries(Object.entries(blocks).map(([id, properties]) => {
  const [namespace, path] = id.split(':');
  const names = Object.entries(properties).flatMap(([name, values]) => values.map((v) => `${name}=${v}`));
  return [`assets/${namespace}/blockstates/${path}.json`, { variants: Object.fromEntries((names.length ? names : ['']).map((n) => [n, { model: 'minecraft:block/plain' }])) }];
}))));

const blockOf = (id: string): Block => game.library.block(id.includes(':') ? id : `create:${id}`)!;
function cell(text: string): { block: Block; state: State } {
  const [, id, properties = ''] = /^([^[]+)(?:\[(.*)\])?$/.exec(text)!;
  const block = blockOf(id);
  return { block, state: { ...block.defaultState, ...Object.fromEntries(properties.split(',').filter(Boolean).map((p) => p.split('='))) } };
}
/** Keeps recorded machines clear of the platform. */
const LIFT = 12;

function setUp(...before: Placed[]) {
  const world = new World(33);
  const editor = new Editor(world, game.library, game.looks);
  for (const [x, y, z, text] of before) world.apply([[keyOf(x, y + LIFT, z), cell(text)]]);
  const at = (x: number, y: number, z: number): string | undefined => {
    const there = world.get(x, y + LIFT, z);
    if (!there) return undefined;
    // Only what the game knows too.
    const names = Object.keys(blocks[there.block.id] ?? {}).sort();
    return names.length ? `${there.block.id}[${names.map((n) => `${n}=${there.state[n]}`).join(',')}]` : there.block.id;
  };
  return { world, editor, at };
}

function look(yaw: number, pitch: number): Vec3 {
  const [y, p] = [yaw, pitch].map((a) => (a * Math.PI) / 180);
  return [-Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)];
}

describe('placing blocks that turn, compared with the real game', () => {
  it('does the same for every recorded click', () => {
    expect(clicks.length).toBeGreaterThan(250);
    for (const [item, before, [first, second], after] of clicks) {
      const { world, editor, at } = setUp(...before);
      const old = new Map(world.entries());
      const spot = ([x, y, z]: Click) => ({ x, y: y + LIFT, z });
      if (item === 'create:belt_connector') {
        const belt = editor.belt(blockOf('create:belt'), spot(first), spot(second));
        if (belt instanceof Map) editor.carryOut(belt);
      } else {
        const [, , , face, ax, ay, az, yaw, pitch] = first;
        editor.place({ position: spot(first), face: DIRECTION_NAMES.indexOf(face as 'up') as Direction, height: ay, at: [ax, ay, az], look: look(yaw, pitch) }, blockOf(item));
      }
      const mine = [...world.entries()].filter(([key, now]) => old.get(key) !== now).map(([key]) => {
        const p = positionOf(key);
        return `${p.x} ${p.y - LIFT} ${p.z} ${at(p.x, p.y - LIFT, p.z)}`;
      });
      const unchanged = new Set(before.map(([x, y, z]) => `${x} ${y} ${z} ${setUp(...before).at(x, y, z)}`));
      expect(mine.filter((line) => !unchanged.has(line)).sort(), JSON.stringify([item, before, first, second])).toEqual(after.map(([x, y, z, text]) => `${x} ${y} ${z} ${setUp([x, y, z, text]).at(x, y, z)}`).sort());
    }
  });
});

describe('building with things that turn', () => {
  const DOWNWARDS: Vec3 = [0.3, -1, 0.2];

  it('lets a shaft grow from a motor, and a casing go around it', () => {
    const { editor, at } = setUp([0, 0, 0, 'creative_motor[facing=up]']);
    const click = (y: number) => ({ position: { x: 0, y: y + LIFT, z: 0 }, face: UP as Direction, height: 1, at: [0.5, 1, 0.5] as Vec3, look: [1, -0.2, 0.1] as Vec3 });
    editor.place(click(0), blockOf('shaft'));
    // Clicking the side of a shaft makes it longer at the end.
    editor.place({ ...click(1), at: [0.4, 0.9, 0.3] }, blockOf('shaft'));
    expect([1, 2].map((y) => at(0, y, 0))).toEqual(['create:shaft[axis=y]', 'create:shaft[axis=y]']);
  });

  it('does not put a large cogwheel where another one is in the way', () => {
    const { editor, at } = setUp([0, 0, 0, 'large_cogwheel[axis=y]'], [2, 0, 0, 'andesite_casing']);
    expect(editor.place({ position: { x: 2, y: LIFT, z: 0 }, face: UP, height: 1, at: [0.5, 1, 0.5], look: DOWNWARDS }, blockOf('large_cogwheel'))).toBe(true);
    expect(at(2, 1, 0)).toBe('create:large_cogwheel[axis=y]');
    const crowded = setUp([0, 0, 0, 'andesite_casing'], [1, 1, 0, 'large_cogwheel[axis=y]']);
    expect(crowded.editor.place({ position: { x: 0, y: LIFT, z: 0 }, face: UP, height: 1, at: [0.5, 1, 0.5], look: DOWNWARDS }, blockOf('large_cogwheel'))).toBe(false);
  });

  it('undoes a whole drag of the speed slider at once', () => {
    const { world, editor } = setUp([0, 0, 0, 'creative_motor[facing=up]']);
    const p = { x: 0, y: LIFT, z: 0 };
    const value = () => world.at(p)!.state._rpm;
    for (const v of [20, 30, 40]) editor.setValue(p, '_rpm', String(v), false);
    editor.setValue(p, '_rpm', '50', true);
    editor.setValue(p, '_rpm', '60', true);
    expect(value()).toBe('60');
    editor.undo();
    expect(value()).toBe('50');
    editor.undo();
    expect(value()).toBeUndefined();
    editor.redo();
    expect(value()).toBe('50');
  });

  it('joins chain drives in a row', () => {
    const { world, editor } = setUp();
    const drive = blockOf('encased_chain_drive');
    for (const x of [0, 1, 2]) editor.carryOut(new Map([[keyOf(x, 0, 0), { block: drive, state: { ...drive.defaultState, axis: 'y' } }]]));
    expect([0, 1, 2].map((x) => world.get(x, 0, 0)!.state.part)).toEqual(['start', 'middle', 'end']);
    editor.remove({ x: 1, y: 0, z: 0 });
    expect([0, 2].map((x) => world.get(x, 0, 0)!.state.part)).toEqual(['none', 'none']);
  });
});

describe('drawing parts that turn', () => {
  const spin = { axis: 'y', pivot: [0.5, 0.5, 0.5] as Vec3, by: 'block', rate: 1, rest: 'even' } as const;
  const angle = (rotors: Rotors, slot: number): number => {
    const { data } = rotors.uniforms.uAngles.value.image as { data: Float32Array };
    return (data[slot * 2] * 180) / Math.PI;
  };
  const running = (rpm: number) => new Rotation([[keyOf(0, 0, 0), { block: blockOf('creative_motor'), state: { facing: 'up', _rpm: String(rpm) } }], [keyOf(0, 1, 0), cell('shaft[axis=y]')]]);

  it('turns by six degrees per second and RPM, and goes on smoothly at another speed', () => {
    const rotors = new Rotors();
    const slot = rotors.add(cell('shaft[axis=y]'), 0, 1, 0, spin);
    expect(rotors.advance(0.5)).toBe(true);
    expect(angle(rotors, slot)).toBeCloseTo(22.5, 3);
    // Nothing moves, so there is nothing to draw.
    expect(rotors.advance(0.5)).toBe(false);
    rotors.setRotation(running(16));
    rotors.advance(1);
    expect(angle(rotors, slot)).toBeCloseTo(22.5 + 96, 3);
    rotors.setRotation(running(32));
    rotors.advance(0);
    expect(angle(rotors, slot)).toBeCloseTo(22.5 + 96, 3);
    rotors.advance(0.5);
    expect(angle(rotors, slot)).toBeCloseTo(22.5 + 96 + 96, 3);
    rotors.dispose();
  });

  it('turns every second block by half a tooth, so that cogwheels mesh', () => {
    expect([0, 1, 2].map((x) => restAngle(spin, x, 0, 0))).toEqual([22.5, 0, 22.5]);
    expect(restAngle(spin, 0, 5, 0)).toBe(22.5);
    expect(restAngle({ ...spin, rest: 'large' }, -1, 0, 0)).toBe(11.25);
  });

  it('gives slow speeds more room on the speedometer', () => {
    expect([0, 30, -100, 256].map(speedReading)).toEqual([0, 0.45, 0.75, 1.125]);
  });
});
