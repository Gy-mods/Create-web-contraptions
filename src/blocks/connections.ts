// SPDX-License-Identifier: GPL-3.0-or-later
import type { State } from '../model/blockstates';
import {
  DIRECTIONS, DIRECTION_NAMES, DOWN, EAST, HORIZONTAL, NORTH, SOUTH, UP, WEST, axisOf, clockwise, counterClockwise, directionFromName,
  opposite, type Axis, type Direction,
} from '../model/directions';
import type { Cell, Position } from '../world/world';
import { step } from '../world/world';
import type { Block } from './library';

/** What a block can find out about its surroundings. */
export interface Surroundings {
  at(p: Position): Cell | undefined;
  /** True when the neighbour's side is a complete square, so that things can attach to it. */
  isFullSide(cell: Cell, side: Direction): boolean;
}

type Kind = 'stairs' | 'wall' | 'fence' | 'pane' | 'gate' | 'pipe' | 'straight-pipe' | 'wire' | 'tripwire' | 'chorus' | 'rail' | 'chest' | 'ground' | 'none';

const kinds = new WeakMap<Block, Kind>();

function kindOf(block: Block): Kind {
  let kind = kinds.get(block);
  if (!kind) kinds.set(block, (kind = classify(block)));
  return kind;
}

function classify(block: Block): Kind {
  const { path, id } = block;
  const has = (name: string, value?: string): boolean => {
    const p = block.property(name);
    return !!p && (value === undefined || p.values.includes(value));
  };
  if (has('shape', 'inner_left') && has('half', 'top') && has('facing')) return 'stairs';
  if (has('north', 'low')) return 'wall';
  if (id === 'minecraft:redstone_wire') return 'wire';
  if (id === 'minecraft:tripwire') return 'tripwire';
  if (id === 'minecraft:chorus_plant') return 'chorus';
  if (has('in_wall')) return 'gate';
  if (/(^|_)fluid_pipe$/.test(path)) {
    if (has('north', 'true') && has('up', 'true')) return 'pipe';
    return 'straight-pipe';
  }
  if (has('north', 'true') && has('west', 'true') && !has('up') && !has('down')) {
    if (/fence/.test(path)) return 'fence';
    if (/pane|bars|glass|mesh|lattice|grate/.test(path)) return 'pane';
  }
  if (has('shape', 'north_south') && has('shape', 'ascending_north')) return 'rail';
  if (/^minecraft:(trapped_)?chest$/.test(id)) return 'chest';
  if (has('snowy')) return 'ground';
  return 'none';
}

/** Full blocks that fences, walls and panes still do not join. */
const NEVER_JOINED = /leaves$|^(barrier|carved_pumpkin|jack_o_lantern|melon|pumpkin|(\w+_)?shulker_box)$/;
const NOT_WOODEN = /^(nether_brick_fence)$/;

/**
 * The state a block should have given its neighbours: which sides of a fence are joined, whether
 * stairs form a corner. Returns the same object when nothing changes.
 */
export function connect(cell: Cell, p: Position, around: Surroundings): State {
  const changes = connections(cell, p, around);
  if (!changes) return cell.state;
  for (const [name, value] of Object.entries(changes)) if (cell.state[name] !== value) return { ...cell.state, ...changes };
  return cell.state;
}

function connections(cell: Cell, p: Position, around: Surroundings): Record<string, string> | null {
  const kind = kindOf(cell.block);
  const neighbour = (d: Direction): Cell | undefined => around.at(step(p, d));
  const solid = (d: Direction): boolean => {
    const n = neighbour(d);
    return !!n && !NEVER_JOINED.test(n.block.path) && around.isFullSide(n, opposite(d));
  };
  const sides = (test: (d: Direction) => boolean): Record<string, string> =>
    Object.fromEntries(HORIZONTAL.map((d) => [DIRECTION_NAMES[d], String(test(d))]));
  /** Gates join on the two sides they do not open towards. */
  const gate = (n: Cell | undefined, d: Direction): boolean =>
    !!n && kindOf(n.block) === 'gate' && axisOf(facingOf(n)) !== axisOf(d);

  switch (kind) {
    case 'stairs':
      return { shape: stairShape(cell, p, around) };
    case 'fence': {
      const wooden = !NOT_WOODEN.test(cell.block.path);
      return sides((d) => {
        const n = neighbour(d);
        return solid(d) || gate(n, d) || (!!n && kindOf(n.block) === 'fence' && !NOT_WOODEN.test(n.block.path) === wooden);
      });
    }
    case 'pane':
      return sides((d) => {
        const n = neighbour(d);
        return solid(d) || (!!n && ['pane', 'wall'].includes(kindOf(n.block)));
      });
    case 'wall':
      return wallState(cell, p, around, (d) => {
        const n = neighbour(d);
        return solid(d) || gate(n, d) || (!!n && ['pane', 'wall'].includes(kindOf(n.block)));
      });
    case 'gate': {
      const side = clockwise(facingOf(cell));
      return { in_wall: String([side, opposite(side)].some((d) => neighbour(d) && kindOf(neighbour(d)!.block) === 'wall')) };
    }
    case 'tripwire':
      return sides((d) => /^tripwire/.test(neighbour(d)?.block.path ?? ''));
    case 'chorus':
      return Object.fromEntries(DIRECTIONS.map((d) => {
        const path = neighbour(d)?.block.path ?? '';
        return [DIRECTION_NAMES[d], String(/^chorus_/.test(path) || (d === DOWN && path === 'end_stone'))];
      }));
    case 'ground':
      return { snowy: String(/^(snow|snow_block|powder_snow)$/.test(neighbour(UP)?.block.path ?? '')) };
    case 'wire':
      return wireState(p, around);
    case 'rail':
      return railState(cell, p, around);
    case 'chest':
      return chestState(cell, p, around);
    case 'pipe':
      return pipeState(cell, neighbour);
    case 'straight-pipe': {
      const joined = DIRECTIONS.filter((d) => opensTo(cell, d) && neighbour(d) && isPipe(neighbour(d)!) && opensTo(neighbour(d)!, opposite(d)));
      return { _joined: joined.map((d) => DIRECTION_NAMES[d]).join(' ') };
    }
    default:
      return null;
  }
}

function facingOf(cell: Cell): Direction {
  const d = directionFromName(cell.state.facing);
  return d < 0 ? NORTH : (d as Direction);
}

function stairShape(cell: Cell, p: Position, around: Surroundings): string {
  const facing = facingOf(cell);
  const stairsAt = (d: Direction): Cell | undefined => {
    const n = around.at(step(p, d));
    return n && kindOf(n.block) === 'stairs' && n.state.half === cell.state.half ? n : undefined;
  };
  /** A corner is only possible when the stairs next to it do not simply continue the row. */
  const free = (d: Direction): boolean => {
    const n = stairsAt(d);
    return !n || facingOf(n) !== facing;
  };
  const front = stairsAt(facing);
  if (front) {
    const d = facingOf(front);
    if (axisOf(d) !== axisOf(facing) && free(opposite(d))) return d === counterClockwise(facing) ? 'outer_left' : 'outer_right';
  }
  const back = stairsAt(opposite(facing));
  if (back) {
    const d = facingOf(back);
    if (axisOf(d) !== axisOf(facing) && free(d)) return d === counterClockwise(facing) ? 'inner_left' : 'inner_right';
  }
  return 'straight';
}

function wallState(cell: Cell, p: Position, around: Surroundings, joins: (d: Direction) => boolean): Record<string, string> {
  const above = around.at(step(p, UP));
  const covered = !!above && around.isFullSide(above, DOWN);
  const aboveWall = above && kindOf(above.block) === 'wall' ? above : undefined;
  const height = (d: Direction): string => {
    if (!joins(d)) return 'none';
    return covered || (aboveWall && aboveWall.state[DIRECTION_NAMES[d]] !== 'none') ? 'tall' : 'low';
  };
  const [n, e, s, w] = HORIZONTAL.map(height);
  const line = n === s && e === w && (n !== 'none') !== (e !== 'none');
  let post = !line;
  if (line) {
    const tall = n === 'tall' || e === 'tall';
    post = aboveWall ? aboveWall.state.up === 'true' : !!above && !tall && !covered && /torch|lantern|sign|banner|head|skull|rod$/.test(above.block.path);
  } else if (n !== 'none' && n === s && e !== 'none' && e === w) post = aboveWall?.state.up === 'true';
  return { north: n, east: e, south: s, west: w, up: String(cell.block.property('up') ? post : false) };
}

const REDSTONE = /^(redstone_(wire|torch|wall_torch|block|link)|repeater|comparator|observer|lever|target|daylight_detector|tripwire_hook|trapped_chest|lectern|detector_rail|lightning_rod|calibrated_sculk_sensor|sculk_sensor|(\w+_)?(button|pressure_plate)|analog_lever|pulse_\w+|powered_latch|powered_toggle_latch|redstone_contact|linked_transmitter)$/;

function wireState(p: Position, around: Surroundings): Record<string, string> {
  const above = around.at(step(p, UP));
  const open = !above || !around.isFullSide(above, DOWN);
  const found = HORIZONTAL.map((d) => {
    const side = step(p, d);
    const n = around.at(side);
    const isWire = (c: Cell | undefined): boolean => c?.block.id === 'minecraft:redstone_wire';
    if (n && open && around.isFullSide(n, UP) && isWire(around.at(step(side, UP)))) return around.isFullSide(n, opposite(d)) ? 'up' : 'side';
    if (n && REDSTONE.test(n.block.path)) {
      // Repeaters only join at their front and back.
      if (/^(repeater|comparator|pulse_\w+|powered_\w+)$/.test(n.block.path)) return axisOf(facingOf(n)) === axisOf(d) ? 'side' : 'none';
      return 'side';
    }
    if ((!n || !around.isFullSide(n, UP)) && isWire(around.at(step(side, DOWN)))) return 'side';
    return 'none';
  });
  const joined = found.filter((f) => f !== 'none').length;
  // A single dot of dust spreads to all sides, and one joined side always gets an opposite end.
  if (joined === 0) found.fill('side');
  else {
    for (let i = 0; i < 4; i++) {
      const sideways = found[(i + 1) % 4] !== 'none' || found[(i + 3) % 4] !== 'none';
      if (found[i] === 'none' && found[(i + 2) % 4] !== 'none' && !sideways) found[i] = 'side';
    }
  }
  return Object.fromEntries(HORIZONTAL.map((d, i) => [DIRECTION_NAMES[d], found[i]]));
}

function railState(cell: Cell, p: Position, around: Surroundings): Record<string, string> | null {
  const isRail = (c: Cell | undefined): boolean => !!c && kindOf(c.block) === 'rail';
  const joined: Direction[] = [];
  let climb: Direction | null = null;
  for (const d of [NORTH, SOUTH, EAST, WEST] as Direction[]) {
    const side = step(p, d);
    if (isRail(around.at(side)) || isRail(around.at(step(side, DOWN)))) joined.push(d);
    else if (isRail(around.at(step(side, UP)))) {
      joined.push(d);
      climb = d;
    }
  }
  if (!joined.length) return null;
  const has = (d: Direction): boolean => joined.includes(d);
  const curves = cell.block.property('shape')!.values.includes('south_east');
  const alongZ = has(NORTH) || has(SOUTH);
  const alongX = has(EAST) || has(WEST);
  if (curves && climb === null && alongZ && alongX) {
    return { shape: `${has(SOUTH) ? 'south' : 'north'}_${has(EAST) ? 'east' : 'west'}` };
  }
  if (climb !== null) return { shape: `ascending_${DIRECTION_NAMES[climb]}` };
  if (alongZ && alongX) return null;
  return { shape: alongZ ? 'north_south' : 'east_west' };
}

function chestState(cell: Cell, p: Position, around: Surroundings): Record<string, string> | null {
  const facing = facingOf(cell);
  const partner = (d: Direction): Cell | undefined => {
    const n = around.at(step(p, d));
    return n?.block === cell.block && facingOf(n) === facing ? n : undefined;
  };
  const { type } = cell.state;
  // The left half has its partner to its right, seen from the front, and the other way around.
  if (type === 'left' && partner(clockwise(facing))?.state.type === 'right') return null;
  if (type === 'right' && partner(counterClockwise(facing))?.state.type === 'left') return null;
  const right = partner(clockwise(facing));
  if (right && right.state.type !== 'left') return { type: 'left' };
  const left = partner(counterClockwise(facing));
  if (left && left.state.type !== 'right') return { type: 'right' };
  return { type: 'single' };
}

function isPipe(cell: Cell): boolean {
  return /fluid_pipe$|^(mechanical_pump|fluid_valve)$|_(mechanical_pump|fluid_valve)$/.test(cell.block.path);
}

/** Things a pipe can run into other than pipes. */
const FLUID_BLOCKS = /fluid_tank$|fluid_vessel$|^(basin|spout|item_drain|hose_pulley|portable_fluid_interface)$|cauldron$|distillation/;

/** True when a pipe-like block has an opening on a side. */
function opensTo(cell: Cell, d: Direction): boolean {
  const { state, block } = cell;
  const { path } = block;
  if (kindOf(block) === 'pipe' || /encased_fluid_pipe$/.test(path)) return kindOf(block) === 'pipe' || state[DIRECTION_NAMES[d]] === 'true';
  if (/smart_fluid_pipe$/.test(path)) return axisOf(d) === (state.face === 'wall' ? 'y' : axisOf(facingOf(cell)));
  if (state.axis) return axisOf(d) === state.axis;
  const facing = axisOf(facingOf(cell));
  if (/pump$/.test(path)) return axisOf(d) === facing;
  if (/valve$/.test(path)) {
    const first = state.axis_along_first === 'true';
    const shaft: Axis = facing === 'x' ? (first ? 'y' : 'z') : facing === 'y' ? (first ? 'x' : 'z') : first ? 'x' : 'y';
    return axisOf(d) !== facing && axisOf(d) !== shaft;
  }
  return false;
}

function pipeState(cell: Cell, neighbour: (d: Direction) => Cell | undefined): Record<string, string> {
  const joined = DIRECTIONS.filter((d) => {
    const n = neighbour(d);
    return !!n && (isPipe(n) ? opensTo(n, opposite(d)) : FLUID_BLOCKS.test(n.block.path));
  });
  let open = joined;
  if (joined.length === 1) open = [joined[0], opposite(joined[0])];
  if (joined.length === 0) {
    // Nothing to join: stay a straight piece along the axis it already has.
    const now = DIRECTIONS.filter((d) => cell.state[DIRECTION_NAMES[d]] === 'true');
    const axis = now.length === 2 && axisOf(now[0]) === axisOf(now[1]) ? axisOf(now[0]) : 'x';
    open = DIRECTIONS.filter((d) => axisOf(d) === axis);
  }
  return {
    ...Object.fromEntries(DIRECTIONS.map((d) => [DIRECTION_NAMES[d], String(open.includes(d))])),
    _joined: joined.map((d) => DIRECTION_NAMES[d]).join(' '),
  };
}
