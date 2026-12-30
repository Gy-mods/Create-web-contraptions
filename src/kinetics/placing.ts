// SPDX-License-Identifier: GPL-3.0-or-later
import type { Block } from '../blocks/library';
import type { State } from '../model/blockstates';
import {
  DIRECTIONS, DIRECTION_NAMES, DOWN, EAST, NORMALS, NORTH, SOUTH, UP, WEST, axisOf, counterClockwise, directionFromName, directionsOf,
  isPositive, nearestDirection, opposite, type Axis, type Direction, type Vec3,
} from '../model/directions';
import { keyOf, step, type Cell, type Position } from '../world/world';
import { kindOf, kineticOf } from './kinds';

/*
 * What Create does when you place something that turns: it lines up with the shafts next to it,
 * shafts grow at their ends, and cogwheels go where their teeth touch.
 */

/** A click with a block in hand. */
export interface Click {
  /** The block that was clicked. */
  position: Position;
  face: Direction;
  /** Where exactly, measured from the lower corner of that block. */
  at: Readonly<Vec3>;
  look: Readonly<Vec3>;
}

/** The blocks around, and where there is room. */
export interface Room {
  at(p: Position): Cell | undefined;
  isFree(p: Position): boolean;
}

/** The order in which the game goes around a block. When shafts wait on two sides, the last one counts. */
const AROUND: readonly Direction[] = [SOUTH, WEST, NORTH, EAST];
const LONGEST_POLE = 12;
/** A belt spans this many blocks at most, along its longest side. */
const LONGEST_BELT = 20;

const isShaft = (path: string): boolean => /(^|_)shaft$/.test(path) && !/(^|_)(encased|gantry|engine)_|^(auger|copycat)_/.test(path);
const isAuger = (path: string): boolean => /^auger_(shaft|cog)$/.test(path);
/** Cogwheels proper, not machines that have one. */
const isCogwheel = (path: string): boolean => /(^|_)cogwheel$/.test(path) && !/(^|_)encased_/.test(path);

/** The directions from the middle of the clicked block, closest to the pointer first. */
function byDistance({ at }: Click, wanted: (d: Direction) => boolean): Direction[] {
  const distance = (d: Direction): number => Math.hypot(...NORMALS[d].map((n, i) => n - (at[i] - 0.5)));
  return DIRECTIONS.filter(wanted).map((d) => [d, distance(d)] as const).sort((a, b) => a[1] - b[1]).map(([d]) => d);
}

/** True when a shaft comes out of the neighbour on this side. */
function meets(p: Position, side: Direction, room: Room): boolean {
  const cell = room.at(step(p, side));
  return !!cell && !!kineticOf(cell.block, cell.state)?.sides[opposite(side)];
}

/** The side with a shaft to connect to. Null when there is none, or when they do not agree on an axis. */
function shaftSide(p: Position, sides: readonly Direction[], room: Room): Direction | null {
  let found: Direction | null = null;
  for (const side of sides) {
    if (!meets(p, side, room)) continue;
    if (found !== null && axisOf(found) !== axisOf(side)) return null;
    found = side;
  }
  return found;
}

/** Large cogwheels need the space next to them. */
function hasRoomForCog(large: boolean, axis: Axis, p: Position, room: Room): boolean {
  return DIRECTIONS.every((d) => {
    const cell = axisOf(d) === axis ? undefined : room.at(step(p, d));
    if (!cell || cell.state.axis === axisOf(d)) return true;
    const cog = kindOf(cell.block.id)?.cog;
    return cog !== 'large' && !(large && cog === 'small');
  });
}

/**
 * Finds a better place for a shaft or cogwheel than right next to the clicked side: at the end of
 * the clicked shaft, or where the teeth touch.
 */
export function snap(block: Block, click: Click, room: Room): { position: Position; axis: Axis } | null {
  const { position: p } = click;
  const clicked = room.at(p);
  if (!clicked) return null;

  // Which blocks can stand in one line with the clicked one.
  const inLine = isShaft(clicked.block.path) ? (path: string) => isShaft(path) || isCogwheel(path) : isAuger(clicked.block.path) ? isAuger : null;
  if (inLine?.(block.path)) {
    const axis = clicked.state.axis as Axis;
    for (const d of byDistance(click, (d) => axisOf(d) === axis)) {
      let length = 1;
      while (length <= LONGEST_POLE) {
        const next = room.at(step(p, d, length));
        if (!next || !inLine(next.block.path) || next.state.axis !== axis) break;
        length++;
      }
      const end = step(p, d, length);
      if (length <= LONGEST_POLE && room.isFree(end)) return { position: end, axis };
    }
    return null;
  }

  const kinetic = kineticOf(clicked.block, clicked.state);
  if (!isCogwheel(block.path) || !kinetic) return null;
  const large = kindOf(block.id)?.cog === 'large';
  if (large && kinetic.link === 'controller') {
    const above = step(p, UP);
    return room.isFree(above) ? { position: above, axis: kinetic.axis === 'x' ? 'z' : 'x' } : null;
  }
  if (!kinetic.cog) return null;
  const { axis } = kinetic;
  const across = (['x', 'y', 'z'] as const).filter((a) => a !== axis);
  // The middle is the shaft: there the cogwheel goes on its end.
  const inPart = (a: Axis): number => {
    const v = click.at['xyz'.indexOf(a)];
    return v - Math.floor(v);
  };
  if (across.every((a) => inPart(a) > 0.31 && inPart(a) < 0.69)) return null;

  const fits = (position: Position, cogAxis: Axis, needsRoom: boolean): boolean => room.isFree(position) && hasRoomForCog(needsRoom, cogAxis, position, room);
  const around = byDistance(click, (d) => axisOf(d) !== axis);
  if (large && kinetic.cog === 'large') {
    const [side] = byDistance(click, (d) => axisOf(d) === axis);
    const d = around.find((d) => fits(step(step(p, d), side), axisOf(d), true));
    return d === undefined ? null : { position: step(step(p, d), side), axis: axisOf(d) };
  }
  if (!large && kinetic.cog === 'small') {
    const d = around.find((d) => fits(step(p, d), axis, false));
    return d === undefined ? null : { position: step(p, d), axis };
  }
  const [closest] = around;
  const d = around.find((d) => axisOf(d) !== axisOf(closest) && fits(step(step(p, d), closest), axis, kinetic.cog === 'large'));
  return d === undefined ? null : { position: step(step(p, d), closest), axis };
}

/** Turns a block that is about to be placed so that it connects to the shafts next to it. */
export function align(block: Block, state: State, p: Position, { face, look }: Click, room: Room): State {
  const kind = kindOf(block.id);
  if (!kind) return state;
  const { path } = block;
  const ahead = nearestDirection(look[0], 0, look[2]);
  const nearest = nearestDirection(...(look as Vec3));
  const facing = directionFromName(state.facing);
  const face6 = (d: Direction | null): State => (d === null || !block.property('facing')?.values.includes(DIRECTION_NAMES[d]) ? state : { ...state, facing: DIRECTION_NAMES[d] });
  const flip = (d: Direction | null): Direction | null => (d === null ? null : opposite(d));

  if (isCogwheel(path)) {
    const below = room.at(step(p, DOWN));
    if (kind.cog === 'large' && below && kindOf(below.block.id)?.link === 'controller') return { ...state, axis: below.state.axis === 'x' ? 'z' : 'x' };
    const against = room.at(step(p, opposite(face)));
    const cog = against && kineticOf(against.block, against.state);
    if (cog?.cog === 'small') return { ...state, axis: cog.axis };
    return { ...state, axis: axisOf(shaftSide(p, DIRECTIONS, room) ?? face) };
  }

  if (/ometer$/.test(path) && meets(p, opposite(face), room)) {
    // Gauges put on the end of a shaft show their dial to the player.
    if (axisOf(face) === 'y') return { ...state, facing: DIRECTION_NAMES[opposite(ahead)], axis_along_first: String(axisOf(ahead) === 'x') };
    const [away, towards] = axisOf(face) === 'x' ? [NORTH, SOUTH] : [WEST, EAST];
    return { ...state, facing: DIRECTION_NAMES[isPositive(nearest) ? away : towards], axis_along_first: String(axisOf(face) === 'x') };
  }

  if (kind.gate === 'two inputs') {
    const side = shaftSide(p, DIRECTIONS, room);
    if (side === null || axisOf(side) === axisOf(nearest)) return state;
    return { ...face6(nearest), axis_along_first: String(axisOf(side) === 'x' || (axisOf(side) === 'y' && axisOf(nearest) === 'x')) };
  }

  switch (kind.shape) {
    case 'along':
    case 'alongOrUpright': {
      if (!state.axis) return state;
      const level = !block.property('axis')!.values.includes('y');
      if (kind.link === 'controller') {
        const above = room.at(step(p, UP));
        const cog = above && kineticOf(above.block, above.state);
        if (cog?.cog === 'large' && cog.axis !== 'y') return { ...state, axis: cog.axis === 'x' ? 'z' : 'x' };
      }
      const side = shaftSide(p, level && kind.shape === 'along' ? AROUND : DIRECTIONS, room);
      if (side === null) return state;
      if (kind.shape === 'along') return { ...state, axis: axisOf(side) };
      return { ...state, vertical: String(axisOf(side) === 'y'), axis: axisOf(axisOf(side) === 'y' ? ahead : side) };
    }
    case 'front':
      return face6(shaftSide(p, block.property('facing')?.values.includes('up') ? DIRECTIONS : AROUND, room));
    case 'back':
    case 'swivel':
      return face6(flip(shaftSide(p, block.property('facing')?.values.includes('up') ? DIRECTIONS : AROUND, room)));
    case 'through': {
      if (/(^|_)press$/.test(path)) return face6(shaftSide(p, AROUND, room));
      const next = face6(flip(shaftSide(p, DIRECTIONS, room)));
      if (kind.link !== 'gantry shaft') return next;
      // Gantry shafts go on in the same direction as the one they are attached to.
      const own = directionFromName(next.facing) as Direction;
      const neighbour = room.at(step(p, opposite(own)));
      const other = neighbour?.block === block ? neighbour : room.at(step(p, opposite(face)));
      return other?.block === block && axisOf(directionFromName(other.state.facing) as Direction) === axisOf(own) ? { ...next, facing: other.state.facing } : next;
    }
    case 'bare':
      return /pump$/.test(path) ? face6(flip(shaftSide(p, DIRECTIONS, room))) : state;
    case 'standing': {
      const side = state.axis ? shaftSide(p, AROUND, room) : null;
      return side === null ? state : { ...state, axis: axisOf(side) === 'x' ? 'z' : 'x' };
    }
    case 'right': {
      const side = shaftSide(p, AROUND, room);
      return side === null ? state : face6(counterClockwise(side));
    }
    case 'across':
    case 'crossed':
    case 'saw': {
      if (facing < 0 || state.axis_along_first === undefined) return state;
      if (axisOf(facing as Direction) !== 'y') {
        const upright = meets(p, UP, room) || meets(p, DOWN, room);
        return { ...state, axis_along_first: String(axisOf(facing as Direction) === (upright ? 'x' : 'z')) };
      }
      const side = shaftSide(p, AROUND, room);
      return side === null ? state : { ...state, axis_along_first: String(axisOf(side) === 'x') };
    }
    default:
      return state;
  }
}

/** Cogwheels cannot be put where their teeth would run into others. */
export function hasRoom({ block, state }: Cell, p: Position, room: Room): boolean {
  return !isCogwheel(block.path) || hasRoomForCog(kindOf(block.id)?.cog === 'large', state.axis as Axis, p, room);
}

/** Casings go around shafts and cogwheels. Returns what the clicked block becomes, or null. */
export function encase(casing: Block, clicked: Cell, p: Position, room: Room, find: (id: string) => Block | undefined): Cell | null {
  const material = /^(\w+)_casing$/.exec(casing.path)?.[1];
  if (!material || !(isShaft(clicked.block.path) || isCogwheel(clicked.block.path))) return null;
  const block = find(`${casing.namespace}:${material}_encased_${clicked.block.path}`);
  if (!block) return null;
  const axis = clicked.state.axis as Axis;
  const state: Record<string, string> = { ...block.defaultState, axis };
  if (block.property('top_shaft')) {
    const [low, high] = directionsOf(axis);
    state.top_shaft = String(meets(p, high, room));
    state.bottom_shaft = String(meets(p, low, room));
  }
  return { block, state };
}

export type BeltProblem = 'axis' | 'line' | 'length' | 'blocked';

/** True for blocks a belt can start and end at. */
export const isBeltEnd = (cell: Cell | undefined): cell is Cell => !!cell && isShaft(cell.block.path);

/** A belt from one shaft to another, or why there cannot be one. */
export function beltBetween(belt: Block, from: Position, to: Position, room: Room): Map<number, Cell> | BeltProblem {
  const [first, last] = [room.at(from), room.at(to)];
  if (!isBeltEnd(first) || !isBeltEnd(last) || first.state.axis !== last.state.axis) return 'axis';
  const axis = first.state.axis as Axis;
  const [x, y, z] = [to.x - from.x, to.y - from.y, to.z - from.z];
  const sizes = [x, y, z].map(Math.abs);
  // Straight or exactly diagonal, and never along the shafts.
  const same = Number(sizes[0] === sizes[1]) + Number(sizes[1] === sizes[2]) + Number(sizes[2] === sizes[0]);
  if (same !== 1 || { x, y, z }[axis] || (axis === 'y' && x && z)) return 'line';
  const length = Math.max(...sizes);
  if (Math.hypot(x, y, z) >= LONGEST_BELT) return 'length';

  const upright = !x && !z;
  const slope = axis === 'y' ? 'sideways' : upright ? 'vertical' : y ? (y > 0 ? 'upward' : 'downward') : 'horizontal';
  const main: Axis = upright ? (axis === 'x' ? 'z' : 'x') : x ? 'x' : 'z';
  const forward = (upright ? y : x || z) > 0;
  const facing = DIRECTION_NAMES[directionsOf(main)[forward ? 1 : 0]];

  const plan = new Map<number, Cell>();
  const move = [x, y, z].map(Math.sign);
  for (let i = 0; i <= length; i++) {
    const p = { x: from.x + move[0] * i, y: from.y + move[1] * i, z: from.z + move[2] * i };
    const there = room.at(p);
    const pulley = isBeltEnd(there) && there.state.axis === axis;
    if (!pulley && !room.isFree(p)) return 'blocked';
    const part = i === 0 ? 'start' : i === length ? 'end' : pulley ? 'pulley' : 'middle';
    plan.set(keyOf(p.x, p.y, p.z), { block: belt, state: { ...belt.defaultState, facing, slope, part } });
  }
  return plan;
}
