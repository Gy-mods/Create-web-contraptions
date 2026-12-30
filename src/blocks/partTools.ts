// SPDX-License-Identifier: GPL-3.0-or-later
import { acrossAxis } from '../kinetics/shapes';
import type { State } from '../model/blockstates';
import {
  DOWN, EAST, NORTH, SOUTH, UP, WEST, axisOf, clockwise, directionsOf, opposite, type Axis, type Direction, type Vec3,
} from '../model/directions';
import { IDENTITY, centered, multiply, rotateTo, rotationX, rotationY, type Mat } from '../model/mat';
import type { Spin } from '../model/types';

/* What the tables of code-drawn parts are written with. */

export interface Part {
  /** Model id, for example `create:block/shaft_half`. */
  model: string;
  transform: Mat;
  color?: Vec3;
  /** True for parts that glow: they have the same brightness on every side. */
  flat?: boolean;
  /** Set for parts that move while the block turns. */
  spin?: Spin;
}

/** What a rule can ask about the block it applies to. */
export interface Context {
  state: State;
  path: string;
  /** The `facing` property, or north. */
  facing: Direction;
  axis: Axis;
}

export type Rule = (c: Context) => Part[];
/** First match wins. Names are matched without the namespace. */
export type RuleTable = [RegExp, Rule][];

/** Turn around the vertical axis that takes south to a horizontal direction. */
export function heading(d: Direction): number {
  return d === NORTH ? 180 : d === EAST ? 90 : d === WEST ? -90 : 0;
}

/** Tilt that takes south to a vertical direction. */
export function pitch(d: Direction): number {
  return d === UP ? -90 : d === DOWN ? 90 : 0;
}

/** Create's parts go without a namespace: `shaft_half`. Others need one: `simulated:spring/middle`. */
export const part = (name: string, transform: Mat = IDENTITY, color?: Vec3): Part => ({
  model: name.includes(':') ? name.replace(':', ':block/') : `create:block/${name}`, transform, color,
});
/** A part that turns around the middle of the block. */
export const turning = (axis: Axis, by: Spin['by'] = 'block', more: Partial<Spin> = {}): Spin => ({ axis, pivot: [0.5, 0.5, 0.5], by, rate: 1, rest: 'even', ...more });
/** Lets a part turn. */
export const spinning = (p: Part, spin: Spin): Part => ({ ...p, spin });

export const turnY = (degrees: number): Mat => centered(rotationY(degrees));

/** For models made facing south. */
export const fromSouth = (d: Direction): Mat => centered(rotateTo(SOUTH, d));
/** For models made upright, aligned with the positive end of an axis. */
export const upright = (axis: Axis): Mat => centered(rotateTo(UP, directionsOf(axis)[1]));
/** For models made facing south that keep their top side up. */
export const southUp = (d: Direction): Mat => centered(multiply(rotationY(heading(d)), rotationX(pitch(d))));
/** For models made facing up that lean over to a side. */
export const upTo = (d: Direction): Mat => centered(multiply(rotationY(heading(d)), rotationX(pitch(d) + 90)));
/** For plates made to lie on top of a block that looks up. */
export const plateOn = (d: Direction): Mat => {
  const lean = rotationX(-90 - pitch(d));
  return centered(axisOf(d) === 'y' ? lean : multiply(rotationY(heading(opposite(d))), lean));
};

export const shaft = (axis: Axis): Part => spinning(part('shaft', upright(axis)), turning(axis));
export const halfShaft = (d: Direction): Part => spinning(part('shaft_half', fromSouth(d)), turning(axisOf(d), d));
export const cog = (axis: Axis, large = false): Part =>
  spinning(part(large ? 'large_cogwheel_shaftless' : 'cogwheel_shaftless', upright(axis)), turning(axis, 'cog', large ? { rest: 'large' } : {}));

/** The shaft axis of blocks with a facing and `axis_along_first`. */
export function crossAxis({ facing, state }: Context): Axis {
  return acrossAxis(facing, state.axis_along_first === 'true');
}

export const sideAxis = (d: Direction): Axis => axisOf(clockwise(d));
