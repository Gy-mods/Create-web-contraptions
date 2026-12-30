// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Textures } from '../assets/textures';
import type { Box, Looks } from '../blocks/looks';
import type { Rotation } from '../kinetics/network';
import type { Vec3 } from '../model/directions';
import { raycast, type Hit } from '../world/raycast';
import { positionOf, type Cell, type Position, type World } from '../world/world';
import { Atlas } from './atlas';
import { Chunks } from './chunks';
import { createGhostMaterial, createMaterials, type BlockMaterial } from './materials';
import { FaceBuffer, addBlock } from './mesher';
import { Rotors } from './rotors';
import { LARGEST, READABLE, ValueBox, WIDTH, type ValueSign } from './valueBox';

// Colours are used exactly as written, everywhere.
THREE.ColorManagement.enabled = false;

export type HoverStyle = 'place' | 'break' | 'turn';

/** Moving the pointer by fewer pixels than this still counts as a click, not a drag. */
const CLICK_DISTANCE = 6;
const FIELD_OF_VIEW = 35;
const TICKS_PER_SECOND = 20;

const OUTLINE_COLORS: Record<HoverStyle, number> = { place: 0xf4f1e6, break: 0xff6b57, turn: 0xf0b95a };

export interface ViewportEvents {
  /** The pointer moved over something else, or left. */
  hover(hit: Hit | null, look: Vec3): void;
  /** A click or tap that was not a drag. Button 0 is left, 1 middle, 2 right. */
  click(hit: Hit | null, look: Vec3, button: number, touch: boolean): void;
}

/** The 3D view: camera, drawing, and finding the block under the pointer. */
export class Viewport {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly perspective = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 1000);
  private readonly orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -500, 1000);
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = this.perspective;
  private readonly controls: OrbitControls;
  private readonly outline: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly ghost = new THREE.Group();
  private readonly background: THREE.Mesh;
  private readonly sign = new ValueBox();
  /** Outlines around blocks that cannot turn. */
  private readonly jams = new THREE.Group();
  private readonly mark: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

  private atlas: Atlas | null = null;
  private chunks: Chunks | null = null;
  private materials: BlockMaterial[] = [];
  private ghostMaterial: BlockMaterial | null = null;
  private looks: Looks | null = null;
  private rotors: Rotors | null = null;
  private lastTick = 0;

  private dirty = true;
  private pointer: { x: number; y: number } | null = null;
  private press: { x: number; y: number; id: number; button: number; moved: boolean } | null = null;
  private fingers = 0;
  private hovered = '';

  constructor(private readonly host: HTMLElement, private readonly world: World, private readonly events: ViewportEvents) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    // The textures are used as they are, so no colour conversion may happen anywhere.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = this.renderer.domElement;
    canvas.className = 'viewport-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '3D view of the platform');
    host.prepend(canvas);

    this.background = createBackground();
    this.outline = createOutline();
    this.mark = createOutline();
    this.mark.material.color.setHex(OUTLINE_COLORS.turn);
    this.scene.add(this.background, this.outline, this.ghost, this.sign.mesh, this.jams, this.mark);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.14;
    this.controls.zoomToCursor = true;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 260;
    this.controls.minZoom = 0.2;
    this.controls.maxZoom = 40;
    this.controls.maxPolarAngle = Math.PI * 0.94;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.controls.addEventListener('change', () => this.invalidate());

    this.listen(canvas);
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.frame();
    this.renderer.setAnimationLoop((time) => this.tick(time));
  }

  /** Shows the world with a set of textures. Called again whenever addons come or go. */
  setAssets(textures: Textures, looks: Looks): void {
    this.chunks?.dispose();
    this.atlas?.dispose();
    for (const m of this.materials) m.dispose();
    this.clearGhost();

    this.looks = looks;
    this.atlas = new Atlas(textures, Math.min(8192, this.renderer.capabilities.maxTextureSize));
    this.atlas.onAnimate = () => this.invalidate();
    this.rotors?.dispose();
    this.rotors = new Rotors();
    const materials = createMaterials(this.atlas, this.rotors);
    this.ghostMaterial = createGhostMaterial(this.atlas);
    this.materials = [materials.opaque, materials.translucent, materials.moving.opaque, materials.moving.translucent, this.ghostMaterial];
    this.chunks = new Chunks(this.world, looks, this.atlas, materials, this.rotors, () => {
      this.hovered = '';
      this.invalidate();
    });
    this.scene.add(this.chunks.group);
    this.invalidate();
  }

  invalidate(): void {
    this.dirty = true;
  }

  /** Shows how fast everything turns. */
  setRotation(rotation: Rotation): void {
    this.chunks?.setRotation(rotation);
    for (const old of this.jams.children as THREE.Mesh[]) {
      old.geometry.dispose();
      (old.material as THREE.Material).dispose();
    }
    this.jams.clear();
    for (const [key, { jam }] of rotation.motions) {
      const p = positionOf(key);
      const cell = jam && this.world.at(p);
      if (!cell || !this.looks || this.jams.children.length > 200) continue;
      const outline = createOutline();
      placeOutline(outline, this.looks.get(cell.block, cell.state).bounds, p.x, p.y, p.z);
      outline.material.color.setHex(OUTLINE_COLORS.break);
      outline.visible = true;
      this.jams.add(outline);
    }
    this.invalidate();
  }

  /** Signs far away are drawn larger, so that they can be read. */
  signScale({ x, y, z }: Position): number {
    const { clientHeight } = this.host;
    const distance = this.camera.position.distanceTo(new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5));
    const visible = this.isFlat
      ? (this.orthographic.top - this.orthographic.bottom) / this.orthographic.zoom
      : 2 * distance * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2));
    return Math.min(LARGEST, Math.max(1, (READABLE * visible) / (WIDTH * clientHeight)));
  }

  /** Shows a sign with a value on the side of a block. */
  setSign(sign: ValueSign | null, look: Vec3): void {
    const cell = sign && this.world.at(sign.position);
    if (sign && cell && this.looks) this.sign.show(sign, this.looks.get(cell.block, cell.state).bounds, look, this.signScale(sign.position));
    else this.sign.hide();
    this.invalidate();
  }

  /** Marks a block, such as the first shaft of a belt. */
  setMark(p: Position | null): void {
    const cell = p && this.world.at(p);
    this.mark.visible = !!cell;
    if (p && cell && this.looks) placeOutline(this.mark, this.looks.get(cell.block, cell.state).bounds, p.x, p.y, p.z);
    this.invalidate();
  }

  /** Points the camera at the whole platform. */
  frame(): void {
    const size = this.world.size;
    const middle = this.world.min + size / 2;
    const target = new THREE.Vector3(middle, size * 0.06, middle);
    // Not exactly diagonal: that way "the direction you look" is always clear when placing blocks.
    const direction = new THREE.Vector3(0.62, 0.62, 1).normalize();
    const aspect = Math.min(1.25, this.perspective.aspect);
    const distance = (size * 0.86 + 2.2) / Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2)) / aspect;
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(direction, distance);
    if (this.camera === this.orthographic) {
      this.orthographic.zoom = 1;
      this.fitOrthographic(distance);
    }
    this.controls.update();
    this.invalidate();
  }

  get isFlat(): boolean {
    return this.camera === this.orthographic;
  }

  /** Switches between a natural view and a flat one without perspective, like in ponder scenes. */
  setFlat(flat: boolean): void {
    if (flat === this.isFlat) return;
    const from = this.camera;
    const { target } = this.controls;
    const direction = from.position.clone().sub(target).normalize();
    const half = Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2));
    if (flat) {
      this.camera = this.orthographic;
      this.orthographic.zoom = 1;
      this.fitOrthographic(from.position.distanceTo(target));
      this.camera.position.copy(from.position);
    } else {
      const distance = this.orthographic.top / this.orthographic.zoom / half;
      this.camera = this.perspective;
      this.camera.position.copy(target).addScaledVector(direction, distance);
    }
    this.camera.lookAt(target);
    this.controls.object = this.camera;
    this.controls.update();
    this.invalidate();
  }

  private fitOrthographic(distance: number): void {
    const half = distance * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2));
    const { aspect } = this.perspective;
    Object.assign(this.orthographic, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    this.orthographic.updateProjectionMatrix();
  }

  /** Outlines the block under the pointer and shows what a click would place. */
  highlight(hit: Hit | null, style: HoverStyle, plan: ReadonlyMap<number, Cell | undefined> | null): void {
    this.clearGhost();
    this.outline.visible = false;
    if (hit && this.looks) {
      const { position: p } = hit;
      const cell = this.world.at(p);
      if (cell && (p.y >= 0 || style === 'place')) {
        const { bounds } = this.looks.get(cell.block, cell.state);
        placeOutline(this.outline, bounds, p.x, p.y, p.z);
        this.outline.material.color.setHex(OUTLINE_COLORS[style]);
        this.outline.visible = true;
      }
    }
    if (plan && this.chunks && this.atlas && this.ghostMaterial) {
      const buffer = new FaceBuffer();
      // Previews ignore their surroundings: no hidden faces, no shadows.
      const alone = { cell: () => undefined, look: this.chunks.look.bind(this.chunks) };
      for (const [key, cell] of plan) {
        const p = positionOf(key);
        if (cell) addBlock(cell, p.x, p.y, p.z, alone, this.atlas, { opaque: buffer, translucent: buffer });
      }
      if (buffer.count) {
        const mesh = new THREE.Mesh(buffer.toGeometry(), this.ghostMaterial);
        mesh.renderOrder = 2;
        this.ghost.add(mesh);
        // The platform needs no outline, but a block does: a left click would break it.
        if (hit && hit.position.y < 0) this.outline.visible = false;
      }
    }
    this.invalidate();
  }

  private clearGhost(): void {
    for (const child of [...this.ghost.children]) {
      (child as THREE.Mesh).geometry.dispose();
      this.ghost.remove(child);
    }
  }

  /** Makes the next pointer position count as new, after the tool or the block changed. */
  refreshHover(): void {
    this.hovered = '';
    this.updateHover();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const before = this.perspective.aspect;
    this.perspective.aspect = w / h;
    this.perspective.updateProjectionMatrix();
    const { top } = this.orthographic;
    Object.assign(this.orthographic, { left: -top * (w / h), right: top * (w / h) });
    this.orthographic.updateProjectionMatrix();
    if (before !== this.perspective.aspect) this.invalidate();
  }

  private tick(time: number): void {
    this.controls.update();
    this.atlas?.animate(Math.floor((time / 1000) * TICKS_PER_SECOND));
    // After a pause, for example in another tab, machines go on from where they were.
    const seconds = Math.min(0.1, (time - this.lastTick) / 1000);
    this.lastTick = time;
    if (this.dirty) {
      this.camera.updateMatrixWorld();
      this.chunks?.update(this.camera);
    }
    const turning = this.rotors?.advance(seconds);
    if (!this.dirty && !turning) return;
    this.dirty = false;
    this.atlas?.upload();
    this.renderer.render(this.scene, this.camera);
  }

  private listen(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      this.fingers++;
      // A second finger means zooming, not tapping.
      this.press = this.fingers === 1 ? { x: e.clientX, y: e.clientY, id: e.pointerId, button: e.button, moved: false } : null;
    });
    canvas.addEventListener('pointermove', (e) => {
      const { press } = this;
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_DISTANCE) press.moved = true;
      if (e.pointerType === 'touch') return;
      this.pointer = press?.moved ? null : this.toView(e);
      this.updateHover();
    });
    const release = (e: PointerEvent, cancelled: boolean): void => {
      this.fingers = Math.max(0, this.fingers - 1);
      const { press } = this;
      if (!press || press.id !== e.pointerId) return;
      this.press = null;
      if (cancelled || press.moved) return;
      const at = this.toView(e);
      const look = this.rayFrom(at);
      this.events.click(this.pick(look), look.direction, press.button, e.pointerType === 'touch');
      if (e.pointerType !== 'touch') this.pointer = at;
      this.refreshHover();
    };
    canvas.addEventListener('pointerup', (e) => release(e, false));
    canvas.addEventListener('pointercancel', (e) => release(e, true));
    canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
      this.updateHover();
    });
    // Middle clicks would otherwise start scrolling the page.
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
  }

  /** Pointer position from -1 to 1 in both directions. */
  private toView(e: PointerEvent): { x: number; y: number } {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: 1 - ((e.clientY - r.top) / r.height) * 2 };
  }

  private rayFrom({ x, y }: { x: number; y: number }): { origin: Vec3; direction: Vec3 } {
    const caster = new THREE.Raycaster();
    this.camera.updateMatrixWorld();
    caster.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const { origin, direction } = caster.ray;
    return { origin: [origin.x, origin.y, origin.z], direction: [direction.x, direction.y, direction.z] };
  }

  private pick({ origin, direction }: { origin: Vec3; direction: Vec3 }): Hit | null {
    const { chunks } = this;
    return chunks && raycast(origin, direction, this.world, chunks.look.bind(chunks), chunks.oversized.values());
  }

  private updateHover(): void {
    let hit: Hit | null = null;
    let look: Vec3 = [0, 0, -1];
    if (this.pointer) {
      const ray = this.rayFrom(this.pointer);
      hit = this.pick(ray);
      look = ray.direction;
    }
    const { x, y, z } = hit?.position ?? {};
    // Where on a side the pointer is matters for slabs, for cogwheels and for the sign with the speed.
    const name = hit ? `${x},${y},${z},${hit.face},${hit.at.map((v) => Math.round(v * 24))},${look.map((v) => v.toFixed(1))}` : 'none';
    if (name === this.hovered) return;
    this.hovered = name;
    this.renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    this.events.hover(hit, look);
  }

  /** Where a point of the world is on the page, in pixels. */
  project(x: number, y: number, z: number): { x: number; y: number } {
    this.camera.updateMatrixWorld();
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }
}

/** A calm backdrop, lighter behind the platform, like the one behind ponder scenes. */
function createBackground(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: 'out vec2 vAt; void main() { vAt = position.xy; gl_Position = vec4(position.xy, 1.0, 1.0); }',
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vAt;
      out vec4 outColor;
      void main() {
        float glow = 1.0 - smoothstep(0.0, 1.45, length(vAt * vec2(1.0, 0.9) - vec2(0.0, -0.08)));
        vec3 color = mix(vec3(0.082, 0.086, 0.118), vec3(0.227, 0.239, 0.318), glow * glow);
        // A little noise hides the steps between similar dark colours.
        float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        outColor = vec4(color + noise / 255.0, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

/** The twelve edges of a box as thin bars, so that they stay visible on every screen. */
function createOutline(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  mesh.visible = false;
  mesh.frustumCulled = false;
  return mesh;
}

function placeOutline(mesh: THREE.Mesh, { min, max }: Box, x: number, y: number, z: number): void {
  const grow = 0.006;
  const bar = 0.014;
  const low = [min[0] - grow, min[1] - grow, min[2] - grow];
  const high = [max[0] + grow, max[1] + grow, max[2] + grow];
  const positions: number[] = [];
  const index: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const [a, b] = [0, 1, 2].filter((i) => i !== axis);
    for (const u of [low[a], high[a]]) {
      for (const v of [low[b], high[b]]) {
        const base = positions.length / 3;
        for (let i = 0; i < 8; i++) {
          const p = [0, 0, 0];
          p[axis] = i & 1 ? high[axis] + bar : low[axis] - bar;
          p[a] = u + (i & 2 ? bar : -bar);
          p[b] = v + (i & 4 ? bar : -bar);
          positions.push(...p);
        }
        for (const [p, q, r, s] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) {
          index.push(base + p, base + q, base + r, base + p, base + r, base + s);
        }
      }
    }
  }
  mesh.geometry.dispose();
  mesh.geometry = new THREE.BufferGeometry();
  mesh.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  mesh.geometry.setIndex(index);
  (mesh.material as THREE.MeshBasicMaterial).side = THREE.DoubleSide;
  mesh.position.set(x, y, z);
}
