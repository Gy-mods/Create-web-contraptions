// SPDX-License-Identifier: GPL-3.0-or-later
import type { Game } from '../app/game';
import type { PackInfo } from '../assets/pack';
import { formatNumber, h, icon } from './dom';
import { IconGrid, type Entry } from './grid';
import type { EntryKind, IconCache } from './iconCache';
import type { Tooltip } from './tooltip';

type Tab = 'blocks' | 'items' | 'addons';

const ALL = '';

/** One searchable list: all blocks, or all items. */
class ListPanel {
  readonly element: HTMLElement;
  readonly grid: IconGrid;
  private readonly search: HTMLInputElement;
  private readonly filter: HTMLSelectElement;
  private entries: Entry[] = [];

  constructor(private readonly noun: string, kind: EntryKind, icons: IconCache, tooltip: Tooltip, onPick?: (entry: Entry) => void) {
    this.search = h('input', {
      type: 'search', placeholder: `Search ${noun}`, spellcheck: false, autocomplete: 'off',
      aria: { label: `Search ${noun}` }, on: { input: () => this.update() },
    });
    this.filter = h('select', { aria: { label: `Show ${noun} from` }, on: { change: () => this.update() } });
    this.grid = new IconGrid(kind, icons, tooltip, onPick);
    this.element = h('div', { class: 'panel', role: 'tabpanel' },
      h('div', { class: 'filters' }, h('label', { class: 'search' }, icon('search'), this.search), this.filter),
      this.grid.element,
    );
  }

  setEntries(entries: Entry[]): void {
    this.entries = entries;
    const chosen = this.filter.value;
    const counts = new Map<string, number>();
    for (const e of entries) counts.set(e.mod, (counts.get(e.mod) ?? 0) + 1);
    this.filter.replaceChildren(
      h('option', { value: ALL }, `All mods (${formatNumber(entries.length)})`),
      ...[...counts].map(([mod, count]) => h('option', { value: mod }, `${mod} (${formatNumber(count)})`)),
    );
    this.filter.value = counts.has(chosen) ? chosen : ALL;
    this.update();
  }

  showMod(mod: string): void {
    this.search.value = '';
    this.filter.value = mod;
    this.update();
  }

  private update(): void {
    const mod = this.filter.value;
    const words = this.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = this.entries.filter((e) => {
      if (mod !== ALL && e.mod !== mod) return false;
      const text = `${e.name} ${e.id}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    this.grid.show(shown, words.length ? `No ${this.noun} match “${this.search.value.trim()}”.` : `No ${this.noun} here.`);
  }
}

/** The right side of the page: every block, every item, and the addons they come from. */
export class Sidebar {
  readonly element: HTMLElement;
  readonly blocks: ListPanel;
  readonly items: ListPanel;
  private readonly tabs: Record<Tab, HTMLButtonElement>;
  private readonly counts: Record<Tab, HTMLElement>;
  private readonly panels: Record<Tab, HTMLElement>;

  constructor(icons: IconCache, tooltip: Tooltip, addons: HTMLElement, onPick: (id: string) => void) {
    this.blocks = new ListPanel('blocks', 'block', icons, tooltip, (e) => onPick(e.id));
    this.items = new ListPanel('items', 'item', icons, tooltip);
    this.panels = { blocks: this.blocks.element, items: this.items.element, addons };
    this.counts = { blocks: h('span', { class: 'count' }), items: h('span', { class: 'count' }), addons: h('span', { class: 'count' }) };
    const tab = (id: Tab, label: string): HTMLButtonElement =>
      h('button', { type: 'button', class: 'tab', role: 'tab', on: { click: () => this.open(id) } }, label, this.counts[id]);
    this.tabs = { blocks: tab('blocks', 'Blocks'), items: tab('items', 'Items'), addons: tab('addons', 'Addons') };
    this.element = h('aside', { class: 'sidebar', aria: { label: 'Blocks, items and addons' } },
      h('div', { class: 'tabs', role: 'tablist' }, this.tabs.blocks, this.tabs.items, this.tabs.addons),
      ...Object.values(this.panels),
    );
    this.open('blocks');
  }

  open(id: Tab): void {
    for (const name of Object.keys(this.tabs) as Tab[]) {
      this.tabs[name].setAttribute('aria-selected', String(name === id));
      this.panels[name].hidden = name !== id;
    }
  }

  setGame(game: Game, addonCount: number): void {
    const entry = ({ id, name, pack }: { id: string; name: string; pack: PackInfo }): Entry => ({ id, name, mod: pack.name });
    const blocks = game.library.blocks.map(entry);
    const items = game.library.items.map(entry);
    this.blocks.setEntries(blocks);
    this.items.setEntries(items);
    this.counts.blocks.textContent = formatNumber(blocks.length);
    this.counts.items.textContent = formatNumber(items.length);
    this.counts.addons.textContent = String(addonCount);
    this.counts.addons.hidden = addonCount === 0;
  }
}
