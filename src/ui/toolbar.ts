// SPDX-License-Identifier: GPL-3.0-or-later
import { MAX_SIZE, MIN_SIZE } from '../world/world';
import { about } from './about';
import { h, icon, type IconName } from './dom';

export type Tool = 'place' | 'break' | 'wrench';

export interface ToolbarActions {
  tool(tool: Tool): void;
  undo(): void;
  redo(): void;
  clear(): void;
  resize(size: number): void;
  frame(): void;
  flat(on: boolean): void;
  goggles(on: boolean): void;
}

const CONTROLS: [string, string][] = [
  ['Right click', 'Place a block, or use the chosen tool'],
  ['Left click', 'Break a block'],
  ['Right click on a number', 'Set the speed of a motor'],
  ['Middle click', 'Pick the block under the pointer'],
  ['Left drag', 'Look around'],
  ['Right drag', 'Move the view'],
  ['Wheel', 'Zoom'],
  ['R', 'Turn the block before placing it'],
  ['1 – 9', 'Quick slots'],
  ['E', 'Menu of the block under the pointer'],
  ['G', 'Goggles: speed and stress on or off'],
  ['B / X / T', 'Build, break, wrench'],
  ['Ctrl Z / Y', 'Undo, redo'],
  ['F', 'Show the whole platform'],
];
const TOUCH_CONTROLS: [string, string][] = [
  ['Tap', 'Place a block, or use the chosen tool'],
  ['Tap the middle of a motor', 'Set its speed'],
  ['One finger', 'Look around'],
  ['Two fingers', 'Move and zoom'],
  ['Wrench', 'Tap a block to turn it'],
];

/** The buttons on the left of the 3D view. */
export class Toolbar {
  readonly element: HTMLElement;
  private readonly tools: Record<Tool, HTMLButtonElement>;
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly flatButton: HTMLButtonElement;
  private readonly gogglesButton: HTMLButtonElement;
  private readonly sizeInput: HTMLInputElement;
  private readonly sizeText = h('output');
  private readonly popovers: { button: HTMLButtonElement; panel: HTMLElement }[] = [];

  constructor(actions: ToolbarActions) {
    const button = (name: IconName, label: string, key: string, onClick: () => void): HTMLButtonElement =>
      h('button', { type: 'button', class: 'tool', title: key ? `${label} (${key})` : label, aria: { label }, on: { click: onClick } }, icon(name));
    const tool = (id: Tool, name: IconName, label: string, key: string): HTMLButtonElement => button(name, label, key, () => actions.tool(id));

    this.tools = {
      place: tool('place', 'place', 'Build', 'B'),
      break: tool('break', 'break', 'Break', 'X'),
      wrench: tool('wrench', 'wrench', 'Wrench: turn and change blocks', 'T'),
    };
    this.undoButton = button('undo', 'Undo', 'Ctrl Z', () => actions.undo());
    this.redoButton = button('redo', 'Redo', 'Ctrl Y', () => actions.redo());
    this.flatButton = button('flat', 'Flat view, like in ponder scenes', '', () => actions.flat(this.flatButton.getAttribute('aria-pressed') !== 'true'));

    this.gogglesButton = button('goggles', 'Goggles: show speed and stress', 'G', () => actions.goggles(this.gogglesButton.getAttribute('aria-pressed') !== 'true'));
    // They show what the pointer rests on, and a finger never rests on anything.
    this.gogglesButton.classList.add('for-mouse');

    this.sizeInput = h('input', {
      type: 'range', min: String(MIN_SIZE), max: String(MAX_SIZE), step: '1', aria: { label: 'Platform size' },
      on: { input: () => actions.resize(Number(this.sizeInput.value)) },
    });
    const sizes = h('div', { class: 'popover', hidden: true },
      h('div', { class: 'popover-title' }, 'Platform', this.sizeText),
      this.sizeInput,
      h('div', { class: 'presets' }, ...[5, 9, 16, 32].map((n) => h('button', { type: 'button', class: 'button', on: { click: () => actions.resize(n) } }, String(n)))),
    );
    const touch = matchMedia('(pointer: coarse)').matches;
    const help = h('div', { class: 'popover is-help', hidden: true },
      h('div', { class: 'popover-title' }, 'Controls'),
      h('dl', {}, ...(touch ? TOUCH_CONTROLS : CONTROLS).flatMap(([key, text]) => [h('dt', {}, key), h('dd', {}, text)])),
      about(),
    );

    this.element = h('div', { class: 'toolbar', role: 'toolbar', aria: { label: 'Tools', orientation: 'vertical' } },
      h('div', { class: 'tool-group' }, this.tools.place, this.tools.break, this.tools.wrench),
      h('div', { class: 'tool-group' }, this.undoButton, this.redoButton),
      h('div', { class: 'tool-group' },
        this.popover(button('platform', 'Platform size', '', () => this.toggle(0)), sizes),
        button('clear', 'Clear the platform', '', () => actions.clear()),
      ),
      h('div', { class: 'tool-group' },
        button('frame', 'Show the whole platform', 'F', () => actions.frame()),
        this.flatButton,
        this.gogglesButton,
        this.popover(button('help', 'Controls', '', () => this.toggle(1)), help),
      ),
    );
    document.addEventListener('pointerdown', (e) => {
      if (!this.popovers.some((p) => p.panel.contains(e.target as Node) || p.button.contains(e.target as Node))) this.closePopovers();
    });
  }

  private popover(button: HTMLButtonElement, panel: HTMLElement): HTMLElement {
    button.setAttribute('aria-expanded', 'false');
    this.popovers.push({ button, panel });
    return h('div', { class: 'popover-anchor' }, button, panel);
  }

  private toggle(i: number): void {
    const open = this.popovers[i].panel.hidden;
    this.closePopovers();
    this.popovers[i].panel.hidden = !open;
    this.popovers[i].button.setAttribute('aria-expanded', String(open));
  }

  closePopovers(): void {
    for (const { button, panel } of this.popovers) {
      panel.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
  }

  setTool(tool: Tool): void {
    for (const [name, button] of Object.entries(this.tools)) button.setAttribute('aria-pressed', String(name === tool));
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoButton.disabled = !canUndo;
    this.redoButton.disabled = !canRedo;
  }

  setSize(size: number): void {
    this.sizeInput.value = String(size);
    this.sizeText.textContent = `${size} × ${size}`;
  }

  setGoggles(on: boolean): void {
    this.gogglesButton.setAttribute('aria-pressed', String(on));
  }

  setFlat(on: boolean): void {
    this.flatButton.setAttribute('aria-pressed', String(on));
  }
}
