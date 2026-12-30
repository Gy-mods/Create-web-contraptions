// SPDX-License-Identifier: GPL-3.0-or-later
import type { State } from '../model/blockstates';
import {
  DIRECTIONS, NORMALS, UP, axisOf, directionFromName, isPositive, opposite, type Axis, type Direction, type Vec3,
} from '../model/directions';
import { keyOf, positionOf, step, type Cell, type Position } from '../world/world';
import { MAX_RPM, controlOf, generatedCapacity, generatedSpeed, valueOf } from './controls';
import { kineticOf, type Kinetic } from './kinds';
import { impactOf } from './stress';

/*
 * Works out how fast every block turns, the way Create's RotationPropagator and KineticNetwork do.
 *
 * In the game, a block that would have to turn both ways at once, or faster than 256 RPM, breaks.
 * Here it stays and is jammed: it stands still and passes nothing on, everything else keeps
 * running. Of the blocks that do not fit together it is the one that was placed last.
 */

export type Jam =
  /** Its neighbours turn in opposite directions. */
  | 'direction'
  /** Its neighbours turn at speeds that do not go together. */
  | 'ratio'
  /** It would turn faster than anything can. */
  | 'speed';

/** Everything that is connected, and so shares the load. */
export interface Network {
  /** Stress that all machines cause together, in SU. */
  stress: number;
  /** Stress that all generators can bear together, in SU. */
  capacity: number;
  /** More stress than the generators can bear: everything stops. */
  overstressed: boolean;
  /** One of its blocks, always the same as long as that is there. */
  id: number;
}

/** How one block turns. */
export interface Motion {
  /** RPM, positive when it turns to the left seen from the positive end of its axis. 0 when the network is overstressed. */
  speed: number;
  /** The same without looking at the stress. */
  wanted: number;
  /** Speed of the part that is on its own: one end of a clutch that is let go, or a loose cogwheel. */
  second: number;
  network: Network | null;
  jam: Jam | null;
  /** Blocks with the same number are geared to each other. The number is only good until the next change. */
  train: number;
  secondTrain: number;
}

/** Two parts of blocks that turn together: `a` turns `ratio` times as fast as `b`. */
interface Bond {
  a: number;
  b: number;
  ratio: number;
}

const STILL: Motion = { speed: 0, wanted: 0, second: 0, network: null, jam: null, train: -1, secondTrain: -1 };
const EPSILON = 1e-4;
/** Every jammed block needs one more round, since things may fit together without it. */
const MAX_ROUNDS = 64;

const along = ([x, y, z]: Readonly<Vec3>, axis: Axis): number => (axis === 'x' ? x : axis === 'y' ? y : z);
const facingOf = (state: State): Direction => directionFromName(state.facing) as Direction;

/** The offsets of blocks that share an edge, but no side. Cogwheels reach there. */
const DIAGONALS: Vec3[] = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (Math.abs(x) + Math.abs(y) + Math.abs(z) === 2) DIAGONALS.push([x, y, z]);

/** The next or previous block of the same belt. */
export function nextBelt(state: State, p: Position, forward: boolean): Position | null {
  if (state.part === (forward ? 'end' : 'start')) return null;
  const facing = facingOf(state);
  const n = forward ? 1 : -1;
  if (state.slope === 'vertical') return step(p, UP, isPositive(facing) ? n : -n);
  const flat = step(p, facing, n);
  return state.slope === 'upward' ? step(flat, UP, n) : state.slope === 'downward' ? step(flat, UP, -n) : flat;
}

/** The axis along which a chain drive lines up with others. */
export function chainAxis({ axis, axis_along_first }: State): Axis {
  return axis_along_first === 'true' ? (axis === 'x' ? 'y' : 'x') : axis === 'z' ? 'y' : 'z';
}

/** How a pinion turns compared to the gantry shaft that it runs on. */
function pinionRatio(shaft: Direction, pinion: Direction): number {
  const forward = isPositive(shaft) ? 1 : -1;
  const reversed = { y: [2, 5], x: [0, 3], z: [1, 4] }[axisOf(shaft)].includes(pinion);
  return reversed ? -forward : forward;
}

/** Where the shaft of a steam engine has to be. */
export function engineShaft(state: State, p: Position): Position {
  const facing = state.face === 'floor' ? 1 : state.face === 'ceiling' ? 0 : facingOf(state);
  return step(p, facing as Direction, 2);
}

interface Node {
  key: number;
  cell: Cell;
  kinetic: Kinetic;
  at: Position;
  /** Number of its first part. The second part, if there is one, comes right after. */
  part: number;
}

/** Parts that are connected without anything in between that changes their speed freely. */
class Gears {
  private readonly parents: number[] = [];
  /** Speed compared to the parent. */
  private readonly ratios: number[] = [];

  add(): number {
    this.parents.push(this.parents.length);
    this.ratios.push(1);
    return this.parents.length - 1;
  }

  /** The part that stands for the whole train, and how fast this one turns compared to it. */
  root(part: number): { root: number; ratio: number } {
    let ratio = 1;
    let root = part;
    while (this.parents[root] !== root) {
      ratio *= this.ratios[root];
      root = this.parents[root];
    }
    // Shorten the way for the next time.
    if (root !== part) {
      this.parents[part] = root;
      this.ratios[part] = ratio;
    }
    return { root, ratio };
  }

  /** Makes `a` turn `ratio` times as fast as `b`. They must not be connected yet. */
  join({ a, b, ratio }: Bond): void {
    const from = this.root(a);
    const to = this.root(b);
    if (from.root === to.root) return;
    this.parents[from.root] = to.root;
    this.ratios[from.root] = (ratio * to.ratio) / from.ratio;
  }
}

export class Rotation {
  /** Blocks that take part in rotation, by position. */
  readonly motions = new Map<number, Motion>();
  readonly networks: Network[] = [];

  constructor(cells: Iterable<readonly [key: number, cell: Cell]>) {
    const kinetic: { key: number; cell: Cell; kinetic: Kinetic }[] = [];
    const engines: { key: number; cell: Cell }[] = [];
    for (const [key, cell] of cells) {
      const found = kineticOf(cell.block, cell.state);
      if (found) kinetic.push({ key, cell, kinetic: found });
      else if (cell.block.path === 'steam_engine') engines.push({ key, cell });
    }
    if (!kinetic.length) return;
    const jams = new Map<number, Jam>();
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const more = new Round(kinetic.filter(({ key }) => !jams.has(key)), engines, this).solve();
      if (!more.size) break;
      for (const [key, jam] of more) jams.set(key, jam);
    }
    // Gears that do not fit together are no problem before something turns them.
    const pushed = (key: number): boolean => {
      const { x, y, z } = positionOf(key);
      return [...NORMALS, ...DIAGONALS].some((o) => this.motions.get(keyOf(x + o[0], y + o[1], z + o[2]))?.network);
    };
    for (const [key, jam] of jams) this.motions.set(key, { ...STILL, jam: pushed(key) ? jam : null });
  }

  get moves(): boolean {
    return this.networks.some((n) => !n.overstressed);
  }
}

/** One attempt with the blocks that are not jammed yet. */
class Round {
  private readonly nodes: Node[] = [];
  private readonly at = new Map<number, Node>();
  private readonly gears = new Gears();
  private readonly bonds: Bond[] = [];
  /** Speed controllers with the large cogwheel on top of them. */
  private readonly controllers: { controller: Node; cog: Node; target: number }[] = [];
  private readonly jams = new Map<number, Jam>();

  constructor(
    kinetic: { key: number; cell: Cell; kinetic: Kinetic }[],
    private readonly engines: { key: number; cell: Cell }[],
    private readonly result: Rotation,
  ) {
    for (const entry of kinetic) {
      const node: Node = { ...entry, at: positionOf(entry.key), part: this.gears.add() };
      if (entry.kinetic.split) this.gears.add();
      this.nodes.push(node);
    }
  }

  /** Returns the blocks that do not fit in. The result only counts when there are none. */
  solve(): Map<number, Jam> {
    // Blocks come in the order they were placed. Each joins those that were there before.
    for (const node of this.nodes) {
      this.connect(node);
      if (!this.jams.has(node.key)) this.at.set(node.key, node);
    }
    if (this.jams.size) return this.jams;
    const speeds = this.speeds();
    if (!this.jams.size) this.finish(speeds);
    return this.jams;
  }

  private partOf(node: Node, side: Direction): number {
    return node.kinetic.split === 'ends' && isPositive(side) ? node.part + 1 : node.part;
  }

  private cogOf(node: Node): number {
    return node.kinetic.split === 'cog' ? node.part + 1 : node.part;
  }

  /** Joins a block with all earlier ones around it, unless they do not agree on its speed. */
  private connect(node: Node): void {
    const bonds: Bond[] = [];
    const { x, y, z } = node.at;
    const visit = (offset: Readonly<Vec3>, side: Direction | null): void => {
      const other = this.at.get(keyOf(x + offset[0], y + offset[1], z + offset[2]));
      const bond = other && this.bond(node, other, offset, side);
      if (bond) bonds.push(bond);
    };
    for (const d of DIRECTIONS) visit(NORMALS[d], d);
    const { kinetic, cell } = node;
    if (kinetic.cog || kinetic.link === 'belt') for (const offset of DIAGONALS) visit(offset, null);

    const wanted = new Map<number, number>();
    for (const { a, b, ratio } of bonds) {
      const { root, ratio: rest } = this.gears.root(b);
      // The two parts of a split block may well turn differently.
      const id = root * 2 + (a - node.part);
      const speed = ratio * rest;
      const before = wanted.get(id);
      if (before !== undefined && Math.abs(before - speed) > EPSILON * Math.abs(before)) {
        this.jams.set(node.key, Math.sign(before) === Math.sign(speed) ? 'ratio' : 'direction');
        return;
      }
      wanted.set(id, speed);
    }
    for (const bond of bonds) {
      this.gears.join(bond);
      this.bonds.push(bond);
    }
    this.control(node, cell.state);
  }

  /** Finds speed controllers with a large cogwheel on top. */
  private control(node: Node, state: State): void {
    const { kinetic, at } = node;
    const above = kinetic.link === 'controller';
    if (!above && (kinetic.cog !== 'large' || kinetic.axis === 'y')) return;
    const other = this.at.get(keyOf(at.x, at.y + (above ? 1 : -1), at.z));
    if (!other) return;
    const [controller, cog] = above ? [node, other] : [other, node];
    if (controller.kinetic.link !== 'controller' || cog.kinetic.cog !== 'large') return;
    if (cog.kinetic.axis === 'y' || cog.kinetic.axis === controller.kinetic.axis) return;
    const control = controlOf(controller.cell.block);
    if (control) this.controllers.push({ controller, cog, target: valueOf(control, above ? state : controller.cell.state) });
  }

  /** How two blocks move each other, if they do. The offset leads from the first to the second. */
  private bond(node: Node, other: Node, offset: Readonly<Vec3>, side: Direction | null): Bond | null {
    const [k, o] = [node.kinetic, other.kinetic];
    if (side !== null) {
      const back = opposite(side);
      if (k.sides[side] && o.sides[back]) return { a: this.partOf(node, side), b: this.partOf(other, back), ratio: o.sides[back] / k.sides[side] };
      if (k.link && o.link) {
        const ratio = this.link(node, other, side);
        if (ratio) return { a: node.part, b: other.part, ratio };
      }
    } else if (k.link === 'belt' && o.link === 'belt') {
      return this.sameBelt(node, other) ? { a: node.part, b: other.part, ratio: 1 } : null;
    }
    if (!k.cog || !o.cog) return null;
    const mesh = meshing(k, o, offset);
    return mesh ? { a: this.cogOf(node), b: this.cogOf(other), ratio: (mesh * o.cogRatio) / k.cogRatio } : null;
  }

  private link(node: Node, other: Node, side: Direction): number {
    const [a, b] = [node.kinetic, other.kinetic];
    const [s, t] = [node.cell.state, other.cell.state];
    if (a.link === 'belt' && b.link === 'belt') return this.sameBelt(node, other) ? 1 : 0;
    if (a.link === 'chain' && b.link === 'chain') return chained(s, t, side) && chained(t, s, opposite(side)) ? b.chainRatio / a.chainRatio : 0;
    if (a.link === 'gantry shaft' && b.link === 'gantry carriage') return carried(s, t, side);
    if (a.link === 'gantry carriage' && b.link === 'gantry shaft') return carried(t, s, opposite(side));
    return 0;
  }

  private sameBelt(node: Node, other: Node): boolean {
    const leads = (from: Node, to: Node): boolean => {
      const next = nextBelt(from.cell.state, from.at, true);
      const back = nextBelt(to.cell.state, to.at, false);
      return !!next && !!back && keyOf(next.x, next.y, next.z) === to.key && keyOf(back.x, back.y, back.z) === from.key;
    };
    return leads(node, other) || leads(other, node);
  }

  /** The speed of the part that stands for each train, from the generators and speed controllers. */
  private speeds(): Map<number, number> {
    const speeds = new Map<number, number>();
    const drive = (key: number, part: number, speed: number): void => {
      const { root, ratio } = this.gears.root(part);
      const wanted = speed / ratio;
      const before = speeds.get(root);
      // The first generator decides about the direction, the fastest about the speed.
      if (before && Math.sign(before) !== Math.sign(wanted)) this.jams.set(key, 'direction');
      else if (!before || Math.abs(wanted) > Math.abs(before)) speeds.set(root, wanted);
    };
    for (const { key, cell, part } of this.nodes) {
      const speed = generatedSpeed(cell.block, cell.state);
      if (speed) drive(key, part, speed);
    }
    for (const { key, shaft, speed } of this.poweredShafts()) drive(key, shaft.part, speed);

    const speedOf = (part: number): number => {
      const { root, ratio } = this.gears.root(part);
      return (speeds.get(root) ?? 0) * ratio;
    };
    // What a controller moves may move the next controller.
    let waiting = this.controllers;
    for (let progress = true; progress && waiting.length;) {
      progress = false;
      const still: typeof waiting = [];
      for (const entry of waiting) {
        const { controller, cog, target } = entry;
        const [input, output] = [speedOf(controller.part), speedOf(this.cogOf(cog))];
        if (input && !output) speeds.set(...this.wantedRoot(this.cogOf(cog), target));
        else if (output && !input) speeds.set(...this.wantedRoot(controller.part, target));
        else {
          still.push(entry);
          continue;
        }
        progress = true;
      }
      waiting = still;
    }
    // Both sides have a generator of their own.
    for (const { controller, cog, target } of waiting) {
      const output = speedOf(this.cogOf(cog));
      if (!output) continue;
      if (this.gears.root(controller.part).root === this.gears.root(this.cogOf(cog)).root) {
        // The cogwheel leads back to the controller, which would have to drive itself.
        if (Math.abs(target - output) > EPSILON) this.jams.set(controller.key, 'ratio');
        continue;
      }
      if (Math.sign(output) !== Math.sign(target)) this.jams.set(controller.key, 'direction');
      else if (Math.abs(target) > Math.abs(output)) speeds.set(...this.wantedRoot(this.cogOf(cog), target));
    }
    this.limit(speedOf);
    return speeds;
  }

  private wantedRoot(part: number, speed: number): [root: number, speed: number] {
    const { root, ratio } = this.gears.root(part);
    return [root, speed / ratio];
  }

  private *poweredShafts(): Generator<{ key: number; shaft: Node; speed: number; cell: Cell }> {
    for (const { key, cell } of this.engines) {
      const at = positionOf(key);
      const { x, y, z } = engineShaft(cell.state, at);
      const shaft = this.at.get(keyOf(x, y, z));
      const reach = x !== at.x ? 'x' : y !== at.y ? 'y' : 'z';
      const control = controlOf(cell.block);
      if (!shaft || !control || !/(^|_)shaft$/.test(shaft.cell.block.path) || shaft.kinetic.axis === reach) continue;
      const speed = valueOf(control, cell.state);
      if (speed) yield { key, shaft, speed, cell };
    }
  }

  /** Jams the first blocks on the way from the generators that would turn too fast. */
  private limit(speedOf: (part: number) => number): void {
    const fast = (part: number): boolean => Math.abs(speedOf(part)) > MAX_RPM + EPSILON;
    if (!this.nodes.some(({ part, kinetic }) => fast(part) || (kinetic.split && fast(part + 1)))) return;
    const owner = new Map<number, Node>();
    for (const node of this.nodes) {
      owner.set(node.part, node);
      if (node.kinetic.split) owner.set(node.part + 1, node);
    }
    for (const { a, b } of this.bonds) {
      if (fast(a) !== fast(b)) this.jams.set(owner.get(fast(a) ? a : b)!.key, 'speed');
    }
    // Right behind a speed controller, or loose cogwheels inside a block.
    if (!this.jams.size) for (const { part, key } of this.nodes) if (fast(part)) this.jams.set(key, 'speed');
  }

  private finish(speeds: Map<number, number>): void {
    // Speed controllers separate speeds, but not the load.
    const loads = new Gears();
    const loadOf = new Map<number, number>();
    const load = (part: number): number => {
      const { root } = this.gears.root(part);
      let id = loadOf.get(root);
      if (id === undefined) loadOf.set(root, (id = loads.add()));
      return id;
    };
    const speedOf = (part: number): number => {
      const { root, ratio } = this.gears.root(part);
      return (speeds.get(root) ?? 0) * ratio;
    };
    for (const { controller, cog } of this.controllers) loads.join({ a: load(controller.part), b: load(this.cogOf(cog)), ratio: 1 });

    const networks = new Map<number, Network>();
    const networkOf = (part: number, key: number): Network => {
      const { root } = loads.root(load(part));
      let network = networks.get(root);
      if (!network) networks.set(root, (network = { stress: 0, capacity: 0, overstressed: false, id: key }));
      return network;
    };
    for (const { key, cell, part, kinetic } of this.nodes) {
      const speed = speedOf(part);
      const second = kinetic.split ? speedOf(part + 1) : speed;
      if (!speed && !second) {
        this.result.motions.set(key, { ...STILL });
        continue;
      }
      const network = networkOf(speed ? part : part + 1, key);
      network.stress += impactOf(cell.block.id) * Math.abs(speed);
      network.capacity += generatedCapacity(cell.block, cell.state);
      const train = this.gears.root(part).root;
      const secondTrain = kinetic.split ? this.gears.root(part + 1).root : train;
      this.result.motions.set(key, { speed, wanted: speed, second, network, jam: null, train, secondTrain });
    }
    for (const { shaft, cell, key } of this.poweredShafts()) networkOf(shaft.part, key).capacity += generatedCapacity(cell.block, cell.state);
    for (const network of networks.values()) {
      network.overstressed = network.stress > network.capacity;
      this.result.networks.push(network);
    }
    for (const motion of this.result.motions.values()) if (motion.network?.overstressed) motion.speed = motion.second = 0;
  }
}

/** How fast a cogwheel turns compared to another one, 0 when their teeth do not touch. */
function meshing(a: Kinetic, b: Kinetic, offset: Readonly<Vec3>): number {
  const [x, y, z] = offset;
  const straight = Math.abs(x) + Math.abs(y) + Math.abs(z) === 1;
  if (a.cog === 'small' && b.cog === 'small') return straight && a.axis === b.axis && !along(offset, a.axis) ? -1 : 0;
  if (straight) return 0;
  if (a.cog === 'large' && b.cog === 'large') {
    // Two large ones only touch at a right angle.
    const [p, q] = [along(offset, a.axis), along(offset, b.axis)];
    return a.axis === b.axis || !p || !q ? 0 : p > 0 === q > 0 ? 1 : -1;
  }
  if (a.axis !== b.axis || along(offset, a.axis)) return 0;
  return a.cog === 'large' ? -0.5 : -2;
}

/** True when the chain of a chain drive leads on to its neighbour. */
function chained(state: State, other: State, side: Direction): boolean {
  if (axisOf(side) !== chainAxis(state) || chainAxis(other) !== chainAxis(state)) return false;
  return state.part === 'middle' || state.part === (isPositive(side) ? 'start' : 'end');
}

/** A carriage on a powered gantry shaft. `side` leads from the shaft to the carriage. */
function carried(shaft: State, carriage: State, side: Direction): number {
  if (shaft.powered !== 'true' || facingOf(carriage) !== side) return 0;
  // Both turn each other, so the ratio is 1 or -1 either way.
  return pinionRatio(facingOf(shaft), facingOf(carriage));
}

/** How fast the shaft on a side of a block turns. */
export function speedAt(motion: Motion, { sides, split }: Kinetic, side: Direction): number {
  return (split === 'ends' && isPositive(side) ? motion.second : motion.speed) * sides[side] || 0;
}

/** How fast the cogwheel of a block turns. */
export function cogSpeed(motion: Motion, { split, cogRatio }: Kinetic): number {
  return split === 'cog' ? motion.second : motion.speed * cogRatio;
}

