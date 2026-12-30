// SPDX-License-Identifier: GPL-3.0-or-later
import type { Block, Library } from '../blocks/library';
import { connect, isMerging, type Surroundings } from '../blocks/connections';
import { isFull, type Looks } from '../blocks/looks';
import { placementState } from '../blocks/placement';
import { align, beltBetween, encase, hasRoom, isBeltEnd, snap, type BeltProblem, type Click, type Room } from '../kinetics/placing';
import type { State } from '../model/blockstates';
import { DIRECTIONS, DOWN, UP, axisOf, directionFromName, opposite, type Direction, type Vec3 } from '../model/directions';
import { keyOf, positionOf, step, type Cell, type Position, type World } from './world';

type Change = readonly [key: number, before: Cell | undefined, after: Cell | undefined];

const HISTORY = 500;
/** Stops a chain of neighbours that keep changing each other. */
const MAX_UPDATES = 4096;

/** Plants and the like that give way when you place something on them. */
const REPLACEABLE = /^(short_grass|tall_grass|fern|large_fern|dead_bush|seagrass|tall_seagrass|vine|glow_lichen|fire|soul_fire|water|lava|bubble_column|structure_void|light|hanging_roots|warped_roots|crimson_roots|nether_sprouts)$/;
/** Properties that count how many of the same thing share one block. */
const STACKING = ['candles', 'pickles', 'eggs', 'flower_amount', 'layers'];

export interface Target {
  /** The block the pointer is on. */
  position: Position;
  face: Direction;
  /** Where on the block the pointer is, 0 to 1 upwards. */
  height: number;
  /** The same in all three directions, measured from the block's lower corner. */
  at?: Readonly<Vec3>;
  look: Readonly<Vec3>;
}

/** What would happen on a click: which cells get which blocks. */
export type Plan = Map<number, Cell>;

/** Placing, breaking and turning blocks, with undo. */
export class Editor {
  private undoStack: Change[][] = [];
  private redoStack: Change[][] = [];
  /** What the newest step belongs to, while more changes of the same kind may be added to it. */
  private open = '';
  private readonly around: Surroundings;

  constructor(readonly world: World, private readonly library: Library, private readonly looks: Looks) {
    this.around = {
      at: (p) => world.at(p),
      isFullSide: (cell, side) => isFull(this.looks.get(cell.block, cell.state).covered[side]),
    };
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Works out where a block would go, without changing anything. Null when there is no room. */
  plan(target: Target, block: Block, turns = 0): Plan | null {
    const clicked = this.world.at(target.position);
    const { face } = target;

    if (clicked && target.position.y >= 0) {
      const stacked = this.stack(clicked, block, target);
      if (stacked) return new Map([[keyOf(target.position.x, target.position.y, target.position.z), stacked]]);
    }

    const room = this.room;
    const click: Click = { ...target, at: target.at ?? [0.5, target.height, 0.5] };
    if (clicked && target.position.y >= 0) {
      const cased = encase(block, clicked, target.position, room, (id) => this.library.block(id));
      if (cased) return new Map([[keyOf(target.position.x, target.position.y, target.position.z), cased]]);
      const better = snap(block, click, room);
      if (better) {
        const state = turned(block, { ...block.defaultState, axis: better.axis }, turns);
        return new Map([[keyOf(better.position.x, better.position.y, better.position.z), { block, state }]]);
      }
    }

    const replace = !!clicked && target.position.y >= 0 && REPLACEABLE.test(clicked.block.path) && clicked.block !== block;
    const at = replace ? target.position : step(target.position, face);
    if (!this.world.isBuildable(at)) return null;
    const occupied = this.world.at(at);
    if (occupied && !replace) {
      // Clicking the side of a slab can still fill the other half of the slab next to it.
      const stacked = this.stack(occupied, block, { ...target, face: target.height > 0.5 ? DOWN : UP });
      return stacked ? new Map([[keyOf(at.x, at.y, at.z), stacked]]) : null;
    }

    let placed = block;
    if (axisOf(face) !== 'y' && !replace) placed = this.library.block(block.wallBlock ?? '') ?? block;
    const state = align(placed, placementState(placed, { look: target.look, face: replace ? UP : face, height: target.height }), at, click, room);
    const cell: Cell = { block: placed, state: turned(placed, state, turns) };
    if (!hasRoom(cell, at, room)) return null;
    const plan: Plan = new Map([[keyOf(at.x, at.y, at.z), cell]]);

    const other = companion(cell, at);
    if (other) {
      if (!this.world.isBuildable(other.position)) return null;
      const there = this.world.at(other.position);
      if (there && !REPLACEABLE.test(there.block.path)) return null;
      plan.set(keyOf(other.position.x, other.position.y, other.position.z), { block: placed, state: other.state });
    }
    return plan;
  }

  private readonly room: Room = {
    at: (p) => (p.y < 0 ? undefined : this.world.at(p)),
    isFree: (p) => {
      const there = this.world.at(p);
      return this.world.isBuildable(p) && (!there || REPLACEABLE.test(there.block.path));
    },
  };

  /** What a belt between two shafts would look like, or why there cannot be one. */
  belt(block: Block, from: Position, to: Position): Plan | BeltProblem {
    return beltBetween(block, from, to, this.room);
  }

  /** True when a belt can start or end at this block. */
  takesBelt(p: Position): boolean {
    return isBeltEnd(this.room.at(p));
  }

  /** Carries out something that was planned before. */
  carryOut(plan: Plan): void {
    this.commit(plan);
  }

  place(target: Target, block: Block, turns = 0): boolean {
    const plan = this.plan(target, block, turns);
    if (!plan) return false;
    this.commit(plan);
    return true;
  }

  remove(p: Position): boolean {
    const cell = this.world.at(p);
    if (!cell || p.y < 0) return false;
    const changes = new Map<number, Cell | undefined>([[keyOf(p.x, p.y, p.z), undefined]]);
    // Doors, beds and tall plants go as a whole.
    const other = companion(cell, p);
    if (other) {
      const there = this.world.at(other.position);
      if (there?.block === cell.block && matches(there.state, other.state)) changes.set(keyOf(other.position.x, other.position.y, other.position.z), undefined);
    }
    this.commit(changes);
    return true;
  }

  /** Changes properties of a placed block, for example to open a door. */
  setState(p: Position, state: State, keep = true): void {
    const cell = this.world.at(p);
    if (!cell || p.y < 0) return;
    const changes = new Map<number, Cell | undefined>([[keyOf(p.x, p.y, p.z), { block: cell.block, state }]]);
    const other = companion(cell, p);
    const there = other && this.world.at(other.position);
    if (other && there?.block === cell.block) {
      const next = companion({ block: cell.block, state }, p);
      if (next && keyOf(next.position.x, next.position.y, next.position.z) === keyOf(other.position.x, other.position.y, other.position.z)) {
        changes.set(keyOf(next.position.x, next.position.y, next.position.z), { block: cell.block, state: next.state });
      }
    }
    this.commit(changes, keep);
  }

  /**
   * Sets the speed of a motor or something like it. Changes made while a slider is being dragged
   * end up in one step, so that they are undone together.
   */
  setValue(p: Position, name: string, value: string, done: boolean): void {
    const cell = this.world.at(p);
    if (!cell || p.y < 0) return;
    const key = keyOf(p.x, p.y, p.z);
    const topic = `${key} ${name}`;
    if (cell.state[name] !== value) this.commit(new Map([[key, { block: cell.block, state: { ...cell.state, [name]: value } }]]), true, topic);
    if (done) this.open = '';
  }

  /** Turns a placed block a step further around. */
  rotate(p: Position): boolean {
    const cell = this.world.at(p);
    if (!cell || p.y < 0) return false;
    const state = turn(cell.block, cell.state);
    if (state === cell.state) return false;
    if (companion(cell, p)) {
      // Two-part blocks have to move their other half along.
      const next = companion({ block: cell.block, state }, p)!;
      const there = this.world.at(next.position);
      const old = companion(cell, p)!;
      if ((there && there.block !== cell.block) || !this.world.isBuildable(next.position)) return false;
      this.commit(new Map<number, Cell | undefined>([
        [keyOf(old.position.x, old.position.y, old.position.z), undefined],
        [keyOf(p.x, p.y, p.z), { block: cell.block, state }],
        [keyOf(next.position.x, next.position.y, next.position.z), { block: cell.block, state: next.state }],
      ]), true);
      return true;
    }
    // Rails would turn right back to face their neighbours.
    this.setState(p, state, state.shape !== cell.state.shape);
    return true;
  }

  clear(): void {
    this.commit(new Map([...this.world.entries()].map(([key]) => [key, undefined])));
  }

  undo(): boolean {
    this.open = '';
    const step = this.undoStack.pop();
    if (!step) return false;
    this.redoStack.push(step);
    this.world.apply(step.map(([key, before]) => [key, before] as const));
    return true;
  }

  redo(): boolean {
    this.open = '';
    const step = this.redoStack.pop();
    if (!step) return false;
    this.undoStack.push(step);
    this.world.apply(step.map(([key, , after]) => [key, after] as const));
    return true;
  }

  /** The world after a change, with all joined neighbours, without changing anything. */
  preview(plan: ReadonlyMap<number, Cell | undefined>, keep = false): Map<number, Cell | undefined> {
    const next = new Map(plan);
    const at = (p: Position): Cell | undefined => {
      const key = keyOf(p.x, p.y, p.z);
      return next.has(key) ? next.get(key) : this.world.at(p);
    };
    const around: Surroundings = { at, isFullSide: this.around.isFullSide, squares: new Map() };

    const queue: number[] = [];
    const queued = new Set<number>();
    const add = (p: Position): void => {
      const key = keyOf(p.x, p.y, p.z);
      if (!queued.has(key)) {
        queued.add(key);
        queue.push(key);
      }
    };
    const addNeighbours = (p: Position): void => {
      for (const d of DIRECTIONS) {
        const n = step(p, d);
        add(n);
        // Dust and rails also climb up and down one block.
        if (axisOf(d) !== 'y') {
          add(step(n, UP));
          add(step(n, DOWN));
        }
      }
    };
    for (const key of plan.keys()) {
      const p = positionOf(key);
      add(p);
      addNeighbours(p);
    }
    const merged = new Set<number>();
    for (let i = 0; i < queue.length && i < MAX_UPDATES; i++) {
      const key = queue[i];
      queued.delete(key);
      const p = positionOf(key);
      const cell = at(p);
      if (!cell || p.y < 0) continue;
      if (isMerging(cell.block) && !merged.has(key)) {
        // One more block can change a whole tank, also where the blocks in between stay the same.
        merged.add(key);
        for (const d of DIRECTIONS) if (at(step(p, d))?.block === cell.block) add(step(p, d));
      }
      let state = connect(cell, p, around);
      if (keep && plan.has(key) && state !== cell.state) {
        // The user chose this state by hand. Only what cannot be seen in it may change.
        state = { ...cell.state, ...Object.fromEntries(Object.entries(state).filter(([name]) => name.startsWith('_'))) };
        if (Object.keys(state).every((name) => state[name] === cell.state[name])) continue;
      }
      if (state === cell.state) continue;
      next.set(key, { block: cell.block, state });
      addNeighbours(p);
    }
    return next;
  }

  private commit(plan: ReadonlyMap<number, Cell | undefined>, keep = false, topic = ''): void {
    const changes: Change[] = [];
    for (const [key, after] of this.preview(plan, keep)) {
      const before = this.world.at(positionOf(key));
      if (before !== after) changes.push([key, before, after]);
    }
    if (!changes.length) return;
    const last = this.undoStack[this.undoStack.length - 1];
    if (topic && topic === this.open && last) {
      const known = new Map(last.map((change) => [change[0], change]));
      for (const [key, before, after] of changes) known.set(key, [key, known.has(key) ? known.get(key)![1] : before, after]);
      this.undoStack[this.undoStack.length - 1] = [...known.values()];
    } else this.undoStack.push(changes);
    this.open = topic;
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this.world.apply(changes.map(([key, , after]) => [key, after] as const));
  }

  /** Two slabs make a full block, and candles or snow pile up. */
  private stack(clicked: Cell, block: Block, { face, height }: Target): Cell | null {
    if (clicked.block !== block) return null;
    const { state } = clicked;
    if (block.property('type')?.values.includes('double')) {
      const fills = (state.type === 'bottom' && (face === UP || (axisOf(face) !== 'y' && height > 0.5)))
        || (state.type === 'top' && (face === DOWN || (axisOf(face) !== 'y' && height <= 0.5)));
      return fills && axisOf(face) === 'y' ? { block, state: { ...state, type: 'double' } } : null;
    }
    for (const name of STACKING) {
      const values = block.property(name)?.values;
      const i = values?.indexOf(state[name]) ?? -1;
      if (values && i >= 0 && i + 1 < values.length) return { block, state: { ...state, [name]: values[i + 1] } };
    }
    return null;
  }
}

function turned(block: Block, state: State, turns: number): State {
  for (let i = 0; i < turns; i++) state = turn(block, state);
  return state;
}

function matches(state: State, wanted: State): boolean {
  return ['half', 'part'].every((name) => state[name] === wanted[name]);
}

/** The other part of blocks that take up two spaces: doors, tall plants and beds. */
export function companion({ block, state }: Cell, p: Position): { position: Position; state: State } | null {
  if (block.property('half')?.values.includes('upper')) {
    const upper = state.half === 'upper';
    return { position: step(p, upper ? DOWN : UP), state: { ...state, half: upper ? 'lower' : 'upper' } };
  }
  if (block.property('part')?.values.includes('head') && state.facing) {
    const head = state.part === 'head';
    const facing = directionFromName(state.facing) as Direction;
    return { position: step(p, head ? opposite(facing) : facing), state: { ...state, part: head ? 'foot' : 'head' } };
  }
  return null;
}

/** The properties that `turn` goes through, best first. */
const TURNING = ['facing', 'axis', 'rotation', 'orientation', 'shape'];

/** The next way a block can point. Returns the same state when it has no direction. */
export function turn(block: Block, state: State): State {
  for (const name of TURNING) {
    const property = block.property(name);
    if (!property || property.values.length < 2) continue;
    if (name === 'shape' && !property.values.some((v) => /^(north_south|zo)$/.test(v))) continue;
    const { values } = property;
    // Horizontal directions go around clockwise, which is not the order the game lists them in.
    const order = name === 'facing' ? ['north', 'east', 'south', 'west', 'up', 'down'].filter((v) => values.includes(v)) : values;
    const next = order[(order.indexOf(state[name]) + 1) % order.length];
    // Blocks with a second axis go through both of them before they turn on.
    if (name === 'facing' && state.axis_along_first === 'false') return { ...state, axis_along_first: 'true' };
    return { ...state, [name]: next, ...(state.axis_along_first ? { axis_along_first: 'false' } : {}) };
  }
  return state;
}
