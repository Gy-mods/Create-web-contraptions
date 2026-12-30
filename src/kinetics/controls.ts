// SPDX-License-Identifier: GPL-3.0-or-later
import type { Block } from '../blocks/library';
import type { State } from '../model/blockstates';
import { DIRECTION_NAMES, directionFromName, isPositive, type Direction } from '../model/directions';
import { RPM, SIGNAL } from './kinds';
import { capacityOf } from './stress';

/*
 * What can be set on a block: the RPM of motors and speed controllers, whether a water wheel has
 * water, how strong the redstone signal of a gearshift is. The value is kept in the block's state.
 */

/** The fastest that anything can turn. */
export const MAX_RPM = 256;

export interface Control {
  key: typeof RPM | typeof SIGNAL;
  /** What it does for its block. */
  role: 'generator' | 'controller' | 'signal';
  /** Either every whole number from 1 to a maximum, or just these. Both turn either way. */
  speeds: number | readonly number[];
  /** The value on a block that was just placed. 0 is off. */
  standard: number;
  /** Set for generators that need something in the game, such as water: they can be switched off here. */
  needs?: string;
  /** For generators that do not get stronger with every RPM: the SU they can bear, all in all or at each of their speeds. */
  total?: number | readonly number[];
}

type Rule = Omit<Control, 'key' | 'role'>;

const GENERATORS: [RegExp, Rule][] = [
  [/^creative_((gear_)?motor|cogwheel)$/, { speeds: MAX_RPM, standard: 16 }],
  [/^basic_motor$/, { speeds: 128, standard: 64, total: 512 }],
  [/^advanced_motor$/, { speeds: MAX_RPM, standard: 64, total: 2048 }],
  [/^reinforced_motor$/, { speeds: MAX_RPM, standard: 64, total: 8192 }],
  [/(^|_)motor$/, { speeds: MAX_RPM, standard: 32 }],
  [/(^|_)large_water_wheel$/, { speeds: [4], standard: 0, needs: 'Flowing water' }],
  [/(^|_)water_wheel$/, { speeds: [8], standard: 0, needs: 'Flowing water' }],
  [/(^|_)windmill_bearing$/, { speeds: 16, standard: 0, needs: 'Sails' }],
  [/(^|_)large_cog_crank$/, { speeds: [16], standard: 0, needs: 'Someone to turn it' }],
  [/(^|_)(hand_crank|valve_handle|cog_crank|crank_wheel)$/, { speeds: [32], standard: 0, needs: 'Someone to turn it' }],
  [/^steering_wheel$/, { speeds: [16], standard: 0, needs: 'Someone to turn it' }],
  [/^steam_engine$/, { speeds: [16, 32, 48, 64], standard: 0, needs: 'Steam', total: [2048, 4096, 8192, 16384] }],
  [/(^|_)portable_engine$/, { speeds: [32, 64], standard: 0, needs: 'Fuel' }],
  [/(^|_)diesel_engine$/, { speeds: [96], standard: 0, needs: 'Fuel', total: 6144 }],
  [/(^|_)engine$/, { speeds: MAX_RPM, standard: 0, needs: 'Fuel' }],
];

const controls = new WeakMap<Block, Control | null>();

/** What can be set on a block, or null. */
export function controlOf(block: Block): Control | null {
  let control = controls.get(block);
  if (control === undefined) controls.set(block, (control = find(block)));
  return control;
}

function find({ namespace, path }: Block): Control | null {
  if (namespace === 'minecraft') return null;
  if (/(^|_)(rotation|omni)_speed_controller$/.test(path)) return { key: RPM, role: 'controller', speeds: MAX_RPM, standard: 16 };
  if (/(^|_)chain_gearshift$|^analog_transmission$/.test(path)) return { key: SIGNAL, role: 'signal', speeds: 15, standard: 0 };
  const rule = GENERATORS.find(([test]) => test.test(path))?.[1];
  return rule ? { key: RPM, role: 'generator', ...rule } : null;
}

/** The value set on a block. Positive speeds turn to the left, seen from the front. */
export function valueOf(control: Control, state: State): number {
  const value = Number(state[control.key] ?? control.standard);
  return Number.isFinite(value) ? value : control.standard;
}

/** The nearest value that can be set. */
export function allowed(control: Control, value: number): number {
  const { speeds } = control;
  const size = Math.abs(Math.round(value));
  if (control.role === 'signal') return Math.min(15, Math.max(0, Math.round(value)));
  if (!size) return control.needs ? 0 : 1;
  const nearest = typeof speeds === 'number'
    ? Math.min(speeds, size)
    : speeds.reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a));
  return value < 0 ? -nearest : nearest;
}

/** The speed that a generator makes, around the positive end of its axis. */
export function generatedSpeed(block: Block, state: State): number {
  const control = controlOf(block);
  if (control?.role !== 'generator') return 0;
  const value = valueOf(control, state);
  const facing = directionFromName(state.facing);
  return (facing >= 0 && !isPositive(facing as Direction) ? -value : value) || 0;
}

/** The stress in SU that a generator can bear at the speed it is set to. */
export function generatedCapacity(block: Block, state: State): number {
  const control = controlOf(block);
  if (control?.role !== 'generator') return 0;
  const speed = Math.abs(valueOf(control, state));
  const { total, speeds } = control;
  if (!speed) return 0;
  if (total === undefined) return capacityOf(block.id) * speed;
  return typeof total === 'number' ? total : total[(speeds as readonly number[]).indexOf(speed)] ?? 0;
}

/** The side from which directions are described: the end of the shaft, or the front. */
export function frontOf(state: State): Direction | null {
  const facing = DIRECTION_NAMES.indexOf(state.facing as (typeof DIRECTION_NAMES)[number]);
  return facing < 0 ? null : (facing as Direction);
}
