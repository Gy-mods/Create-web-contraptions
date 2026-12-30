// SPDX-License-Identifier: GPL-3.0-or-later
import type { IconRenderer } from '../render/icons';

export type EntryKind = 'block' | 'item';

/** Milliseconds per frame that may go into drawing icons, so that scrolling stays smooth. */
const BUDGET = 7;
const KEEP = 1200;

/** Draws inventory icons into small canvases when they are needed, and remembers recent ones. */
export class IconCache {
  private readonly images = new Map<string, ImageData>();
  private readonly queue = new Map<HTMLCanvasElement, { kind: EntryKind; id: string; size: number }>();
  private running = false;

  constructor(private renderer: IconRenderer | null = null) {}

  /** Forgets everything, because the loaded addons changed. */
  reset(renderer: IconRenderer): void {
    this.renderer = renderer;
    this.images.clear();
    this.queue.clear();
  }

  /** Fills a canvas with an icon: within the next frames, or `now` for the few that should never be late. */
  draw(canvas: HTMLCanvasElement, kind: EntryKind, id: string, cssSize: number, now = false): void {
    const size = Math.min(128, Math.round(cssSize * (window.devicePixelRatio || 1)));
    if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
    const known = now ? this.render(kind, id, size) : this.images.get(keyOf(kind, id, size));
    if (known) {
      this.queue.delete(canvas);
      canvas.getContext('2d')!.putImageData(known, 0, 0);
      return;
    }
    canvas.getContext('2d')!.clearRect(0, 0, size, size);
    this.queue.set(canvas, { kind, id, size });
    if (!this.running) {
      this.running = true;
      requestAnimationFrame(() => this.work());
    }
  }

  cancel(canvas: HTMLCanvasElement): void {
    this.queue.delete(canvas);
  }

  private work(): void {
    const end = performance.now() + BUDGET;
    for (const [canvas, { kind, id, size }] of this.queue) {
      this.queue.delete(canvas);
      const image = this.render(kind, id, size);
      if (image) canvas.getContext('2d')!.putImageData(image, 0, 0);
      if (performance.now() > end) break;
    }
    this.running = this.queue.size > 0;
    if (this.running) requestAnimationFrame(() => this.work());
  }

  private render(kind: EntryKind, id: string, size: number): ImageData | null {
    const key = keyOf(kind, id, size);
    const known = this.images.get(key);
    if (known || !this.renderer) return known ?? null;
    let image: ImageData;
    try {
      image = new ImageData(kind === 'item' ? this.renderer.item(id, size) : this.renderer.blockById(id, size), size, size);
    } catch (error) {
      console.warn(`Could not draw ${id}`, error);
      image = new ImageData(size, size);
    }
    this.images.set(key, image);
    // Maps remember insertion order, so the first entry is the oldest.
    if (this.images.size > KEEP) this.images.delete(this.images.keys().next().value!);
    return image;
  }
}

function keyOf(kind: EntryKind, id: string, size: number): string {
  return `${kind} ${id} ${size}`;
}
