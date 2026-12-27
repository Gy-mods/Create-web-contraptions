// SPDX-License-Identifier: GPL-3.0-or-later
import type { Pack } from './pack';

const decoder = new TextDecoder();

/**
 * All loaded packs seen as one file tree, like Minecraft's resource pack stack: when two packs have
 * the same file, the later pack wins.
 */
export class Resources {
  readonly packs: readonly Pack[];
  private readonly files = new Map<string, Uint8Array>();
  private readonly json = new Map<string, unknown>();
  /** Files that could not be read, so problems can be shown instead of hidden. */
  readonly broken = new Set<string>();

  constructor(packs: readonly Pack[]) {
    this.packs = packs;
    for (const pack of packs) for (const [path, bytes] of pack.files) this.files.set(path, bytes);
  }

  has(path: string): boolean {
    return this.files.has(path);
  }

  bytes(path: string): Uint8Array | undefined {
    return this.files.get(path);
  }

  text(path: string): string | undefined {
    const bytes = this.files.get(path);
    return bytes && decoder.decode(bytes);
  }

  /** Parsed JSON, or undefined when the file is missing or broken. */
  readJson<T>(path: string): T | undefined {
    if (this.json.has(path)) return this.json.get(path) as T | undefined;
    const text = this.text(path);
    let value: unknown;
    if (text !== undefined) {
      value = parseLenient(text);
      if (value === undefined) this.broken.add(path);
    }
    this.json.set(path, value);
    return value as T | undefined;
  }

  paths(): IterableIterator<string> {
    return this.files.keys();
  }
}

/** Parses JSON, forgiving the comments and trailing commas that some hand-written mod files have. */
export function parseLenient(text: string): unknown {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try {
    return JSON.parse(clean);
  } catch {
    try {
      return JSON.parse(stripExtras(clean));
    } catch {
      return undefined;
    }
  }
}

function stripExtras(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else if (c === ',' && /^,(\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*[}\]]/.test(text.slice(i, i + 400))) {
      continue;
    } else out += c;
  }
  return out;
}
