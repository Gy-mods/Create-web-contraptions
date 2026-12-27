// SPDX-License-Identifier: GPL-3.0-or-later
import type { Pack } from '../assets/pack';
import { h, icon, plural } from './dom';

export interface AddonRow {
  pack: Pack;
  blocks: number;
  items: number;
}

/** The Addons tab: import jars, see what is loaded, take addons out again. */
export class AddonPanel {
  readonly element: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly list = h('ul', { class: 'addon-list' });
  private readonly progress = h('div', { class: 'addon-progress', role: 'status', aria: { live: 'polite' } });
  private logos: string[] = [];

  constructor(onFiles: (files: File[]) => void, private readonly onRemove: (id: string) => void) {
    this.input = h('input', {
      type: 'file', multiple: true, hidden: true,
      on: {
        change: () => {
          onFiles([...(this.input.files ?? [])]);
          // Otherwise choosing the same file again would do nothing.
          this.input.value = '';
        },
      },
    });
    // Phones do not know the .jar type and would grey out every file.
    if (!matchMedia('(pointer: coarse)').matches) this.input.accept = '.jar,.zip';

    this.element = h('div', { class: 'panel addons', role: 'tabpanel', hidden: true },
      h('div', { class: 'addon-import' },
        h('button', { type: 'button', class: 'button is-primary', on: { click: () => this.choose() } }, icon('jar'), 'Import addon jars'),
        h('p', {}, 'For Minecraft 1.21.1 with NeoForge. ', h('span', { class: 'for-mouse' }, 'You can also drop jar files anywhere on the page. '), 'They stay on your device.'),
        this.input,
      ),
      this.progress,
      this.list,
    );
  }

  choose(): void {
    this.input.click();
  }

  setBusy(text: string | null): void {
    this.progress.replaceChildren(...(text ? [h('span', { class: 'spinner' }), text] : []));
  }

  show(rows: readonly AddonRow[]): void {
    for (const url of this.logos) URL.revokeObjectURL(url);
    this.logos = [];
    // Newest addons first, the base game last.
    this.list.replaceChildren(...[...rows].reverse().map((row) => this.row(row)));
  }

  private row({ pack, blocks, items }: AddonRow): HTMLElement {
    const { info } = pack;
    const removable = info.kind === 'addon';
    const facts = [info.version, blocks > 0 && plural(blocks, 'block'), items > 0 && plural(items, 'item')].filter(Boolean).join(' · ');
    return h('li', { class: 'addon' },
      this.logo(pack),
      h('div', { class: 'addon-text' },
        h('strong', {}, info.name),
        h('span', {}, facts),
        info.authors ? h('span', { class: 'addon-authors' }, `by ${info.authors}`) : null,
        ...info.warnings.map((w) => h('span', { class: 'addon-warning' }, icon('warning'), w)),
      ),
      removable && h('button', {
        type: 'button', class: 'icon-button', title: `Remove ${info.name}`, aria: { label: `Remove ${info.name}` },
        on: { click: () => this.onRemove(info.id) },
      }, icon('close')),
    );
  }

  private logo({ info, files }: Pack): HTMLElement {
    const bytes = info.logo && files.get(info.logo);
    if (!bytes) return h('span', { class: 'addon-logo is-letter', aria: { hidden: 'true' } }, info.name.replace(/^Create:?\s+/, '')[0]?.toUpperCase() ?? '?');
    const url = URL.createObjectURL(new Blob([bytes.slice()], { type: 'image/png' }));
    this.logos.push(url);
    return h('img', { class: 'addon-logo', src: url, alt: '', loading: 'lazy' });
  }
}
