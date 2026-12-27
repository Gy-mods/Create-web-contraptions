// SPDX-License-Identifier: GPL-3.0-or-later
import { splitId } from './ids';
import type { PackData } from './pack';
import { parseLenient } from './resources';

interface AnyModel {
  parent?: unknown;
  textures?: Record<string, unknown>;
  overrides?: { model?: unknown }[];
  children?: Record<string, AnyModel>;
  base?: AnyModel;
  perspectives?: Record<string, AnyModel>;
}

/**
 * Finds out two things about a jar that take too long to work out again on every visit:
 *
 * - items without a name of their own. Usually an item model without a translation is only a part
 *   of another item, but some mods name their items from code.
 * - blocks and items made for other mods. Addons often bring variants for, say, another wood mod;
 *   without that mod there is nothing but missing textures to see.
 */
export function analyze(files: ReadonlyMap<string, Uint8Array>): Pick<PackData, 'unnamed' | 'needs'> {
  const decoder = new TextDecoder();
  const json = (path: string): unknown => {
    const bytes = files.get(path);
    return bytes && parseLenient(decoder.decode(bytes));
  };

  const own = new Set(['minecraft', 'create']);
  for (const path of files.keys()) {
    const match = /^assets\/([^/]+)\/(textures|models)\//.exec(path);
    if (match) own.add(match[1]);
  }

  const used = new Set<string>();
  /** Namespaces each model takes textures from, apart from the usual ones. */
  const foreign = new Map<string, Set<string>>();
  const parents = new Map<string, string>();
  const itemPaths: string[] = [];
  for (const path of files.keys()) {
    const match = /^assets\/([^/]+)\/models\/(.+)\.json$/.exec(path);
    if (!match) continue;
    const id = `${match[1]}:${match[2]}`;
    const model = json(path) as AnyModel | undefined;
    if (!model) continue;
    const names = new Set<string>();
    collect(model, used, (ns) => {
      if (!own.has(ns)) names.add(ns);
    });
    if (names.size) foreign.set(id, names);
    if (typeof model.parent === 'string') parents.set(id, full(model.parent));
    if (/^item\/[^/]+$/.test(match[2]) && !/_in_hand$/.test(match[2])) itemPaths.push(id);
  }
  const needsOf = (model: string): Set<string> => {
    const names = new Set<string>();
    for (let id: string | undefined = full(model), i = 0; id && i < 32; id = parents.get(id), i++) {
      for (const ns of foreign.get(id) ?? []) names.add(ns);
      if (!own.has(splitId(id)[0])) names.add(splitId(id)[0]);
    }
    return names;
  };

  const needs: PackData['needs'] = {};
  const add = (id: string, models: string[]): void => {
    const sets = models.map(needsOf);
    // One model that works is enough to show the block.
    if (sets.length && sets.every((s) => s.size)) needs[id] = [...sets[0]];
  };
  for (const path of files.keys()) {
    const match = /^assets\/([^/]+)\/blockstates\/(.+)\.json$/.exec(path);
    if (!match) continue;
    const text = decoder.decode(files.get(path));
    add(`${match[1]}:${match[2]}`, [...new Set([...text.matchAll(/"model"\s*:\s*"([^"]+)"/g)].map((m) => m[1]))]);
  }
  const unnamed: string[] = [];
  for (const id of itemPaths) {
    const item = id.replace(':item/', ':');
    if (needsOf(id).size && !(item in needs)) needs[item] = [...needsOf(id)];
    if (!used.has(id)) unnamed.push(item);
  }
  return { unnamed, needs };
}

/** Notes the models a model refers to, and the namespaces of its textures. */
function collect(model: AnyModel, used: Set<string>, texture: (namespace: string) => void): void {
  if (typeof model.parent === 'string') used.add(full(model.parent));
  for (const o of model.overrides ?? []) if (typeof o?.model === 'string') used.add(full(o.model));
  for (const value of Object.values(model.textures ?? {})) {
    if (typeof value === 'string' && !value.startsWith('#')) texture(splitId(value)[0]);
  }
  for (const child of [model.base, ...Object.values(model.children ?? {}), ...Object.values(model.perspectives ?? {})]) {
    if (child && typeof child === 'object') collect(child, used, texture);
  }
}

function full(id: string): string {
  return splitId(id).join(':');
}
