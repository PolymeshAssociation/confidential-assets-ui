import {
  OUTCOME_PENDING_MESSAGE,
  STALE_STATE_MESSAGE,
} from '@/services/confidential/stateErrors';
import type { StateHealthView } from '@/services/confidential/stateHealth';
import { describe, expect, it } from 'vitest';
import { CHAIN_NOTE, stateHealthCopy } from '../stateHealthCopy';

const N = '0x27f4' + 'ab'.repeat(30);
const C = '0x' + 'c1'.repeat(32);
const C_NEXT = '0x' + 'c2'.repeat(32);
const BLOCK_MS = 6000;

const view = (over: Partial<StateHealthView>): StateHealthView => ({
  assetId: '7',
  status: 'current',
  resolution: 'none',
  sight: {
    nullifier: N,
    nullifierSpent: false,
    commitment: C,
    checkedAtBlock: 1000,
  },
  ...over,
});

describe('stateHealthCopy', () => {
  it('says the state is being checked for an unknown outcome not checked yet', () => {
    const copy = stateHealthCopy('pendingUnknown', undefined, BLOCK_MS);
    expect(copy).toMatchObject({
      badge: 'Outcome unknown',
      color: 'yellow',
      message: OUTCOME_PENDING_MESSAGE,
    });
    expect(copy.message).toBe(
      "Outcome unknown. The last transaction for this asset may have landed, so its saved state is kept and can't be spent yet. It is being checked against the chain.",
    );
  });

  it('gives the era end block and the ETA while the transaction can still land', () => {
    const copy = stateHealthCopy(
      'pendingUnknown',
      view({ status: 'pending', waitingFor: 'eraEnd', discardAtBlock: 1031 }),
      BLOCK_MS,
    );
    // 31 blocks × 6 s = 186 s → 3.1 min → about 4 minutes.
    expect(copy.message).toBe(
      "Outcome unknown. Not on chain as of block #1000. It can still land until block #1031 (about 4 minutes). If it hasn't by then, the pending update is dropped and the balance stays as it was.",
    );
    expect(copy.badge).toBe('Outcome unknown');
    expect(copy.color).toBe('yellow');
  });

  it('rounds an ETA under a minute to "less than a minute", and one minute to singular', () => {
    expect(
      stateHealthCopy(
        'pendingUnknown',
        view({ status: 'pending', waitingFor: 'eraEnd', discardAtBlock: 1000 }),
        BLOCK_MS,
      ).message,
    ).toContain('(less than a minute)');
    expect(
      stateHealthCopy(
        'pendingUnknown',
        view({ status: 'pending', waitingFor: 'eraEnd', discardAtBlock: 1010 }),
        BLOCK_MS,
      ).message,
    ).toContain('(about 1 minute)');
  });

  it('offers to register again for a registration with no era end', () => {
    expect(
      stateHealthCopy(
        'pendingUnknown',
        view({ status: 'pending', waitingFor: 'eraEnd' }),
        BLOCK_MS,
      ).message,
    ).toBe(
      'Outcome unknown. This registration is not on chain as of block #1000. You can register again or remove the saved state.',
    );
  });

  it('gives the proof age for an update without an era end', () => {
    expect(
      stateHealthCopy(
        'pendingUnknown',
        view({
          status: 'pending',
          waitingFor: 'proofExpiry',
          proofMaxAgeMs: 172_800_000,
        }),
        BLOCK_MS,
      ).message,
    ).toBe(
      "Outcome unknown. Not on chain as of block #1000. This device doesn't know when the transaction expires, so the pending update is kept until its proof expires (up to 48 hours after it was built).",
    );
  });

  it("says a spent state's leaf below the scan window can't be found", () => {
    expect(
      stateHealthCopy(
        'pendingUnknown',
        view({
          status: 'pending',
          waitingFor: 'scan',
          sight: {
            nullifier: N,
            nullifierSpent: true,
            commitment: C,
            checkedAtBlock: 1000,
          },
        }),
        BLOCK_MS,
      ).message,
    ).toBe(
      "The chain shows this state was spent, but its new leaf is older than the last 65,536 leaves this check reads, so this check can't find it, and checking again won't help. Nothing was changed. Recover rebuilds the state from your key and the chain instead.",
    );
  });

  it("says a registration's leaf below the scan window can't be found", () => {
    expect(
      stateHealthCopy(
        'pendingUnknown',
        view({ status: 'pending', waitingFor: 'scan' }),
        BLOCK_MS,
      ).message,
    ).toBe(
      "The chain has this registration, but its leaf is older than the last 65,536 leaves this check reads, so this check can't find it, and checking again won't help. Nothing was changed. Recover rebuilds the state from your key and the chain instead.",
    );
  });

  it('shows "Resync needed" for a stale state', () => {
    for (const copy of [
      stateHealthCopy('stale', undefined, BLOCK_MS),
      stateHealthCopy('ok', view({ status: 'stale' }), BLOCK_MS),
    ]) {
      expect(copy).toMatchObject({
        badge: 'Resync needed',
        color: 'red',
        message: STALE_STATE_MESSAGE,
      });
    }
    expect(STALE_STATE_MESSAGE).toBe(
      "Resync needed. The chain shows this state was already spent by a transaction this device doesn't hold (another device, or a restored backup). Proofs are blocked so nothing is built from an old balance. Recover brings this device up to date.",
    );
  });

  it('says a failed check left the state as it is', () => {
    const copy = stateHealthCopy(
      'pendingUnknown',
      view({ status: 'unchecked', error: 'disconnected', sight: undefined }),
      BLOCK_MS,
    );
    expect(copy.message).toBe(
      "Couldn't check this state against the chain (disconnected). It was left as it is.",
    );
    expect(copy.color).toBe('gray');
    expect(copy.badge).toBe('Outcome unknown');
  });

  it('says a healthy state is up to date as of the block checked', () => {
    const copy = stateHealthCopy('ok', view({}), BLOCK_MS);
    expect(copy.badge).toBeUndefined();
    expect(copy.color).toBe('green');
    expect(copy.message).toBe(
      "Up to date: the chain has not recorded this state's nullifier as of block #1000.",
    );
  });

  it('shows the nullifier and whether it is spent for a healthy state', () => {
    const copy = stateHealthCopy('ok', view({}), BLOCK_MS);
    expect(copy.chainRows).toEqual([
      { label: 'Nullifier', value: N, mono: true },
      {
        label: 'Nullifier on chain',
        value: 'Not spent (finalized block #1000)',
      },
      {
        label: 'Asked of the node (first 2 bytes)',
        value: '0x27f4',
        mono: true,
      },
      { label: 'Commitment', value: C, mono: true },
    ]);
    expect(copy.chainNote).toBe(CHAIN_NOTE);
  });

  it('shows the next commitment and its leaf for a pending update', () => {
    const rows = stateHealthCopy(
      'pendingUnknown',
      view({
        status: 'pending',
        waitingFor: 'eraEnd',
        discardAtBlock: 1010,
        sight: {
          nullifier: N,
          nullifierSpent: true,
          commitment: C,
          pendingCommitment: C_NEXT,
          pendingLeafIndex: '42',
          checkedAtBlock: 1000,
        },
      }),
      BLOCK_MS,
    ).chainRows;
    expect(rows).toContainEqual({
      label: 'Next commitment',
      value: C_NEXT,
      mono: true,
    });
    expect(rows).toContainEqual({
      label: 'Next commitment on chain',
      value: 'Leaf 42',
    });
    expect(rows).toContainEqual({
      label: 'Nullifier on chain',
      value: 'Spent (finalized block #1000)',
    });
  });

  it("shows the saved state's hashes before the first check", () => {
    const copy = stateHealthCopy('ok', undefined, BLOCK_MS, {
      nullifier: N,
      commitment: C,
    });
    expect(copy.message).toBe('Not checked against the chain yet.');
    expect(copy.chainRows[1]).toEqual({
      label: 'Nullifier on chain',
      value: 'Not checked yet',
    });
  });

  describe('a proof handed over to another submitter', () => {
    const given = {
      submitter: 'Bob',
      ref: '0xabcd…1234',
      time: '14:05, 13 Dec',
    };
    const ROW =
      'Proof handed over. A proof spending this balance was given to Bob for transfer 0xabcd…1234. The balance is kept as it is until the chain shows the transfer, or the proof expires (about 14:05, 13 Dec).';

    it('replaces "Outcome unknown" before a check', () => {
      expect(
        stateHealthCopy(
          'pendingUnknown',
          undefined,
          BLOCK_MS,
          undefined,
          given,
        ),
      ).toMatchObject({
        badge: 'Proof handed over',
        color: 'yellow',
        message: ROW,
      });
    });

    it('while the check waits for the proof to expire', () => {
      expect(
        stateHealthCopy(
          'pendingUnknown',
          view({
            status: 'pending',
            waitingFor: 'proofExpiry',
            proofMaxAgeMs: 172_800_000,
          }),
          BLOCK_MS,
          undefined,
          given,
        ),
      ).toMatchObject({ badge: 'Proof handed over', message: ROW });
    });

    it('a stale state still says resync', () => {
      expect(
        stateHealthCopy('stale', undefined, BLOCK_MS, undefined, given).badge,
      ).toBe('Resync needed');
    });
  });
});
