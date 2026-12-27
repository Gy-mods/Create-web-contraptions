// SPDX-License-Identifier: GPL-3.0-or-later
import { formatNumber, h } from './dom';
import type { EntryKind, IconCache } from './iconCache';
import type { Tooltip } from './tooltip';

export interface Entry {
  id: string;
  name: string;
  /** Name of the mod it comes from. */
  mod: string;
}

type Row = { kind: 'header'; mod: string; count: number } | { kind: 'cells'; entries: Entry[] };

const CELL = 50;
const ICON = 42;
const HEADER = 34;
/** Rows drawn beyond the visible part, so that quick scrolling shows no gaps. */
const EXTRA = 3;

/**
 * A scrolling grid of icons that only creates the rows on screen. With many addons there are close
 * to ten thousand entries.
 */
export class IconGrid {
  readonly element: HTMLElement;
  private readonly canvas = h('div', { class: 'grid-canvas' });
  private readonly empty = h('p', { class: 'grid-empty', hidden: true });
  private entries: readonly Entry[] = [];
  private rows: Row[] = [];
  private tops: number[] = [0];
  private columns = 6;
  private readonly visible = new Map<number, HTMLElement>();
  private selected: string | null = null;

  constructor(
    private readonly kind: EntryKind,
    private readonly icons: IconCache,
    private readonly tooltip: Tooltip,
    /** Left out for lists that are only for looking at. */
    private readonly onPick?: (entry: Entry) => void,
  ) {
    this.element = h('div', { class: 'grid', tabIndex: -1, on: { scroll: () => this.scrolled() } }, this.canvas, this.empty);
    new ResizeObserver(() => this.layout()).observe(this.element);
  }

  show(entries: readonly Entry[], emptyText: string): void {
    this.entries = entries;
    this.empty.textContent = emptyText;
    this.empty.hidden = entries.length > 0;
    this.element.scrollTop = 0;
    this.columns = 0;
    this.layout();
  }

  select(id: string | null): void {
    this.selected = id;
    for (const cell of this.canvas.querySelectorAll<HTMLElement>('.cell')) mark(cell, cell.dataset.id === id);
  }

  private scrolled(): void {
    // The icon under the pointer is a different one now.
    this.tooltip.hide();
    this.render();
  }

  private layout(): void {
    const width = this.element.clientWidth;
    if (!width) return;
    const columns = Math.max(3, Math.floor((width - 16) / CELL));
    if (columns === this.columns) {
      this.render();
      return;
    }
    this.columns = columns;
    this.canvas.style.setProperty('--columns', String(columns));

    this.rows = [];
    let start = 0;
    while (start < this.entries.length) {
      const { mod } = this.entries[start];
      let end = start;
      while (end < this.entries.length && this.entries[end].mod === mod) end++;
      this.rows.push({ kind: 'header', mod, count: end - start });
      for (let i = start; i < end; i += columns) this.rows.push({ kind: 'cells', entries: this.entries.slice(i, Math.min(end, i + columns)) });
      start = end;
    }
    this.tops = [0];
    for (const row of this.rows) this.tops.push(this.tops[this.tops.length - 1] + (row.kind === 'header' ? HEADER : CELL));
    this.canvas.style.height = `${this.tops[this.tops.length - 1] + 8}px`;
    for (const [i] of this.visible) this.drop(i);
    this.render();
  }

  private render(): void {
    const { scrollTop, clientHeight } = this.element;
    if (!clientHeight) return;
    const first = Math.max(0, this.rowAt(scrollTop) - EXTRA);
    const last = Math.min(this.rows.length - 1, this.rowAt(scrollTop + clientHeight) + EXTRA);
    for (const [i] of this.visible) if (i < first || i > last) this.drop(i);
    for (let i = first; i <= last; i++) {
      if (this.visible.has(i)) continue;
      const row = this.create(this.rows[i]);
      row.style.top = `${this.tops[i]}px`;
      this.visible.set(i, row);
      this.canvas.append(row);
    }
  }

  private rowAt(y: number): number {
    let low = 0;
    let high = this.rows.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.tops[middle] <= y) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  private drop(i: number): void {
    const row = this.visible.get(i)!;
    for (const canvas of row.querySelectorAll('canvas')) this.icons.cancel(canvas);
    row.remove();
    this.visible.delete(i);
  }

  private create(row: Row): HTMLElement {
    if (row.kind === 'header') {
      return h('div', { class: 'grid-header' }, h('span', {}, row.mod), h('span', { class: 'count' }, formatNumber(row.count)));
    }
    return h('div', { class: 'grid-row' }, ...row.entries.map((entry) => {
      const picture = h('canvas', { aria: { hidden: 'true' } });
      this.icons.draw(picture, this.kind, entry.id, ICON);
      const cell = this.onPick
        ? h('button', { class: 'cell', type: 'button', aria: { label: entry.name }, on: { click: () => this.onPick!(entry) } }, picture)
        : h('div', { class: 'cell', role: 'img', aria: { label: entry.name } }, picture);
      cell.dataset.id = entry.id;
      mark(cell, entry.id === this.selected);
      this.tooltip.attach(cell, entry);
      return cell;
    }));
  }
}

function mark(cell: HTMLElement, on: boolean): void {
  cell.classList.toggle('is-selected', on);
  if (cell.tagName === 'BUTTON') cell.setAttribute('aria-pressed', String(on));
}
