// SPDX-License-Identifier: GPL-3.0-or-later
import { download } from '../assets/download';
import { JarReader } from '../assets/jarReader';
import { Pack, type PackData } from '../assets/pack';
import { CREATE, MINECRAFT, type Source } from '../assets/sources';
import { Store } from '../assets/store';
import { stateKey } from '../blocks/looks';
import { Rotation } from '../kinetics/network';
import type { State } from '../model/blockstates';
import type { Vec3 } from '../model/directions';
import { Viewport, type HoverStyle } from '../render/viewport';
import { AddonPanel } from '../ui/addons';
import { h, plural } from '../ui/dom';
import { Hotbar } from '../ui/hotbar';
import { IconCache } from '../ui/iconCache';
import { Inspector } from '../ui/inspector';
import { LoadingScreen } from '../ui/loading';
import { Sidebar } from '../ui/sidebar';
import { Toasts } from '../ui/toasts';
import { Toolbar, type Tool } from '../ui/toolbar';
import { Tooltip } from '../ui/tooltip';
import { Editor, type Plan, type Target } from '../world/editor';
import type { Hit } from '../world/raycast';
import { restoreWorld, saveWorld, type SavedWorld } from '../world/save';
import { World, type Position } from '../world/world';
import { createGame, type Game } from './game';

const DEFAULT_SIZE = 9;
const SAVE_DELAY = 400;
const FIRST_HOTBAR = [
  'create:andesite_casing', 'create:shaft', 'create:cogwheel', 'create:large_cogwheel', 'create:creative_motor',
  'create:mechanical_press', 'create:depot', 'create:water_wheel', 'minecraft:oak_planks',
];
const SOURCES: readonly Source[] = [MINECRAFT, CREATE];

/** Connects the parts: files, world, 3D view and interface. */
export class App {
  private readonly store = new Store();
  private readonly reader = new JarReader();
  private readonly world = new World(DEFAULT_SIZE);
  private readonly packs = new Map<string, PackData>();
  private game: Game | null = null;
  private editor: Editor | null = null;

  private tool: Tool = 'place';
  private turns = 0;
  private hovered: { hit: Hit; look: Vec3 } | null = null;
  /** How fast everything turns right now. */
  private rotation = new Rotation([]);
  private inspected: Position | null = null;
  private saveTimer = 0;
  private savingFails = false;

  private readonly icons = new IconCache();
  private readonly toasts = new Toasts();
  private readonly loading: LoadingScreen;
  private readonly viewport: Viewport;
  private readonly sidebar: Sidebar;
  private readonly addons: AddonPanel;
  private readonly hotbar: Hotbar;
  private readonly toolbar: Toolbar;
  private readonly inspector: Inspector;
  private readonly versions = h('p', { class: 'versions' });

  constructor(root: HTMLElement) {
    this.addons = new AddonPanel((files) => void this.importFiles(files), (id) => void this.removeAddon(id));
    this.loading = new LoadingScreen(() => void this.start(), () => this.addons.choose());
    this.hotbar = new Hotbar(this.icons, (id) => this.game?.library.block(id)?.name ?? id, () => {
      this.turns = 0;
      if (this.tool !== 'place') this.setTool('place');
      else this.viewport.refreshHover();
      void this.store.save('hotbar', this.hotbar.state).catch(() => undefined);
    });
    this.sidebar = new Sidebar(this.icons, new Tooltip(document.body), this.addons.element, (id) => this.hotbar.take(id));
    this.toolbar = new Toolbar({
      tool: (tool) => this.setTool(tool),
      undo: () => this.undo(),
      redo: () => this.redo(),
      clear: () => this.clear(),
      resize: (size) => this.resize(size),
      frame: () => this.viewport.frame(),
      flat: (on) => this.setFlat(on),
    });
    this.inspector = new Inspector((p, state) => this.changeState(p, state), () => this.inspect(null));

    const stage = h('main', { class: 'stage' },
      h('header', { class: 'title' }, h('h1', { class: 'wordmark' }, 'Create Web Contraptions'), this.versions),
      this.toolbar.element,
      this.inspector.element,
      this.hotbar.element,
      this.toasts.element,
    );
    root.append(stage, this.sidebar.element, this.loading.element);
    this.viewport = new Viewport(stage, this.world, {
      hover: (hit, look) => this.hover(hit, look),
      click: (hit, look, button) => this.click(hit, look, button),
    });

    this.setTool('place');
    this.toolbar.setSize(this.world.size);
    this.toolbar.setFlat(false);
    this.toolbar.setHistory(false, false);
    this.world.onChange(() => this.worldChanged());
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('pagehide', () => this.saveNow());
    this.listenForDrops(root);
  }

  /** Gets the base files, from this device when possible, and opens the editor. */
  async start(): Promise<void> {
    this.loading.clearProblem();
    try {
      for (const { slot, source, pack } of await this.store.packs()) {
        const base = SOURCES.find((s) => s.key.startsWith(`${slot}@`));
        // Copies of older versions are left out, and replaced by the download below.
        if (!base || source === base.key || source === 'manual') this.packs.set(slot, pack);
      }
    } catch {
      // Private windows may not allow storage. Everything still works, just without memory.
      this.savingFails = true;
    }

    const missing = SOURCES.filter((s) => !this.packs.has(slotOf(s)));
    this.loading.expect(missing);
    const results = await Promise.allSettled(missing.map((s) => this.fetchBase(s)));
    const errors = results.filter((r) => r.status === 'rejected').map((r) => (r.reason instanceof Error ? r.reason.message : String(r.reason)));
    if (errors.length) {
      this.loading.fail(errors, SOURCES.filter((s) => !this.packs.has(slotOf(s))));
      return;
    }
    await this.open();
  }

  private async fetchBase(source: Source): Promise<void> {
    const bytes = await download(source, (n) => this.loading.progress(source, n));
    const pack = await this.reader.read(bytes, source.fileName);
    this.packs.set(slotOf(source), pack);
    this.loading.done(source);
    await this.remember(slotOf(source), source.key, 0, pack);
  }

  private async remember(slot: string, source: string, order: number, pack: PackData): Promise<void> {
    try {
      await this.store.savePack(slot, source, order, pack);
    } catch {
      if (!this.savingFails) this.toasts.show('This browser does not let the site keep files, so they will be downloaded again next time.');
      this.savingFails = true;
    }
  }

  private async open(): Promise<void> {
    this.rebuild();
    const saved = await this.store.load<SavedWorld>('world').catch(() => undefined);
    if (saved && this.game) {
      restoreWorld(this.world, saved, this.game.library);
      this.viewport.frame();
    }
    const hotbar = await this.store.load<{ ids: (string | null)[]; current: number }>('hotbar').catch(() => undefined);
    this.hotbar.restore(hotbar?.ids ?? FIRST_HOTBAR, hotbar?.current ?? 0);
    this.loading.hide();
  }

  /** Builds everything that depends on the set of jars. The build on the platform stays. */
  private rebuild(): void {
    const base = SOURCES.map(slotOf);
    const order = [...base, ...[...this.packs.keys()].filter((slot) => !base.includes(slot))];
    const game = createGame(order.flatMap((slot) => {
      const pack = this.packs.get(slot);
      return pack ? [new Pack(pack)] : [];
    }));
    const saved = saveWorld(this.world);

    this.game = game;
    this.icons.reset(game.icons);
    this.viewport.setAssets(game.textures, game.looks);
    this.editor = new Editor(this.world, game.library, game.looks);
    const concrete = game.library.blockOrPlaceholder('minecraft:white_concrete');
    const snow = game.library.blockOrPlaceholder('minecraft:snow_block');
    this.world.setPlate([{ block: concrete, state: concrete.defaultState }, { block: snow, state: snow.defaultState }]);
    restoreWorld(this.world, saved, game.library);
    this.inspect(null);

    const addons = game.packs.filter((p) => p.info.kind === 'addon');
    this.sidebar.setGame(game, addons.length);
    this.addons.show(game.packs.map((pack) => ({
      pack,
      blocks: game.library.blocks.filter((b) => b.pack === pack.info).length,
      items: game.library.items.filter((i) => i.pack === pack.info).length,
    })));
    this.hotbar.refresh();
    this.versions.textContent = game.packs.filter((p) => p.info.kind !== 'addon').map((p) => `${p.info.name} ${p.info.version}`).join(' · ');
    this.toolbar.setHistory(false, false);
  }

  // Addons

  private listenForDrops(root: HTMLElement): void {
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
    let depth = 0;
    const mark = (on: boolean): void => {
      root.classList.toggle('is-dropping', on);
    };
    window.addEventListener('dragenter', (e) => {
      if (hasFiles(e) && depth++ === 0) mark(true);
    });
    window.addEventListener('dragleave', (e) => {
      if (hasFiles(e) && --depth <= 0) {
        depth = 0;
        mark(false);
      }
    });
    window.addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      mark(false);
      void this.importFiles([...(e.dataTransfer?.files ?? [])]);
    });
  }

  private async importFiles(files: File[]): Promise<void> {
    if (!files.length) return;
    const added: PackData[] = [];
    for (const [i, file] of files.entries()) {
      this.addons.setBusy(`Reading ${file.name}${files.length > 1 ? ` (${i + 1} of ${files.length})` : ''}…`);
      try {
        const pack = await this.reader.read(new Uint8Array(await file.arrayBuffer()), file.name);
        const { info } = pack;
        const slot = info.kind === 'addon' ? `addon:${info.id}` : info.kind;
        this.packs.set(slot, pack);
        await this.remember(slot, info.kind === 'addon' ? '' : 'manual', Date.now(), pack);
        added.push(pack);
      } catch (error) {
        this.toasts.show(error instanceof Error ? error.message : `Could not read ${file.name}.`, { kind: 'error' });
      }
    }
    this.addons.setBusy(null);
    if (!added.length) return;

    if (!this.game) {
      // Files chosen on the loading screen: start as soon as both are there.
      if (SOURCES.every((s) => this.packs.has(slotOf(s)))) await this.open();
      return;
    }
    this.rebuild();
    const last = added[added.length - 1].info;
    const { library } = this.game;
    const count = (list: readonly { pack: { id: string; kind: string } }[]): number =>
      list.filter((e) => added.some(({ info }) => e.pack.id === info.id && e.pack.kind === info.kind)).length;
    const what = added.length === 1 ? last.name : plural(added.length, 'addon');
    this.toasts.show(`${what} loaded: ${plural(count(library.blocks), 'block')} and ${plural(count(library.items), 'item')}.`);
    if (added.length === 1 && library.blocks.some((b) => b.pack === last)) {
      this.sidebar.blocks.showMod(last.name);
      this.sidebar.open('blocks');
    }
  }

  private async removeAddon(id: string): Promise<void> {
    const slot = `addon:${id}`;
    const pack = this.packs.get(slot);
    if (!pack) return;
    this.packs.delete(slot);
    this.rebuild();
    this.toasts.show(`${pack.info.name} removed.`, {
      action: {
        label: 'Undo',
        run: () => {
          this.packs.set(slot, pack);
          this.rebuild();
          void this.remember(slot, '', Date.now(), pack);
        },
      },
    });
    await this.store.deletePack(slot).catch(() => undefined);
  }

  // Building

  private get selected(): ReturnType<Game['library']['block']> {
    const id = this.hotbar.selected;
    return id ? this.game?.library.block(id) : undefined;
  }

  private targetOf(hit: Hit, look: Vec3): Target {
    return { position: hit.position, face: hit.face, height: hit.height, look };
  }

  private hover(hit: Hit | null, look: Vec3): void {
    this.hovered = hit && { hit, look };
    const style: HoverStyle = this.tool === 'place' ? 'place' : this.tool === 'break' ? 'break' : 'turn';
    let plan: Plan | null = null;
    if (hit && this.tool === 'place' && this.selected && this.editor) {
      plan = this.editor.plan(this.targetOf(hit, look), this.selected, this.turns);
      if (plan) {
        // Show the preview the way it will look once it has joined its neighbours.
        const result = this.editor.preview(plan);
        plan = new Map([...plan].map(([key, cell]) => [key, result.get(key) ?? cell]));
      }
    }
    this.viewport.highlight(hit, style, plan);
  }

  private click(hit: Hit | null, look: Vec3, button: number): void {
    this.toolbar.closePopovers();
    const { editor } = this;
    if (!hit || !editor) return;
    const { position } = hit;
    if (button === 2 || (button === 0 && this.tool === 'break')) {
      editor.remove(position);
    } else if (button === 1) {
      const cell = this.world.at(position);
      if (cell && position.y >= 0) this.hotbar.take(cell.block.id);
    } else if (this.tool === 'wrench') {
      if (position.y < 0) this.inspect(null);
      else {
        editor.rotate(position);
        this.inspect(position);
      }
    } else if (!this.selected) this.toasts.show('Pick a block from the list first.');
    else editor.place(this.targetOf(hit, look), this.selected, this.turns);
  }

  private inspect(p: Position | null): void {
    this.inspected = p;
    const cell = p && this.world.at(p);
    if (p && cell) this.inspector.show(p, cell);
    else this.inspector.hide();
  }

  private changeState(p: Position, state: State): void {
    this.editor?.setState(p, state);
  }

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.toolbar.setTool(tool);
    if (tool !== 'wrench') this.inspect(null);
    this.viewport?.refreshHover();
  }

  private undo(): void {
    this.editor?.undo();
    this.viewport.refreshHover();
  }

  private redo(): void {
    this.editor?.redo();
    this.viewport.refreshHover();
  }

  private clear(): void {
    const { count } = this.world;
    if (!count || !this.editor) return;
    this.editor.clear();
    this.toasts.show(`Cleared ${plural(count, 'block')}.`, { action: { label: 'Undo', run: () => this.undo() } });
  }

  private resize(size: number): void {
    this.world.resize(size);
    this.toolbar.setSize(this.world.size);
    this.viewport.frame();
  }

  private setFlat(on: boolean): void {
    this.viewport.setFlat(on);
    this.toolbar.setFlat(on);
  }

  private worldChanged(): void {
    this.rotation = new Rotation(this.world.entries());
    this.viewport.setRotation(this.rotation);
    this.toolbar.setHistory(!!this.editor?.canUndo, !!this.editor?.canRedo);
    this.toolbar.setSize(this.world.size);
    if (this.inspected) {
      const { x, y, z } = this.inspected;
      const cell = this.world.get(x, y, z);
      this.inspect(cell ? this.inspected : null);
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.saveNow(), SAVE_DELAY);
  }

  private saveNow(): void {
    clearTimeout(this.saveTimer);
    if (this.game) void this.store.save('world', saveWorld(this.world)).catch(() => undefined);
  }

  private key(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    if (!this.game || target.closest('input, select, textarea')) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z') (e.shiftKey ? this.redo() : this.undo());
      else if (key === 'y') this.redo();
      else return;
      e.preventDefault();
      return;
    }
    if (e.altKey) return;
    if (/^[1-9]$/.test(key)) this.hotbar.select(Number(key) - 1);
    else if (key === 'b') this.setTool('place');
    else if (key === 'x') this.setTool('break');
    else if (key === 't') this.setTool('wrench');
    else if (key === 'f') this.viewport.frame();
    else if (key === 'r') this.turnUnderPointer();
    else if (key === 'escape') {
      this.toolbar.closePopovers();
      this.inspect(null);
    }
  }

  /** Turns the preview while building, otherwise the block under the pointer. */
  private turnUnderPointer(): void {
    if (this.tool === 'place') {
      this.turns++;
      this.viewport.refreshHover();
    } else if (this.hovered) {
      this.editor?.rotate(this.hovered.hit.position);
    }
  }

  /** The block at a position, written like in the game's debug screen. */
  describe(x: number, y: number, z: number): string | null {
    const cell = this.world.get(x, y, z);
    return cell ? stateKey(cell.block.id, cell.state) : null;
  }

  /** Where a point of the world is on the page, in pixels. */
  locate(x: number, y: number, z: number): { x: number; y: number } {
    return this.viewport.project(x, y, z);
  }
}

function slotOf(source: Source): string {
  return source.key.split('@')[0];
}
