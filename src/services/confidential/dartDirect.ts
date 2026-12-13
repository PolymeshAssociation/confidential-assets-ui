/**
 * A DartApi that runs the worker's handler in process, on the calling thread.
 *
 * For Node: the chain tests, and integrators without a Web Worker. Requests and responses
 * are passed through `structuredClone`, so that they cross exactly as they would to a worker.
 * In a browser use `dartWorker` (`dartWorkerClient.ts`): here the keys and every proof are on
 * the calling thread.
 */

import { createDartHandler } from '@/workers/dartHandler';
import type { AccountKeys } from '@polymesh/dart-wasm';
import * as lib from '@polymesh/dart-wasm';
import type { DartApi, DartCall } from './dartApi';
import { createDartApi, fromWireError } from './dartApi';

/**
 * A DartApi over `keys`. The caller still owns `keys` and clears them when done; the API must
 * not be used after that.
 */
export function createDirectDart(keys: AccountKeys): DartApi {
  const handler = createDartHandler(lib);
  const session = handler.adoptKeys(keys);
  let nextId = 1;
  const call: DartCall = async (op, args) => {
    const request = structuredClone({ id: nextId++, op, args });
    const response = structuredClone(handler.handle(request));
    if (!response.ok) throw fromWireError(response.error);
    return response.result as never;
  };
  return createDartApi(call, () => session);
}
