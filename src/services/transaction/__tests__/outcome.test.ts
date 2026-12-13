import { AssetAdminRefusedError } from '@/services/confidential/assetAdminErrors';
import { InstantSettlementRefusedError } from '@/services/confidential/settlement/executeInstantSettlement';
import { LegProofRefusedError } from '@/services/confidential/settlement/settlementHelpers';
import {
  accountStateLeafInserted,
  accountStateUpdated,
  extrinsicFailed,
  extrinsicSuccess,
  fakeApi,
  fakeRecord,
} from '@/test/fakeEvents';
import { describe, expect, it } from 'vitest';
import {
  ChainRefusedError,
  TransactionError,
  TransactionOutcomeUnknownError,
  classifySendError,
  isUserRejection,
  outcomeFromError,
  refusedDispatchError,
  submitForOutcome,
  throwUnlessSucceeded,
  toTxOutcome,
} from '../outcome';
import type { TransactionResult } from '../types';

const api = fakeApi();
const C1 = '0x' + '11'.repeat(32);
const C2 = '0x' + '22'.repeat(32);

describe('toTxOutcome', () => {
  it('maps a successful extrinsic to success with the last AccountStateUpdated', () => {
    const events = [
      accountStateLeafInserted(4n),
      accountStateUpdated(4n, C1),
      accountStateUpdated(9n, C2),
      extrinsicSuccess(),
    ];
    expect(toTxOutcome({ stage: 'included', events }, api)).toEqual({
      kind: 'success',
      leafIndex: 9n,
      commitment: C2,
    });
  });

  it('maps a dispatch error in a block to refused, even with an event', () => {
    const events = [
      accountStateUpdated(4n, C1),
      extrinsicFailed('InvalidProof'),
    ];
    const outcome = toTxOutcome({ stage: 'included', events }, api);
    expect(outcome.kind).toBe('refused');
    expect(outcome.kind === 'refused' && outcome.error).toContain(
      'confidentialAssets.InvalidProof',
    );
  });

  it('maps a success without AccountStateUpdated to unknown', () => {
    const events = [accountStateLeafInserted(4n), extrinsicSuccess()];
    expect(toTxOutcome({ stage: 'included', events }, api).kind).toBe(
      'unknown',
    );
  });

  it('marks a refusal seen before finality', () => {
    const events = [extrinsicFailed()];
    expect(
      toTxOutcome({ stage: 'included', events, finalized: false }, api),
    ).toMatchObject({ kind: 'refused', beforeFinality: true });
    expect(toTxOutcome({ stage: 'included', events }, api)).not.toHaveProperty(
      'beforeFinality',
    );
  });

  it('maps never sent to refused and lost to unknown', () => {
    expect(toTxOutcome({ stage: 'notSent', error: 'Cancelled' }, api)).toEqual({
      kind: 'refused',
      error: 'Cancelled',
    });
    expect(
      toTxOutcome({ stage: 'lost', error: 'connection closed' }, api),
    ).toEqual({ kind: 'unknown', error: 'connection closed' });
  });
});

describe('classifySendError', () => {
  it('treats any error before signing as never sent', () => {
    expect(classifySendError('Cancelled', false)).toBe('notSent');
    expect(classifySendError('Abnormal Closure', false)).toBe('notSent');
  });

  it('treats a pool refusal after signing as never sent', () => {
    expect(
      classifySendError('1010: Invalid Transaction: Inability to pay', true),
    ).toBe('notSent');
    expect(classifySendError('1014: Priority is too low', true)).toBe(
      'notSent',
    );
  });

  it('treats other errors after signing as lost', () => {
    expect(classifySendError('1013: Transaction Already Imported', true)).toBe(
      'lost',
    );
    expect(classifySendError('WebSocket is not connected', true)).toBe('lost');
    expect(classifySendError('something odd', true)).toBe('lost');
  });
});

describe('isUserRejection', () => {
  it('recognises wallet cancellations', () => {
    expect(isUserRejection('Cancelled')).toBe(true);
    expect(isUserRejection('Rejected by user')).toBe(true);
    expect(isUserRejection('1010: Invalid Transaction')).toBe(false);
    expect(isUserRejection(undefined)).toBe(false);
  });
});

describe('outcomeFromError', () => {
  it('uses the submission of a TransactionError', () => {
    const err = new TransactionError({ stage: 'lost', error: 'dropped' });
    expect(outcomeFromError(err, api).kind).toBe('unknown');
    const failed = new TransactionError({
      stage: 'included',
      events: [extrinsicFailed()],
    });
    expect(outcomeFromError(failed, api).kind).toBe('refused');
  });

  it('treats any other error as never sent', () => {
    expect(
      outcomeFromError(new Error('Please connect your wallet'), api),
    ).toEqual({
      kind: 'refused',
      error: 'Please connect your wallet',
    });
  });
});

describe('submitForOutcome', () => {
  const result = (events: TransactionResult['events']): TransactionResult => ({
    txHash: '0x01',
    blockHash: '0x02',
    blockNumber: 3,
    txIndex: 1,
    events,
  });

  it('returns the result and success outcome', async () => {
    const r = result([accountStateUpdated(7n, C1), extrinsicSuccess()]);
    const {
      outcome,
      result: got,
      error,
    } = await submitForOutcome(async () => r, api);
    expect(outcome).toEqual({ kind: 'success', leafIndex: 7n, commitment: C1 });
    expect(got).toBe(r);
    expect(error).toBeUndefined();
  });

  it('never throws, and returns the error', async () => {
    const err = new TransactionError({ stage: 'lost', error: 'timeout' });
    const { outcome, error } = await submitForOutcome(async () => {
      throw err;
    }, api);
    expect(outcome.kind).toBe('unknown');
    expect(error).toBe(err);
  });
});

describe('refusedDispatchError', () => {
  it('reads the module error of an included refusal', () => {
    const err = new TransactionError({
      stage: 'included',
      events: [extrinsicFailed('NotLastPendingAffirmation')],
      error: 'refused',
    });
    expect(refusedDispatchError(err, api)).toEqual({
      section: 'confidentialAssets',
      name: 'NotLastPendingAffirmation',
    });
  });

  it('is undefined for a never-sent, a lost and a non-transaction error', () => {
    expect(
      refusedDispatchError(
        new TransactionError({ stage: 'notSent', error: 'Cancelled' }),
        api,
      ),
    ).toBeUndefined();
    expect(
      refusedDispatchError(
        new TransactionError({ stage: 'lost', error: 'Disconnected' }),
        api,
      ),
    ).toBeUndefined();
    expect(refusedDispatchError(new Error('x'), api)).toBeUndefined();
    expect(
      refusedDispatchError(
        new TransactionError({
          stage: 'included',
          events: [extrinsicSuccess()],
        }),
        api,
      ),
    ).toBeUndefined();
  });

  it('is undefined for a non-module dispatch error', () => {
    const err = new TransactionError({
      stage: 'included',
      events: [
        fakeRecord({
          section: 'system',
          method: 'ExtrinsicFailed',
          data: { dispatchError: { isModule: false, isBadOrigin: true } },
        }),
      ],
      error: 'Bad origin',
    });
    expect(refusedDispatchError(err, api)).toBeUndefined();
  });

  it('is undefined when the registry cannot decode the module error', () => {
    const throwing = {
      ...api,
      registry: {
        findMetaError: () => {
          throw new Error('unknown');
        },
      },
    } as unknown as typeof api;
    const err = new TransactionError({
      stage: 'included',
      events: [extrinsicFailed('Whatever')],
    });
    expect(refusedDispatchError(err, throwing)).toBeUndefined();
  });
});

describe('throwUnlessSucceeded', () => {
  it('returns for a success', () => {
    expect(() =>
      throwUnlessSucceeded({
        kind: 'success',
        leafIndex: 1n,
        commitment: '0x',
      }),
    ).not.toThrow();
  });

  it('throws the submission error when refused, or one with the outcome copy', () => {
    const cause = new Error('wallet said no');
    expect(() =>
      throwUnlessSucceeded({ kind: 'refused', error: 'x' }, cause),
    ).toThrow(cause);
    expect(() => throwUnlessSucceeded({ kind: 'refused', error: 'x' })).toThrow(
      'x',
    );
    expect(() => throwUnlessSucceeded({ kind: 'refused' })).toThrow(
      'Transaction refused',
    );
  });

  it('throws TransactionOutcomeUnknownError when unknown, whatever the error', () => {
    expect(() =>
      throwUnlessSucceeded({ kind: 'unknown', error: 'lost' }, new Error('e')),
    ).toThrow(TransactionOutcomeUnknownError);
  });
});

describe('ChainRefusedError', () => {
  const refusal = { section: 'confidentialAssets', name: 'InvalidProof' };
  const cause = new Error('Refused (confidentialAssets.InvalidProof)');

  it('is the base of the three refusal errors, which keep their names and fields', () => {
    const leg = new LegProofRefusedError('senderAffirmation', refusal, cause);
    const instant = new InstantSettlementRefusedError(
      refusal,
      '0x01',
      [],
      cause,
    );
    const admin = new AssetAdminRefusedError('NotAssetOwner', cause);
    for (const e of [leg, instant, admin]) {
      expect(e).toBeInstanceOf(ChainRefusedError);
      expect(e.section).toBe('confidentialAssets');
      expect(e.cause).toBe(cause);
    }
    expect([leg.name, instant.name, admin.name]).toEqual([
      'LegProofRefusedError',
      'InstantSettlementRefusedError',
      'AssetAdminRefusedError',
    ]);
    expect(leg.message).toBe(cause.message);
    expect(leg.dispatchError).toBe('InvalidProof');
    expect(leg.kind).toBe('senderAffirmation');
    expect(instant.message).toBe(cause.message);
    expect(instant.settlementRef).toBe('0x01');
    expect(admin.dispatchError).toBe('NotAssetOwner');
    expect(admin.message).toBe(
      'The chain refused this with confidentialAssets.NotAssetOwner. Nothing changed; the fee was paid.',
    );
  });
});
