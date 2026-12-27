// SPDX-License-Identifier: GPL-3.0-or-later
import { assetPath, splitId, titleCase } from '../assets/ids';
import type { PackInfo } from '../assets/pack';
import type { Resources } from '../assets/resources';
import { parseBlockstates, type Blockstates, type BlockstatesJson, type State } from '../model/blockstates';
import data from '../data/blocks.json';
import { completeProperty, defaultState, guessAxisRule, guessFacingRule, type AxisRule, type FacingRule, type Property } from './properties';
import { hiddenProperties } from './parts';
import { templateFor, type Template } from './templates';

/** Facts about Minecraft's and Create's own blocks that are not in their jars. See `tools/registry-dump`. */
interface BlockData {
  /** Block ids in the order of the creative inventory. */
  order: string[];
  states: Record<string, Record<string, string>>;
  facing: Partial<Record<FacingRule, string[]>>;
  axis: Partial<Record<AxisRule, string[]>>;
  /** Blocks that turn into another block on walls, such as torches. */
  wall: Record<string, string>;
}

const known = data as unknown as BlockData;
const facingRules = invert(known.facing);
const axisRules = invert(known.axis);

function invert<T extends string>(rules: Partial<Record<T, string[]>>): Map<string, T> {
  const out = new Map<string, T>();
  for (const [rule, ids] of Object.entries(rules) as [T, string[]][]) for (const id of ids) out.set(id, rule);
  return out;
}

/** Not blocks at all, or nothing to look at. */
const HIDDEN = new Set([
  'minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:moving_piston',
  // Item frames are entities that happen to have blockstate files.
  'minecraft:item_frame', 'minecraft:glow_item_frame',
]);

/** A kind of block. Its files are only read once something needs them. */
export class Block {
  readonly namespace: string;
  readonly path: string;
  private parsed?: Blockstates | null;
  private list?: Property[];
  private initial?: State;
  private builder?: Template | null;

  constructor(readonly id: string, readonly name: string, readonly pack: PackInfo, private readonly resources: Resources) {
    [this.namespace, this.path] = splitId(id);
  }

  get blockstates(): Blockstates | null {
    if (this.parsed === undefined) {
      const json = this.resources.readJson<BlockstatesJson>(assetPath('blockstates', this.id, '.json'));
      this.parsed = json ? parseBlockstates(json) : null;
    }
    return this.parsed;
  }

  /** Set for blocks the game draws from code, such as chests. */
  get template(): Template | null {
    return (this.builder ??= templateFor(this.id) ?? null);
  }

  /** The properties that change how the block looks. */
  get properties(): readonly Property[] {
    if (!this.list) {
      const own = this.template?.properties ?? hiddenProperties(this.namespace, this.path);
      const fromFile = [...(this.blockstates?.properties ?? [])].filter(([name]) => !own.some((p) => p.name === name));
      this.list = [...own, ...fromFile.map(([name, values]) => completeProperty(name, values))];
    }
    return this.list;
  }

  property(name: string): Property | undefined {
    return this.properties.find((p) => p.name === name);
  }

  get defaultState(): State {
    return (this.initial ??= defaultState(this.properties, known.states[this.id]));
  }

  get facingRule(): FacingRule {
    return facingRules.get(this.id) ?? guessFacingRule(this.path, this.properties);
  }

  get axisRule(): AxisRule {
    return axisRules.get(this.id) ?? guessAxisRule(this.path);
  }

  /** The block this one becomes on the side of another block, if any. */
  get wallBlock(): string | undefined {
    return known.wall[this.id];
  }
}

export interface Item {
  id: string;
  name: string;
  pack: PackInfo;
}

/** Everything the loaded jars add: the lists behind the Blocks and Items tabs. */
export class Library {
  readonly blocks: Block[] = [];
  readonly items: Item[] = [];
  private readonly byId = new Map<string, Block>();
  private readonly placeholders = new Map<string, Block>();

  constructor(readonly resources: Resources) {
    const names = new Map<string, string>();
    for (const path of resources.paths()) {
      if (!path.endsWith('/lang/en_us.json')) continue;
      for (const [key, value] of Object.entries(resources.readJson<Record<string, unknown>>(path) ?? {})) {
        if (typeof value === 'string') names.set(key, value);
      }
    }

    const namespaces = new Set<string>();
    for (const path of resources.paths()) {
      const match = /^assets\/([^/]+)\/textures\//.exec(path);
      if (match) namespaces.add(match[1]);
    }
    const isUsable = (id: string): boolean =>
      resources.packs.every((pack) => pack.needs[id]?.every((ns) => namespaces.has(ns)) ?? true);

    // The pack that first adds a block owns it, even if a later pack changes its looks.
    const blockOwners = new Map<string, PackInfo>();
    const itemOwners = new Map<string, PackInfo>();
    for (const pack of resources.packs) {
      for (const path of pack.files.keys()) {
        const match = /^assets\/([^/]+)\/(blockstates|models\/item)\/(.+)\.json$/.exec(path);
        if (!match) continue;
        const owners = match[2] === 'blockstates' ? blockOwners : itemOwners;
        const id = `${match[1]}:${match[3]}`;
        if (!owners.has(id)) owners.set(id, pack.info);
      }
    }

    for (const [id, pack] of blockOwners) {
      if (HIDDEN.has(id) || !isUsable(id)) continue;
      const block = new Block(id, translate(names, 'block', id) ?? titleCase(splitId(id)[1]), pack, resources);
      this.byId.set(id, block);
      this.blocks.push(block);
    }
    for (const [id, pack] of itemOwners) {
      // Many item models are only parts of others. Real items have a name, with few exceptions.
      const isUnnamed = resources.packs.some((p) => p.unnamed.has(id));
      const name = translate(names, 'item', id) ?? translate(names, 'block', id) ?? (isUnnamed ? titleCase(splitId(id)[1]) : undefined);
      if (name !== undefined && isUsable(id)) this.items.push({ id, name, pack });
    }

    const rank = new Map(known.order.map((id, i) => [id, i]));
    const packRank = new Map(resources.packs.map((p, i) => [p.info, i]));
    const compare = (a: { id: string; name: string; pack: PackInfo }, b: typeof a): number =>
      packRank.get(a.pack)! - packRank.get(b.pack)!
      // Two unranked blocks give NaN here, which falls through to their names.
      || (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)
      || a.name.localeCompare(b.name, 'en', { numeric: true });
    this.blocks.sort(compare);
    this.items.sort(compare);
  }

  block(id: string): Block | undefined {
    return this.byId.get(id);
  }

  /** Like `block`, but stands in for blocks whose addon is not loaded, so that builds survive. */
  blockOrPlaceholder(id: string): Block {
    let block = this.byId.get(id) ?? this.placeholders.get(id);
    if (!block) {
      block = new Block(id, titleCase(splitId(id)[1]), this.resources.packs[0].info, this.resources);
      this.placeholders.set(id, block);
    }
    return block;
  }
}

function translate(names: Map<string, string>, kind: 'block' | 'item', id: string): string | undefined {
  const [ns, path] = splitId(id);
  return names.get(`${kind}.${ns}.${path.replaceAll('/', '.')}`)?.replace(/§./g, '');
}
