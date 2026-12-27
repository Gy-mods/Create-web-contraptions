// SPDX-License-Identifier: GPL-3.0-or-later
import { assetPath, normalizeId } from '../assets/ids';
import type { Resources } from '../assets/resources';
import type { Mat } from './mat';
import { parseRootTransform } from './rootTransform';
import type { DisplayTransform, ElementJson, ModelJson } from './types';

export interface ObjSource {
  path: string;
  flipV: boolean;
  automaticCulling: boolean;
  shadeQuads: boolean;
  emissiveAmbient: boolean;
  mtlOverride?: string;
}

/** What a model draws, after following its parents. */
export type Shape =
  /** Nothing. Usually the game draws this block from code instead. */
  | { type: 'empty' }
  | { type: 'missing' }
  | { type: 'elements'; elements: ElementJson[] }
  /** A flat item sprite made from the `layer0`, `layer1`, … textures. */
  | { type: 'generated' }
  /** Drawn by the game's code: chests, beds, shields. */
  | { type: 'entity' }
  | { type: 'obj'; source: ObjSource }
  | { type: 'composite'; children: Model[] }
  | { type: 'fluid_container'; fluid: string };

export interface Model {
  id: string;
  shape: Shape;
  /** Texture variables from the whole parent chain. Values may point at other variables. */
  textures: Record<string, string>;
  display: Record<string, DisplayTransform>;
  ambientOcclusion: boolean;
  guiLight: 'side' | 'front';
  renderType?: string;
  /** Applied to the whole model before anything else. */
  transform?: Mat;
  /** Replacement model for the inventory icon, from `neoforge:separate_transforms`. */
  gui?: Model;
}

const MAX_PARENTS = 64;

/** Reads model files and follows their `parent` links. */
export class ModelLoader {
  private readonly cache = new Map<string, Model>();

  constructor(private readonly resources: Resources) {}

  exists(id: string): boolean {
    return this.resources.has(assetPath('models', id, '.json'));
  }

  json(id: string): ModelJson | undefined {
    return this.resources.readJson<ModelJson>(assetPath('models', id, '.json'));
  }

  get(id: string): Model {
    const key = normalizeId(id);
    let model = this.cache.get(key);
    if (!model) {
      model = this.resolve(key, this.json(key));
      this.cache.set(key, model);
    }
    return model;
  }

  /** Follows the parents of a model that may be written inline in another file. */
  private resolve(id: string, json: ModelJson | undefined): Model {
    const links: { id: string; json: ModelJson }[] = [];
    let builtin: 'generated' | 'entity' | undefined;
    let missing = false;

    let nextId = id;
    let next = json;
    const seen = new Set<string>();
    for (let i = 0; i < MAX_PARENTS; i++) {
      if (/^minecraft:builtin\//.test(nextId)) {
        builtin = nextId.endsWith('/generated') ? 'generated' : nextId.endsWith('/entity') ? 'entity' : undefined;
        break;
      }
      if (!next || typeof next !== 'object') {
        missing = true;
        break;
      }
      links.push({ id: nextId, json: next });
      if (typeof next.parent !== 'string') break;
      nextId = normalizeId(next.parent);
      if (seen.has(nextId)) break;
      seen.add(nextId);
      next = this.json(nextId);
    }

    const textures: Record<string, string> = {};
    const display: Record<string, DisplayTransform> = {};
    let ambientOcclusion: boolean | undefined;
    let guiLight: 'side' | 'front' | undefined;
    let renderType: string | undefined;
    let transform: unknown;
    for (const { json: j } of links) {
      for (const [name, value] of Object.entries(j.textures ?? {})) {
        const text = textureValue(value);
        if (text !== undefined && !(name in textures)) textures[name] = text;
      }
      for (const [name, value] of Object.entries(j.display ?? {})) {
        if (!(name in display) && value && typeof value === 'object') display[name] = displayTransform(value);
      }
      ambientOcclusion ??= j.ambientocclusion;
      guiLight ??= j.gui_light;
      renderType ??= j.render_type;
      transform ??= j.transform;
    }

    const model: Model = {
      id,
      shape: { type: 'empty' },
      textures,
      display,
      ambientOcclusion: ambientOcclusion ?? true,
      guiLight: guiLight ?? (builtin === 'generated' ? 'front' : 'side'),
      renderType,
      transform: transform === undefined ? undefined : (parseRootTransform(transform) ?? undefined),
    };

    // A custom loader anywhere in the chain wins over plain elements, as in NeoForge.
    const custom = links.find((l) => l.json.loader);
    if (custom && this.applyLoader(model, custom.id, custom.json)) return model;

    const withElements = links.find((l) => Array.isArray(l.json.elements) && l.json.elements.length > 0);
    if (withElements) model.shape = { type: 'elements', elements: withElements.json.elements! };
    else if (builtin) model.shape = { type: builtin };
    else if (missing) model.shape = { type: 'missing' };
    return model;
  }

  /** Handles the model loaders NeoForge (and Forge before it) adds. False for unknown ones. */
  private applyLoader(model: Model, id: string, json: ModelJson): boolean {
    const name = json.loader!.replace(/^(neo)?forge:/, '');
    const inline = (part: string, child: ModelJson): Model => {
      const resolved = this.resolve(`${id}#${part}`, child);
      resolved.textures = { ...model.textures, ...resolved.textures };
      return resolved;
    };
    switch (name) {
      case 'obj':
        if (!json.model) return false;
        model.shape = {
          type: 'obj',
          source: {
            path: resourcePath(json.model),
            flipV: json.flip_v ?? false,
            automaticCulling: json.automatic_culling ?? true,
            shadeQuads: json.shade_quads ?? true,
            emissiveAmbient: json.emissive_ambient ?? true,
            mtlOverride: json.mtl_override,
          },
        };
        return true;
      case 'composite':
        model.shape = {
          type: 'composite',
          children: Object.entries(json.children ?? {})
            .filter(([part]) => json.visibility?.[part] !== false)
            .map(([part, child]) => inline(part, child)),
        };
        return true;
      case 'separate_transforms': {
        if (!json.base) return false;
        const base = inline('base', json.base);
        model.shape = base.shape;
        model.textures = base.textures;
        model.display = { ...base.display, ...model.display };
        const gui = json.perspectives?.gui;
        if (gui) {
          model.gui = inline('gui', gui);
          model.gui.display = { ...model.display, ...model.gui.display };
        }
        return true;
      }
      case 'item_layers':
        model.shape = { type: 'generated' };
        return true;
      case 'fluid_container':
      case 'bucket':
        model.shape = { type: 'fluid_container', fluid: normalizeId(json.fluid ?? 'empty') };
        model.guiLight = 'front';
        return true;
      case 'empty':
        model.shape = { type: 'empty' };
        return true;
      default:
        return false;
    }
  }
}

/** Follows `#variable` links in a model's textures. Returns null when one is not defined. */
export function resolveTexture(model: Model, reference: string): string | null {
  let ref = reference;
  for (let i = 0; i < 32; i++) {
    const name = ref.startsWith('#') ? ref.slice(1) : i === 0 ? ref : null;
    // The first lookup may omit the `#`. After that, a plain name is the texture itself.
    if (name === null) return normalizeId(ref);
    const value = model.textures[name];
    if (value === undefined) return i === 0 && /[:/]/.test(name) ? normalizeId(name) : null;
    ref = value;
  }
  return null;
}

/** `create:models/block/x.obj` is `assets/create/models/block/x.obj`. */
function resourcePath(id: string): string {
  const [ns, path] = normalizeId(id).split(':');
  return `assets/${ns}/${path}`;
}

function textureValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'sprite' in value && typeof value.sprite === 'string') return value.sprite;
  return undefined;
}

function displayTransform(json: Partial<DisplayTransform>): DisplayTransform {
  const vec = (v: unknown, fallback: number, limit: number): [number, number, number] => {
    const a = Array.isArray(v) ? v : [];
    const at = (i: number): number => {
      const n = Number(a[i] ?? fallback);
      return Number.isFinite(n) ? Math.max(-limit, Math.min(limit, n)) : fallback;
    };
    return [at(0), at(1), at(2)];
  };
  return {
    rotation: vec(json.rotation, 0, 1e6),
    // The game clamps these two as well.
    translation: vec(json.translation, 0, 80),
    scale: vec(json.scale, 1, 4),
  };
}
