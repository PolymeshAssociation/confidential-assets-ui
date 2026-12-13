import type { LegStatus } from '@/types/settlement';
import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it } from 'vitest';
import type { LegChainFacts } from '../legPrechecks';
import {
  InstantAffirmationUnavailableError,
  RevertUnavailableError,
  assertInstantAffirmable,
  assertRevertable,
  instantUnavailableReason,
  queryLegChainFacts,
  revertUnavailableReason,
} from '../legPrechecks';

const facts = (f: Partial<LegChainFacts>): LegChainFacts => ({
  settlementStatus: 'Pending',
  pendingAffirmations: 1,
  partyStatus: 'Pending',
  ...f,
});

const option = <T>(value: T | undefined) =>
  value === undefined
    ? { isSome: false, unwrap: () => undefined }
    : { isSome: true, unwrap: () => ({ type: value }) };

/** A fake api answering the three reads at a block, and recording the party asked for. */
function fakeApi(chain: {
  settlement?: string;
  pending: number;
  statuses: Partial<Record<'Sender' | 'Receiver', LegStatus>>;
}) {
  const asked: { at?: string; party?: unknown; legId?: unknown }[] = [];
  const api = {
    rpc: { chain: { getHeader: async () => ({ hash: '0xbest' }) } },
    at: async (hash: string) => ({
      query: {
        confidentialAssets: {
          settlementState: async () => option(chain.settlement),
          settlementPendingAffirmations: async () => ({
            toNumber: () => chain.pending,
          }),
          legAffirmationStatus: async (
            _ref: string,
            legId: number,
            party: 'Sender' | 'Receiver',
          ) => {
            asked.push({ at: hash, party, legId });
            return option(chain.statuses[party]);
          },
        },
      },
    }),
  } as unknown as ApiPromise;
  return { api, asked };
}

describe('instantUnavailableReason', () => {
  it("ok only for a pending settlement with one pending affirmation that is this party's", () => {
    expect(instantUnavailableReason(facts({}))).toBeUndefined();
  });

  it('othersPending for a count of 2, and of 0', () => {
    expect(instantUnavailableReason(facts({ pendingAffirmations: 2 }))).toBe(
      'othersPending',
    );
    expect(instantUnavailableReason(facts({ pendingAffirmations: 0 }))).toBe(
      'othersPending',
    );
  });

  it("alreadyAffirmed when the party's status is Affirmed or Finalized", () => {
    for (const partyStatus of ['Affirmed', 'Finalized'] as const) {
      expect(instantUnavailableReason(facts({ partyStatus }))).toBe(
        'alreadyAffirmed',
      );
    }
  });

  it('notPending for Executed, Rejected, Finalized and a missing settlement', () => {
    for (const settlementStatus of [
      'Executed',
      'Rejected',
      'Finalized',
      undefined,
    ]) {
      expect(instantUnavailableReason(facts({ settlementStatus }))).toBe(
        'notPending',
      );
    }
  });

  it('a missing party status is not ok', () => {
    expect(
      instantUnavailableReason(facts({ partyStatus: undefined })),
    ).toBeDefined();
  });
});

describe('revertUnavailableReason', () => {
  it('ok for Pending and Rejected settlements when the party has Affirmed', () => {
    for (const settlementStatus of ['Pending', 'Rejected']) {
      expect(
        revertUnavailableReason({ settlementStatus, partyStatus: 'Affirmed' }),
      ).toBeUndefined();
    }
  });

  it('notAffirmed for Pending, alreadyFinal for Finalized, tooLate for Executed and a missing settlement', () => {
    expect(
      revertUnavailableReason({
        settlementStatus: 'Pending',
        partyStatus: 'Pending',
      }),
    ).toBe('notAffirmed');
    expect(
      revertUnavailableReason({
        settlementStatus: 'Rejected',
        partyStatus: undefined,
      }),
    ).toBe('notAffirmed');
    expect(
      revertUnavailableReason({
        settlementStatus: 'Rejected',
        partyStatus: 'Finalized',
      }),
    ).toBe('alreadyFinal');
    for (const settlementStatus of ['Executed', 'Finalized', undefined]) {
      expect(
        revertUnavailableReason({ settlementStatus, partyStatus: 'Affirmed' }),
      ).toBe('tooLate');
    }
  });

  it('reads the status of the party asked for', async () => {
    const { api, asked } = fakeApi({
      settlement: 'Pending',
      pending: 1,
      statuses: { Sender: 'Affirmed', Receiver: 'Pending' },
    });
    await expect(
      queryLegChainFacts(api, '0xref', 2, 'Sender'),
    ).resolves.toEqual({
      settlementStatus: 'Pending',
      pendingAffirmations: 1,
      partyStatus: 'Affirmed',
    });
    await expect(
      queryLegChainFacts(api, '0xref', 2, 'Receiver'),
    ).resolves.toMatchObject({ partyStatus: 'Pending' });
    expect(asked).toEqual([
      { at: '0xbest', party: 'Sender', legId: 2 },
      { at: '0xbest', party: 'Receiver', legId: 2 },
    ]);
  });
});

describe('assertInstantAffirmable and assertRevertable', () => {
  it('throw typed errors with the reason, and pass when the chain would accept', async () => {
    const { api } = fakeApi({
      settlement: 'Pending',
      pending: 2,
      statuses: { Sender: 'Affirmed', Receiver: 'Pending' },
    });
    const instant = assertInstantAffirmable(api, '0xref', 0, 'Receiver');
    await expect(instant).rejects.toBeInstanceOf(
      InstantAffirmationUnavailableError,
    );
    await expect(instant).rejects.toMatchObject({ reason: 'othersPending' });
    await expect(
      assertRevertable(api, '0xref', 0, 'Sender'),
    ).resolves.toBeUndefined();
    const revert = assertRevertable(api, '0xref', 0, 'Receiver');
    await expect(revert).rejects.toBeInstanceOf(RevertUnavailableError);
    await expect(revert).rejects.toMatchObject({
      reason: 'notAffirmed',
      party: 'Receiver',
    });
  });
});
