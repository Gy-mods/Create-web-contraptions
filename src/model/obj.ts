// SPDX-License-Identifier: GPL-3.0-or-later
import type { Vec3 } from './directions';

export interface ObjMaterial {
  texture?: string;
  color: [number, number, number];
  emissive: boolean;
  tint: number;
}

export interface ObjFace {
  material: ObjMaterial;
  /** Three or more corners. */
  corners: { position: Vec3; uv?: [number, number]; normal?: Vec3 }[];
}

/** Reads a Wavefront OBJ file. `loadLibrary` returns the text of a referenced `.mtl` file. */
export function parseObj(text: string, loadLibrary: (name: string) => string | undefined, libraryOverride?: string): ObjFace[] {
  const positions: Vec3[] = [];
  const uvs: [number, number][] = [];
  const normals: Vec3[] = [];
  const faces: ObjFace[] = [];
  let materials = new Map<string, ObjMaterial>();
  let material: ObjMaterial | null = null;

  const useLibrary = (name: string): void => {
    const source = loadLibrary(name);
    if (source !== undefined) materials = parseMtl(source);
  };
  if (libraryOverride) useLibrary(libraryOverride);

  /** OBJ indices start at 1, and negative ones count back from the end. */
  const pick = <T>(list: T[], index: string | undefined): T | undefined => {
    const i = Number.parseInt(index ?? '', 10);
    return i > 0 ? list[i - 1] : i < 0 ? list[list.length + i] : undefined;
  };

  for (const line of lines(text)) {
    const [keyword, ...args] = line.split(/\s+/);
    const n = args.map(Number);
    switch (keyword) {
      case 'v': {
        const w = args.length > 3 && args.length !== 6 && n[3] ? n[3] : 1;
        positions.push([(n[0] || 0) / w, (n[1] || 0) / w, (n[2] || 0) / w]);
        break;
      }
      case 'vt':
        uvs.push([n[0] || 0, n[1] || 0]);
        break;
      case 'vn':
        normals.push([n[0] || 0, n[1] || 0, n[2] || 0]);
        break;
      case 'mtllib':
        if (!libraryOverride) useLibrary(args.join(' '));
        break;
      case 'usemtl':
        material = materials.get(args.join(' ')) ?? { color: [1, 1, 1], emissive: false, tint: -1 };
        break;
      case 'f': {
        const corners: ObjFace['corners'] = [];
        for (const arg of args) {
          const [p, t, m] = arg.split('/');
          const position = pick(positions, p);
          if (position) corners.push({ position, uv: pick(uvs, t), normal: pick(normals, m) });
        }
        // Faces before the first `usemtl` are guides from the modelling program. The game skips them too.
        if (corners.length >= 3 && material) faces.push({ material, corners });
        break;
      }
    }
  }
  return faces;
}

export function parseMtl(text: string): Map<string, ObjMaterial> {
  const out = new Map<string, ObjMaterial>();
  let current: ObjMaterial | null = null;
  for (const line of lines(text)) {
    const [keyword, ...args] = line.split(/\s+/);
    if (keyword === 'newmtl') {
      current = { color: [1, 1, 1], emissive: false, tint: -1 };
      out.set(args.join(' '), current);
    } else if (!current) continue;
    else if (keyword === 'map_Kd') current.texture = args[args.length - 1];
    else if (keyword === 'Kd') current.color = [Number(args[0]) || 0, Number(args[1]) || 0, Number(args[2]) || 0];
    else if (keyword === 'Ka') current.emissive = args.slice(0, 3).reduce((sum, a) => sum + (Number(a) || 0), 0) * 5 >= 1;
    else if (/^(neo)?forge_TintIndex$/.test(keyword)) current.tint = Number.parseInt(args[0], 10);
  }
  return out;
}

function* lines(text: string): Generator<string> {
  // A backslash at the end of a line continues it on the next one.
  for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const line = raw.trim();
    // Only whole lines are comments: `map_Kd #name` refers to a texture variable.
    if (line && !line.startsWith('#')) yield line;
  }
}
