/**
 * The page's client of the DART worker (`src/workers/dart.worker.ts`).
 *
 * The worker holds the unlocked keys of one account; the page holds a session number and the
 * account's public key. Every keyed call carries the session, and the worker refuses a call
 * whose session is not the current one, so an action started for one account can't build a
 * proof with another account's keys after a switch. The client picks each unlock's session
 * from a counter that never repeats while the page lives: workers are ended on every lock, so
 * a counter in the worker would start again at 1.
 *
 * Lifecycle:
 * - No worker exists until the first call. Calls made before the worker is ready wait, then go
 *   out in call order. An `init-error`, or no `ready` within `initTimeoutMs`, rejects them with
 *   `WorkerInitFailed`; the next call spawns again.
 * - Lock zeroes the keys and ends the worker: wasm memory never shrinks, and scrypt grows the
 *   worker to about 130 MiB. A worker that ran scrypt with no keys held (verify password,
 *   change password, import), or made a mnemonic, is also ended once idle.
 * - A crash (`onerror`, `onmessageerror`, or a `fatal` error) ends the worker, rejects every
 *   call in flight with `WorkerCrashed` and forgets the session: the next action asks for the
 *   password again. No stored state is affected: a proof call comes before anything is
 *   persisted.
 *
 * What it guarantees, and what it doesn't: the derived secret keys never exist on the main
 * thread. The password and a mnemonic are typed into the page, so the page sees them at that
 * moment, and JavaScript strings cannot be zeroed. Nothing secret is stored or logged.
 */

import type {
  DartOp,
  DartOps,
  DartRequest,
  DartResponse,
  PublicKeysHex,
  WireError,
} from '@/workers/dartProtocol';
import {
  KEYED_OPS,
  MNEMONIC_OPS,
  SCRYPT_OPS,
  isSignal,
} from '@/workers/dartProtocol';
import type { DartApi } from './dartApi';
import {
  DartWorkerError,
  createDartApi,
  dartWorkerError,
  fromWireError,
} from './dartApi';

/** The part of `Worker` the client uses (a fake in tests). */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror: ((event: unknown) => void) | null;
}

export interface DartWorkerClient {
  /** A new random 24-word mnemonic. The only secret the worker returns: the user must see it. */
  generateMnemonic(): Promise<string>;
  /** Derives the keys of `account` from a mnemonic and returns their key file. */
  keyFileFromMnemonic(
    args: DartOps['keyFileFromMnemonic']['args'],
  ): Promise<{ keyFile: string; publicKeys: PublicKeysHex }>;
  /**
   * The public keys of `accounts` of a recovery phrase, in the order asked. Keyless, and runs
   * whether or not keys are unlocked. The worker is ended after it when no keys are held, to
   * drop its copy of the phrase.
   */
  publicKeysFromMnemonic(
    args: DartOps['publicKeysFromMnemonic']['args'],
  ): Promise<PublicKeysHex[]>;
  /** Restores keys from a secret key hex and returns their key file. */
  keyFileFromSecretKey(
    args: DartOps['keyFileFromSecretKey']['args'],
  ): Promise<{ keyFile: string; publicKeys: PublicKeysHex }>;
  /** Opens a key file to check its password; resolves with its public keys. */
  checkKeyFile(args: {
    keyFile: string;
    password: string;
  }): Promise<PublicKeysHex>;
  /** Re-encrypts a key file with a new password. */
  changeKeyFilePassword(
    args: DartOps['changeKeyFilePassword']['args'],
  ): Promise<string>;
  /** Opens the key file in the worker and holds its keys. Resolves with the public keys. */
  unlock(args: { keyFile: string; password: string }): Promise<PublicKeysHex>;
  /** Zeroes the keys and ends the worker. Safe to call when already locked. */
  lock(): Promise<void>;
  /** The account public key of the unlocked keys, or null. */
  unlockedAccount(): string | null;
  /**
   * The session of the unlocked keys, or null. Never reused while the page lives, so it
   * tells one unlock from the next even for the same account.
   */
  session(): number | null;
  /** True while a call that uses or replaces the keys is in flight (a lock then ends the worker). */
  keyedCallInFlight(): boolean;
  /** For `useSyncExternalStore`: called when `unlockedAccount()` changes (unlock, lock, crash). */
  subscribe(listener: () => void): () => void;
  /**
   * The library version the worker reported when it loaded (`version()` in its `ready`
   * signal), or undefined before the first worker is ready. Reading it starts no worker; it
   * stays known after the worker ends.
   */
  getLibraryVersion(): string | undefined;
  /** For `useSyncExternalStore`: called when `getLibraryVersion()` changes. */
  subscribeLibraryVersion(listener: () => void): () => void;
  /** The proof API bound to the session current now. After a lock or a new unlock its keyed calls reject with `Locked`. */
  api(): DartApi;
  /** Ends the worker at once (page unload, HMR). In-flight calls reject with `Locked`. */
  terminate(): void;
}

/** Ops that use or replace the worker's keys: a lock while one is in flight ends the worker. */
const KEY_OPS: ReadonlySet<DartOp> = new Set<DartOp>(['unlock', ...KEYED_OPS]);

/**
 * How long `lock()` waits for the worker's answer, once nothing else is in flight, before
 * ending it. The `lock` request queues behind calls already sent, so the wait starts only when
 * they are done: a long keyless call (a settlement proof) is not cut short.
 */
const LOCK_TIMEOUT_MS = 2_000;

interface Spawned {
  worker: WorkerLike;
  ready: boolean;
  /** Requests made before `ready`, in call order. */
  queue: DartRequest[];
  /**
   * True once the worker ran a scrypt op (its memory is then about 130 MiB) or made a
   * mnemonic (a secret in its heap): it is ended once idle with no keys held.
   */
  release: boolean;
  initTimer: ReturnType<typeof setTimeout> | undefined;
}

interface InFlight {
  op: DartOp;
  /** The session an `unlock` asked for. */
  session?: number;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

export function createDartWorkerClient(
  spawn: () => WorkerLike,
  options: { initTimeoutMs?: number } = {},
): DartWorkerClient {
  const initTimeoutMs = options.initTimeoutMs ?? 30_000;
  let current: Spawned | null = null;
  const inFlight = new Map<number, InFlight>();
  let unlocked: { session: number; account: string } | null = null;
  const listeners = new Set<() => void>();
  let nextId = 1;
  /** Called after calls settle (for `lock()`'s wait). */
  const settleListeners = new Set<() => void>();
  /** The next unlock's session. Never reused, so a stale `api()` can't match a later unlock. */
  let nextSession = 1;
  let libraryVersion: string | undefined;
  const versionListeners = new Set<() => void>();

  function notify(): void {
    for (const listener of [...listeners]) listener();
  }

  function forgetSession(): void {
    if (unlocked === null) return;
    unlocked = null;
    notify();
  }

  /** Ends `s` and detaches its handlers. Does not touch the calls in flight. */
  function endWorker(s: Spawned): void {
    clearTimeout(s.initTimer);
    s.worker.onmessage = null;
    s.worker.onerror = null;
    s.worker.onmessageerror = null;
    try {
      s.worker.terminate();
    } catch {
      // Already ended.
    }
    if (current === s) current = null;
  }

  function settled(): void {
    for (const listener of [...settleListeners]) listener();
  }

  function rejectAll(reason: (op: DartOp) => unknown): void {
    const entries = [...inFlight.values()];
    inFlight.clear();
    for (const entry of entries) entry.reject(reason(entry.op));
    settled();
  }

  /** Posts `request` to `s`. A request that can't be cloned rejects its own call only. */
  function post(s: Spawned, request: DartRequest): void {
    try {
      s.worker.postMessage(request);
    } catch {
      const entry = inFlight.get(request.id);
      inFlight.delete(request.id);
      entry?.reject(
        new DartWorkerError(
          'BadRequest',
          'The request could not be sent to the proof worker.',
        ),
      );
      settled();
    }
  }

  function initFailed(s: Spawned): void {
    if (current !== s) return;
    endWorker(s);
    rejectAll(() => dartWorkerError('WorkerInitFailed'));
  }

  function crash(s: Spawned, fatal?: { id: number; error: WireError }): void {
    if (current !== s) return;
    // An error before `ready` is a script that did not load (no module workers, a missing
    // chunk), not a crash.
    if (!s.ready && !fatal) {
      initFailed(s);
      return;
    }
    endWorker(s);
    const own = fatal ? inFlight.get(fatal.id) : undefined;
    if (fatal) inFlight.delete(fatal.id);
    rejectAll(() => dartWorkerError('WorkerCrashed'));
    // A trap (out of memory, say) reads as the crash it is; its raw text stays as the cause.
    if (own && fatal) {
      own.reject(
        Object.assign(dartWorkerError('WorkerCrashed'), {
          cause: fromWireError(fatal.error),
        }),
      );
    }
    forgetSession();
  }

  function onResponse(s: Spawned, response: DartResponse): void {
    const entry = inFlight.get(response.id);
    if (!entry) return;
    if (!response.ok && response.error.fatal) {
      crash(s, { id: response.id, error: response.error });
      return;
    }
    inFlight.delete(response.id);
    if (SCRYPT_OPS.has(entry.op) || MNEMONIC_OPS.has(entry.op)) {
      s.release = true;
    }
    if (response.ok) {
      if (entry.op === 'unlock') {
        const result = response.result as DartOps['unlock']['result'];
        unlocked = {
          session: entry.session ?? result.session,
          account: result.publicKeys.accountPublicKey,
        };
        notify();
      }
      entry.resolve(response.result);
    } else {
      entry.reject(fromWireError(response.error));
    }
    // Give back the memory of a scrypt run, or drop a mnemonic, when no keys are held and
    // nothing else runs.
    if (unlocked === null && inFlight.size === 0 && s.release) endWorker(s);
    settled();
  }

  function ensureWorker(): Spawned {
    if (current) return current;
    const worker = spawn();
    const s: Spawned = {
      worker,
      ready: false,
      queue: [],
      release: false,
      initTimer: undefined,
    };
    s.initTimer = setTimeout(() => initFailed(s), initTimeoutMs);
    worker.onmessage = (event) => {
      if (current !== s) return;
      const data = event.data;
      if (isSignal(data)) {
        if (data.type === 'ready') {
          if (s.ready) return;
          clearTimeout(s.initTimer);
          s.ready = true;
          if (data.version !== libraryVersion) {
            libraryVersion = data.version;
            for (const listener of [...versionListeners]) listener();
          }
          // Requests are cloned, not transferred: a request's bytes may be a view of a buffer
          // the caller still uses.
          for (const request of s.queue.splice(0)) post(s, request);
        } else {
          initFailed(s);
        }
        return;
      }
      onResponse(s, data as DartResponse);
    };
    worker.onerror = () => crash(s);
    worker.onmessageerror = () => crash(s);
    current = s;
    return s;
  }

  function call<K extends DartOp>(
    op: K,
    args: DartOps[K]['args'],
  ): Promise<DartOps[K]['result']> {
    return new Promise((resolve, reject) => {
      let s: Spawned;
      try {
        s = ensureWorker();
      } catch {
        // No module worker support, or the script could not be created.
        reject(dartWorkerError('WorkerInitFailed'));
        return;
      }
      const id = nextId++;
      inFlight.set(id, {
        op,
        resolve: resolve as (value: unknown) => void,
        reject,
        ...(op === 'unlock'
          ? { session: (args as DartOps['unlock']['args']).session }
          : {}),
      });
      const request: DartRequest<K> = { id, op, args };
      if (s.ready) post(s, request);
      else s.queue.push(request);
    });
  }

  async function lock(): Promise<void> {
    forgetSession();
    const s = current;
    if (!s) return;
    if ([...inFlight.values()].some((entry) => KEY_OPS.has(entry.op))) {
      endWorker(s);
      rejectAll(() => dartWorkerError('Locked'));
      return;
    }
    const lockId = nextId;
    const answered = call('lock', {}).then(
      () => 'answered' as const,
      () => 'answered' as const,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    let arm = (): void => {};
    const timedOut = new Promise<'timeout'>((resolve) => {
      arm = () => {
        if (timer !== undefined) return;
        if ([...inFlight.keys()].some((id) => id !== lockId)) return;
        timer = setTimeout(() => resolve('timeout'), LOCK_TIMEOUT_MS);
      };
    });
    settleListeners.add(arm);
    arm();
    const outcome = await Promise.race([answered, timedOut]);
    settleListeners.delete(arm);
    clearTimeout(timer);
    if (current !== s) return;
    if (outcome === 'timeout') {
      endWorker(s);
      rejectAll(() => dartWorkerError('Locked'));
    } else if (inFlight.size === 0) {
      endWorker(s);
    }
  }

  return {
    generateMnemonic: async () => (await call('generateMnemonic', {})).mnemonic,
    keyFileFromMnemonic: (args) => call('keyFileFromMnemonic', args),
    publicKeysFromMnemonic: async (args) =>
      (await call('publicKeysFromMnemonic', args)).publicKeys,
    keyFileFromSecretKey: (args) => call('keyFileFromSecretKey', args),
    checkKeyFile: async (args) => (await call('checkKeyFile', args)).publicKeys,
    changeKeyFilePassword: async (args) =>
      (await call('changeKeyFilePassword', args)).keyFile,
    unlock: async (args) =>
      (await call('unlock', { ...args, session: nextSession++ })).publicKeys,
    lock,
    unlockedAccount: () => unlocked?.account ?? null,
    getLibraryVersion: () => libraryVersion,
    subscribeLibraryVersion(listener) {
      versionListeners.add(listener);
      return () => versionListeners.delete(listener);
    },
    session: () => unlocked?.session ?? null,
    keyedCallInFlight: () =>
      [...inFlight.values()].some((entry) => KEY_OPS.has(entry.op)),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    api() {
      const bound = unlocked?.session ?? null;
      return createDartApi(call, () =>
        bound !== null && unlocked?.session === bound ? bound : null,
      );
    },
    terminate() {
      if (current) endWorker(current);
      rejectAll(() => dartWorkerError('Locked'));
      forgetSession();
    },
  };
}

/** The app's client. The Worker is created at the first call, not at import. */
export const dartWorker: DartWorkerClient = createDartWorkerClient(
  () =>
    new Worker(new URL('../../workers/dart.worker.ts', import.meta.url), {
      type: 'module',
    }) as unknown as WorkerLike,
);

// A hot reload must not leave a worker holding keys.
import.meta.hot?.dispose(() => dartWorker.terminate());
