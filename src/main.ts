// SPDX-License-Identifier: GPL-3.0-or-later
import '@fontsource/jersey-10/latin-400.css';
import './ui/styles.css';
import { App } from './app/app';

const root = document.querySelector<HTMLElement>('#app')!;

try {
  const app = new App(root);
  // Handy in the browser's console, and used by the tests.
  Object.assign(window, { contraptions: app });
  void app.start();
} catch (error) {
  console.error(error);
  const message = document.createElement('p');
  message.className = 'fatal';
  message.textContent = 'This browser cannot show 3D graphics (WebGL 2). Try a current version of Chrome, Edge, Firefox or Safari, and check that hardware acceleration is switched on.';
  root.replaceChildren(message);
}
