// SPDX-License-Identifier: GPL-3.0-or-later
import type { State } from '../model/blockstates';
import {
  DIRECTIONS, DIRECTION_NAMES, DOWN, NORTH, UP, axisOf, clockwise, directionFromName, directionsOf, isPositive, opposite,
  type Axis, type Direction,
} from '../model/directions';

/*
 * Where shafts come out of a block, and around which axis it turns. A few shapes cover everything
 * in Create and its addons. Which block has which shape is in `kinds.ts`.
 */

/** What comes out of the sides, in the order of the directions: how fast it turns there compared to the block itself. 0 is no shaft. */
export type Sides = readonly number[];

export interface Shape {
  axis: Axis;
  sides: Sides;
}

const NONE: Sides = [0, 0, 0, 0, 0, 0];

function sides(...directions: Direction[]): Sides {
  const out = [0, 0, 0, 0, 0, 0];
  for (const d of directions) out[d] = 1;
  return out;
}

const facingOf = (state: State): Direction => {
  const d = directionFromName(state.facing);
  return d < 0 ? NORTH : (d as Direction);
};
const axisIn = (state: State): Axis => (state.axis as Axis | undefined) ?? axisOf(facingOf(state));

/** The shaft axis of blocks with a facing and `axis_along_first`. */
export function acrossAxis(facing: Direction, alongFirst: boolean): Axis {
  switch (axisOf(facing)) {
    case 'x': return alongFirst ? 'y' : 'z';
    case 'y': return alongFirst ? 'x' : 'z';
    default: return alongFirst ? 'x' : 'y';
  }
}

const along = (axis: Axis): Shape => ({ axis, sides: sides(...directionsOf(axis)) });
const only = (d: Direction): Shape => ({ axis: axisOf(d), sides: sides(d) });
const still = (axis: Axis): Shape => ({ axis, sides: NONE });

/** Sides around an axis, each with a speed. */
const around = (axis: Axis, speed: (d: Direction) => number): Sides => DIRECTIONS.map((d) => (axisOf(d) === axis ? 0 : speed(d)));

/** Inside a gearbox, opposite shafts turn against each other, and so do two that point the same way along their axes. */
function gearbox(axis: Axis): Shape {
  const first = axis === 'x' ? 'y' : 'x';
  return { axis, sides: around(axis, (d) => (isPositive(d) === (axisOf(d) === first) ? 1 : -1)) };
}

export const SHAPES = {
  /** A shaft along the block's axis, sticking out at both ends. */
  along: (s) => along(axisIn(s)),
  /** The same for blocks with a facing instead of an axis. */
  through: (s) => along(axisOf(facingOf(s))),
  front: (s) => only(facingOf(s)),
  back: (s) => only(opposite(facingOf(s))),
  /** Across the way the block faces. `axis_along_first` picks one of the two possible axes. */
  across: (s) => along(acrossAxis(facingOf(s), s.axis_along_first === 'true')),
  /** The same with the two ends turning against each other. */
  crossed: (s) => {
    const axis = acrossAxis(facingOf(s), s.axis_along_first === 'true');
    return { axis, sides: DIRECTIONS.map((d) => (axisOf(d) !== axis ? 0 : isPositive(d) ? -1 : 1)) };
  },
  /** Level, and to the left and right of the way the block faces. */
  beside: (s) => along(axisOf(clockwise(facingOf(s)))),
  right: (s) => only(clockwise(facingOf(s))),
  left: (s) => only(opposite(clockwise(facingOf(s)))),
  up: () => only(UP),
  down: () => only(DOWN),
  upright: () => along('y'),
  gearbox: (s) => gearbox(axisIn(s)),
  /** From Create Connected: shafts on opposite sides look the same from the outside. */
  parallel: (s) => ({ axis: axisIn(s), sides: around(axisIn(s), (d) => (isPositive(d) ? 1 : -1)) }),
  /** Each side can be turned around. */
  flipping: (s) => {
    const axis = axisIn(s);
    const faces = DIRECTIONS.filter((d) => axisOf(d) !== axis);
    const flipped = (d: Direction): boolean => s[`face_${faces.indexOf(d) + 1}_flipped`] === 'true';
    return { axis, sides: around(axis, (d) => (isPositive(d) !== flipped(d) ? 1 : -1)) };
  },
  /** Six shafts, those along the axis at half the speed. */
  sixWay: (s) => ({ axis: axisIn(s), sides: DIRECTIONS.map((d) => (isPositive(d) ? 1 : -1) * (axisOf(d) === axisIn(s) ? -0.5 : 1)) }),
  /** Turns without any shaft: cogwheels in a machine. */
  bare: (s) => still(axisIn(s)),
  bareUpright: () => still('y'),
  /** Cogwheels in a casing, open at one, both or none of their ends. */
  encased: (s) => {
    const axis = axisIn(s);
    const [low, high] = directionsOf(axis);
    return { axis, sides: sides(...(s.bottom_shaft === 'true' ? [low] : []), ...(s.top_shaft === 'true' ? [high] : [])) };
  },
  /** One block of a belt: a shaft goes through its pulleys. */
  belt: (s) => {
    const axis = s.slope === 'sideways' ? 'y' : axisOf(clockwise(facingOf(s)));
    return s.part === 'middle' ? still(axis) : along(axis);
  },
  /** Saws lying flat have their shaft at the back, others across. */
  saw: (s) => (axisOf(facingOf(s)) === 'y' ? along(s.axis_along_first === 'true' ? 'x' : 'z') : only(opposite(facingOf(s)))),
  alongOrUpright: (s) => along(s.vertical === 'true' ? 'y' : axisIn(s)),
  /** Every side has its own switch, like on the gearboxes of some addons. */
  switched: (s) => {
    const { sides: turning } = gearbox('y');
    const open = (d: Direction): boolean => {
      const name = DIRECTION_NAMES[d];
      return s[name] === 'true' || s[`${name}_shaft`] === 'true' || (d === UP && s.top_shaft === 'true') || (d === DOWN && s.bottom_shaft === 'true');
    };
    return { axis: 'y', sides: turning.map((v, d) => (open(d as Direction) ? v || (d === UP ? -1 : 1) : 0)) };
  },
  /** On the floor or hanging from the ceiling. */
  standing: (s) => only(s.ceiling === 'true' || s.on_floor === 'false' ? UP : DOWN),
  swivel: (s) => (s.assembled === 'true' ? only(opposite(facingOf(s))) : along(axisOf(facingOf(s)))),
} satisfies Record<string, (state: State) => Shape>;

export type ShapeName = keyof typeof SHAPES;
