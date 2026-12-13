import { isDartError } from '@/utils/error';
import type { DartRequest } from '@/workers/dartProtocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DartWorkerError } from '../dartApi';
import type { WorkerLike } from '../dartWorkerClient';
import { createDartWorkerClient } from '../dartWorkerClient';

const PUBLIC_KEYS = {
  accountPublicKey: '0x' + 'aa'.repeat(32),
  encryptionPublicKey: '0x' + 'bb'.repeat(32),
};

class FakeWorker implements WorkerLike {
  posted: { message: DartRequest; transfer: unknown }[] = [];
  terminated = 0;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.posted.push({ message: message as DartRequest, transfer });
  }
  terminate(): void {
    this.terminated += 1;
  }
  emit(data: unknown): void {
    this.onmessage?.({ data });
  }
  ready(): void {
    this.emit({ type: 'ready', version: '1.0.0-beta.1' });
  }
  fail(): void {
    this.onerror?.(new Event('error'));
  }
  /** The last posted request of `op`. */
  last(op: string): DartRequest {
    const found = [...this.posted].reverse().find((p) => p.message.op === op);
    if (!found) throw new Error(`no ${op} posted`);
    return found.message;
  }
  reply(request: DartRequest, result: unknown): void {
    this.emit({ id: request.id, ok: true, result });
  }
}

function setup(initTimeoutMs?: number) {
  const workers: FakeWorker[] = [];
  const client = createDartWorkerClient(
    () => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    },
    initTimeoutMs === undefined ? undefined : { initTimeoutMs },
  );
  return { client, workers };
}

/** Unlocks through a fake worker, replying with session `session`. */
async function unlock(
  client: ReturnType<typeof setup>['client'],
  w: FakeWorker,
  session = 1,
) {
  const p = client.unlock({ keyFile: '{}', password: 'pw' });
  await Promise.resolve();
  w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session });
  return p;
}

describe('dartWorkerClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('spawns at the first call, waits for ready, then posts in call order', async () => {
    const { client, workers } = setup();
    expect(workers).toHaveLength(0);
    const a = client.generateMnemonic();
    const b = client.checkKeyFile({ keyFile: '{}', password: 'pw' });
    expect(workers).toHaveLength(1);
    const w = workers[0];
    expect(w.posted).toHaveLength(0);
    w.ready();
    expect(w.posted.map((p) => p.message.op)).toEqual([
      'generateMnemonic',
      'checkKeyFile',
    ]);
    w.reply(w.posted[0].message, { mnemonic: 'words' });
    w.reply(w.posted[1].message, { publicKeys: PUBLIC_KEYS });
    await expect(a).resolves.toBe('words');
    await expect(b).resolves.toEqual(PUBLIC_KEYS);
  });

  it('keeps the library version of the ready signal; reading it starts no worker', async () => {
    const { client, workers } = setup();
    const seen = vi.fn();
    client.subscribeLibraryVersion(seen);
    expect(client.getLibraryVersion()).toBeUndefined();
    expect(workers).toHaveLength(0);
    const a = client.generateMnemonic();
    expect(client.getLibraryVersion()).toBeUndefined();
    workers[0].ready();
    expect(client.getLibraryVersion()).toBe('1.0.0-beta.1');
    expect(seen).toHaveBeenCalledTimes(1);
    workers[0].reply(workers[0].posted[0].message, { mnemonic: 'words' });
    await a;
    // Kept after the worker ends.
    client.terminate();
    expect(client.getLibraryVersion()).toBe('1.0.0-beta.1');
  });

  it('routes responses that arrive out of order to their callers', async () => {
    const { client, workers } = setup();
    const a = client.generateMnemonic();
    const b = client.generateMnemonic();
    const w = workers[0];
    w.ready();
    w.reply(w.posted[1].message, { mnemonic: 'second' });
    w.reply(w.posted[0].message, { mnemonic: 'first' });
    await expect(a).resolves.toBe('first');
    await expect(b).resolves.toBe('second');
  });

  it('rejects a library error as a DartWasmError-shaped error with its code', async () => {
    const { client, workers } = setup();
    const p = client.checkKeyFile({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.emit({
      id: w.posted[0].message.id,
      ok: false,
      error: {
        name: 'DartWasmError',
        code: 'TransactionRefused',
        message: 'refused',
        dispatchError: 'ConfidentialAssets.X',
      },
    });
    const err = await p.catch((e: unknown) => e);
    expect(isDartError(err)).toBe(true);
    expect(err).toMatchObject({
      code: 'TransactionRefused',
      dispatchError: 'ConfidentialAssets.X',
    });
  });

  it('fails every waiting call on init-error, and spawns again on the next call', async () => {
    const { client, workers } = setup();
    const a = client.generateMnemonic();
    const b = client.generateMnemonic();
    workers[0].emit({ type: 'init-error', message: 'no wasm' });
    await expect(a).rejects.toMatchObject({ code: 'WorkerInitFailed' });
    await expect(b).rejects.toMatchObject({ code: 'WorkerInitFailed' });
    expect(workers[0].terminated).toBe(1);
    void client.generateMnemonic();
    expect(workers).toHaveLength(2);
  });

  it('fails the waiting calls when ready does not come in time', async () => {
    const { client, workers } = setup(1_000);
    const a = client.generateMnemonic();
    vi.advanceTimersByTime(1_001);
    await expect(a).rejects.toBeInstanceOf(DartWorkerError);
    await expect(a).rejects.toMatchObject({ code: 'WorkerInitFailed' });
    void client.generateMnemonic();
    expect(workers).toHaveLength(2);
  });

  it('on a crash rejects the calls in flight, forgets the session, and spawns again', async () => {
    const { client, workers } = setup();
    const listener = vi.fn();
    client.subscribe(listener);
    const pending = client.unlock({ keyFile: '{}', password: 'pw' });
    workers[0].ready();
    workers[0].reply(workers[0].last('unlock'), {
      publicKeys: PUBLIC_KEYS,
      session: 4,
    });
    await pending;
    expect(client.unlockedAccount()).toBe(PUBLIC_KEYS.accountPublicKey);
    listener.mockClear();

    const api = client.api();
    const a = api.publicKeys();
    const b = api.accountRegistrationProof({ did: '0x00' });
    workers[0].fail();
    await expect(a).rejects.toMatchObject({ code: 'WorkerCrashed' });
    await expect(b).rejects.toMatchObject({ code: 'WorkerCrashed' });
    expect(client.unlockedAccount()).toBeNull();
    expect(listener).toHaveBeenCalled();
    expect(workers[0].terminated).toBe(1);
    void client.generateMnemonic();
    expect(workers).toHaveLength(2);
  });

  it('treats a fatal error like a crash; that call rejects WorkerCrashed with the raw error as cause', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const api = client.api();
    const a = api.publicKeys();
    const b = api.accountRegistrationProof({ did: '0x00' });
    w.emit({
      id: w.last('accountRegistrationProof').id,
      ok: false,
      error: {
        name: 'DartWorkerError',
        code: 'Internal',
        message: 'unreachable executed',
        fatal: true,
      },
    });
    await expect(b).rejects.toMatchObject({
      code: 'WorkerCrashed',
      cause: { code: 'Internal', message: 'unreachable executed' },
    });
    await expect(a).rejects.toMatchObject({ code: 'WorkerCrashed' });
    expect(client.unlockedAccount()).toBeNull();
    expect(w.terminated).toBe(1);
  });

  it('sets the unlocked account on unlock, and not on a refused unlock', async () => {
    const { client, workers } = setup();
    const refused = client.unlock({ keyFile: '{}', password: 'bad' });
    const w = workers[0];
    w.ready();
    w.emit({
      id: w.last('unlock').id,
      ok: false,
      error: {
        name: 'DartWasmError',
        code: 'InvalidPassword',
        message: 'wrong',
      },
    });
    await expect(refused).rejects.toMatchObject({ code: 'InvalidPassword' });
    expect(client.unlockedAccount()).toBeNull();
    // It ran scrypt and holds no keys: ended, to give its memory back.
    expect(w.terminated).toBe(1);

    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w2 = workers[1];
    w2.ready();
    w2.reply(w2.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await expect(p).resolves.toEqual(PUBLIC_KEYS);
    expect(client.unlockedAccount()).toBe(PUBLIC_KEYS.accountPublicKey);
    expect(w2.terminated).toBe(0);
  });

  it('lock() when idle posts lock, then ends the worker after the answer', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const locked = client.lock();
    expect(client.unlockedAccount()).toBeNull();
    expect(w.terminated).toBe(0);
    w.reply(w.last('lock'), {});
    await locked;
    expect(w.terminated).toBe(1);
  });

  it('lock() ends the worker when the answer does not come in 2 s', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const locked = client.lock();
    await vi.advanceTimersByTimeAsync(2_001);
    await locked;
    expect(w.terminated).toBe(1);
  });

  it('lock() with a keyed call in flight ends the worker at once; the call rejects Locked', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const proof = client.api().accountRegistrationProof({ did: '0x00' });
    const locked = client.lock();
    expect(w.terminated).toBe(1);
    await expect(proof).rejects.toMatchObject({ code: 'Locked' });
    await locked;
    expect(w.posted.some((x) => x.message.op === 'lock')).toBe(false);
  });

  it('an api() made before lock() rejects keyed calls without posting; settlementProof still goes', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const api = client.api();
    const locked = client.lock();
    w.reply(w.last('lock'), {});
    await locked;

    const workerCount = workers.length;
    await expect(api.publicKeys()).rejects.toMatchObject({ code: 'Locked' });
    expect(workers).toHaveLength(workerCount);

    const settlement = api.settlementProof({
      memo: '',
      rootBlock: 1,
      root: new Uint8Array(1),
      assetPaths: [],
      legs: [],
    });
    const w2 = workers[workers.length - 1];
    expect(w2).not.toBe(w);
    w2.ready();
    expect(w2.last('settlementProof').op).toBe('settlementProof');
    w2.reply(w2.last('settlementProof'), {
      proofHex: '0x01',
      settlementRef: '0x02',
      legCount: 0,
      rootBlock: 1,
    });
    await expect(settlement).resolves.toMatchObject({ proofHex: '0x01' });
  });

  it('instantSettlementProof is keyless: it is sent while locked', async () => {
    const { client, workers } = setup();
    const api = client.api();
    const bundle = api.instantSettlementProof({
      settlementProofHex: '0x01',
      senderProofs: ['0x02'],
      receiverProofs: ['0x03'],
      mediatorProofs: [],
    });
    const w = workers[0];
    w.ready();
    const request = w.last('instantSettlementProof');
    expect(request.args).not.toHaveProperty('session');
    expect(client.keyedCallInFlight()).toBe(false);
    w.reply(request, { proofHex: '0x04', settlementRef: '0x05', legCount: 1 });
    await expect(bundle).resolves.toMatchObject({ proofHex: '0x04' });
  });

  it('the draft readers are keyless: they are sent while locked', async () => {
    const { client, workers } = setup();
    const api = client.api();
    const reads = [
      api.readSettlementProof({ proofHex: '0x01' }),
      api.readInstantProof({ role: 'sender', proofHex: '0x02' }),
      api.readInstantSettlementProof({ proofHex: '0x03' }),
    ];
    const w = workers[0];
    w.ready();
    expect(client.keyedCallInFlight()).toBe(false);
    for (const op of [
      'readSettlementProof',
      'readInstantProof',
      'readInstantSettlementProof',
    ] as const) {
      const request = w.last(op);
      expect(request.args).not.toHaveProperty('session');
      w.reply(request, { settlementRef: '0x05', legCount: 1 });
    }
    await expect(Promise.all(reads)).resolves.toHaveLength(3);
  });

  it('an api() made before a new unlock rejects keyed calls with Locked', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const old = client.api();
    await unlock(client, w, 2);
    await expect(old.publicKeys()).rejects.toMatchObject({ code: 'Locked' });
    const fresh = client.api().publicKeys();
    expect(w.last('publicKeys')).toMatchObject({ args: { session: 2 } });
    w.reply(w.last('publicKeys'), PUBLIC_KEYS);
    await expect(fresh).resolves.toEqual(PUBLIC_KEYS);
  });

  it('an api() from before a lock and a new unlock of the same key is refused, though both workers answer session 1', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    // The worker echoes a number of its own; the client keeps the one it sent.
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const firstSession = (w.last('unlock').args as { session: number }).session;
    const old = client.api();

    const locked = client.lock();
    w.reply(w.last('lock'), {});
    await locked;
    expect(w.terminated).toBe(1);

    const again = client.unlock({ keyFile: '{}', password: 'pw' });
    const w2 = workers[1];
    w2.ready();
    w2.reply(w2.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await again;
    const secondSession = (w2.last('unlock').args as { session: number })
      .session;
    expect(secondSession).toBeGreaterThan(firstSession);

    const posted = w2.posted.length;
    await expect(old.publicKeys()).rejects.toMatchObject({ code: 'Locked' });
    expect(w2.posted).toHaveLength(posted);

    const fresh = client.api().publicKeys();
    expect(w2.last('publicKeys')).toMatchObject({
      args: { session: secondSession },
    });
    w2.reply(w2.last('publicKeys'), PUBLIC_KEYS);
    await expect(fresh).resolves.toEqual(PUBLIC_KEYS);
  });

  it('reports the session it sent at unlock, and null after a lock', async () => {
    const { client, workers } = setup();
    expect(client.session()).toBeNull();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 99 });
    await p;
    expect(client.session()).toBe(
      (w.last('unlock').args as { session: number }).session,
    );
    const locked = client.lock();
    expect(client.session()).toBeNull();
    w.reply(w.last('lock'), {});
    await locked;
  });

  it('reports a keyed call in flight, but not a keyless one', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    expect(client.keyedCallInFlight()).toBe(true);
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    expect(client.keyedCallInFlight()).toBe(false);

    const path = client.api().assetLeafPath({
      leafIndex: 0n,
      treeHeight: 1,
      blockNumber: 1,
      leaves: [],
      nodes: [],
    });
    expect(client.keyedCallInFlight()).toBe(false);
    const proof = client.api().accountRegistrationProof({ did: '0x00' });
    expect(client.keyedCallInFlight()).toBe(true);
    w.reply(w.last('accountRegistrationProof'), { proofHex: '0x01' });
    await proof;
    expect(client.keyedCallInFlight()).toBe(false);
    const scan = client.api().scanLegs({ legs: [] });
    expect(client.keyedCallInFlight()).toBe(true);
    expect(w.last('scanLegs').args).toMatchObject({ session: 1, legs: [] });
    w.reply(w.last('scanLegs'), { results: [] });
    await scan;
    expect(client.keyedCallInFlight()).toBe(false);
    const read = client
      .api()
      .readLegsAsKeyHolder({ legs: [], maxAmount: null, maxAssetId: 3 });
    expect(client.keyedCallInFlight()).toBe(true);
    expect(w.last('readLegsAsKeyHolder').args).toMatchObject({
      session: 1,
      legs: [],
      maxAssetId: 3,
    });
    w.reply(w.last('readLegsAsKeyHolder'), { results: [] });
    await read;
    expect(client.keyedCallInFlight()).toBe(false);
    w.reply(w.last('assetLeafPath'), { pathBytes: new Uint8Array(1) });
    await path;
  });

  it('ends the worker after a checkKeyFile answer when no session is held', async () => {
    const { client, workers } = setup();
    const p = client.checkKeyFile({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('checkKeyFile'), { publicKeys: PUBLIC_KEYS });
    await p;
    expect(w.terminated).toBe(1);
  });

  it('ends the worker after a generateMnemonic answer when no session is held', async () => {
    // The mnemonic must not stay in the worker's heap after the modal closes.
    const { client, workers } = setup();
    const p = client.generateMnemonic();
    const w = workers[0];
    w.ready();
    w.reply(w.last('generateMnemonic'), { mnemonic: 'x' });
    await p;
    expect(w.terminated).toBe(1);
  });

  it('is sent while locked, and the worker is released after publicKeysFromMnemonic when no key is held', async () => {
    // The phrase must not stay in the worker's heap after the dialog closes.
    const { client, workers } = setup();
    const p = client.publicKeysFromMnemonic({
      mnemonic: 'words',
      accounts: [0, 1],
    });
    const w = workers[0];
    w.ready();
    const request = w.last('publicKeysFromMnemonic');
    expect(request.args).toEqual({ mnemonic: 'words', accounts: [0, 1] });
    w.reply(request, { publicKeys: [PUBLIC_KEYS, PUBLIC_KEYS] });
    await expect(p).resolves.toEqual([PUBLIC_KEYS, PUBLIC_KEYS]);
    expect(w.terminated).toBe(1);
  });

  it('keeps the worker after publicKeysFromMnemonic while keys are held', async () => {
    const { client, workers } = setup();
    const unlocking = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await unlocking;
    const terminatedAfterUnlock = w.terminated;
    const p = client.publicKeysFromMnemonic({
      mnemonic: 'words',
      accounts: [0],
    });
    w.reply(w.last('publicKeysFromMnemonic'), { publicKeys: [PUBLIC_KEYS] });
    await p;
    expect(w.terminated).toBe(terminatedAfterUnlock);
    expect(client.session()).toBe(1);
  });

  it('reports a worker that fails before ready as WorkerInitFailed, not a crash', async () => {
    const { client, workers } = setup();
    const p = client.generateMnemonic();
    workers[0].fail();
    await expect(p).rejects.toMatchObject({ code: 'WorkerInitFailed' });
    expect(workers[0].terminated).toBe(1);
  });

  it('lock() waits for a long keyless call before its 2 s timeout starts', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    const settlement = client.api().settlementProof({
      memo: '',
      rootBlock: 1,
      root: new Uint8Array(1),
      assetPaths: [],
      legs: [],
    });
    const locked = client.lock();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.terminated).toBe(0);
    w.reply(w.last('settlementProof'), {
      proofHex: '0x01',
      settlementRef: '0x02',
      legCount: 0,
      rootBlock: 1,
    });
    await expect(settlement).resolves.toMatchObject({ proofHex: '0x01' });
    // The settlement is done; now the lock answer has 2 s.
    await vi.advanceTimersByTimeAsync(1_999);
    expect(w.terminated).toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    await locked;
    expect(w.terminated).toBe(1);
  });

  it('rejects only the call whose request cannot be posted', async () => {
    const { client, workers } = setup();
    void client.generateMnemonic();
    const w = workers[0];
    w.ready();
    const original = w.postMessage.bind(w);
    w.postMessage = () => {
      throw new DOMException('could not be cloned', 'DataCloneError');
    };
    const bad = client.checkKeyFile({ keyFile: '{}', password: 'pw' });
    await expect(bad).rejects.toMatchObject({ code: 'BadRequest' });
    w.postMessage = original;
    const next = client.checkKeyFile({ keyFile: '{}', password: 'pw' });
    w.reply(w.last('checkKeyFile'), { publicKeys: PUBLIC_KEYS });
    await expect(next).resolves.toEqual(PUBLIC_KEYS);
  });

  it('terminate() ends the worker and rejects the calls in flight with Locked', async () => {
    const { client, workers } = setup();
    const a = client.generateMnemonic();
    workers[0].ready();
    client.terminate();
    await expect(a).rejects.toMatchObject({ code: 'Locked' });
    expect(workers[0].terminated).toBe(1);
  });

  it('never hands the worker a transfer list', async () => {
    const { client, workers } = setup();
    const p = client.unlock({ keyFile: '{}', password: 'pw' });
    const w = workers[0];
    w.ready();
    w.reply(w.last('unlock'), { publicKeys: PUBLIC_KEYS, session: 1 });
    await p;
    void client
      .api()
      .assetMintingProof({
        stateBytes: new Uint8Array(4),
        pathBytes: new Uint8Array(4),
        did: '0x00',
        amount: 5n,
      })
      .catch(() => {});
    expect(w.last('assetMintingProof').args).toMatchObject({ amount: 5n });
    for (const worker of workers) {
      for (const { transfer } of worker.posted)
        expect(transfer).toBeUndefined();
    }
    client.terminate();
  });
});
