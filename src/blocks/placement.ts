// SPDX-License-Identifier: GPL-3.0-or-later
import {
  DIRECTION_NAMES, DOWN, UP, axisOf, clockwise, counterClockwise, nearestDirection, opposite, type Direction, type Vec3,
} from '../model/directions';
import type { State } from '../model/blockstates';
import type { Block } from './library';

/** How the player looks and clicks while placing a block. */
export interface Placement {
  /** View direction. */
  look: Readonly<Vec3>;
  /** The side of the existing block that was clicked. */
  face: Direction;
  /** How far up the clicked side the pointer is, 0 to 1. Only matters for walls. */
  height: number;
}

/**
 * The state a block gets when placed, following the same rules as the game: logs lie along the
 * clicked side, furnaces face you, stairs lead away from you.
 */
export function placementState(block: Block, { look, face, height }: Placement): State {
  const state: Record<string, string> = { ...block.defaultState };
  const values = (name: string): readonly string[] => block.property(name)?.values ?? [];
  const has = (name: string, ...wanted: string[]): boolean => {
    const list = values(name);
    return list.length > 0 && wanted.every((v) => list.includes(v));
  };
  const set = (name: string, value: string): void => {
    if (values(name).includes(value)) state[name] = value;
  };

  const ahead = horizontal(look);
  const nearest = nearestLook(look);
  const onSide = axisOf(face) !== 'y';
  const { id } = block;

  if (block.axisRule !== 'fixed') {
    if (has('axis', 'y')) set('axis', axisOf(block.axisRule === 'face' ? face : nearest));
    else set('axis', axisOf(block.axisRule === 'look-cw' ? clockwise(ahead) : ahead));
  }

  if (has('facing') && block.facingRule !== 'fixed') {
    const direction = ((): Direction => {
      switch (block.facingRule) {
        case 'face': return face;
        case 'face-opposite': return opposite(face);
        case 'hopper': return onSide ? opposite(face) : DOWN;
        case 'wall-or-look': return onSide ? face : ahead;
        case 'wall-or-toward': return onSide ? face : opposite(ahead);
        case 'look-cw': return clockwise(ahead);
        case 'look-ccw': return counterClockwise(ahead);
        case 'look': return has('facing', 'up') ? nearest : ahead;
        default: return opposite(has('facing', 'up') ? nearest : ahead);
      }
    })();
    set('facing', DIRECTION_NAMES[direction]);
  }

  const topHalf = face === DOWN || (onSide && height > 0.5);
  if (has('half', 'top')) set('half', topHalf ? 'top' : 'bottom');
  if (has('type', 'top')) set('type', topHalf ? 'top' : 'bottom');
  const surface = face === UP ? 'floor' : face === DOWN ? 'ceiling' : 'wall';
  if (has('face')) set('face', surface);
  if (has('attachment')) set('attachment', onSide ? 'single_wall' : surface);
  if (has('hanging')) set('hanging', String(face === DOWN));
  if (has('ceiling')) set('ceiling', String(face === DOWN));
  if (has('on_floor')) set('on_floor', String(face === UP || (onSide && look[1] <= 0)));
  // Some blocks start out powered, but nothing here gives them a signal.
  if (has('powered', 'false')) set('powered', 'false');
  if (has('vertical_direction') && !onSide) set('vertical_direction', face === UP ? 'up' : 'down');
  if (has('shape', 'north_south')) set('shape', axisOf(ahead) === 'z' ? 'north_south' : 'east_west');
  if (has('rotation', '15')) {
    // Signs and banners face you. Heads look the same way as you.
    const turned = /_(head|skull)$/.test(id) ? 0 : 8;
    set('rotation', String((sixteenth(look) + turned) % 16));
  }
  if (has('rotation', '45')) {
    // Bolts and the like, in degrees.
    const turned = Math.round(sixteenth(look) / 2) * 45;
    set('rotation', String((onSide ? 180 : face === UP ? 540 - turned : turned) % 360));
  }
  if (has('orientation', 'north_up')) {
    const front = id === 'minecraft:jigsaw' ? face : opposite(nearest);
    const top = front === UP && id !== 'minecraft:jigsaw' ? ahead : opposite(ahead);
    set('orientation', `${DIRECTION_NAMES[front]}_${axisOf(front) === 'y' ? DIRECTION_NAMES[top] : 'up'}`);
  }

  if (has('north', 'true') && has('west', 'true')) placeSides(block, { ahead, nearest, face, onSide, has, set });
  placeCreate(state, block, { ahead, nearest, face, onSide, has, set });
  return state;
}

interface Tools {
  ahead: Direction;
  nearest: Direction;
  face: Direction;
  onSide: boolean;
  has(name: string, ...wanted: string[]): boolean;
  set(name: string, value: string): void;
}

/** Blocks with a switch per side. Most of them join their neighbours later, in `connections.ts`. */
function placeSides(block: Block, { ahead, nearest, face, has, set }: Tools): void {
  const sides = DIRECTION_NAMES.filter((d) => has(d, 'true'));
  const only = (...on: Direction[]): void => {
    for (const d of sides) set(d, String(on.some((o) => DIRECTION_NAMES[o] === d)));
  };
  // Vines and lichen grow on the side you click, a lone pipe lies the way you look.
  if (/vine$|lichen$|_vein$|_clump$/.test(block.path)) only(opposite(face));
  else if (/(^|_)(fluid|encased)_pipe$/.test(block.path)) only(nearest, opposite(nearest));
  else if (/railing$/.test(block.path)) only(ahead);
}

/** Properties that Create and its addons share. */
function placeCreate(state: Record<string, string>, block: Block, { ahead, nearest, face, onSide, has, set }: Tools): void {
  if (has('axis_along_first') && has('facing') && !/bracket$/.test(block.path)) {
    // Says along which of its two possible axes a block with a facing takes its shaft.
    const facing = DIRECTION_NAMES.indexOf(state.facing as (typeof DIRECTION_NAMES)[number]) as Direction;
    const alongX = axisOf(ahead) === 'x';
    const across = /ometer$|gauge$|handle$|rope_(winch|connector)$|rockcutting_wheel$|velocity_sensor$/.test(block.path);
    if (/directional_gearshift$/.test(block.path)) set('axis_along_first', String(alongX !== (axisOf(nearest) === 'y')));
    else set('axis_along_first', String(facing >= 0 && axisOf(facing) === 'y' ? alongX !== across : axisOf(facing) === 'z'));
    if (has('flipped')) set('flipped', String(axisOf(facing) === 'y' && isPositive(ahead)));
  }
  if (has('double_face')) {
    set('double_face', onSide ? 'wall' : face === UP ? 'floor' : 'ceiling');
    set('facing', DIRECTION_NAMES[onSide ? face : clockwise(ahead)]);
  }
  if (has('target', 'wall')) {
    set('target', nearest === UP ? 'floor' : nearest === DOWN ? 'ceiling' : 'wall');
    const away = axisOf(nearest) === 'y' && !/optical_sensor$/.test(block.path);
    set('facing', DIRECTION_NAMES[away ? ahead : opposite(ahead)]);
  }
  if (has('face') && !onSide) {
    // These sit on floors and ceilings turned one way or the other, unlike vanilla buttons.
    if (/stock_link$/.test(block.path)) set('facing', DIRECTION_NAMES[face === UP ? ahead : opposite(ahead)]);
    else if (/(placard|factory_gauge)$/.test(block.path)) set('facing', DIRECTION_NAMES[face === UP ? opposite(ahead) : ahead]);
  }
  if (has('attachment') && onSide) set('facing', DIRECTION_NAMES[opposite(face)]);
  if (has('pointing')) set('pointing', face === UP ? 'down' : 'up');
  if (has('vertical')) set('vertical', String(axisOf(nearest) === 'y'));
  if (/funnel$/.test(block.path)) set('extracting', 'true');
  if (/blaze_burner$/.test(block.path)) set('blaze', 'smouldering');
  if (has('shape', 'zo', 'an')) {
    set('shape', onSide ? `a${DIRECTION_NAMES[ahead][0]}` : axisOf(ahead) === 'z' ? 'zo' : 'xo');
  }
  if (has('x') && has('z') && has('top') && has('bottom')) {
    // Metal girders: a beam along the clicked side.
    const axis = axisOf(face);
    set('axis', axis);
    set('x', String(axis === 'x'));
    set('z', String(axis === 'z'));
    set('top', String(axis === 'y'));
    set('bottom', String(axis === 'y'));
  }
}

/** The horizontal direction closest to where the player looks. */
export function horizontal(look: Readonly<Vec3>): Direction {
  return nearestDirection(look[0], 0, look[2] || (look[0] ? 0 : -1));
}

/** The closest of all six directions. */
export function nearestLook(look: Readonly<Vec3>): Direction {
  return nearestDirection(look[0], look[1], look[2]);
}

function isPositive(d: Direction): boolean {
  return (d & 1) === 1;
}

/** View direction in sixteenths of a turn: 0 is south, 4 is west. */
function sixteenth(look: Readonly<Vec3>): number {
  const degrees = (Math.atan2(-look[0], look[2]) * 180) / Math.PI;
  return ((Math.round(degrees / 22.5) % 16) + 16) % 16;
}
