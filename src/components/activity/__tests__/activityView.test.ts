import type { ActivityRow } from '@/services/confidential/accountHistory';
import { formatAmount } from '@/utils/tokenAmount';
import { describe, expect, it } from 'vitest';
import {
  activityRecord,
  compareWalkToLocal,
  rowTitle,
  signedAmount,
} from '../activityView';

describe('rowTitle', () => {
  it.each([
    ['AccountAssetRegistration', 'Registered'],
    ['AssetMinting', 'Minted'],
    ['SenderAffirmation', 'Sent (affirmed)'],
    ['ReceiverAffirmation', 'Incoming (affirmed)'],
    ['ReceiverClaim', 'Received (claimed)'],
    ['InstantSenderAffirmation', 'Sent and settled'],
    ['InstantReceiverAffirmation', 'Received and settled'],
    ['SenderUpdateCounter', 'Finished sending'],
    ['SenderRevertAffirmation', 'Took back amount'],
    ['ReceiverRevertAffirmation', 'Released affirmation'],
  ])('%s is "%s"', (kind, title) => {
    expect(rowTitle(kind)).toBe(title);
  });
});

describe('signedAmount', () => {
  it('signs by direction, with the asset decimals', () => {
    // Thousands separators follow UI_STYLE.amountGrouping (tested in uiStyle.test.ts).
    expect(signedAmount('100050', 'in', 2)).toBe(
      `+${formatAmount('100050', 2)}`,
    );
    expect(signedAmount('3', 'out', 0)).toBe('−3');
    expect(signedAmount('3', 'none', 0)).toBe('3');
    expect(signedAmount(null, 'none', 0)).toBe('–');
  });
});

describe('compareWalkToLocal', () => {
  const base = {
    walkCommitment: '0xaa',
    end: 'latest' as const,
    local: { commitment: '0xAA', hasPending: false },
    indexerLevel: 'synced' as const,
    blocksBehind: 0,
  };

  it('no saved state', () => {
    expect(compareWalkToLocal({ ...base, local: null }).result).toBe(
      'no-local-state',
    );
  });
  it('matches', () => {
    expect(compareWalkToLocal(base)).toEqual({
      result: 'matches',
      line: 'Complete: this list ends at the state saved on this device.',
    });
  });
  it('indexer behind', () => {
    expect(
      compareWalkToLocal({
        ...base,
        walkCommitment: '0xbb',
        indexerLevel: 'behind',
        blocksBehind: 12,
      }).line,
    ).toBe(
      'The indexer is 12 blocks behind, so the newest updates may be missing.',
    );
  });
  it('local pending', () => {
    expect(
      compareWalkToLocal({
        ...base,
        walkCommitment: '0xbb',
        local: { commitment: '0xaa', hasPending: true },
      }).result,
    ).toBe('local-pending');
  });
  it('differs', () => {
    expect(compareWalkToLocal({ ...base, walkCommitment: '0xbb' }).result).toBe(
      'differs',
    );
  });
  it('stopped', () => {
    expect(
      compareWalkToLocal({
        ...base,
        end: { stopped: 'CommitmentMismatch', atUpdateId: '0000001210' },
      }).line,
    ).toBe(
      "The list stops at update 0000001210: applied with the indexer's data, it doesn't lead to the commitment the chain stored (CommitmentMismatch).",
    );
  });
  it('stopped by the chain check, or for a reason that is not a commitment', () => {
    const line = (stopped: string) =>
      compareWalkToLocal({ ...base, end: { stopped, atUpdateId: '7' } }).line;
    expect(line('NotTheChainsCommitment')).toContain(
      'not the one the chain stored at that leaf',
    );
    expect(line('NotAParty')).toContain('this key cannot decrypt its leg');
    expect(line('Whatever')).toContain('it could not be applied (Whatever)');
  });
});

describe('activityRecord', () => {
  const base: ActivityRow = {
    updateId: 'u1',
    kind: 'InstantReceiverAffirmation',
    direction: 'in',
    amount: '5',
    balanceAfter: '5',
    counterAfter: 0,
    block: 40,
    atMs: 0,
    final: true,
    extrinsicHash: '0xee',
    call: 'execute_instant_settlement',
    public: {
      nullifier: '0x' + 'aa'.repeat(32),
      commitment: '0x' + 'bb'.repeat(32),
      leafIndex: '7',
      legBytesLength: 650,
      mintAmount: null,
    },
    leg: {
      settlementId: '0x' + '77'.repeat(32),
      legId: 0,
      settlementStatus: 'Finalized',
      memo: null,
      counterpartyEncryptionKey: null,
      amount: '5',
    },
  };

  it('builds an indexer record: the bundling call, the leg, no signer', () => {
    const record = activityRecord(base)!;
    expect(record.envelope).toMatchObject({
      call: 'executeInstantSettlement',
      source: 'indexer',
      txHash: '0xee',
      blockNumber: 40,
      signer: null,
      fee: null,
    });
    expect(record.updates[0]).toMatchObject({
      kind: 'InstantReceiverAffirmation',
      legRef: { settlementId: base.leg!.settlementId, legId: 0 },
      matches: null,
      event: { leafIndex: '7' },
    });
  });

  it('falls back to the kind’s own call, and gives null for an unknown kind', () => {
    expect(activityRecord({ ...base, call: null })!.envelope.call).toBe(
      'instantReceiverAffirmation',
    );
    expect(activityRecord({ ...base, kind: 'Mystery' })).toBeNull();
  });
});
