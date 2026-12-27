// SPDX-License-Identifier: GPL-3.0-or-later
import { h } from './dom';

/** Short messages that come and go. */
export class Toasts {
  readonly element = h('div', { class: 'toasts', role: 'status', aria: { live: 'polite' } });

  show(text: string, options: { kind?: 'info' | 'error'; action?: { label: string; run: () => void } } = {}): void {
    const { kind = 'info', action } = options;
    const toast = h('div', { class: `toast is-${kind}` }, h('span', {}, text));
    const close = (): void => toast.remove();
    if (action) {
      toast.append(h('button', {
        type: 'button', class: 'link',
        on: {
          click: () => {
            action.run();
            close();
          },
        },
      }, action.label));
    }
    this.element.append(toast);
    while (this.element.childElementCount > 4) this.element.firstElementChild!.remove();
    setTimeout(close, kind === 'error' ? 9000 : 5000);
  }
}
