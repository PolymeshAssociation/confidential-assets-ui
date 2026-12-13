import {
  accountStateUpdated,
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
} from '@/test/fakeEvents';
import type { ApiPromise, SubmittableResult } from '@polkadot/api';
import type { Signer } from '@polkadot/api/types';
import { TypeRegistry } from '@polkadot/types';
import type { EventRecord } from '@polkadot/types/interfaces';
import type { SignerPayloadJSON } from '@polkadot/types/types';
import { describe, expect, it } from 'vitest';
import { TransactionError, toTxOutcome } from '../outcome';
import type { SignAndWatchParams } from '../submit';
import { mortalityOfPayload, signAndWatch } from '../submit';
import type { SignedInfo } from '../types';

type Status =
  | 'Ready'
  | 'InBlock'
  | 'Finalized'
  | 'Dropped'
  | 'Invalid'
  | 'Usurped'
  | 'FinalityTimeout';

function result(type: Status, events: EventRecord[] = []): SubmittableResult {
  const status = {
    type,
    isReady: type === 'Ready',
    isInBlock: type === 'InBlock',
    isFinalized: type === 'Finalized',
    isDropped: type === 'Dropped',
    isInvalid: type === 'Invalid',
    isUsurped: type === 'Usurped',
    isFinalityTimeout: type === 'FinalityTimeout',
    asInBlock: { toString: () => '0xblock' },
    asFinalized: { toString: () => '0xfinal' },
  };
  return {
    events,
    status,
    txHash: { toString: () => '0xtx' },
    blockNumber: undefined,
    txIndex: 0,
  } as unknown as SubmittableResult;
}

/** A fake API with on/off, and a fake tx whose signAndSend hands back its callback. */
function harness(options: { signAs?: 'pair' | 'wallet' } = {}) {
  const listeners = new Set<() => void>();
  const api = Object.assign(fakeApi(), {
    on: (_: string, fn: () => void) => listeners.add(fn),
    off: (_: string, fn: () => void) => listeners.delete(fn),
  }) as unknown as ApiPromise;
  let emit: (r: SubmittableResult) => void = () => {};
  let unsubscribed = 0;
  let sign: () => void = () => {};
  const tx = {
    signAndSend: (
      _account: unknown,
      opts: { signer?: Signer },
      cb: (r: SubmittableResult) => void,
    ) => {
      emit = cb;
      // The wallet signs when the test calls `sign()`.
      sign = () => void opts.signer?.signPayload?.({} as never);
      return Promise.resolve(() => {
        unsubscribed++;
      });
    },
  } as unknown as SignAndWatchParams['tx'];
  const signer: Signer = {
    signPayload: async () => ({ id: 1, signature: '0x00' }),
  };
  const promise = signAndWatch({
    tx,
    polkadotApi: api,
    account:
      options.signAs === 'wallet'
        ? '5Grw'
        : ({ address: '5Grw' } as unknown as SignAndWatchParams['account']),
    signer: options.signAs === 'wallet' ? signer : undefined,
  });
  return {
    api,
    promise,
    emit: (r: SubmittableResult) => emit(r),
    sign: async () => {
      sign();
      await Promise.resolve();
    },
    disconnect: () => listeners.forEach((fn) => fn()),
    listenerCount: () => listeners.size,
    unsubscribed: () => unsubscribed,
  };
}

async function rejection(p: Promise<unknown>): Promise<TransactionError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(TransactionError);
    return err as TransactionError;
  }
  throw new Error('expected a rejection');
}

const C = '0x' + '33'.repeat(32);

describe('signAndWatch', () => {
  it('resolves on finality and maps to success', async () => {
    const h = harness();
    await Promise.resolve();
    h.emit(result('Ready'));
    const events = [accountStateUpdated(3n, C), extrinsicSuccess()];
    h.emit(result('InBlock', events));
    h.emit(result('Finalized', events));
    const r = await h.promise;
    expect(r.blockHash).toBe('0xfinal');
    // A keyring pair: its address.
    expect(r.signer).toBe('5Grw');
    expect(toTxOutcome({ stage: 'included', events: r.events }, h.api)).toEqual(
      {
        kind: 'success',
        leafIndex: 3n,
        commitment: C,
      },
    );
    expect(h.listenerCount()).toBe(0);
  });

  it('returns the signing address for a wallet signer', async () => {
    const h = harness({ signAs: 'wallet' });
    await Promise.resolve();
    await h.sign();
    const events = [extrinsicSuccess()];
    h.emit(result('InBlock', events));
    h.emit(result('Finalized', events));
    expect((await h.promise).signer).toBe('5Grw');
  });

  it('maps a dispatch error in a block to refused, and settles once', async () => {
    const h = harness();
    await Promise.resolve();
    h.emit(result('InBlock', [extrinsicFailed('InvalidProof')]));
    // Later statuses are ignored once settled.
    h.emit(result('Finalized', [extrinsicSuccess()]));
    h.disconnect();
    const err = await rejection(h.promise);
    expect(err.submission.stage).toBe('included');
    expect(toTxOutcome(err.submission, h.api).kind).toBe('refused');
    expect(h.unsubscribed()).toBe(1);
  });

  it.each(['Dropped', 'Invalid', 'Usurped', 'FinalityTimeout'] as const)(
    'maps %s to unknown',
    async (type) => {
      const h = harness();
      await Promise.resolve();
      h.emit(result('Ready'));
      h.emit(result(type));
      const err = await rejection(h.promise);
      expect(err.submission.stage).toBe('lost');
      expect(toTxOutcome(err.submission, h.api).kind).toBe('unknown');
    },
  );

  it('maps a disconnect before the wallet signed to refused (never sent)', async () => {
    const h = harness({ signAs: 'wallet' });
    await Promise.resolve();
    h.disconnect();
    const err = await rejection(h.promise);
    expect(err.submission.stage).toBe('notSent');
    expect(toTxOutcome(err.submission, h.api).kind).toBe('refused');
  });

  it('maps a disconnect after signing to unknown', async () => {
    const h = harness({ signAs: 'wallet' });
    await Promise.resolve();
    await h.sign();
    h.emit(result('Ready'));
    h.disconnect();
    const err = await rejection(h.promise);
    expect(err.submission.stage).toBe('lost');
    expect(toTxOutcome(err.submission, h.api).kind).toBe('unknown');
  });
});

describe('signAndWatch onSigned', () => {
  /** A fake API and a tx whose signAndSend signs through the given signer, then "sends". */
  function signingTx(sent: string[]) {
    const api = Object.assign(fakeApi(), {
      on: () => {},
      off: () => {},
    }) as unknown as ApiPromise;
    const tx = {
      signAndSend: async (
        _account: unknown,
        opts: { signer?: Signer },
      ): Promise<() => void> => {
        // Like polkadot.js: sign first (a throwing signer rejects), then send.
        await opts.signer?.signPayload?.({} as never);
        sent.push('sent');
        return () => {};
      },
    } as unknown as SignAndWatchParams['tx'];
    return { api, tx };
  }
  const walletSigner: Signer = {
    signPayload: async () => ({ id: 1, signature: '0x00' }),
  };

  it('calls onSigned after the wallet signs and before the extrinsic is sent', async () => {
    const order: string[] = [];
    const { api, tx } = signingTx(order);
    void signAndWatch({
      tx,
      polkadotApi: api,
      account: '5Grw',
      signer: walletSigner,
      onSigned: () => order.push('signed'),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(['signed', 'sent']);
  });

  it('sends nothing and reports notSent when onSigned throws', async () => {
    const order: string[] = [];
    const { api, tx } = signingTx(order);
    const err = await rejection(
      signAndWatch({
        tx,
        polkadotApi: api,
        account: '5Grw',
        signer: walletSigner,
        onSigned: () => {
          throw new Error('quota exceeded');
        },
      }),
    );
    expect(order).toEqual([]);
    expect(err.submission.stage).toBe('notSent');
  });

  it('calls onSigned before signAndSend for a local keyring pair', async () => {
    const order: string[] = [];
    const { api, tx } = signingTx(order);
    void signAndWatch({
      tx,
      polkadotApi: api,
      account: { address: '5Grw' } as unknown as SignAndWatchParams['account'],
      onSigned: () => order.push('signed'),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(['signed', 'sent']);
  });
});

describe('mortalityOfPayload', () => {
  const registry = new TypeRegistry();

  it('reads the era death from the payload', () => {
    const era = registry
      .createType('ExtrinsicEra', { current: 1000, period: 64 })
      .toHex();
    expect(mortalityOfPayload({ era, blockNumber: '0x3e8' }, registry)).toEqual(
      { mortalUntilBlock: 1064 },
    );
    expect(
      mortalityOfPayload({ era: '0x00', blockNumber: '0x3e8' }, registry),
    ).toEqual({});
  });
});

describe('signAndWatch late signatures and the era end', () => {
  const registry = new TypeRegistry();
  const payload = {
    era: registry
      .createType('ExtrinsicEra', { current: 1000, period: 64 })
      .toHex(),
    blockNumber: '0x3e8',
  } as unknown as SignerPayloadJSON;

  function walletHarness() {
    const listeners = new Set<() => void>();
    const api = Object.assign(fakeApi(), {
      registry,
      on: (_: string, fn: () => void) => listeners.add(fn),
      off: (_: string, fn: () => void) => listeners.delete(fn),
    }) as unknown as ApiPromise;
    const order: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let signing: Promise<unknown> | undefined;
    const tx = {
      signAndSend: (
        _account: unknown,
        opts: { signer?: Signer },
      ): Promise<() => void> => {
        // Like polkadot.js: sign (here once the test opens the gate), then send.
        signing = gate.then(() => opts.signer!.signPayload!(payload));
        return signing.then(() => {
          order.push('sent');
          return () => {};
        });
      },
    } as unknown as SignAndWatchParams['tx'];
    const signer: Signer = {
      signPayload: async () => ({ id: 1, signature: '0x00' }),
    };
    return {
      api,
      tx,
      signer,
      order,
      release,
      signing: () => signing!,
      disconnect: () => listeners.forEach((fn) => fn()),
    };
  }

  it('does not send, and does not call onSigned, when the signature arrives after the submission settled', async () => {
    const h = walletHarness();
    const promise = signAndWatch({
      tx: h.tx,
      polkadotApi: h.api,
      account: '5Grw',
      signer: h.signer,
      onSigned: () => h.order.push('signed'),
    });
    h.disconnect();
    const err = await rejection(promise);
    expect(err.submission.stage).toBe('notSent');

    h.release();
    await expect(h.signing()).rejects.toThrow(/abandoned before it was signed/);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.order).toEqual([]);
  });

  it('passes the era end to onSigned before sending', async () => {
    const h = walletHarness();
    const infos: (SignedInfo | undefined)[] = [];
    void signAndWatch({
      tx: h.tx,
      polkadotApi: h.api,
      account: '5Grw',
      signer: h.signer,
      onSigned: (info) => {
        infos.push(info);
        h.order.push('signed');
      },
    });
    h.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(h.order).toEqual(['signed', 'sent']);
    expect(infos).toEqual([{ mortalUntilBlock: 1064 }]);
  });
});
