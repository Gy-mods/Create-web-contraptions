// SPDX-License-Identifier: GPL-3.0-or-later

/** A block's properties, such as `{ facing: 'north', half: 'top' }`. */
export type State = Readonly<Record<string, string>>;

/** One model to draw, with the rotation the blockstate file asks for. */
export interface ModelRef {
  model: string;
  x: number;
  y: number;
  uvLock: boolean;
  weight: number;
}

type Condition = (state: State) => boolean;

export interface Blockstates {
  /** Each rule contributes one model (picked at random from a weighted list) when it matches. */
  rules: { when: Condition; models: ModelRef[] }[];
  /** True for `variants` files, where only the first match counts. */
  exclusive: boolean;
  /** Every property the file mentions, with the values it mentions. */
  properties: Map<string, Set<string>>;
}

interface VariantJson {
  model?: string;
  x?: number;
  y?: number;
  uvlock?: boolean;
  weight?: number;
}

type WhenJson = Record<string, unknown>;

export interface BlockstatesJson {
  variants?: Record<string, VariantJson | VariantJson[]>;
  multipart?: { when?: WhenJson; apply: VariantJson | VariantJson[] }[];
}

export function parseBlockstates(json: BlockstatesJson): Blockstates {
  const properties = new Map<string, Set<string>>();
  const mention = (name: string, value: string): void => {
    let values = properties.get(name);
    if (!values) properties.set(name, (values = new Set()));
    values.add(value);
  };
  const rules: Blockstates['rules'] = [];

  if (json.variants) {
    for (const [key, value] of Object.entries(json.variants)) {
      const wanted = key.split(',').map((p) => p.split('=')).filter((p) => p.length === 2) as [string, string][];
      for (const [name, v] of wanted) mention(name, v);
      rules.push({ when: (s) => wanted.every(([name, v]) => s[name] === v), models: modelRefs(value) });
    }
    return { rules, exclusive: true, properties };
  }
  for (const part of json.multipart ?? []) {
    rules.push({ when: part.when ? condition(part.when, mention) : () => true, models: modelRefs(part.apply) });
  }
  return { rules, exclusive: false, properties };
}

function condition(when: WhenJson, mention: (name: string, value: string) => void): Condition {
  const nested = (list: unknown): Condition[] => (Array.isArray(list) ? list.map((w) => condition(w as WhenJson, mention)) : []);
  const tests = Object.entries(when).map(([name, value]): Condition => {
    if (name === 'OR') {
      const any = nested(value);
      return (s) => any.some((t) => t(s));
    }
    if (name === 'AND') {
      const all = nested(value);
      return (s) => all.every((t) => t(s));
    }
    let text = String(value);
    const negated = text.startsWith('!');
    if (negated) text = text.slice(1);
    const values = text.split('|');
    for (const v of values) mention(name, v);
    return (s) => values.includes(s[name]) !== negated;
  });
  return (s) => tests.every((t) => t(s));
}

function modelRefs(value: VariantJson | VariantJson[] | undefined): ModelRef[] {
  return (Array.isArray(value) ? value : [value])
    .filter((v): v is VariantJson & { model: string } => typeof v?.model === 'string')
    .map((v) => ({ model: v.model, x: v.x ?? 0, y: v.y ?? 0, uvLock: v.uvlock ?? false, weight: Math.max(1, v.weight ?? 1) }));
}

/** The models to draw for a state. `seed` picks between random alternatives. */
export function selectModels(blockstates: Blockstates, state: State, seed = 0): ModelRef[] {
  const out: ModelRef[] = [];
  for (const { when, models } of blockstates.rules) {
    if (!models.length || !when(state)) continue;
    out.push(models.length === 1 ? models[0] : pickWeighted(models, seed));
    if (blockstates.exclusive) break;
  }
  return out;
}

function pickWeighted(models: ModelRef[], seed: number): ModelRef {
  let at = seed % models.reduce((n, m) => n + m.weight, 0);
  for (const m of models) {
    at -= m.weight;
    if (at < 0) return m;
  }
  return models[0];
}

/** How many different looks random alternatives can give a state. 1 means it never varies. */
export function countAlternatives(blockstates: Blockstates, state: State): number {
  let most = 1;
  for (const { when, models } of blockstates.rules) {
    if (!when(state)) continue;
    most = Math.max(most, models.reduce((n, m) => n + m.weight, 0));
    if (blockstates.exclusive) break;
  }
  return most;
}
