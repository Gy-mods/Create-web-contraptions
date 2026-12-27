# Create Web Contraptions

Build with every block of Minecraft 1.21.1 and Create 6 in your browser, on a platform like the one in Create's ponder scenes. Import the jars of Create addons and their blocks show up as well.

**Try it: https://gy-mods.github.io/Create-web-contraptions/**

This is the first version: a 3D block viewer and builder. Blocks do not do anything yet.

## What it can do

- Place, break and turn any block. Blocks follow the game's rules: logs lie along the side you click, stairs form corners, fences and pipes join up, doors and beds have two halves.
- Casings, glass and windows next to each other join into one surface, and tanks and vaults into one large tank or vault. This works for addons too.
- Scroll through every block and every item on the right, search them, and filter by mod.
- Import addon jars with the button in the Addons tab, or by dropping them on the page. Bundles with several mods inside work too.
- [Create Aeronautics](https://modrinth.com/mod/create-aeronautics) is supported completely: every block of Aeronautics, Simulated and Offroad has its propellers, levers and wheels in the right place and turns like in the game. Only the blocks, though. Flying and driving builds (sub-levels) do not exist here yet.
- Keeps your build, your addons and the game files on your device, so everything is still there next time.
- Works with a mouse and on phones.

| | |
| --- | --- |
| Left click | Place a block, or use the chosen tool |
| Right click | Break a block |
| Middle click | Pick the block under the pointer |
| Drag, right drag, wheel | Look around, move, zoom |
| R | Turn the block before placing it |
| 1 – 9 | Quick slots |
| B, X, T | Build, break, wrench |
| Ctrl Z, Ctrl Y | Undo, redo |

## Where the blocks come from

Minecraft's and Create's textures and models belong to Mojang and to the Create team. They are not part of this repository and not part of the website. On the first visit the browser downloads Minecraft from Mojang and Create from Modrinth, about 46 MB, and keeps them on the device. Addon jars are only read by the browser and never uploaded anywhere.

## Limits of addon import

Everything that a mod keeps in files works: blockstates, JSON and OBJ models, textures, animations, names. Things that only exist as Java code cannot be read from a jar:

- **Moving parts.** The site knows where the shafts, press heads and propellers of Create and Create Aeronautics go. For other addons it looks at the item model, which usually shows the complete machine. Now and then a part is missing.
- **Default states and turning.** These are guessed for other addons. When a block faces the wrong way, use R or the wrench.
- **Joined textures** work for addons that name their sheets like Create does (`…_connected`). Textures made for the Fusion mod show without joining, and so do Create's copper roofs.

## Publishing on GitHub Pages

The workflow in `.github/workflows/deploy.yml` tests, builds and publishes the `main` branch. It needs one setting: **Settings → Pages → Build and deployment → Source: GitHub Actions**. After that, every push to `main` updates the website.

## Working on it

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
npm install
npm run dev      # starts the site at http://localhost:5173
npm test         # runs the tests
npm run build    # checks the types and builds the site into dist/
```

| Folder | What is in it |
| --- | --- |
| `src/assets` | Downloading, reading and storing jars, decoding textures |
| `src/model` | Blockstates, models, and turning them into faces |
| `src/blocks` | The block list, placement rules, neighbour joins, and the shapes the game draws from code |
| `src/world` | The platform, editing with undo, finding the block under the pointer |
| `src/render` | 3D view, texture atlas, inventory icons |
| `src/ui` | Lists, toolbar, hotbar, addon manager |
| `tools/registry-dump` | Makes `src/data/blocks.json` from the real game |

To move to a newer Create version, change `src/assets/sources.ts` and run the tool in `tools/registry-dump` again.

To place the moving parts of one more addon, add a table like the one in `src/blocks/partsAeronautics.ts`.

## Licence

Copyright (C) 2026 Gy-mods

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either [version 3 of the License](LICENSE), or (at your option) any later version.

The placement of Create's moving parts in `src/blocks/parts.ts` and the order of the pictures in `src/blocks/connected.ts` follow Create's own code, which is available under the [MIT license](LICENSES/Create.txt), copyright (c) The Create Team / The Creators of Create. In the same way, `src/blocks/partsAeronautics.ts` follows the code of Create Aeronautics, also under the [MIT license](LICENSES/Aeronautics.txt), copyright (c) The Simulated Team / The Creators of Aeronautics. The font is [Jersey 10](https://fonts.google.com/specimen/Jersey+10), under the SIL Open Font License.

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT. Not affiliated with the Create team or the makers of Create Aeronautics.
