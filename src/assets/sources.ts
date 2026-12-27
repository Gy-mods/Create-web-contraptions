// SPDX-License-Identifier: GPL-3.0-or-later

/*
 * Where the game files come from.
 *
 * They belong to Mojang and to the Create team and are not part of this project. Every visitor's
 * browser downloads them from the official places, the same ones the launcher uses.
 *
 * To move to another Create version, copy the values of the new file from
 * https://api.modrinth.com/v2/project/create/version
 */

export interface Source {
  /** Changes with every version, so that old copies are replaced. */
  key: string;
  name: string;
  version: string;
  from: string;
  url: string;
  size: number;
  sha1: string;
  fileName: string;
  /** How to find the file by hand, when the download does not work. */
  manual: string;
}

export const MINECRAFT: Source = {
  key: 'minecraft@1.21.1',
  name: 'Minecraft',
  version: '1.21.1',
  from: 'Mojang',
  url: 'https://piston-data.mojang.com/v1/objects/30c73b1c5da787909b2f73340419fdf13b9def88/client.jar',
  size: 26836906,
  sha1: '30c73b1c5da787909b2f73340419fdf13b9def88',
  fileName: '1.21.1.jar',
  manual: '.minecraft/versions/1.21.1/1.21.1.jar',
};

export const CREATE: Source = {
  key: 'create@6.0.10',
  name: 'Create',
  version: '6.0.10',
  from: 'Modrinth',
  url: 'https://cdn.modrinth.com/data/LNytGWDc/versions/UjX6dr61/create-1.21.1-6.0.10.jar',
  size: 19123767,
  sha1: '0e97e49837bed766e6f28a4c95b04885d6acc353',
  fileName: 'create-1.21.1-6.0.10.jar',
  manual: 'create-1.21.1-6.0.10.jar',
};
