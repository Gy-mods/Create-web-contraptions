// SPDX-License-Identifier: GPL-3.0-or-later
import type { PackData } from './pack';

/** Goes up when the jar reader starts to keep other files, so that stored packs are read again. */
const FORMAT = 1;
const DATABASE = 'create-web-contraptions';

export interface StoredPack {
  /** `minecraft`, `create`, or the addon's id. */
  slot: string;
  /** The source it came from, for the two base packs. */
  source: string;
  format: number;
  /** Keeps addons in the order they were added. */
  order: number;
  pack: PackData;
}

/** Remembers game files, addons and the build between visits, in the browser's own database. */
export class Store {
  private database: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('packs', { keyPath: 'slot' });
        request.result.createObjectStore('state');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Storage is not available'));
      request.onblocked = () => reject(new Error('Storage is blocked by another tab'));
    });
    return this.database;
  }

  private async run<T>(store: 'packs' | 'state', mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      const request = action(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error('Storage failed'));
    });
  }

  /** All stored packs that this version of the site can still use. */
  async packs(): Promise<StoredPack[]> {
    const all = await this.run<StoredPack[]>('packs', 'readonly', (s) => s.getAll());
    return all.filter((p) => p.format === FORMAT).sort((a, b) => a.order - b.order);
  }

  async savePack(slot: string, source: string, order: number, pack: PackData): Promise<void> {
    await this.run('packs', 'readwrite', (s) => s.put({ slot, source, format: FORMAT, order, pack } satisfies StoredPack));
  }

  async deletePack(slot: string): Promise<void> {
    await this.run('packs', 'readwrite', (s) => s.delete(slot));
  }

  async load<T>(key: string): Promise<T | undefined> {
    return this.run<T | undefined>('state', 'readonly', (s) => s.get(key));
  }

  async save(key: string, value: unknown): Promise<void> {
    await this.run('state', 'readwrite', (s) => s.put(value, key));
  }
}
