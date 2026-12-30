// SPDX-License-Identifier: GPL-3.0-or-later
import type { Cell } from '../world/world';
import type { Motion } from '../kinetics/network';
import { h } from './dom';
import { readings } from './readings';

/** Time the pointer has to rest on a block before its card shows up, in milliseconds. */
const DELAY = 260;
const GAP = 18;

/** The card next to the pointer, like the overlay of the engineer's goggles. */
export class Goggles {
  readonly element = h('div', { class: 'goggles', hidden: true, role: 'status' });
  private timer = 0;
  private pointer = { x: 0, y: 0 };
  private subject = '';

  constructor(private readonly stage: () => HTMLElement) {
    window.addEventListener('pointermove', (e) => {
      this.pointer = { x: e.clientX, y: e.clientY };
      if (!this.element.hidden) this.move();
    });
  }

  /** Shows what there is to say about a block, or nothing. `subject` tells different blocks apart. */
  show(subject: string, cell: Cell, motion: Motion | undefined, hint: string | null): void {
    const rows = readings(cell, motion);
    if (!rows.length) return this.hide();
    this.element.replaceChildren(h('strong', { class: 'goggles-title' }, cell.block.name), ...rows, ...(hint ? [h('p', { class: 'reading-note' }, hint)] : []));
    if (subject === this.subject) return;
    // Another block: wait a moment, so that nothing flickers while the pointer passes by.
    this.hide();
    this.subject = subject;
    this.timer = window.setTimeout(() => {
      this.element.hidden = false;
      this.move();
    }, DELAY);
  }

  hide(): void {
    clearTimeout(this.timer);
    this.subject = '';
    this.element.hidden = true;
  }

  private move(): void {
    const area = this.stage().getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: height } = this.element;
    const x = this.pointer.x - area.left;
    const y = this.pointer.y - area.top;
    const left = x + GAP + w > area.width - 8 ? x - GAP - w : x + GAP;
    this.element.style.transform = `translate(${Math.round(Math.max(8, left))}px, ${Math.round(Math.min(area.height - height - 8, Math.max(8, y + GAP)))}px)`;
  }
}
