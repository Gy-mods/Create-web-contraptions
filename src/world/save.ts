// SPDX-License-Identifier: GPL-3.0-or-later
import type { Library } from '../blocks/library';
import type { State } from '../model/blockstates';
import { stateKey } from '../blocks/looks';
import { positionOf, keyOf, type Cell, type World } from './world';

/** A build in a compact, readable form. */
export interface SavedWorld {
  version: 1;
  size: number;
  /** Every block state that occurs, once. */
  palette: { id: string; state: State }[];
  /** x, y, z and palette number of every block, one after the other. */
  blocks: number[];
}

export function saveWorld(world: World): SavedWorld {
  const palette: SavedWorld['palette'] = [];
  const numbers = new Map<string, number>();
  const blocks: number[] = [];
  for (const [key, { block, state }] of world.entries()) {
    const name = stateKey(block.id, state);
    let n = numbers.get(name);
    if (n === undefined) {
      numbers.set(name, (n = palette.length));
      palette.push({ id: block.id, state });
    }
    const { x, y, z } = positionOf(key);
    blocks.push(x, y, z, n);
  }
  return { version: 1, size: world.size, palette, blocks };
}

/** Puts a saved build into an empty world. Blocks of missing addons stay, as placeholders. */
export function restoreWorld(world: World, saved: SavedWorld, library: Library): void {
  if (saved?.version !== 1) return;
  const cells = saved.palette.map(({ id, state }): Cell => {
    const block = library.blockOrPlaceholder(id);
    return { block, state: { ...block.defaultState, ...state } };
  });
  const changes: [number, Cell][] = [];
  for (let i = 0; i + 3 < saved.blocks.length; i += 4) {
    const cell = cells[saved.blocks[i + 3]];
    if (cell) changes.push([keyOf(saved.blocks[i], saved.blocks[i + 1], saved.blocks[i + 2]), cell]);
  }
  world.resize(saved.size);
  world.apply(changes);
}
