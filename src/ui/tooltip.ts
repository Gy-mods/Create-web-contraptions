// SPDX-License-Identifier: GPL-3.0-or-later
import { h } from './dom';

/** How long a name stays on a touch screen, where no pointer leaves again. */
const TOUCH_TIME = 2500;

/** The little name card next to the pointer, laid out like the game's. */
export class Tooltip {
  private readonly name = h('strong');
  private readonly mod = h('em');
  private readonly id = h('code');
  private readonly element = h('div', { class: 'tooltip', hidden: true }, this.name, this.id, this.mod);

  private timer = 0;

  constructor(parent: HTMLElement) {
    parent.append(this.element);
  }

  attach(target: HTMLElement, { name, id, mod }: { name: string; id: string; mod: string }): void {
    const show = (): void => {
      clearTimeout(this.timer);
      this.name.textContent = name;
      this.id.textContent = id;
      this.mod.textContent = mod;
      this.element.hidden = false;
      const t = target.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: height } = this.element;
      const x = Math.max(8, Math.min(window.innerWidth - w - 8, t.left + t.width / 2 - w / 2));
      const above = t.top - height - 8;
      this.element.style.transform = `translate(${Math.round(x)}px, ${Math.round(above > 8 ? above : t.bottom + 8)}px)`;
    };
    target.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') show();
    });
    target.addEventListener('focus', () => {
      if (target.matches(':focus-visible')) show();
    });
    // Tapping is the only way to read a name on a phone.
    target.addEventListener('click', (e) => {
      show();
      if ((e as PointerEvent).pointerType === 'touch') this.timer = window.setTimeout(() => this.hide(), TOUCH_TIME);
    });
    for (const end of ['pointerleave', 'blur', 'pointercancel'] as const) target.addEventListener(end, () => this.hide());
  }

  hide(): void {
    this.element.hidden = true;
  }
}
