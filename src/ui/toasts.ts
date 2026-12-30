// SPDX-License-Identifier: GPL-3.0-or-later
import { h } from './dom';

/** Short messages that come and go. */
export class Toasts {
  readonly element = h('div', { class: 'toasts', role: 'status', aria: { live: 'polite' } });

  /** Takes back messages about something that is no longer true. */
  clear(topic: string): void {
    for (const old of this.element.querySelectorAll(`[data-topic="${topic}"]`)) old.remove();
  }

  /** A message with a topic replaces the one before it. */
  show(text: string, options: { kind?: 'info' | 'error'; action?: { label: string; run: () => void }; topic?: string } = {}): void {
    const { kind = 'info', action, topic } = options;
    if (topic) this.clear(topic);
    const toast = h('div', { class: `toast is-${kind}`, data: topic ? { topic } : {} }, h('span', {}, text));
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
