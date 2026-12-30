// SPDX-License-Identifier: GPL-3.0-or-later

type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'dataset'>> & {
  class?: string;
  data?: Record<string, string>;
  aria?: Record<string, string>;
  on?: { [E in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[E]) => void };
};

/** Creates an element with properties, listeners and children in one go. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: (Node | string | null | false)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  const { class: className, data, aria, on, ...rest } = props;
  if (className) element.className = className;
  Object.assign(element, rest);
  for (const [name, value] of Object.entries(data ?? {})) element.dataset[name] = value;
  for (const [name, value] of Object.entries(aria ?? {})) element.setAttribute(`aria-${name}`, value);
  for (const [name, listener] of Object.entries(on ?? {})) element.addEventListener(name, listener as EventListener);
  element.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return element;
}

const ICONS = {
  place: '<path d="M10 2.5 16.5 6v7.2L10 16.8 3.5 13.2V6z"/><path d="M3.8 6.2 10 9.6l6.2-3.4M10 9.6v7"/>',
  break: '<path d="M4.2 6.2C7.6 2.8 12.4 2.8 15.8 6.2"/><path d="M4.2 6.2 5.6 7.6C8.2 5.4 11.8 5.4 14.4 7.6l1.4-1.4"/><path d="M10 6.1v11.4"/>',
  wrench: '<path d="M12.2 8.3 6 16.2a1.6 1.6 0 0 1-2.4-2.1l7-7.4a3.9 3.9 0 0 1 4.9-4.3l-2.2 2.4.5 1.9 2 .4 2-2.3a3.9 3.9 0 0 1-5.6 3.5z"/>',
  undo: '<path d="M7 4 3.5 7.5 7 11"/><path d="M4 7.5h7.5a4.5 4.5 0 0 1 0 9H8"/>',
  redo: '<path d="m13 4 3.5 3.5L13 11"/><path d="M16 7.5H8.500a4.500 4.500 0 0 0 0 9H12"/>',
  platform: '<path d="M10 4.500 17.500 9 10 13.500 2.500 9z"/><path d="M6.250 6.750 13.750 11.250M13.750 6.750 6.250 11.250"/><path d="M2.500 12 10 16.500 17.500 12"/>',
  clear: '<path d="M4 5.500h12M8 5.500V3.500h4v2M5.500 5.500l.8 11h7.400l.8-11M8.500 8.500v5M11.500 8.500v5"/>',
  frame: '<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/><circle cx="10" cy="10" r="2.250"/>',
  flat: '<path d="M10 3 16 6.500v7L10 17l-6-3.500v-7z"/><path d="M4 6.500 10 10l6-3.500M10 10v7"/><path d="M1.500 5 4 6.500M18.500 5 16 6.500"/>',
  help: '<path d="M7.200 7.400a2.850 2.850 0 1 1 4 2.600c-.8.400-1.200 1-1.200 2"/><path d="M10 15.200v.1"/><circle cx="10" cy="10" r="8"/>',
  search: '<circle cx="8.500" cy="8.500" r="5"/><path d="m12.300 12.300 4.200 4.200"/>',
  add: '<path d="M10 4v12M4 10h12"/>',
  close: '<path d="m5 5 10 10M15 5 5 15"/>',
  jar: '<path d="M6 2.500h8M5.500 5h9v10.500a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2z"/><path d="M10 8v5.500M7.500 11 10 13.500 12.500 11"/>',
  left: '<path d="M4.6 8.200a6 6 0 1 1-.2 3.200"/><path d="M4.300 4.200v4.300h4.300"/>',
  right: '<path d="M15.400 8.200a6 6 0 1 0 .2 3.200"/><path d="M15.700 4.200v4.300h-4.300"/>',
  reverse: '<path d="M3.500 7h12M12.500 4l3 3-3 3"/><path d="M16.500 13h-12M7.500 10l-3 3 3 3"/>',
  goggles: '<circle cx="6" cy="11" r="3.250"/><circle cx="14" cy="11" r="3.250"/><path d="M9.250 10.500c.4-.6 1.100-.6 1.500 0M2.750 10 2 7.500M17.250 10 18 7.500"/>',
  warning: '<path d="M10 3 18 16.500H2z"/><path d="M10 8v4M10 14.200v.1"/>',
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

/** An id such as `create:mechanical_press`, that breaks between words when space is short. */
export function idText(id: string): HTMLElement {
  return h('code', {}, ...id.split(/(?<=[:_/])/).flatMap((part, i) => (i ? [document.createElement('wbr'), part] : [part])));
}

export const formatNumber = (n: number): string => n.toLocaleString('en-US');

export const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;

export function plural(n: number, word: string): string {
  return `${formatNumber(n)} ${word}${n === 1 ? '' : 's'}`;
}
