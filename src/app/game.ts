// SPDX-License-Identifier: GPL-3.0-or-later
import type { Pack } from '../assets/pack';
import { Resources } from '../assets/resources';
import { Textures } from '../assets/textures';
import { Library } from '../blocks/library';
import { Looks } from '../blocks/looks';
import { Baker } from '../model/bake';
import { ModelLoader } from '../model/models';
import { IconRenderer } from '../render/icons';

/** Everything that follows from the set of loaded jars. Built anew when an addon comes or goes. */
export interface Game {
  packs: readonly Pack[];
  textures: Textures;
  library: Library;
  looks: Looks;
  icons: IconRenderer;
}

export function createGame(packs: readonly Pack[]): Game {
  const resources = new Resources(packs);
  const textures = new Textures(resources);
  const models = new ModelLoader(resources);
  const baker = new Baker(resources, textures);
  const library = new Library(resources);
  const looks = new Looks(models, baker, textures);
  return { packs, textures, library, looks, icons: new IconRenderer(library, models, baker, textures, looks) };
}
