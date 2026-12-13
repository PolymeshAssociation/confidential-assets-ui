import { TransactionError } from '@/services/transaction/outcome';
import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import {
  ALICE_RETRIES,
  DEV_SIGNER_MARKER,
  DevSignerRefused,
  createDevSigner,
  withNotSentRetry,
} from '../devSigner';

vi.mock('../chain/tx', () => ({
  sendAs: vi.fn(
    async (
      _api: unknown,
      pair: { address: string },
      _tx: unknown,
      onSigned?: (info?: unknown) => void,
    ) => {
      onSigned?.({ mortalUntilBlock: 7 });
      return { signer: pair.address };
    },
  ),
}));

vi.mock('@/services/chainKind', async (orig) => ({
  ...(await orig<typeof import('@/services/chainKind')>()),
  readDemoGate: vi.fn(async () => ({ ok: true })),
}));

const api = {} as ApiPromise;

describe('createDevSigner', () => {
  it('refuses a gate that is not open', async () => {
    await expect(
      createDevSigner(
        api,
        { ok: false, reason: 'public-network' },
        {
          nodeUrl: 'wss://testnet-rpc.polymesh.live',
        },
      ),
    ).rejects.toBeInstanceOf(DevSignerRefused);
  });

  it('exports its marker', () => {
    expect(DEV_SIGNER_MARKER).toBe('ca-demo-dev-signer');
  });

  it('passes onSigned through to the submission', async () => {
    const signer = await createDevSigner(
      api,
      { ok: true },
      {
        nodeUrl: 'ws://localhost:9944',
      },
    );
    const onSigned = vi.fn();
    const result = await signer.submitter('issuer')({
      tx: {} as never,
      tag: 't',
      onSigned,
    });
    expect(onSigned).toHaveBeenCalledWith({ mortalUntilBlock: 7 });
    expect(result.signer).toBe(signer.address('issuer'));
    expect(signer.address('investorA')).not.toBe(signer.address('investorB'));
  });

  it('re-reads the gate before signing, and refuses when it closed', async () => {
    const { readDemoGate } = await import('@/services/chainKind');
    vi.mocked(readDemoGate).mockResolvedValueOnce({
      ok: false,
      reason: 'not-development-chain',
    });
    const other = {} as ApiPromise;
    const signer = await createDevSigner(
      other,
      { ok: true },
      {
        nodeUrl: 'ws://localhost:9944',
      },
    );
    await expect(
      signer.submitter('issuer')({ tx: {} as never, tag: 't' }),
    ).rejects.toBeInstanceOf(DevSignerRefused);
  });
});

describe('withNotSentRetry', () => {
  const notSent = () =>
    new TransactionError({
      stage: 'notSent',
      error: '1014: Priority is too low',
    });

  it('retries a refusal that sent nothing, then succeeds', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(notSent())
      .mockResolvedValueOnce('ok');
    const pause = vi.fn((ms: number) => Promise.resolve(void ms));
    expect(await withNotSentRetry(send, pause)).toBe('ok');
    expect(send).toHaveBeenCalledTimes(2);
    expect(pause.mock.calls[0][0]).toBeGreaterThanOrEqual(500);
    expect(pause.mock.calls[0][0]).toBeLessThanOrEqual(2000);
  });

  it(`gives up after ${ALICE_RETRIES} retries`, async () => {
    const send = vi.fn().mockRejectedValue(notSent());
    await expect(withNotSentRetry(send, async () => {})).rejects.toBeInstanceOf(
      TransactionError,
    );
    expect(send).toHaveBeenCalledTimes(ALICE_RETRIES + 1);
  });

  it('never retries anything else', async () => {
    const lost = new TransactionError({ stage: 'lost', error: 'gone' });
    const send = vi.fn().mockRejectedValue(lost);
    await expect(withNotSentRetry(send, async () => {})).rejects.toBe(lost);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
