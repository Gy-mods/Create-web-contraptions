// SPDX-License-Identifier: GPL-3.0-or-later
import { h } from './dom';
import type { IconCache } from './iconCache';

export const SLOTS = 9;
const ICON = 40;

/** The nine quick slots at the bottom, like in the game. */
export class Hotbar {
  readonly element: HTMLElement;
  private readonly label = h('div', { class: 'hotbar-label', role: 'status', aria: { live: 'polite' } });
  private readonly slots: { button: HTMLButtonElement; canvas: HTMLCanvasElement }[] = [];
  private ids: (string | null)[] = Array<string | null>(SLOTS).fill(null);
  private current = 0;

  constructor(private readonly icons: IconCache, private readonly nameOf: (id: string) => string, private readonly onChange: () => void) {
    for (let i = 0; i < SLOTS; i++) {
      const canvas = h('canvas', { aria: { hidden: 'true' } });
      const button = h('button', { type: 'button', class: 'slot', on: { click: () => this.select(i) } }, canvas, h('span', { class: 'slot-key', aria: { hidden: 'true' } }, String(i + 1)));
      this.slots.push({ button, canvas });
    }
    this.element = h('div', { class: 'hotbar' }, this.label, h('div', { class: 'slots', role: 'toolbar', aria: { label: 'Quick slots' } }, ...this.slots.map((s) => s.button)));
  }

  /** The block that a click places. */
  get selected(): string | null {
    return this.ids[this.current];
  }

  get state(): { ids: (string | null)[]; current: number } {
    return { ids: [...this.ids], current: this.current };
  }

  restore(ids: (string | null)[], current: number): void {
    this.ids = Array.from({ length: SLOTS }, (_, i) => ids[i] ?? null);
    this.current = Math.max(0, Math.min(SLOTS - 1, current));
    this.refresh();
  }

  select(i: number): void {
    this.current = i;
    this.refresh();
    this.onChange();
  }

  /** Selects a block: its slot if it is already in one, otherwise it goes into the current slot. */
  take(id: string): void {
    const known = this.ids.indexOf(id);
    if (known >= 0) this.current = known;
    else this.ids[this.current] = id;
    this.refresh();
    this.onChange();
  }

  refresh(): void {
    this.slots.forEach(({ button, canvas }, i) => {
      const id = this.ids[i];
      button.classList.toggle('is-selected', i === this.current);
      button.setAttribute('aria-pressed', String(i === this.current));
      button.setAttribute('aria-label', `Slot ${i + 1}: ${id ? this.nameOf(id) : 'empty'}`);
      button.title = id ? this.nameOf(id) : '';
      canvas.hidden = !id;
      if (id) this.icons.draw(canvas, 'block', id, ICON, true);
    });
    this.label.textContent = this.selected ? this.nameOf(this.selected) : 'Pick a block from the list';
  }
}
