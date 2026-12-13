/**
 * The DART worker: holds the unlocked confidential keys and builds every proof.
 *
 * What it holds: the unlocked `AccountKeys` of one account and a session number
 * (`dartHandler.ts`). No account state is kept here; each proof call takes a state's bytes
 * and returns the bytes of the state after the proof.
 *
 * What crosses (`dartProtocol.ts`): to the worker, an encrypted key file and its password at
 * unlock and in the other key-file ops, then only public inputs (state bytes, paths,
 * encrypted legs). From the worker: proofs, public keys, key files, state bytes and decrypted
 * leg values. No op returns a secret key; the only secret that comes back is the mnemonic of
 * `generateMnemonic`, which the user must see to write down.
 *
 * It loads the library's web build with `init()`. See the library's `docs/BROWSER.md`.
 */

import init, * as web from '@polymesh/dart-wasm/web';
import {
  createDartHandler,
  type DartHandler,
  type DartLib,
} from './dartHandler';
import {
  collectTransferables,
  type DartRequest,
  type DartSignal,
} from './dartProtocol';

/** The members of the worker scope used here (`tsconfig.app.json` has `DOM`, not `WebWorker`). */
interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<DartRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;

/** Requests that arrived before the library finished loading, in arrival order. */
const queue: DartRequest[] = [];
let handler: DartHandler | null = null;

function run(active: DartHandler, request: DartRequest): void {
  const response = active.handle(request);
  // Responses transfer their byte buffers; neither side logs a message's contents.
  scope.postMessage(
    response,
    collectTransferables(response.ok ? response.result : undefined),
  );
}

// Set synchronously, so that no message is lost while the library loads.
scope.onmessage = (event) => {
  if (handler) run(handler, event.data);
  else queue.push(event.data);
};

init().then(
  () => {
    // The web and bundler `.d.ts` files declare the same API, but each brands its key classes
    // with its own `keyClass` unique symbol, so they are not assignable to each other.
    const active = createDartHandler(web as unknown as DartLib);
    handler = active;
    const ready: DartSignal = { type: 'ready', version: web.version() };
    scope.postMessage(ready);
    for (const request of queue.splice(0)) run(active, request);
  },
  (error: unknown) => {
    const failed: DartSignal = {
      type: 'init-error',
      message: error instanceof Error ? error.message : String(error),
    };
    scope.postMessage(failed);
  },
);
