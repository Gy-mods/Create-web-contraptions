// SPDX-License-Identifier: GPL-3.0-or-later
import type { Cell } from '../world/world';
import { controlOf, generatedCapacity } from '../kinetics/controls';
import { kineticOf } from '../kinetics/kinds';
import type { Jam, Motion } from '../kinetics/network';
import { impactOf } from '../kinetics/stress';
import { formatNumber, h } from './dom';

/*
 * What the engineer's goggles show about a block: speed, stress, and what is wrong with it.
 */

const JAMS: Record<Jam, string> = {
  direction: 'Jammed: the blocks around it turn in opposite directions. In the game it would break.',
  ratio: 'Jammed: the blocks around it turn at speeds that do not go together. In the game it would break.',
  speed: 'Jammed: it would turn faster than 256 RPM. In the game something would break here.',
};

/** These do nothing below a certain speed. */
const NEEDS_SPEED = /(^|_)(mixer|display_board)$/;
const MEDIUM = 30;
const FAST = 100;

export const rpm = (speed: number): string => `${formatNumber(Math.round(Math.abs(speed) * 100) / 100)} RPM`;
const units = (stress: number): string => `${formatNumber(Math.round(stress))} SU`;

/** The game's colours for slow, medium and fast. */
const levelOf = (speed: number): string => (speed >= FAST ? 'is-fast' : speed >= MEDIUM ? 'is-medium' : 'is-slow');

/** The rows that describe how a block turns. Empty for blocks that never do. */
export function readings({ block, state }: Cell, motion: Motion | undefined): HTMLElement[] {
  const kinetic = kineticOf(block, state);
  const control = controlOf(block);
  if (!kinetic && !control) return [];
  const row = (label: string, value: string, name = ''): HTMLElement => h('div', { class: 'reading' }, h('span', {}, label), h('strong', { class: name }, value));
  const note = (text: string, bad = false): HTMLElement => h('p', { class: bad ? 'reading-note is-bad' : 'reading-note' }, text);
  const out: HTMLElement[] = [];

  if (motion?.jam) return [note(JAMS[motion.jam], true)];
  const network = motion?.network ?? null;
  const wanted = Math.abs(motion?.wanted || motion?.second || 0);
  if (kinetic) out.push(network ? row('Speed', network.overstressed ? '0 RPM' : rpm(wanted), network.overstressed ? 'is-bad' : levelOf(wanted)) : row('Speed', 'not turning'));

  const impact = impactOf(block.id);
  if (impact) out.push(wanted ? row('Needs', units(impact * wanted)) : row('Needs', `${formatNumber(impact)} SU per RPM`));
  const capacity = generatedCapacity(block, state);
  if (capacity) out.push(row('Provides', units(capacity)));

  if (network) {
    const share = network.capacity ? network.stress / network.capacity : 1;
    out.push(
      row('Network', `${formatNumber(Math.round(network.stress))} of ${units(network.capacity)}`, network.overstressed ? 'is-bad' : ''),
      meter(share),
    );
    if (network.overstressed) out.push(note('Overstressed: the machines need more than the generators can bear, so everything stands still.', true));
    else if (NEEDS_SPEED.test(block.path) && wanted < MEDIUM) out.push(note(`Too slow to work: needs at least ${MEDIUM} RPM.`, true));
  }
  return out;
}

/** A bar that fills up with stress and turns from green to red. */
function meter(share: number): HTMLElement {
  const fill = h('div', { class: share > 1 ? 'is-over' : share > 0.75 ? 'is-high' : share > 0.5 ? 'is-half' : '' });
  fill.style.width = `${Math.min(1, share) * 100}%`;
  return h('div', { class: 'meter', role: 'img', aria: { label: `${Math.round(share * 100)} % of the capacity used` } }, fill);
}
