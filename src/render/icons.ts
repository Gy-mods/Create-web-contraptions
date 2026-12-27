// SPDX-License-Identifier: GPL-3.0-or-later
import { regionTransparency, type Textures } from '../assets/textures';
import type { Block, Library } from '../blocks/library';
import type { Looks } from '../blocks/looks';
import { itemTint, blockTint } from '../blocks/tints';
import { itemTemplate } from '../blocks/templates';
import type { Baker } from '../model/bake';
import type { Vec3 } from '../model/directions';
import { IDENTITY, chain, multiply, normalize, rotationX, rotationY, rotationZ, scaling, transformVector, translation, type Mat } from '../model/mat';
import type { Model, ModelLoader } from '../model/models';
import type { DisplayTransform, Quad } from '../model/types';
import { rasterize, type RasterQuad } from './rasterizer';

/** The pose of a block in the inventory, for blocks that have no item. */
const BLOCK_POSE: DisplayTransform = { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] };
const FLAT_POSE: DisplayTransform = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };

/** An inventory slot is 16 units wide. The picture is a little larger, for items that stick out. */
export const ICON_UNITS = 19;

const radians = (r: number): number => (r * 180) / Math.PI;

/** Directions of the two lights the game shines on inventory items, for blocks and for flat items. */
const LIGHTS = ((): { side: Vec3[]; front: Vec3[] } => {
  const lights: Vec3[] = [normalize([0.2, 1, -0.7]), normalize([-0.2, 1, 0.7])];
  const side = chain(
    scaling(1, -1, 1),
    rotationY(radians(1.0821041)), rotationX(radians(3.2375858)),
    rotationY(-22.5), rotationX(135),
  );
  const front = chain(rotationY(-22.5), rotationX(135));
  return { side: lights.map((l) => transformVector(side, ...l)), front: lights.map((l) => transformVector(front, ...l)) };
})();

/** Draws blocks and items the way they look in the inventory. */
export class IconRenderer {
  constructor(
    private readonly library: Library,
    private readonly models: ModelLoader,
    private readonly baker: Baker,
    private readonly textures: Textures,
    private readonly looks: Looks,
  ) {}

  item(id: string, size: number): Uint8ClampedArray<ArrayBuffer> {
    const [ns, path] = id.split(':');
    const modelId = `${ns}:item/${path}`;
    if (!this.models.exists(modelId)) return this.block(this.library.block(id), size);
    let model = this.models.get(modelId);
    model = model.gui ?? model;

    let quads: Quad[];
    if (model.shape.type === 'entity') quads = itemTemplate(id) ?? this.fallback(id);
    else quads = this.baker.bake(model);
    if (!quads.length) quads = this.fallback(id);

    const tinted = quads.flatMap((q) => {
      const tint = itemTint(id, q.tint);
      if (tint === null) return [];
      return tint ? [{ ...q, color: mix(q.color, tint) }] : [q];
    });
    return this.draw(tinted, model.display.gui ?? defaultPose(model), model.guiLight, size);
  }

  blockById(id: string, size: number): Uint8ClampedArray<ArrayBuffer> {
    return this.block(this.library.block(id), size);
  }

  /** The icon of a block's item, or the block itself when it has none. */
  block(block: Block | undefined, size: number): Uint8ClampedArray<ArrayBuffer> {
    if (!block) return new Uint8ClampedArray(size * size * 4);
    if (this.models.exists(`${block.namespace}:item/${block.path}`)) return this.item(block.id, size);
    const { faces, bounds } = this.looks.get(block, block.defaultState);
    const quads = faces.map((f) => {
      const tint = blockTint(block.id, f.tint, block.defaultState);
      return tint ? { ...f, color: mix(f.color, tint) } : f;
    });
    // Shrink things that are larger than a block, such as banners, to fit.
    const extent = Math.max(1, ...bounds.max.map((v, i) => v - bounds.min[i])) || 1;
    const scale = BLOCK_POSE.scale[0] / extent;
    const middle = bounds.max.map((v, i) => (v + bounds.min[i]) / 2 - 0.5);
    const fit = extent > 1 ? translation(-middle[0], -middle[1], -middle[2]) : IDENTITY;
    return this.draw(quads, { ...BLOCK_POSE, scale: [scale, scale, scale] }, 'side', size, fit);
  }

  private fallback(id: string): Quad[] {
    const block = this.library.block(id);
    return block ? this.looks.get(block, block.defaultState).faces : [];
  }

  private draw(quads: readonly Quad[], pose: DisplayTransform, light: 'side' | 'front', size: number, first: Mat = IDENTITY): Uint8ClampedArray<ArrayBuffer> {
    const [tx, ty, tz] = pose.translation;
    const place = chain(
      translation(tx / 16, ty / 16, tz / 16),
      rotationX(pose.rotation[0]), rotationY(pose.rotation[1]), rotationZ(pose.rotation[2]),
      scaling(...pose.scale),
      translation(-0.5, -0.5, -0.5),
      first,
    );
    const unit = (size * 16) / ICON_UNITS;
    const camera = chain(translation(size / 2, size / 2, 0), scaling(unit, -unit, unit), place);
    const lights = LIGHTS[light];
    // The game's icon shading works on normals whose y axis points down, like the screen's.
    const turn = multiply(scaling(1, -1, 1), place);

    const ready = quads.map((q): RasterQuad => {
      const n = normalize(transformVector(turn, ...q.normal));
      const lit = lights.reduce((sum, l) => sum + Math.max(0, l[0] * n[0] + l[1] * n[1] + l[2] * n[2]), 0);
      const b = Math.min(1, lit * 0.6 + 0.4);
      const c = q.color ?? [1, 1, 1];
      const texture = this.textures.get(q.texture);
      const u = [q.uv[0], q.uv[2], q.uv[4], q.uv[6]];
      const v = [q.uv[1], q.uv[3], q.uv[5], q.uv[7]];
      return {
        pos: q.pos,
        uv: q.uv,
        texture,
        color: [c[0] * b, c[1] * b, c[2] * b],
        blend: regionTransparency(texture, Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)) === 'translucent',
      };
    });
    return rasterize(ready, camera, size, size, size >= 96 ? 2 : 3);
  }
}

function defaultPose(model: Model): DisplayTransform {
  return model.shape.type === 'generated' || model.shape.type === 'fluid_container' ? FLAT_POSE : BLOCK_POSE;
}

function mix(a: Vec3 | undefined, b: Vec3): Vec3 {
  return a ? [a[0] * b[0], a[1] * b[1], a[2] * b[2]] : b;
}
