// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { kineticOf, type Kinetic } from '../kinetics/kinds';
import { cogSpeed, speedAt, type Motion, type Rotation } from '../kinetics/network';
import type { Direction } from '../model/directions';
import type { Spin } from '../model/types';
import { keyOf, type Cell } from '../world/world';

/*
 * The angle of every part that turns, for the graphics card. Meshes only say which angle belongs to
 * which part, so nothing has to be rebuilt while machines run.
 */

const WIDTH = 256;
/** One RPM is this many degrees per second. */
const DEGREES = 6;
/** A belt has moved by one pattern after this many degrees of its pulley at the same speed. */
const BELT = 151.2;
/** How far a gauge's pointer gets on its way within a game tick, a twentieth of a second. */
const POINTER = 0.125;
const FAST = 100;
const MEDIUM = 30;
const LIMIT = 256;

/** Gears that turn together, with the time they have been turning. */
interface Train {
  /** Degrees that a part with 1 RPM has turned so far. */
  phase: number;
}

interface Slot {
  key: number;
  spin: Spin;
  kinetic: Kinetic | null;
  /** Degrees. */
  rest: number;
  speed: number;
  train: Train | null;
  /** Where a gauge's pointer wants to be, from 0 to about 1. */
  target: number;
  warm: boolean;
}

/** How a part stands while nothing moves it, in degrees. Every second block is turned by half a tooth. */
export function restAngle({ rest, axis }: Spin, x: number, y: number, z: number): number {
  if (typeof rest === 'number') return axis === 'slide' ? 0 : rest;
  const sum = (axis === 'x' ? 0 : x) + (axis === 'y' ? 0 : y) + (axis === 'z' ? 0 : z);
  return sum % 2 === 0 ? 22.5 : rest === 'large' ? 11.25 : 0;
}

/** Where the pointer of a speedometer stands: slow speeds get more room than fast ones. */
export function speedReading(speed: number): number {
  const v = Math.abs(speed);
  const mix = (from: number, to: number, t: number): number => from + (to - from) * t;
  if (v < MEDIUM) return mix(0, 0.45, v / MEDIUM);
  return v < FAST ? mix(0.45, 0.75, (v - MEDIUM) / (FAST - MEDIUM)) : mix(0.75, 1.125, (v - FAST) / (LIMIT - FAST));
}

/** Where the pointer of a stressometer stands: 1 is as much as the generators can bear. */
export function stressReading({ speed, network }: Motion): number {
  if (!network) return 0;
  if (network.overstressed) return 1.125;
  return speed && network.capacity ? network.stress / network.capacity : 0;
}

export class Rotors {
  private slots: (Slot | null)[] = [];
  private free: number[] = [];
  private data = new Float32Array(0);
  private texture = this.allocate(1);
  readonly uniforms = { uAngles: { value: this.texture as THREE.Texture } };

  private rotation: Rotation | null = null;
  private trains = new Map<number, Train>();
  /** Where the pointers of gauges are, by position. */
  private readonly pointers = new Map<number, number>();
  private settled = true;
  private dirty = true;

  private allocate(rows: number): THREE.DataTexture {
    const before = this.data;
    this.data = new Float32Array(WIDTH * rows * 2);
    this.data.set(before.subarray(0, this.data.length));
    const texture = new THREE.DataTexture(this.data, WIDTH, rows, THREE.RGFormat, THREE.FloatType);
    texture.needsUpdate = true;
    return texture;
  }

  /** Reserves a place for one moving part of a block. */
  add(cell: Cell, x: number, y: number, z: number, spin: Spin): number {
    const key = keyOf(x, y, z);
    const slot: Slot = {
      key, spin, kinetic: kineticOf(cell.block, cell.state), rest: restAngle(spin, x, y, z), speed: 0, train: null, target: 0, warm: false,
    };
    const number = this.free.pop() ?? this.slots.length;
    this.slots[number] = slot;
    if (number * 2 >= this.data.length) {
      this.texture.dispose();
      this.texture = this.allocate(Math.ceil((number + 1) / WIDTH) * 2);
      this.uniforms.uAngles.value = this.texture;
    }
    this.connect(slot);
    this.dirty = true;
    return number;
  }

  remove(numbers: readonly number[]): void {
    for (const n of numbers) {
      this.slots[n] = null;
      this.free.push(n);
    }
  }

  /** Takes over new speeds. Parts go on from where they are instead of jumping. */
  setRotation(rotation: Rotation): void {
    const before = this.rotation;
    const old = this.trains;
    this.trains = new Map();
    this.rotation = rotation;
    for (const [key, motion] of rotation.motions) {
      const was = before?.motions.get(key);
      for (const [train, speed, oldTrain, oldSpeed] of [
        [motion.train, motion.speed, was?.train, was?.speed],
        [motion.secondTrain, motion.second, was?.secondTrain, was?.second],
      ] as const) {
        if (!speed) continue;
        const known = this.trains.get(train);
        const from = oldTrain === undefined || !oldSpeed ? undefined : old.get(oldTrain);
        if (!known) this.trains.set(train, { phase: from ? (from.phase * oldSpeed!) / speed : NaN });
        else if (Number.isNaN(known.phase) && from) known.phase = (from.phase * oldSpeed!) / speed;
      }
    }
    for (const train of this.trains.values()) if (Number.isNaN(train.phase)) train.phase = 0;
    for (const slot of this.slots) if (slot) this.connect(slot);
    this.settled = false;
    this.dirty = true;
  }

  private connect(slot: Slot): void {
    const motion = this.rotation?.motions.get(slot.key);
    slot.speed = 0;
    slot.train = null;
    slot.target = 0;
    slot.warm = !!motion?.network?.overstressed;
    if (!motion || !slot.kinetic) return;
    const { by, rate } = slot.spin;
    const second = slot.kinetic.split === 'ends' ? typeof by === 'number' && by % 2 === 1 : by === 'cog' && slot.kinetic.split === 'cog';
    slot.train = this.trains.get(second ? motion.secondTrain : motion.train) ?? null;
    if (by === 'speedometer') slot.target = speedReading(motion.speed);
    else if (by === 'stressometer') slot.target = stressReading(motion);
    else if (by === 'fan') slot.speed = Math.sign(motion.speed) * Math.min(1280, Math.max(80, Math.abs(motion.speed) * 5)) * rate;
    else slot.speed = (by === 'cog' ? cogSpeed(motion, slot.kinetic) : by === 'block' ? motion.speed : speedAt(motion, slot.kinetic, by as Direction)) * rate;
  }

  /** Moves everything on. Returns true when something looks different now. */
  advance(seconds: number): boolean {
    const running = this.trains.size > 0;
    if (!running && this.settled && !this.dirty) return false;
    for (const train of this.trains.values()) train.phase += seconds * DEGREES;
    const reach = 1 - (1 - POINTER) ** (seconds * 20);
    let settled = true;
    this.slots.forEach((slot, i) => {
      if (!slot) return;
      const { spin, rest, speed, train } = slot;
      let value: number;
      if (spin.by === 'speedometer' || spin.by === 'stressometer') {
        let at = this.pointers.get(slot.key) ?? 0;
        at += (slot.target - at) * reach;
        if (Math.abs(slot.target - at) < 1e-3) at = slot.target;
        else settled = false;
        this.pointers.set(slot.key, at);
        value = (-Math.PI / 2) * at * spin.rate;
      } else {
        const turned = train ? speed * train.phase : 0;
        if (spin.axis === 'slide') {
          const pattern = turned / BELT + (spin.rest as number);
          value = (pattern - Math.floor(pattern)) * 0.5;
        } else value = (((rest + turned) % 360) * Math.PI) / 180;
      }
      this.data[i * 2] = value;
      this.data[i * 2 + 1] = slot.warm ? 1 : 0;
    });
    this.settled = settled;
    this.dirty = false;
    this.texture.needsUpdate = true;
    return true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
