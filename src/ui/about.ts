// SPDX-License-Identifier: GPL-3.0-or-later
import { h } from './dom';

const SOURCE_CODE = 'https://github.com/Gy-mods/Create-web-contraptions';

/** The small print: who made this, and who did not. */
export function about(): HTMLElement {
  return h('p', { class: 'about' },
    'Not an official Minecraft product. Not approved by or associated with Mojang, Microsoft or the Create team. ',
    h('a', { href: SOURCE_CODE, target: '_blank', rel: 'noreferrer' }, 'Source code'),
    ' under the GPL 3.0 license.',
  );
}
