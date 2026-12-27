// SPDX-License-Identifier: GPL-3.0-or-later
import type { Source } from './sources';

/** Downloads a file, reports progress in bytes, and checks that it arrived in one piece. */
export async function download(source: Source, onProgress: (bytes: number) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  let response: Response;
  try {
    response = await fetch(source.url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(`Could not reach ${source.from}. Check your internet connection.`);
  }
  if (!response.ok || !response.body) throw new Error(`${source.from} answered with an error (${response.status}).`);

  const out = new Uint8Array(source.size);
  const reader = response.body.getReader();
  let at = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(`The download of ${source.name} was interrupted.`);
    }
    if (chunk.done) break;
    if (at + chunk.value.length > out.length) throw new Error(`The download of ${source.name} is not the expected file.`);
    out.set(chunk.value, at);
    at += chunk.value.length;
    onProgress(at);
  }
  if (at !== source.size) throw new Error(`The download of ${source.name} was interrupted.`);
  // Hashing is only available on https pages and on localhost.
  if (globalThis.crypto?.subtle && (await sha1(out)) !== source.sha1) {
    throw new Error(`The download of ${source.name} is not the expected file.`);
  }
  return out;
}

async function sha1(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}
