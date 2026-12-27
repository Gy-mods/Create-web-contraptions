// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { Resources } from '../src/assets/resources';
import { Textures } from '../src/assets/textures';
import { Baker } from '../src/model/bake';
import { countAlternatives, parseBlockstates, selectModels } from '../src/model/blockstates';
import { blockRotation } from '../src/model/mat';
import { ModelLoader } from '../src/model/models';
import fixture from './fixtures/baked.json';
import { pack } from './helpers';

type RealFace = [texture: string, cull: number, tint: number, shade: boolean, corners: number[]];

describe('baking models', () => {
  // The expected faces were baked by Minecraft 1.21.1 with NeoForge itself, from the same files.
  const resources = new Resources([pack(fixture.files)]);
  const models = new ModelLoader(resources);
  const baker = new Baker(resources, new Textures(resources));

  it.each(fixture.cases.map((c) => [`${c.model} x=${c.x} y=${c.y}${c.uvLock ? ' uvlock' : ''}`, c] as const))('%s', (_, { model, x, y, uvLock, faces }) => {
    const mine = baker.bake(models.get(model), blockRotation(x, y), uvLock).map((q) => ({
      about: [q.texture, q.cull, q.tint, q.shade],
      corners: [0, 1, 2, 3].map((i) => [...q.pos.slice(i * 3, i * 3 + 3), ...q.uv.slice(i * 2, i * 2 + 2)]),
    }));
    expect(mine).toHaveLength(faces.length);
    for (const [texture, cull, tint, shade, flat] of faces as RealFace[]) {
      const corners = [0, 1, 2, 3].map((i) => flat.slice(i * 5, i * 5 + 5));
      // Faces may start at any corner, as long as they run the same way around.
      const found = mine.findIndex((q) => [0, 1, 2, 3].some((start) =>
        corners.every((c, i) => c.every((v, k) => Math.abs(v - q.corners[(i + start) % 4][k]) < 1e-3))));
      expect(found, `a face with ${texture} at ${corners[0].slice(0, 3)}`).toBeGreaterThanOrEqual(0);
      expect(mine[found].about).toEqual([texture, cull, tint, shade]);
      mine.splice(found, 1);
    }
  });
});

describe('blockstate files', () => {
  const names = (file: Parameters<typeof parseBlockstates>[0], state: Record<string, string>, seed = 0): string[] =>
    selectModels(parseBlockstates(file), state, seed).map((m) => m.model);

  it('picks the variant that matches all properties', () => {
    const file = { variants: { 'axis=x,lit=true': { model: 'a' }, 'axis=x,lit=false': { model: 'b' } } };
    expect(names(file, { axis: 'x', lit: 'false' })).toEqual(['b']);
  });

  it('combines the parts whose conditions hold', () => {
    const file = {
      multipart: [
        { apply: { model: 'post' } },
        { when: { north: 'low|tall' }, apply: { model: 'north' } },
        { when: { OR: [{ up: 'true' }, { AND: [{ south: 'low' }, { east: 'low' }] }] }, apply: { model: 'or' } },
        { when: { north: '!none' }, apply: { model: 'not none' } },
      ],
    };
    expect(names(file, { north: 'low', up: 'false', south: 'low', east: 'low' })).toEqual(['post', 'north', 'or', 'not none']);
    expect(names(file, { north: 'none', up: 'false', south: 'low', east: 'none' })).toEqual(['post']);
  });

  it('spreads random alternatives by weight', () => {
    const file = { variants: { '': [{ model: 'a', weight: 3 }, { model: 'b' }] } };
    expect([0, 1, 2, 3].map((seed) => names(file, {}, seed)[0])).toEqual(['a', 'a', 'a', 'b']);
    expect(countAlternatives(parseBlockstates(file), {})).toBe(4);
  });
});
