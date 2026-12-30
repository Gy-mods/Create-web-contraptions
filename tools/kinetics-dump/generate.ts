// SPDX-License-Identifier: GPL-3.0-or-later
/*
 * Turns recordings of the game into src/data/kinetics.json. See README.md in this folder.
 *
 * The site knows from a block's name how it turns and how much stress it causes. This script
 * compares that with what the blocks say about themselves in the game and only writes down the
 * differences.
 */
import fs from 'node:fs';
import { DIRECTIONS } from '../../src/model/directions';
import { SHAPES } from '../../src/kinetics/shapes';
import { describe, guessKind, type Cog } from '../../src/kinetics/kinds';
import { guessStress } from '../../src/kinetics/stress';

/** What the recorder writes for a block, or null for blocks that do not turn. */
interface Fact {
  cog?: string;
  impact?: number;
  capacity?: number;
  /** Class names of the block entity. Without one a block cannot turn. */
  entity?: string[];
  /** By state, for example `axis=x`: axis and shaft sides, for example `x:we`. */
  states: Record<string, string>;
}

const [outFile, ...inFiles] = process.argv.slice(2);
const facts: Record<string, Fact | null> = Object.assign({}, ...inFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as object));

/** Has a cogwheel and a shaft of different speeds, which the recorder cannot see. */
const CORRECT = new Set(['simulated:analog_transmission']);
/** These only cause stress when they carry sails, and nothing can be assembled here. */
const IDLE = /propeller_bearing$/;
/** The stress of dyed handles is that of the copper one. */
const DYED = /^create:(?!copper)\w+_valve_handle$/;

const stateOf = (text: string): Record<string, string> => Object.fromEntries(text.split(',').filter(Boolean).map((p) => p.split('=')));
const text = ({ axis, sides }: { axis: string; sides: readonly number[] }): string => `${axis}:${DIRECTIONS.filter((d) => sides[d]).map((d) => 'dunswe'[d]).join('')}`;

const kinds: Record<string, object | null> = {};
const stress: Record<string, [number, number]> = {};
const unsolved: string[] = [];

for (const id of Object.keys(facts).sort()) {
  const fact = facts[id];
  const guess = guessKind(id);
  if (!fact?.entity?.length) {
    if (guess) kinds[id] = null;
    continue;
  }
  const states = Object.entries(fact.states);
  const cog = fact.cog === 'small' || fact.cog === 'large' ? (fact.cog as Cog) : undefined;
  const right = guess && guess.cog === cog && states.every(([s, sides]) => text(describe(guess, stateOf(s))) === sides);
  if (!right && !CORRECT.has(id)) {
    const shape = Object.entries(SHAPES).find(([, fits]) => states.every(([s, sides]) => text(fits(stateOf(s))) === sides))?.[0];
    if (shape) kinds[id] = { shape, ...(cog && { cog }) };
    else {
      unsolved.push(id);
      if (guess) kinds[id] = null;
    }
  }
  const real: [number, number] = [IDLE.test(id) ? 0 : fact.impact ?? 0, fact.capacity ?? 0];
  if (!DYED.test(id) && guessStress(id).some((n, i) => n !== real[i])) stress[id] = real;
}

const rows = (o: object): string => Object.entries(o).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
fs.writeFileSync(outFile, `{\n  "kinds": {\n${rows(kinds)}\n  },\n  "stress": {\n${rows(stress)}\n  }\n}\n`);
console.log(`${Object.keys(kinds).length} blocks and ${Object.keys(stress).length} stress values differ from what their names say`);
if (unsolved.length) console.log('No shape fits:', unsolved.join(', '));
