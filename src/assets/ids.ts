// SPDX-License-Identifier: GPL-3.0-or-later

/** Splits `create:block/shaft` into namespace and path. The namespace defaults to `minecraft`. */
export function splitId(id: string): [namespace: string, path: string] {
  const colon = id.indexOf(':');
  return colon < 0 ? ['minecraft', id] : [id.slice(0, colon) || 'minecraft', id.slice(colon + 1)];
}

export function normalizeId(id: string): string {
  const [ns, path] = splitId(id);
  return `${ns}:${path}`;
}

/** `modelPath('create:block/shaft')` is `assets/create/models/block/shaft.json`. */
export function assetPath(kind: 'models' | 'blockstates' | 'textures', id: string, extension: string): string {
  const [ns, path] = splitId(id);
  return `assets/${ns}/${kind}/${path}${extension}`;
}

/** Turns `andesite_encased_shaft` into `Andesite Encased Shaft`, for blocks without a translation. */
export function titleCase(path: string): string {
  return (path.split('/').pop() ?? path)
    .split(/[_\-. ]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}
