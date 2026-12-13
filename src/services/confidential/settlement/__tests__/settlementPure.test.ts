import { TransactionOutcomeUnknownError } from '@/services/transaction/outcome';
import { parseAssetId } from '@/utils/assetId';
import { describe, expect, it } from 'vitest';
import { SettlementOutcomeUnknownError } from '../createSettlement';
import {
  legDetailsFromDecrypted,
  toDecryptedLegResult,
} from '../decryptSettlement';
import { NotInvolvedInLegError, legCheck } from '../settlementHelpers';

const SENDER = '0x' + 'aa'.repeat(32);
const RECEIVER = '0x' + 'bb'.repeat(32);

describe('legDetailsFromDecrypted', () => {
  it('maps a sender leg with both keys and a bigint amount', () => {
    expect(
      legDetailsFromDecrypted(2, {
        role: 'Sender',
        sender: SENDER,
        receiver: RECEIVER,
        assetId: 7,
        amount: 250n,
      }),
    ).toEqual({
      legId: 2,
      assetId: '7',
      amount: '250',
      senderEncryptionKey: SENDER,
      receiverEncryptionKey: RECEIVER,
      roles: ['sender'],
    });
  });

  it('keeps a zero amount', () => {
    const details = legDetailsFromDecrypted(0, {
      role: 'Receiver',
      sender: SENDER,
      receiver: RECEIVER,
      assetId: 1,
      amount: 0n,
    });
    expect(details.amount).toBe('0');
    expect(details.roles).toEqual(['receiver']);
  });

  it('represents a hidden counterparty as null', () => {
    const asReceiver = legDetailsFromDecrypted(0, {
      role: 'Receiver',
      receiver: RECEIVER,
      assetId: 1,
      amount: 5n,
    });
    expect(asReceiver.senderEncryptionKey).toBeNull();
    expect(asReceiver.receiverEncryptionKey).toBe(RECEIVER);

    const asSender = legDetailsFromDecrypted(0, {
      role: 'Sender',
      sender: SENDER,
      assetId: 1,
      amount: 5n,
    });
    expect(asSender.receiverEncryptionKey).toBeNull();
    expect(asSender.roles).toEqual(['sender']);
  });

  it('takes the mediator index from roleIndex', () => {
    const details = legDetailsFromDecrypted(1, {
      role: 'Mediator',
      roleIndex: 3,
      sender: SENDER,
      receiver: RECEIVER,
      assetId: 1,
      amount: 5n,
    });
    expect(details.roles).toEqual(['mediator']);
    expect(details.mediatorIndex).toBe(3);
  });

  it('adds the mediator role of a party that also mediates', () => {
    const details = legDetailsFromDecrypted(
      0,
      {
        role: 'Sender',
        sender: SENDER,
        receiver: RECEIVER,
        assetId: 1,
        amount: 5n,
      },
      { mediatorIndex: 0 },
    );
    expect(details.roles).toEqual(['sender', 'mediator']);
    expect(details.mediatorIndex).toBe(0);
  });

  it('reports an auditor without a mediator index', () => {
    const details = legDetailsFromDecrypted(0, {
      role: 'Auditor',
      roleIndex: 1,
      sender: SENDER,
      receiver: RECEIVER,
      assetId: 1,
      amount: 5n,
    });
    expect(details.roles).toEqual(['auditor']);
    expect(details).not.toHaveProperty('mediatorIndex');
  });

  it('adds the receiver role on a self-transfer', () => {
    const details = legDetailsFromDecrypted(
      0,
      {
        role: 'Sender',
        sender: SENDER,
        receiver: SENDER,
        assetId: 1,
        amount: 5n,
      },
      { ownEncryptionKey: SENDER },
    );
    expect(details.roles).toEqual(['sender', 'receiver']);
  });
});

describe('toDecryptedLegResult', () => {
  const leg = legDetailsFromDecrypted(4, {
    role: 'Receiver',
    receiver: RECEIVER,
    assetId: 1,
    amount: 0n,
  });

  it('gives success with the leg roles', async () => {
    expect(
      await toDecryptedLegResult(4, async () => ({
        leg,
        decryptedAs: 'participant',
      })),
    ).toEqual({ status: 'success', legId: 4, leg, roles: ['receiver'] });
  });

  it('gives not-involved for NotInvolvedInLegError', async () => {
    expect(
      await toDecryptedLegResult(4, async () => {
        throw new NotInvolvedInLegError();
      }),
    ).toEqual({ status: 'not-involved', legId: 4 });
  });

  it('gives failed for any other error, without throwing', async () => {
    expect(
      await toDecryptedLegResult(4, async () => {
        throw new Error('DecryptFailed');
      }),
    ).toEqual({ status: 'failed', legId: 4, error: 'DecryptFailed' });
  });
});

describe('legCheck and parseAssetId', () => {
  it('checks a zero amount', () => {
    expect(legCheck('3', 0n)).toEqual({ assetId: 3, amount: 0n });
    expect(legCheck('3', 0)).toEqual({ assetId: 3, amount: 0 });
  });

  it('skips the amount check without an amount', () => {
    expect(legCheck('3')).toEqual({ assetId: 3 });
    expect(legCheck('3', null)).toEqual({ assetId: 3 });
  });

  it('rejects invalid asset IDs', () => {
    expect(parseAssetId(' 12 ')).toBe(12);
    for (const bad of ['', '-1', '1.5', 'abc', '4294967296', '0x10']) {
      expect(() => parseAssetId(bad)).toThrow(/Invalid asset ID/);
    }
  });
});

describe('SettlementOutcomeUnknownError', () => {
  it('is an unknown outcome that keeps the settlement reference', () => {
    const ref = '0x' + '01'.repeat(32);
    const cause = new TransactionOutcomeUnknownError('dropped');
    const err = new SettlementOutcomeUnknownError(ref, cause);
    expect(err).toBeInstanceOf(TransactionOutcomeUnknownError);
    expect(err.settlementRef).toBe(ref);
    expect(err.message).toBe(cause.message);
    expect(err.name).toBe('SettlementOutcomeUnknownError');
  });
});
