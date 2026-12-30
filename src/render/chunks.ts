// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { visibleState, type Look, type Looks } from '../blocks/looks';
import type { Rotation } from '../kinetics/network';
import type { State } from '../model/blockstates';
import { positionOf, seedOf, type Cell, type Position, type World } from '../world/world';
import type { Atlas } from './atlas';
import { FaceBuffer, addBlock, type MeshSource } from './mesher';
import type { BlockMaterial, Materials } from './materials';
import type { Rotors } from './rotors';

const SIZE = 8;

interface Chunk {
  meshes: THREE.Mesh[];
  /** See-through faces, which have to be drawn in order, and the middle of each. */
  translucent: THREE.Mesh | null;
  centers: Float32Array;
  /** Places of its turning parts in the table of angles. */
  slots: number[];
}

/** Keeps the meshes of all blocks up to date, eight by eight by eight blocks at a time. */
export class Chunks implements MeshSource {
  readonly group = new THREE.Group();
  /** Blocks that reach beyond their own cell. */
  readonly oversized = new Map<number, readonly [Position, Cell]>();
  private readonly chunks = new Map<string, Chunk>();
  private readonly dirty = new Set<string>();
  /** The blocks as they were when their mesh was made. */
  private readonly drawn = new Map<number, Cell>();
  private readonly stop: () => void;
  private readonly sortedFrom = new THREE.Vector3(Infinity, 0, 0);

  constructor(
    private readonly world: World,
    private readonly looks: Looks,
    private readonly atlas: Atlas,
    private readonly materials: Materials,
    private readonly rotors: Rotors,
    private readonly onChange: () => void,
  ) {
    this.stop = world.onChange((changed) => this.mark(changed));
    this.mark(null);
  }

  cell(x: number, y: number, z: number): Cell | undefined {
    return this.world.get(x, y, z);
  }

  setRotation(rotation: Rotation): void {
    this.rotors.setRotation(rotation);
  }

  look(cell: Cell, x: number, y: number, z: number): Look {
    return this.looks.get(cell.block, cell.state, seedOf(x, y, z));
  }

  private mark(changed: readonly number[] | null): void {
    if (changed) {
      for (const key of changed) {
        const { x, y, z } = positionOf(key);
        const [before, now] = [this.drawn.get(key), this.world.get(x, y, z)];
        if (now) this.drawn.set(key, now);
        else this.drawn.delete(key);
        // Setting the speed of a motor changes nothing about its mesh.
        if (before && now && before.block === now.block && sameLook(before.state, now.state)) continue;
        this.track(key, { x, y, z });
        // Neighbours lose or gain hidden faces and corner shadows.
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) this.dirty.add(chunkOf(x + dx, y + dy, z + dz));
      }
    } else {
      for (const name of this.chunks.keys()) this.dirty.add(name);
      this.oversized.clear();
      this.drawn.clear();
      for (const [key, cell] of this.world.entries()) {
        this.drawn.set(key, cell);
        const p = positionOf(key);
        this.track(key, p);
        this.dirty.add(chunkOf(p.x, p.y, p.z));
      }
      for (let x = this.world.min; x <= this.world.max; x += 1) for (let z = this.world.min; z <= this.world.max; z += 1) this.dirty.add(chunkOf(x, -1, z));
    }
    this.onChange();
  }

  private track(key: number, p: Position): void {
    const cell = this.world.at(p);
    const bounds = cell && this.look(cell, p.x, p.y, p.z).bounds;
    if (cell && bounds && (Math.min(...bounds.min) < -0.05 || Math.max(...bounds.max) > 1.05)) this.oversized.set(key, [p, cell]);
    else this.oversized.delete(key);
  }

  /** Rebuilds changed chunks and orders see-through faces for the camera. */
  update(camera: THREE.Camera): void {
    const rebuilt = this.dirty.size > 0;
    for (const name of this.dirty) this.rebuild(name);
    this.dirty.clear();
    if (rebuilt || this.sortedFrom.distanceToSquared(camera.position) > 0.01) {
      this.sortedFrom.copy(camera.position);
      this.sort(camera.position);
    }
  }

  private rebuild(name: string): void {
    const old = this.chunks.get(name);
    if (old) {
      for (const mesh of old.meshes) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
      }
      this.rotors.remove(old.slots);
      this.chunks.delete(name);
    }

    const [cx, cy, cz] = name.split(',').map(Number);
    const slots: number[] = [];
    const target = {
      opaque: new FaceBuffer(),
      translucent: new FaceBuffer(),
      moving: {
        opaque: new FaceBuffer(true),
        translucent: new FaceBuffer(true),
        slot: (...part: Parameters<Rotors['add']>): number => {
          const slot = this.rotors.add(...part);
          slots.push(slot);
          return slot;
        },
      },
    };
    for (let y = cy * SIZE; y < (cy + 1) * SIZE; y++) {
      for (let z = cz * SIZE; z < (cz + 1) * SIZE; z++) {
        for (let x = cx * SIZE; x < (cx + 1) * SIZE; x++) {
          const cell = this.world.get(x, y, z);
          if (cell) addBlock(cell, x, y, z, this, this.atlas, target);
        }
      }
    }
    const meshes: THREE.Mesh[] = [];
    const mesh = (buffer: FaceBuffer, material: BlockMaterial, reach = 0): THREE.Mesh | null => {
      if (!buffer.count) return null;
      const m = new THREE.Mesh(buffer.toGeometry(), material);
      m.matrixAutoUpdate = false;
      // Parts can turn out of the space they take up standing still.
      m.geometry.boundingSphere!.radius += reach;
      this.group.add(m);
      meshes.push(m);
      return m;
    };
    const { opaque, translucent, moving } = this.materials;
    mesh(target.opaque, opaque);
    mesh(target.moving.opaque, moving.opaque, 1);
    mesh(target.moving.translucent, moving.translucent, 1);
    const sorted = mesh(target.translucent, translucent);
    if (meshes.length) this.chunks.set(name, { meshes, translucent: sorted, centers: new Float32Array(target.translucent.centers), slots });
  }

  /** See-through faces have to be drawn from back to front. */
  private sort(eye: THREE.Vector3): void {
    for (const { translucent, centers } of this.chunks.values()) {
      if (!translucent) continue;
      const { geometry } = translucent;
      translucent.renderOrder = 1 - geometry.boundingSphere!.center.distanceTo(eye) * 1e-3;
      const count = centers.length / 3;
      const distance = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        distance[i] = (centers[i * 3] - eye.x) ** 2 + (centers[i * 3 + 1] - eye.y) ** 2 + (centers[i * 3 + 2] - eye.z) ** 2;
      }
      const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => distance[b] - distance[a]);
      const index = geometry.index!;
      const array = index.array as Uint32Array;
      const from = (geometry.userData.index ??= array.slice()) as Uint32Array;
      order.forEach((face, i) => array.set(from.subarray(face * 6, face * 6 + 6), i * 6));
      index.needsUpdate = true;
    }
  }

  dispose(): void {
    this.stop();
    for (const { meshes } of this.chunks.values()) for (const mesh of meshes) mesh.geometry.dispose();
    this.chunks.clear();
    this.group.removeFromParent();
  }
}

/** True when two states of a block only differ in things that cannot be seen. */
function sameLook(a: State, b: State): boolean {
  if (a._group !== b._group) return false;
  const [x, y] = [visibleState(a), visibleState(b)];
  const names = Object.keys(x);
  return names.length === Object.keys(y).length && names.every((name) => x[name] === y[name]);
}

function chunkOf(x: number, y: number, z: number): string {
  return `${Math.floor(x / SIZE)},${Math.floor(y / SIZE)},${Math.floor(z / SIZE)}`;
}
