// SPDX-License-Identifier: GPL-3.0-or-later
import { DOWN, HORIZONTAL, UP, axisOf, directionsOf, opposite, type Direction, type Vec3 } from '../model/directions';
import { IDENTITY, around, centered, chain, multiply, rotation, rotationX, rotationY, rotationZ, scaling, translation, type Mat } from '../model/mat';
import { acrossAxis } from '../kinetics/shapes';
import {
  crossAxis, fromSouth, halfShaft, heading, part, pitch, plateOn, shaft, southUp, spinning, turnY, turning, upTo, type Part, type Rule, type RuleTable,
} from './partTools';

/*
 * The code-drawn parts of Create Aeronautics, which comes as three mods in one jar: Aeronautics,
 * Simulated and Offroad. They sit where the mod's own renderers put them on a block that was just
 * placed (MIT licensed code, see LICENSES/Aeronautics.txt).
 */

export const isAeronautics = (namespace: string): boolean => /^(aeronautics|simulated|offroad)$/.test(namespace);

const CENTER = translation(0.5, 0.5, 0.5);
/** Half a turn is 180. The mod counts some angles in radians. */
const degrees = (radians: number): number => (radians * 180) / Math.PI;

/** The colour of a light that shows a redstone signal. */
const redstone = (on: boolean): Vec3 => (on ? [205 / 255, 0, 0] : [86 / 255, 1 / 255, 1 / 255]);

/** For models made facing north. */
const fromNorth = (d: Direction): Mat => (axisOf(d) === 'y' ? rotationX(d === UP ? 90 : -90) : rotationY(heading(d) + 180));
/** For models made facing up. Which way they turn while leaning over is up to the game. */
const fromUp = (d: Direction): Mat => (axisOf(d) === 'y' ? rotationX(d === UP ? 0 : 180) : multiply(rotationX(90), rotationZ(-heading(d))));

/** The lean of blocks that sit on a floor, wall or ceiling. */
const leanOf = (face: string | undefined): number => (face === 'wall' ? 90 : face === 'ceiling' ? 180 : 0);

// Aeronautics

const propeller: Rule = ({ facing, path, state }) => {
  const back = opposite(facing);
  const turn = axisOf(facing) === 'y' ? rotationX(pitch(back)) : rotationY(heading(back));
  return [
    halfShaft(back),
    spinning(part(`aeronautics:${path}/propeller${state.reversed === 'true' ? '_reversed' : ''}`, chain(
      centered(turn), translation(0, 0, -3 / 16), centered(rotationX(-90 - pitch(facing))), southUp(facing),
    )), turning(axisOf(facing), 'block', { rest: 0 })),
  ];
};

const smartPropeller: Rule = ({ axis, state }) => {
  const hangs = state.ceiling === 'true';
  const place = multiply(centered(rotation(axis === 'x' ? 'z' : 'x', hangs ? 180 : 0)), turnY(axis === 'x' ? -90 : 180));
  return [
    // The mod draws the shaft at the bottom even when the propeller hangs from above.
    halfShaft(hangs ? UP : DOWN),
    spinning(
      part(`aeronautics:smart_propeller/propeller${state.reversed === 'true' ? '_reversed' : ''}`, multiply(place, translation(0, 0.625, 0))),
      turning('y', 'block', { rest: 0 }),
    ),
    part('aeronautics:smart_propeller/hinge', multiply(place, translation(0, -1 / 16, 0))),
  ];
};

const gyroscope: Rule = ({ facing }) => {
  const place = plateOn(facing);
  const pistons = [0, 90, 180, 270].flatMap((turn) => {
    const foot = chain(place, turnY(turn), translation(0.86875, 0.6875, 0.5));
    return [
      part('aeronautics:gyroscopic_propeller_bearing/piston_head', foot),
      part('aeronautics:gyroscopic_propeller_bearing/piston_pole', multiply(foot, translation(0, 1 / 32, 0))),
    ];
  });
  return [halfShaft(opposite(facing)), part('aeronautics:gyroscopic_propeller_bearing/metal_bearing_plate', place), ...pistons];
};

const cannon: Rule = (c) => {
  const { facing, state } = c;
  const turned = (state.axis_along_first === 'true') !== (axisOf(facing) === 'z');
  const place = centered(chain(
    axisOf(facing) === 'y' ? multiply(rotationZ(90), rotationY(-90)) : IDENTITY,
    rotationY(heading(facing)), rotationZ(turned ? 90 : 0), rotationY(facing === UP ? 180 : 0),
  ));
  const at = (name: string, m: Mat = IDENTITY): Part => part(`aeronautics:mounted_potato_cannon/partials/${name}`, multiply(place, m));
  const pressed = translation(0, -0.15, 0);
  return [
    shaft(crossAxis(c)), at('barrel'), spinning(at('cog'), turning(crossAxis(c))),
    at('bellow', pressed), at('bellow', multiply(centered(rotationZ(180)), pressed)),
  ];
};

// Offroad

const cuttingWheel: Rule = ({ facing, state }) => {
  const sideways = (axisOf(facing) !== 'x') !== (state.axis_along_first === 'true');
  const place = sideways
    ? multiply(centered(multiply(fromUp(facing), rotationZ(90))), translation(0.625, 0.5, 0))
    : multiply(centered(multiply(fromUp(facing), rotationX(90))), translation(0, 0.5, -0.625));
  return [part('offroad:rockcutting_wheel/wheel', place)];
};

const wheelMount: Rule = ({ facing }) => {
  const back = opposite(facing);
  const at = (name: string, m: Mat = IDENTITY, color?: Vec3): Part => part(`offroad:wheel_mount/${name}`, multiply(southUp(back), m), color);
  // Without a wheel, the arm hangs down half a block and the spring is as long as it gets.
  const [armY, springY] = [0.375 - 0.5, -0.3125 - 0.5];
  const arm = multiply(translation(0, -0.375, 0), centered(rotationX(degrees(Math.atan2(armY, 0.75)))));
  const spring = around(rotationX(degrees(Math.atan2(springY, 0.1875)) + 90), 0.5, 0.9375, 0.0625);
  const span = Math.hypot(springY, 0.1875) - 0.25;
  return [
    halfShaft(back),
    at('tele_outer', arm),
    at('tele_inner', multiply(arm, translation(0, 0, 1 - Math.hypot(armY, 0.75)))),
    at('mount', translation(0, -0.5, 0.25)),
    at('spring_upper', spring),
    at('spring_middle', multiply(spring, around(scaling(1, span / 0.875, 1), 0, 0.8125, 0))),
    at('spring_lower', multiply(spring, translation(0, 0.875 - span, 0))),
    at('diode_left', IDENTITY, redstone(false)),
    at('diode_right', IDENTITY, redstone(false)),
  ];
};

// Simulated

const swivelBearing: Rule = ({ facing, state }) => {
  const stub = (d: Direction): Part => spinning(part('simulated:pedal_shaft/shaft_sixteenth', fromSouth(d)), turning(axisOf(d)));
  const back = opposite(facing);
  return [stub(back), spinning(part('simulated:swivel_bearing/ironcog', upTo(back)), turning(axisOf(back))), ...(state.assembled === 'true' ? [] : [stub(facing)])];
};

const ropeWinch: Rule = ({ facing, state }) => {
  const first = state.axis_along_first === 'true';
  const upright = axisOf(facing) === 'y';
  return [spinning(part('simulated:rope_winch/shaft', centered(chain(
    rotationZ(facing === UP ? 270 : facing === DOWN ? 90 : 0),
    rotationY(heading(facing) + (upright && !first ? 90 : 0)),
    rotationZ(first !== (axisOf(facing) === 'z') ? 90 : 0),
  ))), turning(acrossAxis(facing, first)))];
};

const gearshift: Rule = (c) => {
  const axis = crossAxis(c);
  const turned = axis === 'y' || (axisOf(c.facing) === 'y' && c.state.axis_along_first !== 'true');
  const place = multiply(fromNorth(c.facing), rotationZ(turned ? 90 : 0));
  return [
    ...directionsOf(axis).map(halfShaft),
    part('simulated:directional_gearshift/barrel', centered(place)),
    part('simulated:directional_gearshift/barrel_shaft', centered(place)),
    part('simulated:directional_gearshift/barrel_shaft', centered(multiply(place, rotationZ(180)))),
  ];
};

const augerCog: Rule = ({ axis }) => {
  const [, end] = directionsOf(axis);
  const light = (flip: number): Part => part('simulated:auger_shaft/redstone_top_off', multiply(
    centered(multiply(fromNorth(end), rotationX(flip - (axis === 'y' ? 0 : 90)))), southUp(end),
  ));
  // Only one of the mod's two ways to draw this block has the shaft. It is the one most players see.
  const teeth = spinning(part('simulated:auger_shaft/cog', centered(multiply(fromNorth(end), rotationX(-90)))), turning(axis, 'cog'));
  return [shaft(axis), teeth, light(0), light(180)];
};

const engine: Rule = ({ facing, state }) => {
  const lit = state.lit === 'true';
  const at = (name: string, d: Direction, m: Mat = IDENTITY): Part =>
    ({ ...part(`simulated:portable_engine/${lit ? 'heated/' : ''}${name}`, multiply(turnY(heading(d)), m)), flat: lit });
  return [
    halfShaft(facing),
    at('hatch_bottom', facing), at('hatch_top', facing), at('mouth', opposite(facing)),
    at('exhaust_pipe_left', facing), at('exhaust_pipe_right', facing),
    // The ends of the exhaust pipes point outwards a little.
    at('exhaust_outlet_left', facing, around(rotationY(7.5), 2.2 / 16, 10.2 / 16, 11 / 16)),
    at('exhaust_outlet_right', facing, around(rotationY(-7.5), 13.6 / 16, 10.2 / 16, 11 / 16)),
  ];
};

const velocitySensor: Rule = ({ facing, state }) => {
  const first = state.axis_along_first === 'true';
  const place = centered(multiply(fromUp(facing), rotationY(first === (axisOf(facing) !== 'x') ? 90 : 0)));
  // One of its two lights shows which way it moves.
  const forward = state.powered === '1';
  const moves = state.powered !== undefined && state.powered !== '0';
  const front = { north: !forward, east: !forward, south: first === forward, down: first === forward, west: first !== forward, up: forward }[state.facing] ?? forward;
  return [
    part('simulated:velocity_sensor/fan', place),
    part('simulated:velocity_sensor/diode', place, redstone(moves && front)),
    part('simulated:velocity_sensor/diode', multiply(place, turnY(180)), redstone(moves && !front)),
  ];
};

const altitudeSensor: Rule = ({ facing, state }) => {
  const dial = state.dial === 'radial' ? 'radial' : 'linear';
  const turn = fromNorth(facing);
  return [
    part(`simulated:altitude_sensor/${dial}_case`, centered(turn)),
    // The pointer stands where it does at the bottom of a normal world.
    part(`simulated:altitude_sensor/${dial}_hand`, multiply(translation(0, dial === 'linear' ? -1 / 6 : 0, 0), centered(turn))),
    part('simulated:altitude_sensor/indicator', centered(multiply(turn, rotationX(-leanOf(state.face)))), [105 / 255, 0, 0]),
  ];
};

const gimbalSensor: Rule = ({ axis }) => [
  ...HORIZONTAL.map((d) => part('simulated:gimbal_sensor/redstone_indicator', chain(translation(0.5, 0, 0.5), fromNorth(d), translation(0, 0, -0.5)), redstone(false))),
  ...['gimbal', 'compass', 'needle'].map((name) => part(`simulated:gimbal_sensor/${name}`, multiply(CENTER, rotationY(axis === 'x' ? -90 : 0)))),
];

const navigationTable: Rule = ({ facing }) => {
  const place = multiply(CENTER, fromUp(facing));
  return [
    ...HORIZONTAL.map((d) => part('simulated:navigation_table/redstone_indicator', chain(place, translation(0, -0.5, 0), fromNorth(d), translation(0, 0, 0.5)), redstone(false))),
    part('simulated:navigation_table/nav_table_pointer', chain(place, translation(0, 0.3, 0), rotationY(-90))),
  ];
};

const dockingConnector: Rule = ({ facing, state }) => {
  const out = state.extended === 'true' ? 1 : 0;
  const at = (name: string, m: Mat): Part => part(`simulated:docking_connector/${name}`, multiply(upTo(facing), m));
  return [
    at('main_piston_1', translation(0, out / 2, 0)),
    at('main_piston_2', translation(0, out, 0)),
    ...[0, 90, 180, 270].flatMap((turn) => {
      const side = (name: string, y: number, z: number): Part => at(name, chain(translation(0.5, 0, 0.5), rotationY(turn), translation(0, y, z / 16)));
      return [side('side_piston_1', 2 / 16 + out / 2, -6), side('side_piston_2', 13 / 16 + out, -6), side('foot', 15.5 / 16 + out, -7.5)];
    }),
  ];
};

const throttleLever: Rule = ({ facing, state }) => {
  const { face } = state;
  const place = centered(chain(rotationY(heading(facing)), rotationX(leanOf(face)), rotationY(face === 'ceiling' ? 180 : 0)));
  // At rest the handle leans over as far as it goes.
  const handle = chain(place, around(rotationX(face === 'wall' ? 40 : -40), 0.5, 3 / 16, 0.5), turnY(face === 'wall' ? 180 : 0));
  return [
    part('simulated:throttle_lever/handle', handle),
    part('simulated:throttle_lever/button', handle),
    part('simulated:throttle_lever/diode', place, redstone(false)),
  ];
};

const typewriter: Rule = ({ facing }) => {
  const key = (name: string, x: number, y: number, z: number): Part =>
    part(`simulated:linked_typewriter/${name}`, chain(translation(0.5, 0.25, 0.5), rotationY(heading(facing)), translation(x / 16, y / 16, z / 16)));
  return [
    ...[-5, -3, -1, 1, 3, 5].map((x) => key('key', x, 1, 2)),
    ...[-6, -4, -2, 0, 2, 4, 6].map((x) => key('key', x, 0, 4)),
    key('key_spacebar', 0, -1, 6),
  ];
};

export const AERONAUTICS_RULES: RuleTable = [
  [/^(andesite|wooden)_propeller$/, propeller],
  [/^smart_propeller$/, smartPropeller],
  [/^propeller_bearing$/, ({ facing }) => [halfShaft(opposite(facing)), part('aeronautics:propeller_bearing/bearing_plate', plateOn(facing))]],
  [/^gyroscopic_propeller_bearing$/, gyroscope],
  [/^mounted_potato_cannon$/, cannon],
  [/^adjustable_burner$/, ({ state }) => [part('aeronautics:adjustable_burner/redstone_indicator', IDENTITY, redstone(state.powered === 'true'))]],
  [/^steam_vent$/, ({ state }) => [part('aeronautics:steam_vent/redstone', IDENTITY, redstone(state.powered === 'true'))]],

  [/^borehead_bearing$/, (c) => [...directionsOf(crossAxis(c)).map(halfShaft), part('bearing/top', plateOn(c.facing))]],
  [/^rockcutting_wheel$/, cuttingWheel],
  [/^wheel_mount$/, wheelMount],

  [/^swivel_bearing$/, swivelBearing],
  [/^swivel_bearing_link_block$/, ({ facing }) => [spinning(part('simulated:pedal_shaft/shaft_sixteenth', fromSouth(facing)), turning(axisOf(facing)))]],
  [/^torsion_spring$/, ({ facing }) => [halfShaft(facing), halfShaft(opposite(facing)), part('simulated:torsion_spring/spring', plateOn(facing))]],
  [/^rope_winch$/, ropeWinch],
  [/^directional_gearshift$/, gearshift],
  [/^analog_transmission$/, ({ axis }) => [shaft(axis), spinning(part('simulated:analog_transmission/gear', upTo(directionsOf(axis)[1])), turning(axis, 'cog'))]],
  [/^auger_shaft$/, ({ axis }) => [shaft(axis)]],
  [/^auger_cog$/, augerCog],
  [/_portable_engine$/, engine],
  [/^steering_wheel$/, ({ facing, state }) => {
    const floor = state.on_floor === 'true';
    return [
      halfShaft(floor ? DOWN : UP),
      part('simulated:steering_wheel/wheel', multiply(centered(fromUp(facing)), translation(0, 13 / 32, floor ? -5 / 16 : 5 / 16))),
    ];
  }],
  [/^throttle_lever$/, throttleLever],
  [/^docking_connector$/, dockingConnector],
  [/^physics_assembler$/, ({ facing, state }) => [part('simulated:physics_assembler/lever', centered(multiply(rotationY(heading(facing)), rotationX(leanOf(state.face)))))]],
  [/^velocity_sensor$/, velocitySensor],
  [/^altitude_sensor$/, altitudeSensor],
  [/^gimbal_sensor$/, gimbalSensor],
  [/^navigation_table$/, navigationTable],
  [/^linked_typewriter$/, typewriter],
  [/^laser_pointer$/, ({ facing, state }) => {
    const on = (state.powered === 'true') !== (state.inverted === 'true');
    return [{ ...part(`simulated:laser_pointer/lens_${on ? 'on' : 'off'}`, centered(fromNorth(facing)), [188 / 255, 118 / 255, 1]), flat: true }];
  }],
  [/^modulating_linked_receiver$/, ({ facing }) => [1.538, 5.002].map((height) =>
    part('simulated:modulating_linked_receiver/gold_plate', multiply(plateOn(facing), translation(0, height / 16, 0))))],
  [/^redstone_accumulator$/, ({ facing }) => [part('simulated:redstone_accumulator/diode', multiply(translation(0.5, 0, 0.5), rotationY(heading(facing))))]],
  [/^redstone_inductor$/, ({ facing, state }) => [part(
    'simulated:redstone_inductor/redstone_indicator', multiply(translation(0.5, 0, 0.5), rotationY(heading(facing))), redstone(state.powered === 'true'),
  )]],
];
