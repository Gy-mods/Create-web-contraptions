// SPDX-License-Identifier: GPL-3.0-or-later
import type { JarRequest, JarResponse } from './jar.worker';
import type { PackData } from './pack';

/** Reads jars in a background thread, so that the page keeps responding. */
export class JarReader {
  private worker: Worker | null = null;
  private readonly waiting = new Map<number, { resolve(pack: PackData): void; reject(error: Error): void }>();
  private nextId = 0;

  /** The buffer of `bytes` moves to the background thread and cannot be used afterwards. */
  read(bytes: Uint8Array<ArrayBuffer>, fileName: string): Promise<PackData> {
    const worker = (this.worker ??= this.start());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      worker.postMessage({ id, bytes, fileName } satisfies JarRequest, [bytes.buffer]);
    });
  }

  private start(): Worker {
    const worker = new Worker(new URL('./jar.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<JarResponse>) => {
      const entry = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if ('error' in data) entry?.reject(new Error(data.error));
      else entry?.resolve(data.pack);
    };
    worker.onerror = () => {
      // A crashed worker, for example because it ran out of memory, never answers.
      for (const { reject } of this.waiting.values()) reject(new Error('Reading the jar failed. It may be too large for this device.'));
      this.waiting.clear();
      worker.terminate();
      this.worker = null;
    };
    return worker;
  }
}
