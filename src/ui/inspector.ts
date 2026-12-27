// SPDX-License-Identifier: GPL-3.0-or-later
import type { State } from '../model/blockstates';
import type { Cell, Position } from '../world/world';
import { h, icon, idText } from './dom';

/** Shows the state of the block last used with the wrench, and lets you change it. */
export class Inspector {
  readonly element = h('div', { class: 'inspector', hidden: true });

  constructor(private readonly onChange: (p: Position, state: State) => void, private readonly onClose: () => void) {}

  show(p: Position, { block, state }: Cell): void {
    const rows = block.properties
      .filter((property) => property.values.length > 1 && state[property.name] !== undefined)
      .map(({ name, values }) => {
        const label = name.replaceAll('_', ' ');
        const set = (value: string): void => this.onChange(p, { ...state, [name]: value });
        const isSwitch = values.length === 2 && values.includes('true');
        const control = isSwitch
          ? h('input', { type: 'checkbox', checked: state[name] === 'true', on: { change: (e) => set(String((e.target as HTMLInputElement).checked)) } })
          : h('select', { on: { change: (e) => set((e.target as HTMLSelectElement).value) } }, ...values.map((v) => h('option', { value: v, selected: v === state[name] }, v.replaceAll('_', ' '))));
        return h('label', { class: 'property' }, h('span', {}, label), control);
      });
    this.element.replaceChildren(
      h('div', { class: 'inspector-title' },
        h('div', {}, h('strong', {}, block.name), idText(block.id)),
        h('button', { type: 'button', class: 'icon-button', aria: { label: 'Close' }, on: { click: () => this.onClose() } }, icon('close')),
      ),
      ...(rows.length ? rows : [h('p', {}, 'This block looks the same in every state.')]),
    );
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}
