// SPDX-License-Identifier: GPL-3.0-or-later
import type { Block } from '../blocks/library';
import type { State } from '../model/blockstates';
import type { Axis } from '../model/directions';
import data from '../data/kinetics.json';
import { SHAPES, type ShapeName, type Sides } from './shapes';

/*
 * How each block takes part in rotation. Like the parts it is drawn with, this is known from the
 * block's name, so that variants from addons (`brass_encased_shaft`, `industrial_cogwheel`) work as
 * well. `src/data/kinetics.json` lists the known blocks for which a name is misleading.
 */

export type Cog = 'small' | 'large';

/** Ways to pass on rotation other than through shafts and cogwheels. */
export type Link =
  | 'belt'
  /** Chain drives next to each other. */
  | 'chain'
  /** Sets the speed of the large cogwheel on top. */
  | 'controller'
  | 'gantry shaft'
  | 'gantry carriage';

/** What happens between the two ends of a shaft. */
export type Gate =
  /** Lets go of the other end when powered. */
  | 'clutch'
  /** Turns the other end around when powered. */
  | 'gearshift'
  | 'inverted clutch'
  | 'inverted gearshift'
  /** Moves the other end one way or the other, depending on which of its two inputs has power. */
  | 'two inputs'
  /** Only moves the other end while it runs its program. */
  | 'sequence'
  /** Has a cogwheel around it that turns slower than the shaft, the stronger the signal. */
  | 'transmission';

export interface Kind {
  shape: ShapeName;
  cog?: Cog;
  link?: Link;
  gate?: Gate;
}

/** Entries that the menus keep in a block's state, next to those from the game. */
export const RPM = '_rpm';
export const SIGNAL = '_signal';

/** The rotation of one block state. */
export interface Kinetic {
  axis: Axis;
  /** By direction: how fast the shaft on that side turns compared to the block, 0 where there is none. */
  sides: Sides;
  cog: Cog | null;
  /** How fast the cogwheel turns compared to the block. */
  cogRatio: number;
  link: Link | null;
  /** How fast the chain of a chain drive runs compared to its shaft. */
  chainRatio: number;
  /** Set when a part turns on its own: one end of a clutch that is let go, or a loose cogwheel. */
  split: 'ends' | 'cog' | null;
}

/** First match wins. Names are matched without the namespace. */
const KINDS: [RegExp, Kind][] = [
  [/(^|_)encased_(\w+_)?large_cogwheel$/, { shape: 'encased', cog: 'large' }],
  [/(^|_)encased_(\w+_)?cogwheel$/, { shape: 'encased', cog: 'small' }],
  [/(^|_)large_(\w+_)?cogwheel$/, { shape: 'along', cog: 'large' }],
  [/(^|_)cogwheel$/, { shape: 'along', cog: 'small' }],
  [/^gantry_shaft$/, { shape: 'through', link: 'gantry shaft' }],
  [/^gantry_carriage$/, { shape: 'across', link: 'gantry carriage' }],
  [/(^|_)shaft$/, { shape: 'along' }],
  [/(^|_)configurable_gearbox$|^omni_gearbox$/, { shape: 'switched' }],
  [/(^|_)parallel_gearbox$/, { shape: 'parallel' }],
  [/(^|_)six_way_gearbox$/, { shape: 'sixWay' }],
  [/(^|_)gearbox$/, { shape: 'gearbox' }],
  [/(^|_)chain_(drive|gearshift)$/, { shape: 'along', link: 'chain' }],
  [/(^|_)chain_conveyor$/, { shape: 'upright' }],
  [/^directional_gearshift$/, { shape: 'across', gate: 'two inputs' }],
  [/(^|_)sequenced_gearshift$/, { shape: 'alongOrUpright', gate: 'sequence' }],
  [/^(inverted|inverse)_gearshift$/, { shape: 'along', gate: 'inverted gearshift' }],
  [/(^|_)gearshift$/, { shape: 'along', gate: 'gearshift' }],
  [/^inverted_clutch$/, { shape: 'along', gate: 'inverted clutch' }],
  [/(^|_)clutch$/, { shape: 'along', gate: 'clutch' }],
  [/(^|_)rotation_speed_controller$/, { shape: 'along', link: 'controller' }],
  [/^belt$/, { shape: 'belt', link: 'belt' }],

  // Generators
  [/(^|_)motor$/, { shape: 'front' }],
  [/(^|_)large_water_wheel$/, { shape: 'along' }],
  [/(^|_)water_wheel$/, { shape: 'through' }],
  [/(^|_)(hand_crank|valve_handle)$/, { shape: 'back' }],
  [/(^|_)large_crank_wheel$/, { shape: 'back', cog: 'large' }],
  [/(^|_)crank_wheel$/, { shape: 'back', cog: 'small' }],
  [/(^|_)large_cog_crank$/, { shape: 'bare', cog: 'large' }],
  [/(^|_)cog_crank$/, { shape: 'bare', cog: 'small' }],
  [/(^|_)portable_engine$/, { shape: 'front' }],
  [/(^|_)(diesel|stirling)_engine$/, { shape: 'along' }],

  // Machines
  [/(^|_)(press|rolling_mill)$/, { shape: 'through' }],
  [/(^|_)mixer$/, { shape: 'bareUpright', cog: 'small' }],
  [/(^|_)millstone$/, { shape: 'down', cog: 'small' }],
  [/(^|_)(crushing_wheel|flywheel|large_fan|brake|shear_pin|generator_coil)$/, { shape: 'along' }],
  [/(^|_)(energiser|alternator)$/, { shape: 'through' }],
  [/(^|_)mechanical_saw$/, { shape: 'saw' }],
  [/^borehead_bearing$/, { shape: 'crossed' }],
  [/^swivel_bearing$/, { shape: 'swivel' }],
  [/(^|_)(mechanical_drill|encased_fan|\w*bearing|cuckoo_clock)$/, { shape: 'back' }],
  [/(^|_)(deployer|mechanical_piston|speedometer|stressometer|fluid_valve)$/, { shape: 'across' }],
  [/(^|_)(mechanical_pump|mechanical_crafter|display_board)$/, { shape: 'bare', cog: 'small' }],
  [/(^|_)mechanical_arm$/, { shape: 'bareUpright', cog: 'small' }],
  [/(^|_)(weighted_ejector|elevator_pulley)$/, { shape: 'beside' }],
  [/(^|_)rope_pulley$/, { shape: 'along' }],
  [/(^|_)hose_pulley$/, { shape: 'right' }],
  [/(^|_)turntable$/, { shape: 'down' }],
  [/(^|_)backtank$/, { shape: 'up' }],

  // Create Aeronautics
  [/^(andesite|wooden)_propeller$/, { shape: 'back' }],
  [/^smart_propeller$/, { shape: 'standing' }],
  [/^(rope_winch|mounted_potato_cannon)$/, { shape: 'across' }],
  [/^analog_transmission$/, { shape: 'along', cog: 'small', gate: 'transmission' }],
  [/^auger_cog$/, { shape: 'along', cog: 'small' }],
  [/^(torsion_spring|wheel_mount)$/, { shape: 'back' }],
  [/^steering_wheel$/, { shape: 'standing' }],
  [/^swivel_bearing_link_block$/, { shape: 'front' }],
];

const exceptions = data.kinds as Record<string, Kind | null>;

/** What the name of a block says about its rotation. */
export function guessKind(id: string): Kind | null {
  if (id.startsWith('minecraft:')) return null;
  const path = id.slice(id.indexOf(':') + 1);
  return KINDS.find(([test]) => test.test(path))?.[1] ?? null;
}

/** The kind of a block, or null when it has nothing to do with rotation. */
export function kindOf(id: string): Kind | null {
  const known = exceptions[id];
  return known !== undefined ? known : guessKind(id);
}

const blocks = new WeakMap<Block, Kind | null>();
const states = new WeakMap<State, { block: Block; kinetic: Kinetic | null }>();

/** What a block does in a state, or null when it does not turn at all. */
export function kineticOf(block: Block, state: State): Kinetic | null {
  const seen = states.get(state);
  if (seen?.block === block) return seen.kinetic;
  let kind = blocks.get(block);
  if (kind === undefined) blocks.set(block, (kind = kindOf(block.id)));
  const kinetic = kind && describe(kind, state);
  states.set(state, { block, kinetic });
  return kinetic;
}

export function describe({ shape, cog, link, gate }: Kind, state: State): Kinetic {
  const { axis, sides } = SHAPES[shape](state);
  const powered = state.powered === 'true';
  const signal = Number(state[SIGNAL] ?? 0);
  let reversed = gate === 'gearshift' ? powered : gate === 'inverted gearshift' && !powered;
  let loose = gate === 'clutch' ? powered || state.uncoupled === 'true' || state.state === 'uncoupled'
    : gate === 'inverted clutch' ? !powered : gate === 'sequence' && (state.state ?? '0') === '0';
  if (gate === 'two inputs') {
    const [left, right] = [state.left_powered === 'true', state.right_powered === 'true'];
    loose = left === right;
    reversed = right;
  }
  const cogRatio = gate === 'transmission' && signal ? 1 - (signal + 1) / 16 : 1;
  return {
    axis,
    // The end on the positive side is the one that changes.
    sides: reversed ? sides.map((s, d) => (d % 2 ? -s : s)) : sides,
    cog: cog ?? null,
    cogRatio: cogRatio || 1,
    link: link ?? null,
    chainRatio: link === 'chain' && signal ? 1 + (signal + 1) / 16 : 1,
    split: loose ? 'ends' : cogRatio === 0 ? 'cog' : null,
  };
}
