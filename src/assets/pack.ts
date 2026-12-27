// SPDX-License-Identifier: GPL-3.0-or-later

export type PackKind = 'minecraft' | 'create' | 'addon';

/** What we know about a loaded jar. */
export interface PackInfo {
  /** Mod id, or a name made from the file name when the jar does not say. */
  id: string;
  name: string;
  version: string;
  authors: string;
  license: string;
  description: string;
  fileName: string;
  kind: PackKind;
  /** Things the user should know, such as a jar made for another Minecraft version. */
  warnings: string[];
  /** Path of the mod's logo within the pack. */
  logo?: string;
}

/** A jar's useful files, packed into one buffer so it is cheap to store and to send between threads. */
export interface PackData {
  info: PackInfo;
  data: Uint8Array;
  /** Path, start and length of every file in `data`. */
  index: [path: string, start: number, length: number][];
  /** Items that probably exist although no translation names them. */
  unnamed: string[];
  /** Blocks and items that only work together with other mods, and the namespaces they need. */
  needs: Record<string, string[]>;
}

export class Pack {
  readonly info: PackInfo;
  readonly files = new Map<string, Uint8Array>();
  readonly unnamed: ReadonlySet<string>;
  readonly needs: Readonly<Record<string, readonly string[]>>;

  constructor(source: PackData) {
    this.info = source.info;
    this.unnamed = new Set(source.unnamed);
    this.needs = source.needs;
    for (const [path, start, length] of source.index) this.files.set(path, source.data.subarray(start, start + length));
  }
}
