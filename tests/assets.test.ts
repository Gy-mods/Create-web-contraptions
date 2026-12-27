// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { acceptsVersion, readJar } from '../src/assets/jar';
import { decodePng } from '../src/assets/png';
import { parseLenient } from '../src/assets/resources';
import { makeJar, makePng, pack, solidPng, testGame } from './helpers';

const TOML = `
modLoader = "javafml"
license = "MIT"
[[mods]]
modId = "gears"
version = "\${file.jarVersion}"
displayName = "Create: Gears"
authors = "Someone"
logoFile = "logo.png"
description = '''
Adds gears.'''
[[dependencies.gears]]
modId = "minecraft"
versionRange = "[1.21.1,1.22)"
`;
const BLOCK = {
  'assets/gears/blockstates/gear.json': { variants: { '': { model: 'gears:block/gear' } } },
  'assets/gears/models/block/gear.json': { parent: 'minecraft:block/cube_all', textures: { all: 'gears:block/gear' } },
  'assets/gears/textures/block/gear.png': solidPng(16, [1, 2, 3, 255]),
};

describe('reading jars', () => {
  it('finds name, version, authors and logo of a NeoForge mod', () => {
    const { info } = readJar(makeJar({
      ...BLOCK, 'META-INF/neoforge.mods.toml': TOML, 'META-INF/MANIFEST.MF': 'Implementation-Version: 2.5.0\r\n', 'logo.png': solidPng(2, [0, 0, 0, 255]),
    }), 'gears.jar');
    expect(info).toMatchObject({ id: 'gears', name: 'Create: Gears', version: '2.5.0', authors: 'Someone', license: 'MIT', kind: 'addon', logo: 'logo.png', warnings: [] });
  });

  it('reads the mods inside a bundle, like Create Aeronautics', () => {
    const inner = makeJar(BLOCK);
    const game = testGame(pack({ 'META-INF/neoforge.mods.toml': TOML, 'META-INF/jarjar/gears.jar': inner }));
    expect(game.library.block('gears:gear')?.name).toBe('Gear');
  });

  it('warns about jars for another Minecraft version', () => {
    const { info } = readJar(makeJar({ ...BLOCK, 'META-INF/mods.toml': TOML.replace('[1.21.1,1.22)', '[1.20.1]') }), 'old.jar');
    expect(info.warnings[0]).toContain('[1.20.1]');
  });

  it('explains what is wrong with unusable files', () => {
    expect(() => readJar(new Uint8Array([1, 2, 3]), 'photo.jar')).toThrow('photo.jar is not a readable jar.');
    expect(() => readJar(makeJar({ 'META-INF/neoforge.mods.toml': TOML }), 'empty.jar')).toThrow('Create: Gears has no blocks or items to show.');
  });

  it('works for jars without any description', () => {
    expect(readJar(makeJar(BLOCK), 'My-Gears_1.0.jar').info).toMatchObject({ id: 'my_gears_1_0', name: 'My Gears 1 0' });
  });
});

describe('version ranges', () => {
  it.each([
    ['[1.21.1]', true], ['[1.21,1.21.2)', true], ['[1.21.1,)', true], ['[1.20.1]', false], ['(1.21.1,)', false], ['[1.20,1.21)', false],
    ['[1.20.1],[1.21.1]', true], ['*', true], ['', true], ['1.21.1', true], ['1.21', false], ['>=1.21', true], ['>=1.21 <1.21.1', false],
    ['~1.21.1', true], ['~1.20.4', false], ['1.21.x', true], ['1.20.1 || 1.21.1', true],
  ])('%s', (range, expected) => expect(acceptsVersion(range, '1.21.1')).toBe(expected));
});

describe('JSON files', () => {
  it('forgives comments, trailing commas and a byte order mark', () => {
    expect(parseLenient('\uFEFF{"a": [1, 2,], // note\n "b": "x // y", /* z */ }')).toEqual({ a: [1, 2], b: 'x // y' });
    expect(parseLenient('{"a": ')).toBeUndefined();
  });
});

describe('PNG files', () => {
  const pixels = (png: Uint8Array): number[][] => {
    const { data } = decodePng(png);
    return Array.from({ length: data.length / 4 }, (_, i) => [...data.subarray(i * 4, i * 4 + 4)]);
  };

  it('reads true colour with alpha', () => {
    expect(pixels(makePng(2, 1, 8, 6, [[0, 1, 2, 3, 4, 5, 6, 7, 8]]))).toEqual([[1, 2, 3, 4], [5, 6, 7, 8]]);
  });

  it('reads 4 bit palettes with see-through colours', () => {
    const palette: [string, number[]][] = [['PLTE', [10, 20, 30, 40, 50, 60]], ['tRNS', [0, 128]]];
    expect(pixels(makePng(3, 1, 4, 3, [[0, 0x01, 0x10]], palette))).toEqual([[10, 20, 30, 0], [40, 50, 60, 128], [40, 50, 60, 128]]);
  });

  it('reads 1 bit greyscale', () => {
    expect(pixels(makePng(3, 1, 1, 0, [[0, 0b10100000]]))).toEqual([[255, 255, 255, 255], [0, 0, 0, 255], [255, 255, 255, 255]]);
  });

  it('undoes all row filters', () => {
    const rows = [[1, 10, 10], [2, 5, 5], [3, 5, 5], [4, 1, 1]];
    expect(pixels(makePng(2, 4, 8, 0, rows)).map((p) => p[0])).toEqual([10, 20, 15, 25, 12, 23, 13, 24]);
  });

  it('refuses other files', () => expect(() => decodePng(new Uint8Array(64))).toThrow('Not a PNG'));
});

describe('block and item lists', () => {
  const addon = (extra: object = {}): ReturnType<typeof pack> => pack({ ...BLOCK, 'META-INF/neoforge.mods.toml': TOML, ...extra });

  it('uses translations, or makes names from ids', () => {
    const { library } = testGame(addon({ 'assets/gears/lang/en_us.json': { 'block.gears.gear': 'Brass Gear' } }));
    expect(library.block('gears:gear')?.name).toBe('Brass Gear');
    expect(library.block('minecraft:oak_stairs')?.name).toBe('Oak Stairs');
  });

  it('lists items but not the parts they are made of', () => {
    expect(testGame().library.items.map((i) => i.id)).toEqual(['minecraft:stone', 'minecraft:stick']);
  });

  it('hides blocks that need textures of a mod that is not loaded', () => {
    const files = {
      'assets/gears/blockstates/maple_gear.json': { variants: { '': { model: 'gears:block/maple_gear' } } },
      'assets/gears/models/block/maple_gear.json': { parent: 'gears:block/gear', textures: { all: 'woods:block/maple' } },
    };
    expect(testGame(addon(files)).library.block('gears:maple_gear')).toBeUndefined();
    const woods = pack({ 'assets/woods/textures/block/maple.png': solidPng(16, [9, 9, 9, 255]), 'assets/woods/models/block/x.json': {} }, 'woods.jar');
    expect(testGame(addon(files), woods).library.block('gears:maple_gear')).toBeDefined();
  });
});
