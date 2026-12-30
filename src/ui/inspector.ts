// SPDX-License-Identifier: GPL-3.0-or-later
import { controlOf, valueOf, type Control } from '../kinetics/controls';
import type { Motion } from '../kinetics/network';
import type { Cell, Position } from '../world/world';
import { h, icon, idText } from './dom';
import { readings } from './readings';
import { SpeedControl, type SpeedTexts } from './speed';

export interface InspectorActions {
  /** Another value was chosen for one property. */
  state(p: Position, name: string, value: string): void;
  /** Another speed or signal was set. `done` is false while a slider is being dragged. */
  value(p: Position, control: Control, value: number, done: boolean): void;
  close(): void;
}

const round = (n: number): string => String(Math.round(n * 100) / 100);

function textsFor({ block }: Cell, { role, needs }: Control): SpeedTexts {
  if (role === 'signal') {
    return /transmission/.test(block.path)
      ? { title: 'Redstone signal', effect: (v) => (v === 15 ? 'The cogwheel is disconnected from the shaft.' : v ? `The cogwheel turns ${round(1 - (v + 1) / 16)} times as fast as the shaft.` : 'The cogwheel turns as fast as the shaft.') }
      : { title: 'Redstone signal', effect: (v) => (v ? `The next chain drive turns ${round(1 + (v + 1) / 16)} times as fast.` : 'The next chain drive turns at the same speed.') };
  }
  const way = (v: number): string => `Turns to the ${v > 0 ? 'left' : 'right'}, seen from the front.`;
  if (role === 'controller') return { title: 'Speed for the cogwheel on top', effect: (v) => way(v).replace('Turns', 'The cogwheel turns') };
  return { title: 'Speed', effect: (v) => (v ? way(v) : `Standing still. In the game it needs: ${needs?.toLowerCase() ?? 'power'}.`) };
}

/** Shows the block last used with the wrench, or the one whose speed is being set. */
export class Inspector {
  readonly element = h('div', { class: 'inspector', hidden: true });
  private speed: SpeedControl | null = null;
  private readonly status = h('div', { class: 'readings' });
  private shown = '';

  constructor(private readonly actions: InspectorActions) {}

  /** `states` adds the properties of the block, as changed with the wrench. */
  show(p: Position, cell: Cell, motion: Motion | undefined, states: boolean): void {
    const { block, state } = cell;
    const control = controlOf(block);
    const rows = states ? this.rows(p, cell) : [];
    // While a slider is being dragged, it has to stay the same element.
    const key = JSON.stringify([p, block.id, states, states && Object.entries(state).filter(([name]) => !name.startsWith('_'))]);
    if (key !== this.shown || this.element.hidden) {
      this.shown = key;
      this.speed = control && new SpeedControl(control, textsFor(cell, control), (value, done) => this.actions.value(p, control, value, done));
      this.element.replaceChildren(
        h('div', { class: 'inspector-title' },
          h('div', {}, h('strong', {}, block.name), idText(block.id)),
          h('button', { type: 'button', class: 'icon-button', aria: { label: 'Close' }, on: { click: () => this.actions.close() } }, icon('close')),
        ),
        ...(this.speed ? [this.speed.element] : []),
        this.status,
        ...rows,
        ...(states && !rows.length && !control ? [h('p', {}, 'This block looks the same in every state.')] : []),
      );
      this.element.hidden = false;
    }
    if (control) this.speed?.set(valueOf(control, state));
    this.status.replaceChildren(...readings(cell, motion));
  }

  private rows(p: Position, { block, state }: Cell): HTMLElement[] {
    return block.properties
      .filter((property) => property.values.length > 1 && state[property.name] !== undefined)
      .map(({ name, values }) => {
        const label = name.replaceAll('_', ' ');
        const set = (value: string): void => this.actions.state(p, name, value);
        const isSwitch = values.length === 2 && values.includes('true');
        const control = isSwitch
          ? h('input', { type: 'checkbox', checked: state[name] === 'true', on: { change: (e) => set(String((e.target as HTMLInputElement).checked)) } })
          : h('select', { on: { change: (e) => set((e.target as HTMLSelectElement).value) } }, ...values.map((v) => h('option', { value: v, selected: v === state[name] }, v.replaceAll('_', ' '))));
        return h('label', { class: 'property' }, h('span', {}, label), control);
      });
  }

  hide(): void {
    this.element.hidden = true;
    this.shown = '';
  }
}
