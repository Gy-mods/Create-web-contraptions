// SPDX-License-Identifier: GPL-3.0-or-later
import type { Source } from '../assets/sources';
import { about } from './about';
import { h, megabytes } from './dom';

interface Row {
  element: HTMLElement;
  bar: HTMLProgressElement;
  text: HTMLElement;
}

/** The first screen: explains and shows the download of the game files. */
export class LoadingScreen {
  readonly element: HTMLElement;
  private readonly rows = new Map<string, Row>();
  private readonly list = h('div', { class: 'downloads' });
  private readonly note = h('p', { class: 'loading-note' });
  private readonly problem = h('div', { class: 'loading-problem', role: 'alert', hidden: true });

  constructor(private readonly onRetry: () => void, private readonly onChoose: () => void) {
    this.element = h('div', { class: 'loading' },
      h('div', { class: 'loading-card' },
        h('h1', { class: 'wordmark' }, 'Create Web Contraptions'),
        this.list,
        this.problem,
        this.note,
        about(),
      ),
    );
  }

  /** Shows a bar for each file that is not stored on this device yet. */
  expect(sources: readonly Source[]): void {
    this.rows.clear();
    this.list.replaceChildren();
    for (const source of sources) {
      const bar = h('progress', { max: source.size, value: 0, aria: { label: `${source.name} download` } });
      const text = h('span', { class: 'download-size' }, megabytes(source.size));
      const element = h('div', { class: 'download' },
        h('div', { class: 'download-title' }, h('strong', {}, `${source.name} ${source.version}`), h('span', {}, `from ${source.from}`), text),
        bar,
      );
      this.rows.set(source.key, { element, bar, text });
      this.list.append(element);
    }
    this.note.textContent = sources.length
      ? 'These files belong to Mojang and the Create team, so this site does not include them. Your browser gets them from the official source once and keeps them for next time.'
      : 'Loading blocks…';
  }

  progress(source: Source, bytes: number): void {
    const row = this.rows.get(source.key);
    if (!row) return;
    row.bar.value = bytes;
    row.text.textContent = `${megabytes(bytes)} of ${megabytes(source.size)}`;
  }

  done(source: Source): void {
    const row = this.rows.get(source.key);
    if (!row) return;
    row.bar.value = source.size;
    row.text.textContent = 'Done';
    row.element.classList.add('is-done');
  }

  fail(messages: readonly string[], missing: readonly Source[]): void {
    this.problem.hidden = false;
    this.problem.replaceChildren(
      ...[...new Set(messages)].map((m) => h('p', {}, m)),
      h('div', { class: 'loading-actions' },
        h('button', { type: 'button', class: 'button is-primary', on: { click: () => this.onRetry() } }, 'Try again'),
        h('button', { type: 'button', class: 'button', on: { click: () => this.onChoose() } }, 'Use my own files'),
      ),
      h('p', { class: 'loading-hint', hidden: missing.length === 0 }, 'Your own files are: ', ...missing.flatMap((s, i) => [i ? ' and ' : '', h('code', {}, s.manual)])),
    );
  }

  clearProblem(): void {
    this.problem.hidden = true;
  }

  /** For errors that trying again cannot fix. */
  stop(message: string): void {
    this.list.replaceChildren();
    this.note.textContent = '';
    this.problem.hidden = false;
    this.problem.replaceChildren(h('p', {}, message));
  }

  hide(): void {
    this.element.classList.add('is-leaving');
    setTimeout(() => this.element.remove(), 350);
  }
}
