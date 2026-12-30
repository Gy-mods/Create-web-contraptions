// SPDX-License-Identifier: GPL-3.0-or-later
import { allowed, type Control } from '../kinetics/controls';
import { h, icon } from './dom';

/** What the values of a control mean, for the line below it. */
export interface SpeedTexts {
  title: string;
  /** Describes the effect of a value. */
  effect(value: number): string;
}

/**
 * Sets the RPM of a motor, or the signal of a gearshift. To the right on the slider is to the right
 * for the block: clockwise, seen from its front.
 */
export class SpeedControl {
  readonly element: HTMLElement;
  private value = 0;
  private readonly number: HTMLInputElement;
  private readonly slider: HTMLInputElement;
  private readonly arrow = h('span', { class: 'speed-arrow' });
  private readonly effect = h('p', { class: 'speed-effect' });
  private readonly presets: { button: HTMLButtonElement; size: number }[] = [];

  /** `onChange` gets `done` once the user lets go of the slider, so that a whole drag can be undone at once. */
  constructor(private readonly control: Control, private readonly texts: SpeedTexts, private readonly onChange: (value: number, done: boolean) => void) {
    const { speeds, role, needs } = control;
    const signal = role === 'signal';
    const list = typeof speeds === 'number' ? null : speeds;
    const max = list ? Math.max(...list) : (speeds as number);

    this.number = h('input', {
      type: 'text', inputMode: 'numeric', class: 'speed-number', autocomplete: 'off', aria: { label: texts.title },
      on: {
        change: () => {
          const typed = Number(this.number.value.replace(/[^\d.-]/g, ''));
          if (Number.isFinite(typed) && this.number.value.trim()) this.pick(typed < 0 || signal ? typed : typed * this.side, true);
          this.set(this.value);
        },
        keydown: (e) => {
          if (e.key === 'Enter') this.number.blur();
        },
        focus: () => this.number.select(),
      },
    });
    // The slider counts to the right, the game counts turns to the left.
    this.slider = h('input', {
      type: 'range', class: 'speed-slider', step: '1', min: String(signal ? 0 : -max), max: String(max), aria: { label: texts.title },
      on: {
        input: () => this.pick(signal ? this.slider.valueAsNumber : -this.slider.valueAsNumber, false),
        change: () => this.pick(signal ? this.slider.valueAsNumber : -this.slider.valueAsNumber, true),
      },
    });
    const sizes = signal ? [0, 3, 7, 11, 15] : list ?? [16, 32, 64, 128, 256].filter((n) => n <= max);
    const all = [...(needs && !signal ? [0] : []), ...(max < 32 && !list && !signal ? [4, 8, 16] : sizes)];
    for (const size of all) {
      const button = h('button', { type: 'button', class: 'button', on: { click: () => this.pick(signal ? size : size * this.side, true) } }, size || signal ? String(size) : 'Off');
      this.presets.push({ button, size });
    }
    const reverse = h('button', {
      type: 'button', class: 'button speed-reverse', title: 'Turn the other way', aria: { label: 'Turn the other way' },
      on: { click: () => this.pick(-this.value, true) },
    }, icon('reverse'));

    this.element = h('div', { class: 'speed' },
      h('div', { class: 'speed-title' }, texts.title),
      h('div', { class: 'speed-value' }, this.number, !signal && h('span', { class: 'speed-unit' }, 'RPM'), !signal && this.arrow),
      (!list || signal) && h('div', { class: 'speed-track' }, this.slider),
      h('div', { class: 'presets' }, ...this.presets.map((p) => p.button), !signal && reverse),
      this.effect,
    );
  }

  /** The direction to keep when only the speed changes. */
  private side = 1;

  private pick(value: number, done: boolean): void {
    const next = allowed(this.control, value);
    const changed = next !== this.value;
    this.set(next);
    if (changed || done) this.onChange(next, done);
  }

  set(value: number): void {
    this.value = value;
    if (value) this.side = Math.sign(value);
    const signal = this.control.role === 'signal';
    const size = Math.abs(value);
    if (document.activeElement !== this.number) this.number.value = String(size);
    this.slider.value = String(signal ? value : -value);
    // The bar grows from the middle, or from the left for signals.
    const share = (n: number): number => ((n - Number(this.slider.min)) / (Number(this.slider.max) - Number(this.slider.min))) * 100;
    const [from, to] = [share(0), share(signal ? value : -value)];
    this.slider.style.setProperty('--from', `${Math.min(from, to)}%`);
    this.slider.style.setProperty('--to', `${Math.max(from, to)}%`);
    this.arrow.replaceChildren(...(value ? [icon(value > 0 ? 'left' : 'right')] : []));
    this.arrow.title = value > 0 ? 'to the left, seen from the front' : 'to the right, seen from the front';
    for (const p of this.presets) p.button.setAttribute('aria-pressed', String(p.size === size));
    this.effect.textContent = this.texts.effect(value);
  }
}
