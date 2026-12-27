// SPDX-License-Identifier: GPL-3.0-or-later
import { JarError, readJar } from './jar';
import type { PackData } from './pack';

export interface JarRequest {
  id: number;
  bytes: Uint8Array;
  fileName: string;
}

export type JarResponse = { id: number; pack: PackData } | { id: number; error: string };

const scope = self as unknown as {
  onmessage: (event: MessageEvent<JarRequest>) => void;
  postMessage(message: JarResponse, transfer?: Transferable[]): void;
};

scope.onmessage = ({ data: { id, bytes, fileName } }) => {
  try {
    const pack = readJar(bytes, fileName);
    scope.postMessage({ id, pack }, [pack.data.buffer as ArrayBuffer]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof JarError ? error.message : `Could not read ${fileName}.` });
  }
};
