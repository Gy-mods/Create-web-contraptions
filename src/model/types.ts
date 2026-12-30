// SPDX-License-Identifier: GPL-3.0-or-later
import type { Vec3 } from './directions';

/** One flat, textured face, ready to draw. */
export interface Quad {
  /** Four corners as xyz triples in blocks, counter-clockwise seen from the front. */
  pos: number[];
  /** Four uv pairs. 0..1 covers the whole texture, v points down. */
  uv: number[];
  /** Texture id, for example `minecraft:block/stone`. */
  texture: string;
  /** Direction the face looks at. Always a unit vector. */
  normal: Vec3;
  /** One normal per corner, for smooth OBJ models. */
  normals?: number[];
  /** Side of the block whose neighbour can hide this face, or -1 when nothing can. */
  cull: number;
  /** Index for the game's colour providers (grass, leaves, water), or -1. */
  tint: number;
  /** Fixed colour multiplier, for dyed parts such as banners. */
  color?: Vec3;
  /** False for parts that ignore directional shading, such as plants. */
  shade: boolean;
  /** False when the model turns ambient occlusion off. */
  ao: boolean;
  /** Which model element this came from; faces of one element share a hit box. */
  group: number;
  /** Overrides the transparency worked out from the texture. */
  layer?: 'solid' | 'cutout' | 'translucent';
  /** Set for parts that move while the block turns. */
  spin?: Spin;
}

/** How a part of a block moves. */
export interface Spin {
  /** It turns around this axis, through the pivot. Belts slide along instead. */
  axis: 'x' | 'y' | 'z' | 'slide';
  /** In block units. */
  pivot: Vec3;
  /**
   * What moves it: the block, its cogwheel, the shaft on one side (a direction), or something that
   * follows from the speed: the propeller of a fan, or the pointer of a gauge.
   */
  by: 'block' | 'cog' | 'fan' | 'speedometer' | 'stressometer' | 0 | 1 | 2 | 3 | 4 | 5;
  /** How fast it moves compared to that. Negative turns the other way. */
  rate: number;
  /**
   * How it stands. Teeth and shafts of every second block are turned a little, so that cogwheels
   * mesh. For belts this is where their pattern starts.
   */
  rest: 'even' | 'large' | number;
}

/** A placement in the inventory, in hand and so on, as written in model files. */
export interface DisplayTransform {
  rotation: Vec3;
  translation: Vec3;
  scale: Vec3;
}

export interface ElementFaceJson {
  uv?: [number, number, number, number];
  texture: string;
  cullface?: string;
  rotation?: number;
  tintindex?: number;
}

export interface ElementJson {
  from: Vec3;
  to: Vec3;
  rotation?: { origin?: Vec3; axis?: 'x' | 'y' | 'z'; angle?: number; rescale?: boolean };
  shade?: boolean;
  faces?: Partial<Record<string, ElementFaceJson>>;
}

/** A model file as it is on disk. */
export interface ModelJson {
  parent?: string;
  loader?: string;
  /** NeoForge's root transform. */
  transform?: unknown;
  textures?: Record<string, unknown>;
  elements?: ElementJson[];
  display?: Record<string, Partial<DisplayTransform>>;
  ambientocclusion?: boolean;
  gui_light?: 'side' | 'front';
  render_type?: string;
  /** `neoforge:obj` */
  model?: string;
  flip_v?: boolean;
  automatic_culling?: boolean;
  shade_quads?: boolean;
  emissive_ambient?: boolean;
  mtl_override?: string;
  /** `neoforge:composite` */
  children?: Record<string, ModelJson>;
  visibility?: Record<string, boolean>;
  /** `neoforge:separate_transforms` */
  base?: ModelJson;
  perspectives?: Record<string, ModelJson>;
  /** `neoforge:fluid_container` */
  fluid?: string;
  overrides?: unknown[];
}
