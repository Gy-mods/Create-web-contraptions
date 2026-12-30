// SPDX-License-Identifier: GPL-3.0-or-later
import data from '../data/kinetics.json';

/*
 * How much stress a machine causes and how much a generator can bear, for each RPM it turns with.
 * These are Create's default settings. Addons are listed in `src/data/kinetics.json` where their
 * numbers differ from Create's machine of the same name.
 */

const IMPACT: [RegExp, number][] = [
  [/(^|_)(press|crushing_wheel)$/, 8],
  [/(^|_)(mixer|millstone|turntable|deployer|mechanical_saw|mechanical_drill|mechanical_pump|mechanical_piston|\w+_pulley|backtank)$/, 4],
  [/(^|_)(mechanical|clockwork)_bearing$/, 4],
  [/(^|_)(encased_fan|mechanical_crafter|mechanical_arm|weighted_ejector)$/, 2],
  [/(^|_)(chain_conveyor|cuckoo_clock)$/, 1],
];

const CAPACITY: [RegExp, number][] = [
  [/^creative_((gear_)?motor|cogwheel)$/, 16384],
  [/^steam_engine$/, 1024],
  [/(^|_)windmill_bearing$/, 512],
  [/(^|_)large_water_wheel$/, 128],
  [/(^|_)motor$/, 64],
  [/(^|_)portable_engine$/, 64],
  [/(^|_)water_wheel$/, 32],
  [/(^|_)(hand_crank|cog_crank|crank_wheel|valve_handle)$/, 8],
];

const known = data.stress as unknown as Record<string, [impact: number, capacity: number]>;

/** The numbers of Create's machine with the same name. */
export function guessStress(id: string): [impact: number, capacity: number] {
  const path = id.slice(id.indexOf(':') + 1);
  const [impact, capacity] = [IMPACT, CAPACITY].map((table) => table.find(([test]) => test.test(path))?.[1] ?? 0);
  return [impact, capacity];
}

/** Stress in SU that a block puts on its network per RPM. */
export function impactOf(id: string): number {
  return (known[id] ?? guessStress(id))[0];
}

/** Stress in SU that a generator adds to what its network can bear, per RPM. */
export function capacityOf(id: string): number {
  return (known[id] ?? guessStress(id))[1];
}
