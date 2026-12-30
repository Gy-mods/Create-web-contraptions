// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { Block } from '../src/blocks/library';
import { allowed, controlOf, generatedCapacity, generatedSpeed } from '../src/kinetics/controls';
import { kineticOf } from '../src/kinetics/kinds';
import { Rotation, cogSpeed, speedAt } from '../src/kinetics/network';
import { DOWN, EAST, NORTH, SOUTH, UP, WEST, type Direction } from '../src/model/directions';
import { keyOf, type Cell } from '../src/world/world';
import recorded from './fixtures/machines.json';

/*
 * The fixture holds random machines and the speed of every block in them. They were built in the
 * real game, with Create 6.0.10 and Create Aeronautics 1.3.3, and left running for a moment.
 */
type Row = [x: number, y: number, z: number, block: string, speed: number | string, overstressed?: number];

const blocks = new Map<string, Block>();
function blockOf(id: string): Block {
  let block = blocks.get(id);
  if (!block) {
    const [namespace, path] = id.split(':');
    blocks.set(id, (block = { id, namespace, path } as Block));
  }
  return block;
}

/** `create:shaft[axis=x] 16`: a block, its state, and the value set on it. */
function cell(text: string): Cell {
  const [, id, properties = '', value] = /^([^[ ]+)(?:\[(.*?)\])?(?: (\S+))?$/.exec(text.includes(':') ? text : `create:${text}`)!;
  const block = blockOf(id);
  const state = Object.fromEntries(properties.split(',').filter(Boolean).map((p) => p.split('=')));
  const control = controlOf(block);
  return { block, state: control && value !== undefined ? { ...state, [control.key]: value } : state };
}

/** Builds a machine from lines like `0 0 0 shaft[axis=x]` and returns what each block does. */
function run(...lines: string[]) {
  const cells = lines.map((line) => {
    const [, x, y, z, text] = /^(-?\d+) (-?\d+) (-?\d+) (.*)$/.exec(line)!;
    return [keyOf(+x, +y, +z), cell(text)] as const;
  });
  const rotation = new Rotation(cells);
  const motion = (i: number) => rotation.motions.get(cells[i][0])!;
  return { rotation, motion, speeds: cells.map((_, i) => Math.round((motion(i)?.speed ?? 0) * 1000) / 1000 + 0), kinetic: (i: number) => kineticOf(cells[i][1].block, cells[i][1].state)! };
}

describe('rotation compared with the real game', () => {
  it('gives every block of the recorded machines the same speed', () => {
    const machines = recorded as unknown as Row[][];
    expect(machines.length).toBeGreaterThan(120);
    for (const rows of machines) {
      const cells = rows.map(([x, y, z, text]) => [keyOf(x, y, z), cell(text)] as const);
      const { motions } = new Rotation(cells);
      rows.forEach(([, , , text, speed, overstressed], i) => {
        const motion = motions.get(cells[i][0]);
        if (typeof speed === 'string') return;
        const { sides } = kineticOf(cells[i][1].block, cells[i][1].state)!;
        // The sides of a gearbox turn differently. The game picks the one that is driven.
        const mixed = sides.some((s) => s < 0);
        const mine = motion?.wanted ?? 0;
        const context = `${text} in ${JSON.stringify(rows)}`;
        expect(mixed ? Math.abs(mine) : mine, context).toBeCloseTo(mixed ? Math.abs(speed) : speed, 2);
        if (speed) expect(!!motion?.network?.overstressed, context).toBe(!!overstressed);
      });
    }
  });
});

describe('passing on rotation', () => {
  it('goes through shafts and doubles from large to small cogwheels', () => {
    const { speeds } = run('0 0 0 creative_motor[facing=east] 32', '1 0 0 shaft[axis=x]', '2 0 0 large_cogwheel[axis=x]', '2 1 1 cogwheel[axis=x]', '2 1 2 cogwheel[axis=x]', '3 0 0 shaft[axis=z]');
    expect(speeds).toEqual([32, 32, 32, -64, 64, 0]);
  });

  it('turns the shafts of a gearbox the way the game does', () => {
    const { motion, kinetic } = run('0 0 0 creative_motor[facing=east] 16', '1 0 0 gearbox[axis=y]', '2 0 0 shaft[axis=x]', '1 0 1 shaft[axis=z]', '1 0 -1 shaft[axis=z]');
    expect([2, 3, 4].map((i) => motion(i).speed)).toEqual([-16, 16, -16]);
    expect(([WEST, EAST, SOUTH, NORTH, UP] as Direction[]).map((d) => speedAt(motion(1), kinetic(1), d))).toEqual([16, -16, 16, -16, 0]);
  });

  it('lets go behind a powered clutch and turns around behind a powered gearshift', () => {
    const line = (middle: string) => run('0 0 0 creative_motor[facing=east] 16', `1 0 0 ${middle}`, '2 0 0 shaft[axis=x]').speeds[2];
    expect(line('clutch[axis=x,powered=false]')).toBe(16);
    expect(line('clutch[axis=x,powered=true]')).toBe(0);
    expect(line('gearshift[axis=x,powered=true]')).toBe(-16);
    expect(line('sequenced_gearshift[axis=x,state=0]')).toBe(0);
  });

  it('runs along belts and chains', () => {
    const belt = (part: string) => `belt[facing=east,part=${part},slope=horizontal]`;
    const { speeds } = run('0 0 1 creative_motor[facing=north] 16', `0 0 0 ${belt('start')}`, `1 0 0 ${belt('middle')}`, `2 0 0 ${belt('end')}`, '2 0 1 shaft[axis=z]', '1 0 1 shaft[axis=z]');
    // The belt has no shaft in the middle.
    expect(speeds).toEqual([-16, -16, -16, -16, -16, 0]);
    const chain = run('0 0 0 creative_motor[facing=up] 16', '0 1 0 encased_chain_drive[axis=y,part=start,axis_along_first=true]', '1 1 0 adjustable_chain_gearshift[axis=y,part=end,axis_along_first=true] 7');
    expect(chain.speeds[2]).toBeCloseTo(16 / 1.5);
  });

  it('sets any speed with a speed controller, both ways', () => {
    const { speeds, rotation } = run('0 0 0 creative_motor[facing=east] 16', '1 0 0 rotation_speed_controller[axis=x] -100', '1 1 0 large_cogwheel[axis=z]', '1 1 1 mechanical_press[facing=south]');
    expect(speeds).toEqual([16, 16, -100, -100]);
    // One load for both sides: the press at 100 RPM hangs on the motor at 16.
    expect(rotation.networks).toMatchObject([{ stress: 800, capacity: 16 * 16384 }]);
    expect(run('0 1 0 creative_motor[facing=south] 8', '0 1 1 large_cogwheel[axis=z]', '0 0 1 rotation_speed_controller[axis=x] 64', '1 0 1 shaft[axis=x]').speeds).toEqual([8, 8, 64, 64]);
  });

  it('gives the cogwheel around an analog transmission its own speed', () => {
    const { motion, kinetic, speeds } = run('0 0 0 creative_motor[facing=up] 32', '0 1 0 simulated:analog_transmission[axis=y] 7', '1 1 0 cogwheel[axis=y]');
    expect(cogSpeed(motion(1), kinetic(1))).toBe(16);
    expect(speeds).toEqual([32, 32, -16]);
    expect(run('0 0 0 creative_motor[facing=up] 32', '0 1 0 simulated:analog_transmission[axis=y] 15', '1 1 0 cogwheel[axis=y]').speeds[2]).toBe(0);
  });
});

describe('stress', () => {
  it('stops everything that is connected when the machines need too much', () => {
    // A water wheel bears 256 SU at 8 RPM, a press causes 64 SU at that speed.
    const press = (i: number) => `${i} 0 0 mechanical_press[facing=east]`;
    const fine = run('0 0 0 water_wheel[facing=east] 8', press(1), press(2), press(3), press(4));
    expect(fine.rotation.networks).toMatchObject([{ stress: 256, capacity: 256, overstressed: false }]);
    expect(fine.speeds[4]).toBe(8);
    const over = run('0 0 0 water_wheel[facing=east] 8', press(1), press(2), press(3), press(4), press(5));
    expect(over.rotation.networks).toMatchObject([{ stress: 320, overstressed: true }]);
    expect(over.speeds).toEqual([0, 0, 0, 0, 0, 0]);
    expect(over.motion(5).wanted).toBe(8);
    expect(over.rotation.moves).toBe(false);
  });

  it('adds up generators, and the fastest one sets the speed', () => {
    const { speeds, rotation } = run('0 0 0 water_wheel[facing=east] 8', '1 0 0 shaft[axis=x]', '2 0 0 creative_motor[facing=west] -32');
    expect(speeds).toEqual([32, 32, 32]);
    expect(rotation.networks).toMatchObject([{ capacity: 256 + 32 * 16384 }]);
  });

  it('knows generators that need something', () => {
    const { block, state } = cell('water_wheel[facing=north] 8');
    expect(generatedSpeed(block, state)).toBe(-8);
    expect(generatedCapacity(block, state)).toBe(256);
    expect(generatedSpeed(block, { facing: 'north' })).toBe(0);
    const engine = run('0 0 0 steam_engine[face=floor,facing=north] 64', '0 1 0 minecraft:air', '0 2 0 shaft[axis=x]', '1 2 0 mechanical_press[facing=east]');
    expect(engine.motion(2).speed).toBe(64);
    expect(engine.rotation.networks).toMatchObject([{ stress: 512, capacity: 16384 }]);
  });
});

describe('blocks that do not fit together', () => {
  it('jams the one placed last and lets the others run', () => {
    // Three cogwheels in a triangle: the last one would have to turn both ways.
    const { speeds, motion } = run('0 0 0 creative_motor[facing=up] 16', '0 1 0 cogwheel[axis=y]', '1 1 0 cogwheel[axis=y]', '1 2 0 shaft[axis=y]', '1 3 0 cogwheel[axis=y]', '0 3 0 cogwheel[axis=y]', '0 2 0 gearshift[axis=y,powered=true]');
    expect(speeds.slice(0, 6)).toEqual([16, 16, -16, -16, -16, 16]);
    expect(motion(6).jam).toBe('direction');
  });

  it('jams what would turn faster than 256 RPM', () => {
    const { speeds, motion } = run('0 0 0 creative_motor[facing=east] 200', '1 0 0 large_cogwheel[axis=x]', '1 1 1 cogwheel[axis=x]', '2 1 1 shaft[axis=x]');
    expect(speeds).toEqual([200, 200, 0, 0]);
    expect(motion(2).jam).toBe('speed');
    expect(motion(3).jam).toBeNull();
  });

  it('jams a second motor that turns the other way', () => {
    const { speeds, motion } = run('0 0 0 creative_motor[facing=east] 16', '1 0 0 shaft[axis=x]', '2 0 0 creative_motor[facing=west] 16');
    expect(speeds).toEqual([16, 16, 0]);
    expect(motion(2).jam).toBe('direction');
  });

  it('does not complain before anything turns', () => {
    const { motion } = run('0 0 0 large_cogwheel[axis=x]', '0 1 1 cogwheel[axis=x]', '1 0 0 shaft[axis=x]', '2 0 0 cogwheel[axis=x]', '2 1 0 cogwheel[axis=x]', '1 1 0 shaft[axis=x]', '0 1 0 cogwheel[axis=x]');
    for (let i = 0; i < 7; i++) expect(motion(i).jam).toBeNull();
  });
});

describe('what can be set', () => {
  it('only takes values that the game allows', () => {
    const control = (id: string) => controlOf(blockOf(id))!;
    expect([300, -300, 0, 12.4].map((v) => allowed(control('create:creative_motor'), v))).toEqual([256, -256, 1, 12]);
    expect([5, -5, 0].map((v) => allowed(control('create:water_wheel'), v))).toEqual([8, -8, 0]);
    expect([20, 60].map((v) => allowed(control('create:steam_engine'), v))).toEqual([16, 64]);
    expect([-3, 20].map((v) => allowed(control('create:adjustable_chain_gearshift'), v))).toEqual([0, 15]);
    expect(controlOf(blockOf('create:shaft'))).toBeNull();
    expect(controlOf(blockOf('minecraft:piston'))).toBeNull();
  });

  it('works for blocks of addons', () => {
    expect(controlOf(blockOf('createaddition:electric_motor'))).toMatchObject({ speeds: 256, standard: 32 });
    expect(kineticOf(blockOf('dndecor:red_large_industrial_cogwheel'), { axis: 'y' })).toMatchObject({ axis: 'y', cog: 'large' });
    expect(kineticOf(blockOf('unknown:golden_encased_shaft'), { axis: 'z' })!.sides).toEqual([0, 0, 1, 1, 0, 0]);
    expect(kineticOf(blockOf('unknown:golden_table'), {})).toBeNull();
    expect(kineticOf(blockOf('create:gearbox'), { axis: 'y' })!.sides[DOWN]).toBe(0);
  });
});
