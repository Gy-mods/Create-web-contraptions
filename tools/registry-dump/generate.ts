// SPDX-License-Identifier: GPL-3.0-or-later
/*
 * Turns a registry dump into src/data/blocks.json. See README.md in this folder.
 *
 * The site guesses default states and placement rules from the files in a jar. This script compares
 * those guesses with what the real game does and only writes down the differences.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readJar } from '../../src/assets/jar';
import { Pack } from '../../src/assets/pack';
import { Resources } from '../../src/assets/resources';
import { Library, type Block } from '../../src/blocks/library';
import { placementState } from '../../src/blocks/placement';
import { guessAxisRule, guessDefault, guessFacingRule, type AxisRule, type FacingRule } from '../../src/blocks/properties';
import { DIRECTION_NAMES, type Direction, type Vec3 } from '../../src/model/directions';

interface Dump {
  /** `look|pitch|clicked side|upper half` for each simulated click. */
  cases: string[];
  blocks: Record<string, { def: Record<string, string>; props: Record<string, string[]>; place: string[] }>;
  items: Record<string, { block?: string; wall?: string; egg?: [number, number] }>;
  tabs: { id: string; items?: string[] }[];
}

const FACING_RULES: FacingRule[] = ['face', 'face-opposite', 'look', 'toward', 'look-cw', 'look-ccw', 'hopper', 'wall-or-look', 'wall-or-toward', 'fixed'];
const AXIS_RULES: AxisRule[] = ['face', 'look', 'look-cw', 'fixed'];
const YAW: Record<string, number> = { north: 187, south: 7, west: 97, east: -83 };

const [dumpFile, outFile, ...jars] = process.argv.slice(2);
const dump = JSON.parse(fs.readFileSync(dumpFile, 'utf8')) as Dump;
const library = new Library(new Resources(jars.map((f) => new Pack(readJar(new Uint8Array(fs.readFileSync(f)), path.basename(f))))));

const clicks = dump.cases.map((c) => {
  const [towards, pitch, side, half] = c.split('|');
  const yaw = (YAW[towards] * Math.PI) / 180;
  const p = (Number(pitch) * Math.PI) / 180;
  const look: Vec3 = [-Math.sin(yaw) * Math.cos(p), -Math.sin(p), Math.cos(yaw) * Math.cos(p)];
  return { look, face: DIRECTION_NAMES.indexOf(side as 'up') as Direction, height: half === '1' ? 0.8 : 0.2 };
});

/** What the game did for each click, or null where it refused to place the block. */
function realStates(id: string): (Record<string, string> | null)[] {
  const { def, place } = dump.blocks[id];
  return place.map((r) => {
    if (r === 'null' || r.startsWith('!') || r.includes(';')) return null;
    return { ...def, ...Object.fromEntries(r ? r.split(',').map((x) => x.split('=')) : []) };
  });
}

/** The first rule that predicts a property in every case. */
function findRule<R extends string>(block: Block, property: string, key: 'facingRule' | 'axisRule', guess: R, rules: R[]): R | null | undefined {
  const real = realStates(block.id);
  for (const rule of [guess, ...rules]) {
    Object.defineProperty(block, key, { value: rule, configurable: true });
    if (real.every((r, i) => !r || placementState(block, clicks[i])[property] === r[property])) return rule === guess ? undefined : rule;
  }
  return null;
}

const states: Record<string, Record<string, string>> = {};
const facing: Record<string, string[]> = {};
const axis: Record<string, string[]> = {};
const unsolved: string[] = [];

for (const block of library.blocks) {
  const real = dump.blocks[block.id];
  if (!real) {
    console.warn('not in the dump:', block.id);
    continue;
  }
  for (const p of block.properties) {
    const value = real.def[p.name];
    if (value === undefined || value === guessDefault(p, block.properties)) continue;
    (states[block.id] ??= {})[p.name] = value;
  }
  if (states[block.id]) Object.defineProperty(block, 'defaultState', { value: { ...block.defaultState, ...states[block.id] } });
  if (block.property('facing')) {
    const rule = findRule(block, 'facing', 'facingRule', guessFacingRule(block.path, block.properties), FACING_RULES);
    if (rule) (facing[rule] ??= []).push(block.id);
    else if (rule === null) unsolved.push(`${block.id} facing`);
  }
  if (block.property('axis')) {
    const rule = findRule(block, 'axis', 'axisRule', guessAxisRule(block.path), AXIS_RULES);
    if (rule) (axis[rule] ??= []).push(block.id);
    else if (rule === null) unsolved.push(`${block.id} axis`);
  }
}

// Blocks in the order of the creative inventory. Items come along, so both lists can use it.
const order = new Set<string>();
for (const tab of dump.tabs) {
  if (/:(search|hotbar|inventory)$/.test(tab.id)) continue;
  for (const id of tab.items ?? []) order.add(id);
}
const wall = Object.fromEntries(Object.entries(dump.items).filter(([, i]) => i.wall && i.block).map(([, i]) => [i.block!, i.wall!]));
const eggs = Object.fromEntries(Object.entries(dump.items).filter(([, i]) => i.egg).map(([id, i]) => [id, i.egg!]));

const lines = Object.entries({ order: [...order], states, facing, axis, wall, eggs })
  .map(([key, value]) => {
    const rows = Array.isArray(value) ? value.map((v) => JSON.stringify(v)) : Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
    const [open, close] = Array.isArray(value) ? '[]' : '{}';
    return `  "${key}": ${open}\n${rows.map((r) => `    ${r}`).join(',\n')}\n  ${close}`;
  });
fs.writeFileSync(outFile, `{\n${lines.join(',\n')}\n}\n`);
console.log(`${Object.keys(states).length} default states, ${Object.values(facing).flat().length} facing and ${Object.values(axis).flat().length} axis exceptions`);
if (unsolved.length) console.log('No rule fits:', unsolved.join(', '));
