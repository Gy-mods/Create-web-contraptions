// SPDX-License-Identifier: GPL-3.0-or-later
import { unzipSync } from 'fflate';
import { parse as parseToml } from 'smol-toml';
import { analyze } from './analyze';
import { titleCase } from './ids';
import type { PackData, PackInfo, PackKind } from './pack';

export const MINECRAFT_VERSION = '1.21.1';

/** Thrown with a message that can be shown to the user as it is. */
export class JarError extends Error {}

/** Texture folders that never appear on a block or item. */
const SKIPPED_TEXTURES = /^assets\/[^/]+\/textures\/(gui|particle|font|environment|painting|map|effect|mob_effect|screens|capes|trims)\//;
const WANTED = [
  /^assets\/[^/]+\/blockstates\/.+\.json$/,
  /^assets\/[^/]+\/models\/.+\.(json|obj|mtl)$/,
  /^assets\/[^/]+\/textures\/.+\.png(\.mcmeta)?$/,
  /^assets\/[^/]+\/lang\/en_us\.json$/,
];
const METADATA = ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml', 'fabric.mod.json', 'META-INF/MANIFEST.MF', 'version.json', 'pack.mcmeta'];
const NESTED = /^META-INF\/(jarjar|jars)\/[^/]+\.jar$/;
const MAX_NESTING = 3;
/** A mod's logo is usually small. Skip the odd poster-sized one. */
const MAX_LOGO = 1024 * 1024;

/** Reads the blocks, items, models and textures out of a mod jar (or a Minecraft jar). */
export function readJar(bytes: Uint8Array, fileName: string): PackData {
  const files = new Map<string, Uint8Array>();
  const root = readInto(bytes, fileName, files, 0);
  const info = describe(root, files, fileName);

  if (![...files.keys()].some((p) => p.includes('/blockstates/') || p.includes('/models/'))) {
    throw new JarError(`${info.name} has no blocks or items to show.`);
  }

  const index: PackData['index'] = [];
  let size = 0;
  for (const [path, content] of files) {
    index.push([path, size, content.length]);
    size += content.length;
  }
  const data = new Uint8Array(size);
  for (const [path, start] of index) data.set(files.get(path)!, start);
  return { info, data, index, ...analyze(files) };
}

/** Adds the useful files of a jar, and of the jars inside it. Returns the outer jar's metadata files. */
function readInto(bytes: Uint8Array, fileName: string, files: Map<string, Uint8Array>, depth: number): Map<string, Uint8Array> {
  let entries: Record<string, Uint8Array>;
  const wanted = (name: string): boolean =>
    (WANTED.some((r) => r.test(name)) && !SKIPPED_TEXTURES.test(name)) || METADATA.includes(name) || (NESTED.test(name) && depth < MAX_NESTING);
  try {
    entries = unzipSync(bytes, {
      filter: ({ name, originalSize }) => wanted(name) || (depth === 0 && /^[^/]+\.png$/.test(name) && originalSize <= MAX_LOGO),
    });
  } catch {
    if (depth > 0) return new Map();
    throw new JarError(`${fileName} is not a readable jar.`);
  }

  const metadata = new Map<string, Uint8Array>();
  const own: [string, Uint8Array][] = [];
  for (const [name, content] of Object.entries(entries)) {
    if (NESTED.test(name)) readInto(content, name, files, depth + 1);
    else if (METADATA.includes(name)) metadata.set(name, content);
    else own.push([name, content]);
  }
  // Added last, so a mod's own files win over those of the libraries it carries.
  for (const [name, content] of own) files.set(name, content);
  return metadata;
}

interface Metadata {
  id?: string;
  name?: string;
  version?: string;
  authors?: unknown;
  license?: unknown;
  description?: string;
  logo?: string;
  minecraft?: string;
}

function describe(meta: Map<string, Uint8Array>, files: Map<string, Uint8Array>, fileName: string): PackInfo {
  const decoder = new TextDecoder();
  const read = (name: string): string | undefined => {
    const bytes = meta.get(name);
    return bytes && decoder.decode(bytes);
  };

  const base = fileName.replace(/\.(jar|zip)$/i, '');
  const warnings: string[] = [];
  let kind: PackKind = 'addon';
  let found: Metadata = {};

  if (files.has('assets/minecraft/blockstates/stone.json')) {
    kind = 'minecraft';
    const version = safely(() => JSON.parse(read('version.json') ?? '{}') as { name?: string; id?: string });
    found = { id: 'minecraft', name: 'Minecraft', version: version?.name ?? version?.id };
    if (found.version && found.version !== MINECRAFT_VERSION) {
      warnings.push(`This is Minecraft ${found.version}. This site is made for ${MINECRAFT_VERSION}, so some blocks may look wrong.`);
    }
  } else {
    const toml = read('META-INF/neoforge.mods.toml') ?? read('META-INF/mods.toml');
    const fabric = read('fabric.mod.json');
    if (toml !== undefined) found = safely(() => fromToml(toml)) ?? {};
    else if (fabric !== undefined) found = safely(() => fromFabric(fabric)) ?? {};
    if (found.id === 'create') kind = 'create';
    if (found.minecraft && !acceptsVersion(found.minecraft, MINECRAFT_VERSION)) {
      warnings.push(`Made for another Minecraft version (${found.minecraft}), so some blocks may look wrong.`);
    }
  }

  // Build tools fill in the version later, through the manifest.
  let version = found.version;
  if (!version || version.includes('${')) {
    version = /^Implementation-Version:\s*(.+)$/m.exec(read('META-INF/MANIFEST.MF') ?? '')?.[1].trim();
  }

  const logo = found.logo?.replace(/^\.?\//, '');
  for (const path of [...files.keys()]) if (!path.includes('/') && path !== logo) files.delete(path);

  return {
    id: found.id || base.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'addon',
    name: found.name?.trim() || titleCase(found.id || base),
    version: version ?? '',
    authors: listOf(found.authors),
    license: listOf(found.license),
    description: (found.description ?? '').replace(/§./g, '').trim(),
    fileName,
    kind,
    warnings,
    logo: logo && files.has(logo) ? logo : undefined,
  };
}

function fromToml(text: string): Metadata {
  const toml = parseToml(text) as Record<string, unknown>;
  const mods = toml.mods;
  const mod = (Array.isArray(mods) ? mods[0] : undefined) as Record<string, unknown> | undefined;
  const id = mod && String(mod.modId ?? '');
  const dependencies = (toml.dependencies as Record<string, unknown> | undefined)?.[id ?? ''];
  const minecraft = Array.isArray(dependencies)
    ? (dependencies as Record<string, unknown>[]).find((d) => d.modId === 'minecraft')?.versionRange
    : undefined;
  return {
    id,
    name: mod?.displayName as string | undefined,
    version: mod?.version === undefined ? undefined : String(mod.version),
    authors: mod?.authors ?? toml.authors,
    license: toml.license,
    description: mod?.description as string | undefined,
    logo: (mod?.logoFile ?? toml.logoFile) as string | undefined,
    minecraft: typeof minecraft === 'string' ? minecraft : undefined,
  };
}

function fromFabric(text: string): Metadata {
  const json = JSON.parse(text) as Record<string, unknown>;
  const depends = json.depends as Record<string, unknown> | undefined;
  return {
    id: json.id as string | undefined,
    name: json.name as string | undefined,
    version: json.version as string | undefined,
    authors: json.authors,
    license: json.license,
    description: json.description as string | undefined,
    logo: typeof json.icon === 'string' ? json.icon : undefined,
    minecraft: typeof depends?.minecraft === 'string' ? depends.minecraft : undefined,
  };
}

/** Authors and licences come as a string, a list, or a list of `{ name }` objects. */
function listOf(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map((v) => (v && typeof v === 'object' ? String((v as { name?: unknown }).name ?? '') : String(v))).filter(Boolean).join(', ');
  return '';
}

function safely<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.split(/[.\-+]/).map((p) => Number.parseInt(p, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * Checks a version against the ranges mods use: Maven style (`[1.21,1.21.2)`) or Fabric style
 * (`>=1.21`, `~1.21.1`). Anything it does not understand counts as a match.
 */
export function acceptsVersion(range: string, version: string): boolean {
  const text = range.trim();
  if (!text || text === '*' || text.includes('${')) return true;

  const maven = [...text.matchAll(/([[(])\s*([^,\])]*)(,?)\s*([^\])]*)([\])])/g)];
  if (maven.length) {
    return maven.some(([, open, low, comma, high, close]) => {
      const min = low.trim();
      const max = comma ? high.trim() : min;
      if (min) {
        const c = compareVersions(version, min);
        if (c < 0 || (c === 0 && open === '(')) return false;
      }
      if (max) {
        const c = compareVersions(version, max);
        if (c > 0 || (c === 0 && close === ')')) return false;
      }
      return true;
    });
  }

  return text.split('||').some((option) =>
    option.trim().split(/\s+/).every((term) => {
      const match = /^(>=|<=|>|<|=|~|\^)?\s*v?(\d[\w.\-+]*)$/.exec(term);
      if (!match) return true;
      const [, operator = '', wanted] = match;
      if (/\.x$/i.test(wanted)) return version.startsWith(wanted.slice(0, -1));
      const c = compareVersions(version, wanted);
      if (operator === '>=') return c >= 0;
      if (operator === '<=') return c <= 0;
      if (operator === '>') return c > 0;
      if (operator === '<') return c < 0;
      if (operator === '~' || operator === '^') {
        const same = wanted.split('.').slice(0, 2).join('.');
        return c >= 0 && (version === same || version.startsWith(`${same}.`));
      }
      return c === 0;
    }));
}
