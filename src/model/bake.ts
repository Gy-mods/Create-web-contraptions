// SPDX-License-Identifier: GPL-3.0-or-later
import { DOWN, EAST, NORTH, NORMALS, SOUTH, UP, WEST, directionFromName, nearestDirection, type Direction, type Vec3 } from './directions';
import {
  IDENTITY, around, cross, multiply, normalize, rotation, scaling, transformDirection, transformPoint, transformVector, type Mat,
} from './mat';
import { resolveTexture, type Model, type ObjSource } from './models';
import { parseObj, type ObjFace } from './obj';
import type { ElementJson, Quad } from './types';
import { bakeSprite } from './sprite';
import type { Resources } from '../assets/resources';
import type { Textures } from '../assets/textures';

export const MISSING_TEXTURE = 'missingno';

/**
 * Corner order of each face, as indices into [minX, minY, minZ, maxX, maxY, maxZ]. The first corner
 * gets the top left of the texture, then the order runs counter-clockwise.
 */
const CORNERS: Record<Direction, readonly Readonly<Vec3>[]> = {
  [DOWN]: [[0, 1, 5], [0, 1, 2], [3, 1, 2], [3, 1, 5]],
  [UP]: [[0, 4, 2], [0, 4, 5], [3, 4, 5], [3, 4, 2]],
  [NORTH]: [[3, 4, 2], [3, 1, 2], [0, 1, 2], [0, 4, 2]],
  [SOUTH]: [[0, 4, 5], [0, 1, 5], [3, 1, 5], [3, 4, 5]],
  [WEST]: [[0, 4, 2], [0, 1, 2], [0, 1, 5], [0, 4, 5]],
  [EAST]: [[3, 4, 5], [3, 1, 5], [3, 1, 2], [3, 4, 2]],
};

/** Texture coordinates (0..16) a face gets from its position when the model does not give any. */
function positionToUv(d: Direction, x: number, y: number, z: number): [number, number] {
  switch (d) {
    case DOWN: return [x, 16 - z];
    case UP: return [x, z];
    case NORTH: return [16 - x, 16 - y];
    case SOUTH: return [x, 16 - y];
    case WEST: return [z, 16 - y];
    default: return [16 - z, 16 - y];
  }
}

/** The inverse of `positionToUv`, on the plane through the middle of the block. */
function uvToPosition(d: Direction, u: number, v: number): Vec3 {
  switch (d) {
    case DOWN: return [u, 8, 16 - v];
    case UP: return [u, 8, v];
    case NORTH: return [16 - u, 16 - v, 8];
    case SOUTH: return [u, 16 - v, 8];
    case WEST: return [8, 16 - v, u];
    default: return [8, 16 - v, 16 - u];
  }
}

function defaultUv(d: Direction, from: Vec3, to: Vec3): [number, number, number, number] {
  const c = CORNERS[d];
  const box = [...from, ...to];
  const a = positionToUv(d, box[c[0][0]], box[c[0][1]], box[c[0][2]]);
  const b = positionToUv(d, box[c[2][0]], box[c[2][1]], box[c[2][2]]);
  return [a[0], a[1], b[0], b[1]];
}

function elementRotation(r: NonNullable<ElementJson['rotation']>): Mat {
  const angle = Number(r.angle) || 0;
  const axis = r.axis ?? 'y';
  if (!angle) return IDENTITY;
  const [ox, oy, oz] = (r.origin ?? [8, 8, 8]).map((v) => Number(v) / 16);
  let m = rotation(axis, angle);
  if (r.rescale) {
    const s = 1 / Math.cos((angle * Math.PI) / 180);
    m = multiply(scaling(axis === 'x' ? 1 : s, axis === 'y' ? 1 : s, axis === 'z' ? 1 : s), m);
  }
  return around(m, ox, oy, oz);
}

/** Turns JSON models, OBJ models and item sprites into quads. */
export class Baker {
  private readonly objects = new Map<string, ObjFace[]>();

  constructor(private readonly resources: Resources, private readonly textures: Textures) {}

  /**
   * Bakes a model.
   *
   * @param transform applied to the finished model, in block units.
   * @param uvLock keeps textures aligned with the world instead of turning them with the block.
   */
  bake(model: Model, transform: Mat = IDENTITY, uvLock = false, out: Quad[] = []): Quad[] {
    const { shape } = model;
    if (model.transform) transform = multiply(transform, model.transform);
    switch (shape.type) {
      case 'elements':
        for (const element of shape.elements) this.bakeElement(model, element, transform, uvLock, out);
        break;
      case 'composite':
        for (const child of shape.children) this.bake(child, transform, uvLock, out);
        break;
      case 'obj':
        this.bakeObj(model, shape.source, transform, out);
        break;
      case 'generated':
        for (let i = 0; `layer${i}` in model.textures; i++) {
          bakeSprite(this.textures.get(this.texture(model, `#layer${i}`)), i, transform, out);
        }
        break;
      case 'fluid_container':
        for (const layer of ['base', 'cover']) {
          if (layer in model.textures) bakeSprite(this.textures.get(this.texture(model, `#${layer}`)), -1, transform, out);
        }
        break;
      case 'missing':
        this.bakeMissing(out, transform);
        break;
      default:
        break;
    }
    return out;
  }

  private texture(model: Model, reference: string): string {
    return resolveTexture(model, reference) ?? MISSING_TEXTURE;
  }

  /** The purple and black cube that stands for "something is missing here". */
  bakeMissing(out: Quad[], transform: Mat = IDENTITY): void {
    const faces: ElementJson['faces'] = {};
    for (const name of ['down', 'up', 'north', 'south', 'west', 'east']) faces[name] = { texture: MISSING_TEXTURE, cullface: name };
    const model: Model = { id: MISSING_TEXTURE, shape: { type: 'missing' }, textures: {}, display: {}, ambientOcclusion: true, guiLight: 'side' };
    this.bakeElement(model, { from: [0, 0, 0], to: [16, 16, 16], faces }, transform, false, out, MISSING_TEXTURE);
  }

  private bakeElement(model: Model, element: ElementJson, transform: Mat, uvLock: boolean, out: Quad[], fixedTexture?: string): void {
    const from = element.from.map(Number) as Vec3;
    const to = element.to.map(Number) as Vec3;
    const box = [...from, ...to].map((v) => v / 16);
    const turn = element.rotation ? elementRotation(element.rotation) : IDENTITY;
    const matrix = turn === IDENTITY ? transform : transform === IDENTITY ? turn : multiply(transform, turn);
    const group = nextGroup(out);

    for (const [name, face] of Object.entries(element.faces ?? {})) {
      const d = directionFromName(name);
      if (d < 0 || !face) continue;
      const side = d as Direction;
      const [u1, v1, u2, v2] = face.uv ?? defaultUv(side, from, to);
      const steps = Math.round((face.rotation ?? 0) / 90);

      const pos: number[] = [];
      const uv: number[] = [];
      CORNERS[side].forEach(([x, y, z], i) => {
        pos.push(...transformPoint(matrix, box[x], box[y], box[z]));
        // The first corner is the top left of the texture; `rotation` moves on by one corner per 90 degrees.
        const corner = (((i + steps) % 4) + 4) % 4;
        let u = corner < 2 ? u1 : u2;
        let v = corner === 0 || corner === 3 ? v1 : v2;
        if (uvLock) [u, v] = lockUv(side, u, v, transform);
        uv.push(u / 16, v / 16);
      });

      const normal = quadNormal(pos);
      if (!normal) continue;

      const cull = directionFromName(face.cullface);
      out.push({
        pos,
        uv,
        texture: fixedTexture ?? this.texture(model, face.texture),
        normal,
        cull: cull < 0 ? -1 : transformDirection(transform, cull as Direction),
        tint: face.tintindex ?? -1,
        shade: element.shade ?? true,
        ao: model.ambientOcclusion,
        group,
        layer: layerOf(model.renderType),
      });
    }
  }

  private bakeObj(model: Model, source: ObjSource, transform: Mat, out: Quad[]): void {
    const group = nextGroup(out);
    for (const { material, corners } of this.loadObj(source)) {
      const texture = material.texture ? this.texture(model, material.texture) : MISSING_TEXTURE;
      const smooth = corners.every((c) => c.normal);
      // Polygons with more than four corners become a fan of quads.
      for (let i = 1; i + 1 < corners.length; i += 2) {
        const four = [corners[0], corners[i], corners[i + 1], corners[Math.min(i + 2, corners.length - 1)]];
        const pos = four.flatMap((c) => transformPoint(transform, ...c.position));
        const uv = four.flatMap((c, k) => {
          const [u, v] = c.uv ?? [k < 2 ? 0 : 1, k === 0 || k === 3 ? 0 : 1];
          return [u, source.flipV ? 1 - v : v];
        });
        const normals = smooth ? four.flatMap((c) => normalize(transformVector(transform, ...c.normal!))) : undefined;
        const normal = quadNormal(pos);
        if (!normal) continue;
        out.push({
          pos, uv, texture, normal, normals,
          // Like in NeoForge, the normals in the file decide this, not the shape.
          cull: source.automaticCulling ? borderSide(pos, normals ? (normals.slice(0, 3) as Vec3) : normal) : -1,
          tint: material.tint,
          color: material.color.some((c) => c !== 1) ? material.color : undefined,
          shade: source.shadeQuads && !(source.emissiveAmbient && material.emissive),
          ao: model.ambientOcclusion,
          group,
          layer: layerOf(model.renderType),
        });
      }
    }
  }

  private loadObj(source: ObjSource): ObjFace[] {
    let faces = this.objects.get(source.path);
    if (!faces) {
      const text = this.resources.text(source.path);
      const folder = source.path.slice(0, source.path.lastIndexOf('/') + 1);
      const library = (name: string): string | undefined => {
        const colon = name.indexOf(':');
        return this.resources.text(colon < 0 ? folder + name : `assets/${name.slice(0, colon)}/${name.slice(colon + 1)}`);
      };
      if (text === undefined) this.resources.broken.add(source.path);
      faces = text === undefined ? [] : parseObj(text, library, source.mtlOverride);
      this.objects.set(source.path, faces);
    }
    return faces;
  }
}

/** Maps a texture coordinate on a turned face to where an unturned face would have it. */
function lockUv(side: Direction, u: number, v: number, transform: Mat): [number, number] {
  const [x, y, z] = uvToPosition(side, u, v);
  const [px, py, pz] = transformPoint(transform, x / 16, y / 16, z / 16);
  return positionToUv(transformDirection(transform, side), px * 16, py * 16, pz * 16);
}

function layerOf(renderType: string | undefined): Quad['layer'] {
  const name = renderType?.replace(/^.*:/, '');
  return name === 'translucent' ? 'translucent' : name?.startsWith('cutout') ? 'cutout' : name === 'solid' ? 'solid' : undefined;
}

/** The direction a quad faces, or null when it has no area and can never be seen. */
export function quadNormal(p: readonly number[]): Vec3 | null {
  // The diagonals also work when two corners of a triangle coincide.
  const n = cross([p[6] - p[0], p[7] - p[1], p[8] - p[2]], [p[9] - p[3], p[10] - p[4], p[11] - p[5]]);
  if (Math.hypot(...n) < 1e-7) return null;
  const unit = normalize(n);
  // Snap tiny errors so faces along an axis are recognised as such.
  return unit.map((v) => (Math.abs(v) < 1e-5 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-5 ? Math.sign(v) : v)) as Vec3;
}

/** The block side a quad lies on exactly, or -1. */
export function borderSide(pos: readonly number[], normal: Readonly<Vec3>): Direction | -1 {
  const d = nearestDirection(...(normal as Vec3));
  const n = NORMALS[d];
  const axis = n[0] ? 0 : n[1] ? 1 : 2;
  const plane = n[axis] > 0 ? 1 : 0;
  for (let i = 0; i < 4; i++) if (Math.abs(pos[i * 3 + axis] - plane) > 1e-4) return -1;
  return d;
}

/** A number no quad in the list uses yet, to mark the quads of one element. */
export function nextGroup(out: readonly Quad[]): number {
  return out.length ? out[out.length - 1].group + 1 : 0;
}
