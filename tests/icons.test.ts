// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { testGame } from './helpers';

describe('inventory icons', () => {
  const { icons } = testGame();
  const SIZE = 38;
  const pixel = (image: Uint8ClampedArray, x: number, y: number): number[] => [...image.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4)];

  it('shows blocks from the corner, brightest on top', () => {
    const image = icons.item('minecraft:stone', SIZE);
    const [top, left, right] = [pixel(image, 19, 12), pixel(image, 13, 23), pixel(image, 25, 23)];
    expect(pixel(image, 0, 0)[3]).toBe(0);
    for (const side of [top, left, right]) expect(side[3]).toBe(255);
    // What the two inventory lights of the game give for these three sides.
    expect(top[0] / 200).toBeCloseTo(1, 2);
    expect(left[0] / 200).toBeCloseTo(0.651, 2);
    expect(right[0] / 200).toBeCloseTo(0.4, 2);
  });

  it('shows flat items from the front', () => {
    const image = icons.item('minecraft:stick', SIZE);
    expect(pixel(image, 19, 19)).toEqual([120, 80, 40, 255]);
    expect(pixel(image, 1, 1)[3]).toBe(0);
  });

  it('draws blocks without an item as well', () => {
    expect(pixel(icons.blockById('minecraft:furnace', SIZE), 19, 19)[3]).toBe(255);
  });

  it('blends see-through blocks', () => {
    const alpha = pixel(icons.blockById('minecraft:glass', SIZE), 19, 12)[3];
    expect(alpha).toBeGreaterThan(100);
    expect(alpha).toBeLessThan(255);
  });
});
