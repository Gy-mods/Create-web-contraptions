// SPDX-License-Identifier: GPL-3.0-or-later
import type { State } from '../model/blockstates';
import {
  DIRECTIONS, DIRECTION_NAMES, DOWN, EAST, NORMALS, NORTH, SOUTH, UP, WEST, axisOf, clockwise, counterClockwise, directionFromName, directionsOf, isPositive, opposite,
  type Axis, type Direction, type Vec3,
} from '../model/directions';
import { IDENTITY, centered, chain, multiply, rotateTo, rotationX, rotationY, rotationZ, transformPoint, transformVector, translation, type Mat } from '../model/mat';
import type { Spin } from '../model/types';
import {
  cog, crossAxis, fromSouth, halfShaft, heading, part, plateOn, shaft, sideAxis, southUp, spinning, turnY, turning, upTo, upright, type Part, type Rule, type RuleTable,
} from './partTools';
import { AERONAUTICS_RULES, isAeronautics } from './partsAeronautics';
import type { Property } from './properties';
import { DYES } from './templates';

/*
 * Create draws moving parts (shafts, press heads, saw blades) from code, so their position is not in
 * the jar's blockstate files. This table says which of Create's part models belong to which block and
 * where they sit when nothing moves. It follows Create's own renderers (MIT licensed code).
 *
 * Rules match by name, so addon variants such as `brass_encased_shaft` get their parts as well.
 */

/** Four strips of cloth, as in funnels and tunnels. */
function flaps(model: string, side: Direction, offset: number): Part[] {
  return [0, 1, 2, 3].map((i) => part(model, multiply(turnY(heading(opposite(side))), translation((0.075 - 3.05 * i) / 16, 0, offset))));
}

/** The dim red of an indicator that is off. */
const UNLIT: Vec3 = [0x2c / 255, 0x03 / 255, 0];

const bearing = (top: string): Rule => ({ facing }) => [halfShaft(opposite(facing)), part(top, plateOn(facing))];

/** A part that turns around an axis other than that of its block, given for the model before it is put in place. */
function swinging(place: Mat, pivot: Vec3, axis: Direction): Spin {
  const n = transformVector(place, ...(NORMALS[axis] as Vec3));
  const main = n.findIndex((v) => Math.abs(v) > 0.5);
  return turning('xyz'[main] as Axis, 'block', { pivot: transformPoint(place, ...pivot), rate: Math.sign(n[main]) });
}

const gauge = (kind: 'speedometer' | 'stressometer'): Rule => (c) => {
  const axis = crossAxis(c);
  const out = [shaft(axis)];
  for (const side of [NORTH, SOUTH, WEST, EAST] as Direction[]) {
    if (side === opposite(c.facing) || axisOf(side) === axis || (axis === 'y' && side !== c.facing)) continue;
    const yaw = side === SOUTH ? 0 : side === WEST ? 90 : side === NORTH ? 180 : 270;
    const place = turnY(-yaw - 90);
    // The pointer turns around a pin low in the dial, by a quarter turn at the end of the scale.
    const pin = 5.75 / 16;
    const dial: Spin = { ...swinging(place, [0, pin, pin], EAST), by: kind, rest: 0 };
    out.push(part(`gauge/${kind}/head`, place), spinning(part('gauge/dial', place), dial));
  }
  return out;
};

const portable = (kind: string): Rule => ({ facing }) => {
  const place = centered(multiply(rotationY(heading(facing)), rotationX(facing === UP ? 0 : facing === DOWN ? 180 : 90)));
  return [part(`${kind}/block_middle`, multiply(place, translation(0, 0.375, 0))), part(`${kind}/block_top`, place)];
};

const arm: Rule = ({ state }) => {
  const joints: Mat[] = [];
  let m: Mat = multiply(translation(0.5, 0.5, 0.5), state.ceiling === 'true' ? rotationX(180) : IDENTITY);
  const move = (...mats: Mat[]): void => {
    m = chain(m, ...mats);
    joints.push(m);
  };
  // The pose of an arm that has nothing to do: folded over itself.
  move(translation(0, 4 / 16, 0));
  move(translation(0, 2 / 16, 0), rotationX(135));
  move(translation(0, 0, -14 / 16), rotationX(-135));
  move(translation(0, 0, -15 / 16), rotationX(-45));
  const grip = (flip: number): Mat => chain(joints[3], translation(0, -flip / 16, -6 / 16));
  return [
    spinning(part('mechanical_arm/cog'), turning('y', 'cog')),
    part('mechanical_arm/base', joints[0]),
    part('mechanical_arm/lower_body', joints[1]),
    part('mechanical_arm/upper_body', joints[2]),
    part('mechanical_arm/claw_base', joints[3]),
    part('mechanical_arm/upper_claw_grip', grip(-1)),
    part('mechanical_arm/lower_claw_grip', grip(1)),
  ];
};

const belt: Rule = ({ state, facing }) => {
  const { slope } = state;
  const diagonal = slope === 'upward' || slope === 'downward';
  const sideways = slope === 'sideways';
  let start = state.part === 'start';
  let end = state.part === 'end';
  if (slope === 'downward' || (slope === 'vertical' && (facing === SOUTH || facing === EAST))) [start, end] = [end, start];
  const place = centered(chain(
    rotationY(heading(facing) + (slope === 'upward' ? 180 : 0) + (sideways ? 270 : 0)),
    rotationZ(sideways ? 90 : 0),
    rotationX(!diagonal && slope !== 'horizontal' ? 90 : 0),
  ));
  const piece = start ? 'start' : end ? 'end' : 'middle';
  const [alongX, alongZ] = [axisOf(facing) === 'x', axisOf(facing) === 'z'];
  // Which way the pattern runs depends on how the model was turned to get here.
  let rate = !isPositive(facing) !== (slope === 'upward') !== ((alongX && !diagonal) || (alongZ && diagonal)) ? -1 : 1;
  if (sideways && (facing === NORTH || facing === EAST)) rate = -rate;
  const slide = (name: string, rest: number): Part => spinning(part(`belt/${name}`, place), { axis: 'slide', pivot: [0, 0, 0], by: 'block', rate, rest });
  const out = diagonal ? [slide(`diagonal_${piece}`, 0)] : [slide(piece, 0), slide(`${piece}_bottom`, 0.5)];
  if (state.part !== 'middle') {
    const side = sideways ? UP : clockwise(facing);
    const axis = axisOf(side);
    out.push(spinning(part('belt_pulley', centered(chain(rotationY(axis === 'x' ? 90 : 0), rotationX(axis === 'y' ? 90 : 0), rotationX(90)))), turning(axis)));
  }
  return out;
};

const crafter: Rule = ({ state, facing }) => {
  const turn = { up: 0, right: 90, down: 180, left: 270 }[state.pointing] ?? 0;
  return [
    cog(axisOf(facing)),
    part('mechanical_crafter/arrow', centered(multiply(rotationY(heading(facing)), rotationX(turn)))),
  ];
};

const deployer: Rule = (c) => {
  const { facing, state } = c;
  const place = multiply(rotationY(heading(facing)), rotationX(facing === UP ? 270 : facing === DOWN ? 90 : 0));
  const turnPole = (state.axis_along_first === 'true') !== (axisOf(facing) === 'z');
  return [
    shaft(crossAxis(c)),
    part('deployer/pole', centered(multiply(place, rotationZ(turnPole ? 90 : 0)))),
    part('deployer/hand_pointing', centered(place)),
  ];
};

const saw: Rule = (c) => {
  const { facing, state } = c;
  if (axisOf(facing) !== 'y') return [halfShaft(opposite(facing)), part('mechanical_saw/blade_horizontal_inactive', southUp(facing))];
  const along = state.axis_along_first === 'true';
  return [
    shaft(along ? 'x' : 'z'),
    part('mechanical_saw/blade_vertical_inactive', multiply(southUp(facing), turnY(along ? 90 : 0))),
  ];
};

const encasedCog = (large: boolean): Rule => ({ state, axis }) => {
  const [negative, positive] = directionsOf(axis);
  const out = [cog(axis, large)];
  if (state.top_shaft === 'true') out.push(halfShaft(positive));
  if (state.bottom_shaft === 'true') out.push(halfShaft(negative));
  return out;
};

const splitShaft: Rule = ({ state, axis }) => directionsOf(state.vertical === 'true' ? 'y' : axis).map(halfShaft);

const packager = (tray: string): Rule => ({ facing }) => {
  const back = opposite(facing);
  const n = NORMALS[back];
  const yaw = back === SOUTH ? 0 : back === WEST ? 90 : back === NORTH ? 180 : back === EAST ? 270 : 0;
  return [
    part('packager/hatch_closed', multiply(translation(n[0] * 0.49999, n[1] * 0.49999, n[2] * 0.49999), southUp(back))),
    part(`${tray}/tray`, turnY(yaw)),
  ];
};

const clock: Rule = ({ facing }) => {
  const place = turnY(heading(counterClockwise(facing)));
  return [
    halfShaft(opposite(facing)),
    ...['hour_hand', 'minute_hand', 'left_door', 'right_door'].map((p) => part(`cuckoo_clock/${p}`, place)),
  ];
};

const roller: Rule = ({ facing }) => {
  const n = NORMALS[facing];
  const reach = 17 / 16;
  return [
    part('mechanical_roller/wheel', chain(
      translation(n[0] * reach, -0.25, n[2] * reach), turnY(heading(facing)), translation(0, -0.5, 0.5), rotationY(90),
    )),
    part('mechanical_roller/frame', turnY(heading(facing) + 180)),
  ];
};

const bogey = (large: boolean): Rule => ({ axis }) => {
  // Wheels run along the track, half a block above the bogey block.
  const place = multiply(turnY(axis === 'x' ? 90 : 0), translation(0.5, 0, 0.5));
  const at = (name: string, x = 0, y = 0, z = 0): Part => part(name, chain(place, translation(x, y, z)));
  const axle = (z: number): Part => part('shaft', chain(place, translation(-0.5, 0.25, z), upright('z')));
  if (!large) {
    return [axle(0), axle(-1), at('track/bogey/bogey_frame'), at('track/bogey/bogey_wheel', 0, 0.75, 1), at('track/bogey/bogey_wheel', 0, 0.75, -1)];
  }
  const cross = (z: number): Part => part('shaft', chain(place, translation(-0.5, 0.25, z), upright('x')));
  return [
    axle(0), axle(-1), cross(0.5), cross(-1.5),
    at('track/bogey/bogey_drive'), at('track/bogey/bogey_drive_belt'), at('track/bogey/bogey_drive_piston'),
    at('track/bogey/bogey_drive_wheel', 0, 1), at('track/bogey/bogey_drive_wheel_pin', 0, 1.25),
  ];
};

/**
 * Pipes get a rim on every open end and a casing where three or more meet. Which ends are open
 * depends on the neighbours: `connections.ts` lists the joined sides in the `_joined` entry.
 */
const pipe: Rule = ({ state }) => {
  const open = DIRECTIONS.filter((d) => state[DIRECTION_NAMES[d]] === 'true');
  const joined = (state._joined ?? '').split(' ');
  const straight = open.length === 2 && axisOf(open[0]) === axisOf(open[1]);
  const out = open.flatMap((d) => {
    const name = DIRECTION_NAMES[d];
    if (joined.includes(name)) return [part(`fluid_pipe/${straight ? 'connection' : 'rim_connector'}/${name}`)];
    return [part(`fluid_pipe/rim_connector/${name}`), part(`fluid_pipe/rim/${name}`)];
  });
  const crowded = (['x', 'y', 'z'] as Axis[]).some((axis) => open.filter((d) => axisOf(d) !== axis).length > 2);
  if (crowded) out.push(part('fluid_pipe/casing'));
  return out;
};

const pipeEnds = (axis: Axis, state: State): Part[] => {
  const joined = (state._joined ?? '').split(' ');
  return directionsOf(axis).filter((d) => !joined.includes(DIRECTION_NAMES[d])).map((d) => part(`fluid_pipe/rim/${DIRECTION_NAMES[d]}`));
};

/** What sits in a blaze burner at each heat level. */
const burner: Rule = ({ state, facing }) => {
  const place = turnY(heading(facing) + 180);
  const rods = (kind: string): Part[] => [
    part(`blaze_burner/${kind}rods_small`, translation(0, 0.125, 0)),
    part(`blaze_burner/${kind}rods_large`, translation(0, -3 / 16, 0)),
  ];
  switch (state.blaze) {
    case 'none': return [];
    case 'fading':
    case 'kindled': return [part(`blaze_burner/blaze/${state.blaze === 'fading' ? 'idle' : 'active'}`, place), ...rods('')];
    case 'seething': return [part('blaze_burner/blaze/super', place), ...rods('superheated_')];
    default: return [part('blaze_burner/blaze/inert', place)];
  }
};

/** First match wins. Names are matched without the namespace. */
const RULES: RuleTable = [
  [/(^|_)creative_motor$/, ({ facing }) => [halfShaft(facing)]],
  [/(^|_)gearbox$/, ({ axis }) => DIRECTIONS.filter((d) => axisOf(d) !== axis).map(halfShaft)],
  [/_encased_shaft$|(^|_)(encased_chain_drive|adjustable_chain_gearshift)$/, ({ axis }) => [shaft(axis)]],
  [/_encased_large_cogwheel$/, encasedCog(true)],
  [/_encased_cogwheel$/, encasedCog(false)],
  [/(^|_)encased_fan$/, ({ facing }) => [halfShaft(opposite(facing)), spinning(part('encased_fan/propeller', fromSouth(opposite(facing))), turning(axisOf(facing), 'fan'))]],
  [/(^|_)(clutch|gearshift)$/, splitShaft],
  [/(^|_)(rotation_speed_controller|rope_pulley)$/, ({ axis, path }) => (path.endsWith('rope_pulley')
    ? [shaft(axis), part('rope_pulley/rope_coil', turnY(axis === 'x' ? 90 : 0)), part('rope_pulley/rope_half_magnet')]
    : [shaft(axis)])],
  [/(^|_)hose_pulley$/, ({ facing }) => {
    const axis = sideAxis(facing);
    return [shaft(axis), part('hose_pulley/hose_coil', turnY(axis === 'x' ? 90 : 0)), part('hose_pulley/rope_half_magnet')];
  }],
  [/(^|_)elevator_pulley$/, ({ facing }) => {
    const place = turnY(heading(facing));
    return [shaft(sideAxis(facing)), part('elevator_pulley/rope_coil', place), part('elevator_pulley/pulley_magnet', place)];
  }],
  [/(^|_)mechanical_piston$/, (c) => [shaft(crossAxis(c))]],
  [/(^|_)press$/, ({ facing }) => [shaft(axisOf(facing)), part('mechanical_press/head', turnY(heading(facing)))]],
  [/(^|_)mixer$/, () => [
    cog('y'),
    part('mechanical_mixer/pole', translation(0, -7 / 16, 0)),
    part('mechanical_mixer/head', translation(0, -7 / 16, 0)),
  ]],
  [/(^|_)deployer$/, deployer],
  [/(^|_)mechanical_saw$/, saw],
  [/(^|_)mechanical_drill$/, ({ facing }) => [spinning(part('mechanical_drill/head', fromSouth(facing)), turning(axisOf(facing)))]],
  [/(^|_)mechanical_harvester$/, ({ facing }) => [part('mechanical_harvester/blade', turnY(heading(facing)))]],
  [/(^|_)mechanical_roller$/, roller],
  [/(^|_)mechanical_arm$/, arm],
  [/(^|_)mechanical_crafter$/, crafter],
  [/(^|_)mechanical_pump$/, ({ facing }) => [spinning(part('mechanical_pump/cog', fromSouth(directionsOf(axisOf(facing))[1])), turning(axisOf(facing), 'cog'))]],
  [/^(mechanical|clockwork)_bearing$/, bearing('bearing/top')],
  [/^windmill_bearing$/, bearing('bearing/top_wooden')],
  [/^hand_crank$/, ({ facing }) => [spinning(part('hand_crank/handle', centered(rotateTo(NORTH, facing))), turning(axisOf(facing), 'block', { rest: 0 }))]],
  [/^(mysterious_)?cuckoo_clock$/, clock],
  [/^gantry_carriage$/, (c) => {
    const { facing, state } = c;
    const quarter = (state.axis_along_first === 'true') !== (axisOf(facing) === 'x') ? 0 : 90;
    const lean = facing === UP ? 0 : facing === DOWN ? 180 : 90;
    const place = centered(chain(rotationY(heading(facing)), rotationX(lean), rotationY(quarter)));
    return [shaft(crossAxis(c)), spinning(part('gantry_carriage/wheels', place), swinging(place, [0.5, 0.5 - 9 / 16, 0.5], WEST))];
  }],
  [/^chain_conveyor$/, () => ['shaft', 'wheel'].map((name) => spinning(part(`chain_conveyor/${name}`), turning('y')))],
  [/(^|_)fluid_valve$/, (c) => {
    const { facing } = c;
    const axis = crossAxis(c);
    const pipe = (['x', 'y', 'z'] as Axis[]).find((a) => a !== axis && a !== axisOf(facing));
    const quarter = pipe === 'y' || axis === 'x' ? 90 : 0;
    const lean = facing === UP ? 0 : facing === DOWN ? 180 : 90;
    return [shaft(axis), part('fluid_valve/pointer', centered(chain(rotationY(heading(facing)), rotationX(lean), rotationY(quarter))))];
  }],
  [/^((andesite|brass|zinc)_)?fluid_pipe$/, pipe],
  [/^glass_fluid_pipe$/, ({ axis, state }) => pipeEnds(axis, state)],
  [/^smart_fluid_pipe$/, ({ facing, state }) => pipeEnds(state.face === 'wall' ? 'y' : axisOf(facing), state)],
  [/^spout$/, () => ['top', 'middle', 'bottom'].map((p) => part(`spout/${p}`))],
  [/^belt$/, belt],
  [/^(andesite|brass)_tunnel$/, ({ axis }) => directionsOf(axis).flatMap((d) => flaps('belt_tunnel/flap', d, 0))],
  [/^(andesite|brass)_funnel$/, ({ facing }) => (axisOf(facing) === 'y' ? [] : flaps('funnel/flap', facing, 1 / 16))],
  [/^(andesite|brass)_belt_funnel$/, ({ facing, state }) => flaps('belt_funnel/flap', facing, state.shape === 'extended' ? -0.5 : state.shape === 'retracted' ? 0 : 0.125)],
  [/^packager$/, packager('packager')],
  [/^repackager$/, packager('repackager')],
  [/^package_frogport$/, () => [part('package_frogport/body'), part('package_frogport/head')]],
  [/_postbox$/, ({ facing }) => [part('package_postbox/flag', turnY(180 - (facing === SOUTH ? 0 : facing === WEST ? 90 : facing === NORTH ? 180 : 270)))]],
  [/^sticker$/, ({ facing, state }) => [part('sticker/head', multiply(upTo(facing), translation(0, state.extended === 'true' ? 0.25 : 0, 0)))]],
  [/^contraption_controls$/, ({ facing }) => ['button', 'indicator_0'].map((p) => part(`contraption_controls/${p}`, southUp(opposite(facing))))],
  [/^portable_(storage|fluid)_interface$/, (c) => portable(c.path)(c)],
  [/(^|_)steam_whistle$/, ({ facing, state }) => [part(`steam_whistle/${state.size ?? 'medium'}_mouth`, turnY(heading(facing)))]],
  [/^flywheel$/, ({ axis }) => [shaft(axis)]],
  [/(^|_)millstone$/, () => [spinning(part('millstone/inner'), turning('y', 'cog'))]],
  [/^water_wheel$/, ({ facing }) => [spinning(part('water_wheel/wheel', upright(axisOf(facing))), turning(axisOf(facing)))]],
  [/^blaze_burner$/, burner],
  [/^speedometer$/, gauge('speedometer')],
  [/^stressometer$/, gauge('stressometer')],
  [/^analog_lever$/, ({ facing, state }) => {
    const lean = state.face === 'floor' ? 0 : state.face === 'wall' ? 90 : 180;
    const place = centered(multiply(rotationY(heading(facing)), rotationX(lean)));
    return [part('analog_lever/handle', place), part('analog_lever/indicator', place, UNLIT)];
  }],
  [/^pulse_(extender|repeater|timer)$/, () => [part('diodes/indicator', IDENTITY, UNLIT)]],
  [/^weighted_ejector$/, ({ facing }) => [shaft(sideAxis(facing)), part('weighted_ejector/top', turnY(180 + heading(facing)))]],
  [/^(copper|netherite)_backtank$/, ({ facing, path }) => {
    const place = turnY(180 + heading(facing));
    const cogs = swinging(place, [0.5, 6.5 / 16, 11 / 16], EAST);
    return [
      spinning(part(`${path}/block_shaft_input`), turning('y')),
      spinning(part(`${path}/block_cogs`, place), { ...cogs, rate: cogs.rate * (5 / 6), rest: 0 }),
    ];
  }],
  [/^(peculiar|haunted)_bell$/, ({ facing, state, path }) => [part(path, turnY(heading(facing) + (/wall/.test(state.attachment) ? 90 : 0)))]],
  [/^(\w+)_toolbox$/, ({ facing, path }) => {
    const color = path.slice(0, -'_toolbox'.length);
    if (!(color in DYES)) return [];
    const place = turnY(heading(opposite(facing)));
    return [part(`toolbox/lid/${color}`, place), part('toolbox/drawer', place), part('toolbox/drawer', multiply(place, translation(0, 0.125, 0)))];
  }],
  [/^display_board$/, ({ facing }) => [cog(axisOf(facing))]],
  [/^track_signal$/, () => [part('track_signal/indicator_off')]],
  [/^schematicannon$/, () => [
    part('schematicannon/connector', turnY(90)),
    part('schematicannon/pipe', chain(translation(0.5, 15 / 16, 0.5), rotationY(90), rotationZ(40), translation(-0.5, -15 / 16, -0.5))),
  ]],
  [/^factory_gauge$/, ({ facing, state }) => {
    // One gauge in the middle. In the game up to four share a block.
    const lean = state.face === 'ceiling' ? 90 : state.face === 'floor' ? -90 : 0;
    const turn = (state.face === 'ceiling' ? 180 : 0) + heading(facing);
    return [part('factory_gauge/panel', chain(turnY(turn), centered(rotationX(lean + 90)), turnY(180), translation(0.25, 0, 0.25)))];
  }],
  [/^copycat_panel$/, ({ facing }) => [part('copycat_base/panel', upTo(facing))]],
  [/^copycat_step$/, ({ facing, state }) => [part('copycat_base/step', multiply(turnY(heading(facing)), state.half === 'top' ? centered(rotationZ(180)) : IDENTITY))]],
  [/^small_bogey$/, bogey(false)],
  [/^large_bogey$/, bogey(true)],
];

/** Blocks that turn as a whole, not just parts inside a casing. */
const WHOLE = /(^|_)(shaft|cogwheel|crushing_wheel|water_wheel|flywheel|large_fan|turntable|valve_handle|hand_crank|cog_crank|crank_wheel)$/;
const CASED = /(^|_)encased_|^(auger|copycat)_|_gantry_/;

/** How a block turns that is one single piece, or null when only parts of it move. */
export function wholeSpin(namespace: string, path: string, state: State): Spin | null {
  if (namespace === 'minecraft' || !WHOLE.test(path) || CASED.test(path)) return null;
  const facing = directionFromName(state.facing);
  const axis = /^turntable$/.test(path) ? 'y' : ((state.axis as Axis | undefined) ?? (facing < 0 ? 'y' : axisOf(facing as Direction)));
  if (/cogwheel$/.test(path)) return turning(axis, 'cog', /(^|_)large_/.test(path) ? { rest: 'large' } : {});
  return turning(axis, 'block', /(handle|crank)$/.test(path) ? { rest: 0 } : {});
}

/** Properties that change a block's parts but are missing from its blockstate file. */
const HIDDEN_PROPERTIES: [RegExp, Property[]][] = [
  [/^blaze_burner$/, [
    { name: 'facing', values: ['north', 'south', 'west', 'east'] },
    { name: 'blaze', values: ['none', 'smouldering', 'fading', 'kindled', 'seething'] },
  ]],
  [/^copycat_panel$/, [{ name: 'facing', values: ['north', 'east', 'south', 'west', 'up', 'down'] }]],
  [/^copycat_step$/, [{ name: 'facing', values: ['north', 'south', 'west', 'east'] }, { name: 'half', values: ['top', 'bottom'] }]],
];

export function hiddenProperties(namespace: string, path: string): Property[] {
  return namespace === 'create' ? (HIDDEN_PROPERTIES.find(([test]) => test.test(path))?.[1] ?? []) : [];
}

/** The code-drawn parts of a block, or null when nothing is known about it. */
export function partsFor(namespace: string, path: string, state: State): Part[] | null {
  if (namespace === 'minecraft') return null;
  const exact = isAeronautics(namespace) ? AERONAUTICS_RULES.find(([test]) => test.test(path)) : undefined;
  const rule = exact ?? RULES.find(([test]) => test.test(path));
  // All of Aeronautics is in its table, so what is not there has no parts.
  if (!rule) return isAeronautics(namespace) ? [] : null;
  const d = directionFromName(state.facing);
  const axis = (state.axis as Axis | undefined) ?? 'y';
  return rule[1]({ state, path, facing: d < 0 ? NORTH : (d as Direction), axis });
}
