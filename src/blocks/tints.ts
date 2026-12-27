// SPDX-License-Identifier: GPL-3.0-or-later
import data from '../data/blocks.json';
import type { State } from '../model/blockstates';
import type { Vec3 } from '../model/directions';
import { rgb } from './templates';

/*
 * Grey textures such as grass and leaves get their colour from the game's code. Blocks use the
 * plains biome, like Create's ponder scenes do. Items use the game's fixed inventory colours.
 */

const eggs = (data as { eggs: Record<string, number[]> }).eggs;

const EVERGREEN = 0x619961;
const BIRCH = 0x80a755;

export function blockTint(id: string, index: number, state: State): Vec3 | undefined {
  if (index < 0 || !id.startsWith('minecraft:')) return undefined;
  const color = ((): number | undefined => {
    switch (id.slice('minecraft:'.length)) {
      case 'grass_block': case 'short_grass': case 'tall_grass': case 'fern': case 'large_fern': case 'potted_fern': case 'sugar_cane':
        return 0x91bd59;
      case 'pink_petals':
        return index > 0 ? 0x91bd59 : undefined;
      case 'oak_leaves': case 'jungle_leaves': case 'acacia_leaves': case 'dark_oak_leaves': case 'mangrove_leaves': case 'vine':
        return 0x77ab2f;
      case 'spruce_leaves': return EVERGREEN;
      case 'birch_leaves': return BIRCH;
      case 'water': case 'bubble_column': case 'water_cauldron': return 0x3f76e5;
      case 'lily_pad': return 0x208030;
      case 'attached_melon_stem': case 'attached_pumpkin_stem': return 0xe0c71c;
      case 'melon_stem': case 'pumpkin_stem': {
        const age = Number(state.age) || 0;
        return ((age * 32) << 16) | ((255 - age * 8) << 8) | (age * 4);
      }
      default: return undefined;
    }
  })();
  if (color !== undefined) return rgb(color);
  if (id !== 'minecraft:redstone_wire') return undefined;
  const power = (Number(state.power) || 0) / 15;
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  return [power * 0.6 + (power > 0 ? 0.4 : 0.3), clamp(power * power * 0.7 - 0.5), clamp(power * power * 0.6 - 0.7)];
}

/** Colour of an item layer. Null means the layer is not drawn at all. */
export function itemTint(id: string, index: number): Vec3 | null | undefined {
  if (index < 0 || !id.startsWith('minecraft:')) return undefined;
  const egg = eggs[id];
  if (egg) return egg[index] === undefined ? undefined : rgb(egg[index]);
  const path = id.slice('minecraft:'.length);
  switch (path) {
    case 'grass_block': case 'short_grass': case 'tall_grass': case 'fern': case 'large_fern': return rgb(0x7cbd6b);
    case 'oak_leaves': case 'jungle_leaves': case 'acacia_leaves': case 'dark_oak_leaves': case 'vine': return rgb(0x48b518);
    case 'spruce_leaves': return rgb(EVERGREEN);
    case 'birch_leaves': return rgb(BIRCH);
    case 'mangrove_leaves': return rgb(0x92c648);
    case 'lily_pad': return rgb(0x71c35c);
    case 'potion': case 'splash_potion': case 'lingering_potion': case 'tipped_arrow': return index === 0 ? rgb(0x385dc6) : undefined;
    case 'firework_star': return index === 1 ? rgb(0x8a8a8a) : undefined;
    case 'filled_map': return index === 1 ? rgb(0x46402e) : undefined;
    // The dyed layer of undyed wolf armour is fully see-through.
    case 'wolf_armor': return index === 1 ? null : undefined;
    default: return /^leather_/.test(path) && index === 0 ? rgb(0xa06540) : undefined;
  }
}
