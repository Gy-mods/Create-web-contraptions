// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import type { Box } from '../blocks/looks';
import { NORMALS, axisOf, nearestDirection, type Direction, type Vec3 } from '../model/directions';
import type { Position } from '../world/world';

/** A small sign on the side of a block that shows a value. A click on it opens the menu to change it. */
export interface ValueSign {
  position: Position;
  face: Direction;
  text: string;
  /** Which way the block turns, seen from its front: 1 to the left, -1 to the right, 0 for no arrow. */
  arrow: -1 | 0 | 1;
  /** True while the pointer is on it. */
  active: boolean;
}

/** Size of the sign in blocks. */
export const WIDTH = 0.52;
const HEIGHT = 0.36;
const PIXELS = 256;

/** Smallest width of the sign on the screen that can still be read, in pixels. */
export const READABLE = 50;
/** The most a sign can grow to be readable from far away: then it covers the whole side of its block. */
export const LARGEST = 1.8;

/** The part of a side that belongs to the sign. Next to it there is room to place blocks. */
export function isOnSign(face: Direction, at: Readonly<Vec3>, scale: number): boolean {
  const main = 'xyz'.indexOf(axisOf(face));
  return at.every((v, a) => a === main || Math.abs(v - 0.5) < 0.27 * scale);
}

export class ValueBox {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly canvas = document.createElement('canvas');
  private drawn = '';

  constructor() {
    this.canvas.width = PIXELS;
    this.canvas.height = Math.round((PIXELS * HEIGHT) / WIDTH);
    const texture = new THREE.CanvasTexture(this.canvas);
    texture.anisotropy = 4;
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), material);
    this.mesh.visible = false;
    this.mesh.renderOrder = 3;
  }

  /** Puts the sign on a side of a block, upright for someone looking in the given direction. */
  show({ position: p, face, text, arrow, active }: ValueSign, { min, max }: Box, look: Readonly<Vec3>, scale: number): void {
    this.draw(text, arrow, active);
    const normal = new THREE.Vector3(...NORMALS[face]);
    const main = 'xyz'.indexOf(axisOf(face));
    const up = axisOf(face) === 'y' ? new THREE.Vector3(...NORMALS[nearestDirection(look[0], 0, look[2])]) : new THREE.Vector3(0, 1, 0);
    // Seen from below, up is the other way around.
    if (face === 0) up.negate();
    const right = new THREE.Vector3().crossVectors(up, normal);
    this.mesh.setRotationFromMatrix(new THREE.Matrix4().makeBasis(right, up, normal));
    const at = [p.x + 0.5, p.y + 0.5, p.z + 0.5];
    at[main] = [p.x, p.y, p.z][main] + (normal.getComponent(main) > 0 ? max[main] + 0.012 : min[main] - 0.012);
    this.mesh.position.set(at[0], at[1], at[2]);
    this.mesh.scale.setScalar(scale);
    this.mesh.visible = true;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  private draw(text: string, arrow: number, active: boolean): void {
    const key = `${text} ${arrow} ${active}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const { width: w, height: h } = this.canvas;
    const c = this.canvas.getContext('2d')!;
    c.clearRect(0, 0, w, h);
    c.fillStyle = active ? '#efb857' : 'rgb(19 20 27 / 0.9)';
    c.strokeStyle = active ? '#2b1d06' : '#efb857';
    c.lineWidth = 9;
    c.beginPath();
    c.roundRect(8, 8, w - 16, h - 16, 14);
    c.fill();
    c.stroke();

    const ink = active ? '#2b1d06' : '#ece8dc';
    c.fillStyle = ink;
    c.font = "118px 'Jersey 10', ui-monospace, monospace";
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, w / 2 - (arrow ? 30 : 0), h / 2 + 4);
    if (arrow) {
      const x = w / 2 + c.measureText(text).width / 2 + 10;
      const y = h / 2;
      const r = 24;
      const [from, to] = arrow > 0 ? [-0.35 * Math.PI, 1.15 * Math.PI] : [1.35 * Math.PI, -0.15 * Math.PI];
      c.strokeStyle = ink;
      c.lineWidth = 9;
      c.beginPath();
      c.arc(x, y, r, from, to, arrow > 0);
      c.stroke();
      // The head of the arrow points along the circle.
      const tip = [x + r * Math.cos(to), y + r * Math.sin(to)];
      const direction = to + (arrow > 0 ? -Math.PI / 2 : Math.PI / 2);
      c.beginPath();
      for (const [turn, size] of [[0, 26], [2.4, 20], [-2.4, 20]]) c.lineTo(tip[0] + size * Math.cos(direction + turn), tip[1] + size * Math.sin(direction + turn));
      c.closePath();
      c.fill();
    }
    (this.mesh.material.map as THREE.CanvasTexture).needsUpdate = true;
  }
}
