// SPDX-License-Identifier: GPL-3.0-or-later
import type { State } from '../model/blockstates';

/*
 * A jar tells us which block states exist, but not which one is the default or how a block turns
 * when you place it: that is Java code. The guesses below follow what mods do in practice. For
 * Minecraft and Create themselves, `data/blocks.json` lists every block where a guess would be wrong.
 */

export interface Property {
  name: string;
  values: string[];
}

/** Full value lists of common properties, shortest first. Files often leave out the "nothing" value. */
const KNOWN_VALUES: Record<string, string[][]> = {
  axis: [['x', 'z'], ['x', 'y', 'z']],
  facing: [['north', 'south', 'west', 'east'], ['down', 'north', 'south', 'west', 'east'], ['north', 'east', 'south', 'west', 'up', 'down']],
  face: [['floor', 'wall', 'ceiling']],
  half: [['top', 'bottom'], ['upper', 'lower']],
  hinge: [['left', 'right']],
  part: [['head', 'foot']],
  type: [['top', 'bottom', 'double'], ['normal', 'sticky'], ['single', 'left', 'right']],
  attachment: [['floor', 'ceiling', 'single_wall', 'double_wall']],
  leaves: [['none', 'small', 'large']],
  tilt: [['none', 'unstable', 'partial', 'full']],
  section: [['front', 'middle', 'end', 'single']],
};
const SIDES = new Set(['north', 'east', 'south', 'west']);

/** Adds the values a file does not mention, so that every state a block can have is reachable. */
export function completeProperty(name: string, mentioned: ReadonlySet<string>): Property {
  const values = [...mentioned];
  if (values.every((v) => v === 'true' || v === 'false')) return { name, values: ['true', 'false'] };
  if (SIDES.has(name)) {
    if (values.some((v) => v === 'low' || v === 'tall')) return { name, values: ['none', 'low', 'tall'] };
    if (values.some((v) => v === 'side')) return { name, values: ['up', 'side', 'none'] };
  }
  const known = KNOWN_VALUES[name]?.find((list) => values.every((v) => list.includes(v)));
  if (known) return { name, values: known };
  if (values.every((v) => /^\d+$/.test(v))) {
    // Numbers start at zero when the file only lists the interesting ones.
    const numbers = values.map(Number).sort((a, b) => a - b);
    const first = numbers[0] === 1 && !/^(layers|candles|eggs|pickles|delay|flower_amount|bites)$/.test(name) ? 0 : numbers[0];
    const last = numbers[numbers.length - 1];
    // Wide gaps are steps, such as angles, rather than values the file forgot.
    if (last - first >= numbers.length * 3) return { name, values: numbers.map(String) };
    return { name, values: Array.from({ length: last - first + 1 }, (_, i) => String(first + i)) };
  }
  return { name, values };
}

/** Preferred defaults, best first, for properties that are not true/false or numbers. */
const DEFAULTS: Record<string, string[]> = {
  axis: ['y', 'x'],
  facing: ['north', 'down'],
  face: ['floor'],
  half: ['bottom', 'lower'],
  hinge: ['left'],
  part: ['none', 'foot', 'single', 'start'],
  type: ['bottom', 'normal', 'single'],
  shape: ['straight', 'north_south', 'zo', 'retracted', 'window'],
  attachment: ['floor'],
  thickness: ['tip'],
  vertical_direction: ['up'],
  orientation: ['north_up'],
  mode: ['compare', 'load'],
  state: ['retracted'],
  slope: ['horizontal'],
  pointing: ['up'],
  target: ['wall'],
  armrests: ['both'],
  size: ['small'],
};
const NEUTRAL = ['none', 'inactive', 'default', 'standard', 'normal', 'regular', 'single', 'small', 'floor', 'empty', 'off', 'closed', 'smouldering'];

/** The value a freshly placed block most likely has. */
export function guessDefault(property: Property, all: readonly Property[]): string {
  const { name, values } = property;
  const others = (test: (p: Property) => boolean): boolean => all.some(test);
  if (values.length === 2 && values.includes('true')) {
    // Walls have a post in the middle, folding doors are drawn, and a lone tank has both of its ends.
    if (name === 'up') return String(others((p) => SIDES.has(p.name) && p.values.includes('low')));
    if (name === 'visible') return 'true';
    if (name === 'axis_along_first') return String(!others((p) => p.name === 'facing'));
    if (name === 'top' || name === 'bottom') return String(others((p) => p.name === 'shape' && p.values.includes('window')));
    return 'false';
  }
  if (SIDES.has(name) && values.includes('none')) return 'none';
  return [...(DEFAULTS[name] ?? []), ...NEUTRAL].find((v) => values.includes(v)) ?? values[0];
}

/** How a block picks its direction when placed. */
export type FacingRule =
  /** The side you click. */
  | 'face'
  /** The opposite of the side you click. */
  | 'face-opposite'
  /** Where you look, one of six ways. */
  | 'look'
  /** Towards you, one of six ways. */
  | 'toward'
  /** Where you look, turned a quarter to the right or left. */
  | 'look-cw'
  | 'look-ccw'
  /** Away from the clicked side, never up. */
  | 'hopper'
  /** The clicked wall, or where you look when clicking a floor or ceiling. */
  | 'wall-or-look'
  | 'wall-or-toward'
  /** Always the same way, however you place it. */
  | 'fixed';

export type AxisRule = 'face' | 'look' | 'look-cw' | 'fixed';

const KINETIC = /shaft|cogwheel|flywheel|clutch|gearshift|fan$|drive|gearbox|wheel|copycat/;
const LOOK_FACING = /(^|_)(door|stairs|gate|bed|hatch|layer|slope)($|_)/;
const TOWARD_FACING = /interface|fan$|deployer|saw$|drill|sail|motor|pump|loader|valve|press|mixer|bearing|shaft|dispenser|dropper|piston|crafter|generator|alternator/;

export function guessAxisRule(path: string): AxisRule {
  if (/gearbox$/.test(path)) return 'fixed';
  if (/cogwheel$|crank_wheel$/.test(path) && !/encased/.test(path)) return 'face';
  return KINETIC.test(path) ? 'look' : 'face';
}

export function guessFacingRule(path: string, properties: readonly Property[]): FacingRule {
  const facing = properties.find((p) => p.name === 'facing');
  if (!facing?.values.includes('up')) {
    if (facing?.values.includes('down')) return 'hopper';
    if (properties.some((p) => p.name === 'face')) return 'wall-or-look';
    if (/(^|_)(trapdoor|catwalk_stairs|door_step)$/.test(path)) return 'toward';
    if (LOOK_FACING.test(path) || properties.some((p) => p.name === 'hinge' || p.name === 'in_wall')) return 'look';
    if (properties.some((p) => p.name === 'shape' && p.values.includes('inner_left'))) return 'look';
    return 'toward';
  }
  if (/(^|_)(hull|connector)$/.test(path)) return 'face-opposite';
  return TOWARD_FACING.test(path) ? 'toward' : 'face';
}

/** The default state from the guesses above plus known corrections. */
export function defaultState(properties: readonly Property[], corrections: State = {}): State {
  const state: Record<string, string> = {};
  for (const p of properties) state[p.name] = corrections[p.name] ?? guessDefault(p, properties);
  return state;
}
