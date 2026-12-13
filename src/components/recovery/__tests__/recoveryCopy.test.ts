import { describe, expect, it } from 'vitest';
import type { FindingView } from '../recoveryCopy';
import {
  RECOVERY_INTRO,
  RECOVERY_TITLE,
  checkLine,
  foundResult,
  notFoundResult,
  prunedMessage,
  recoveredChainRows,
  registrationLine,
  sourceLines,
  transfersLines,
  updatesLine,
} from '../recoveryCopy';

const found = (
  extra: Partial<Extract<FindingView, { kind: 'found' }>> = {},
): Extract<FindingView, { kind: 'found' }> => ({
  kind: 'found',
  relation: 'none',
  replayed: 5,
  replayedFrom: { indexer: 5, chain: 0 },
  sourcesUsed: ['indexer'],
  finalizedBlock: 1234,
  startedFrom: 'registration',
  startLeafIndex: '99',
  commitment: '0x' + 'c1'.repeat(32),
  nullifier: '0xabcd' + '00'.repeat(30),
  leafIndex: '120',
  balance: '1028',
  ...extra,
});

describe('recoveryCopy', () => {
  it('titles and intros', () => {
    expect(RECOVERY_TITLE).toEqual({
      recover: 'Recover balances',
      verify: 'Verify state',
    });
    expect(RECOVERY_INTRO.recover).toBe(
      'Your balance is not stored on the chain. The chain stores a commitment to it, and a public record of each change. Your key can recompute every one of those commitments, so this browser can rebuild the state and check it step by step.',
    );
    expect(RECOVERY_INTRO.verify).toBe(
      'This rebuilds each state from your key and the chain, from its registration, and compares it with the one saved on this device. Nothing is changed.',
    );
  });

  it('the source line', () => {
    expect(sourceLines({ indexerReady: true, chainOnly: false })).toEqual([
      'Using the indexer to find your updates, and the chain to check each one.',
    ]);
    expect(
      sourceLines({ indexerReady: true, chainOnly: false, blocksBehind: 40 }),
    ).toEqual([
      'Using the indexer to find your updates, and the chain to check each one.',
      'The indexer is 40 blocks behind; the chain fills in the rest.',
    ]);
    expect(sourceLines({ indexerReady: false, chainOnly: false })).toEqual([
      "No indexer: reading the chain's public events directly. Slower.",
    ]);
  });

  it('the registration line, from the registration or the saved state', () => {
    expect(registrationLine(found())).toEqual({
      text: 'Leaf #99 holds the commitment your key derives.',
      captions: [
        "Read from the chain: this account's registration for the asset, and the identity it is linked to. Leaf #99 holds the commitment your key derives.",
      ],
    });
    expect(registrationLine(found({ startedFrom: 'local' })).text).toBe(
      'Starting from the state saved on this device (leaf #99).',
    );
  });

  it('mentions the indexer only when the indexer was used', () => {
    const viaIndexer = updatesLine(
      found({
        replayedFrom: { indexer: 4, chain: 1 },
        sourcesUsed: ['indexer', 'chain'],
      }),
    );
    expect(viaIndexer.text).toBe(
      '5 updates replayed (4 from the indexer, 1 from the chain). Each one produced the commitment the chain stored.',
    );
    expect(viaIndexer.captions).toContain(
      "To find your updates, this browser asks the indexer for groups of updates by the first two bytes of their nullifier, never for a nullifier itself. Whoever runs the indexer can see which groups were asked for; taken in sequence, they can let the operator link this account's updates to each other.",
    );
    expect(viaIndexer.captions).toContain(
      "The indexer is not sent this account's key.",
    );
    const chainOnly = updatesLine(
      found({ replayedFrom: { indexer: 0, chain: 5 }, sourcesUsed: ['chain'] }),
    );
    expect(chainOnly.text).toBe(
      '5 updates replayed (5 from the chain). Each one produced the commitment the chain stored.',
    );
    expect(chainOnly.captions.join(' ')).not.toMatch(
      /indexer is|asks the indexer/,
    );
    expect(chainOnly.captions).toContain(
      "Without the indexer, this browser reads the public events of every block in which any account's state changed after this state's starting leaf, and picks out yours here.",
    );
    for (const line of [viaIndexer, chainOnly]) {
      expect(line.captions).toContain(
        'For each transfer you took part in, the encrypted leg is read to decrypt its amount here. With the chain only, the node sees which legs are read, as it does when you open a transfer.',
      );
      expect(line.captions).toContain(
        'Each update is applied only if the commitment it leads to is the one the chain stored at that leaf. A wrong amount, from the indexer or anywhere else, would not match.',
      );
    }
  });

  it('the check line', () => {
    expect(checkLine(found())).toEqual({
      text: "As of finalized block #1234: the nullifier is not spent, and leaf #120 is this state's commitment.",
      captions: [
        "As of finalized block #1234, the chain has not recorded this state's nullifier, and leaf #120 holds its commitment. So this is the account's current state.",
        "The node you are connected to sees this account's key (to list its registrations) and is asked for the leaf of each of this account's updates, to check it. Its operator can link the key to those updates, with or without the indexer. Spent checks send only the first two bytes of a nullifier and download the whole group.",
      ],
    });
  });

  describe('results of a found state', () => {
    it('saved', () => {
      expect(
        foundResult(found(), { kind: 'saved' }, 'recover', '10.28'),
      ).toMatchObject({
        label: 'Recovered',
        message:
          'Recovered. Balance: 10.28. This state is now saved on this device.',
      });
    });
    it('verified, and verified with a pending update', () => {
      expect(
        foundResult(
          found({ relation: 'same' }),
          { kind: 'kept' },
          'verify',
          '1',
        ).message,
      ).toBe(
        'Verified. The state saved on this device is the one the chain holds.',
      );
      expect(
        foundResult(
          found({ relation: 'same-with-pending' }),
          { kind: 'kept' },
          'recover',
          '1',
        ).message,
      ).toBe(
        'Verified. One update from this device is still waiting for its outcome and is left as it is.',
      );
    });
    it('behind, in verify mode, with Recover', () => {
      const r = foundResult(
        found({ relation: 'behind', behindBy: 3 }),
        { kind: 'kept' },
        'verify',
        '1',
      );
      expect(r.message).toBe(
        'The state saved on this device is 3 updates behind the chain.',
      );
      expect(r.offerRecover).toBe(true);
    });
    it('no state and unusable state, in verify mode, with Recover', () => {
      expect(
        foundResult(found(), { kind: 'kept' }, 'verify', '1'),
      ).toMatchObject({
        label: 'No state on this device',
        offerRecover: true,
      });
      expect(
        foundResult(
          found({ relation: 'unusable' }),
          { kind: 'kept' },
          'verify',
          '1',
        ),
      ).toMatchObject({
        label: "Saved state can't be read",
        offerRecover: true,
      });
    });
    it('confirm for a held update', () => {
      const r = foundResult(
        found({ relation: 'behind-with-held', behindBy: 1 }),
        { kind: 'needs-confirmation', danger: false },
        'recover',
        '1',
      );
      expect(r.confirm).toEqual({
        danger: false,
        text: 'This device still holds an update for this asset whose outcome it never learned. The chain shows another update spent that state, so the held update can no longer be included. Recovering replaces the saved state and drops the held update.',
      });
    });
    it('confirm for a held update that is a proof handed over', () => {
      const r = foundResult(
        found({ relation: 'behind-with-held', behindBy: 1 }),
        { kind: 'needs-confirmation', danger: false },
        'recover',
        '1',
        'Bob',
      );
      expect(r.confirm).toEqual({
        danger: false,
        text: 'This device holds a proof for this asset that was handed to Bob and has not been submitted. Recovering replaces the saved state. If the proof is submitted later, recover again.',
      });
      expect(
        foundResult(
          found({ relation: 'behind-with-held', behindBy: 1 }),
          undefined,
          'verify',
          '1',
          'Bob',
        ).message,
      ).toContain('handed to Bob');
    });
    it('confirm with danger', () => {
      const r = foundResult(
        found({ relation: 'ahead-or-foreign' }),
        { kind: 'needs-confirmation', danger: true },
        'recover',
        '1',
      );
      expect(r.confirm).toEqual({
        danger: true,
        text: "The state saved on this device is not one that recovery found on the chain's path for this account. It may be newer than the finalized chain, or belong to another network. Replacing it cannot be undone. Replace it only if you are sure this device's state is wrong.",
      });
    });
    it('changed meanwhile, and in use', () => {
      expect(
        foundResult(found(), { kind: 'changed-meanwhile' }, 'recover', '1')
          .message,
      ).toBe(
        'The saved state changed while recovery ran, so nothing was written. Run it again.',
      );
      expect(
        foundResult(found(), { kind: 'in-use' }, 'recover', '1').message,
      ).toBe(
        'An action is using this state right now, so nothing was written. Run it again once it has finished.',
      );
    });
  });

  describe('could not finish', () => {
    const incomplete = (
      reason: Extract<FindingView, { kind: 'incomplete' }>['reason'],
      extra: Partial<Extract<FindingView, { kind: 'incomplete' }>> = {},
    ) => notFoundResult({ kind: 'incomplete', reason, replayed: 0, ...extra });

    it('history-pruned', () => {
      expect(
        incomplete('history-pruned', {
          pruned: { oldestStateBlock: 9000, missingLeaves: '12' },
        }).message,
      ).toBe(
        "This node no longer holds the chain's history before block #9000. The next change to this state is among the 12 leaves the account tree gained before then. Connect to a node that keeps history (an archive node) or use an indexer.",
      );
    });
    it('no-update-found', () => {
      expect(incomplete('no-update-found').message).toBe(
        'The chain shows this state was spent, but no record of that change could be found. Nothing was saved.',
      );
    });
    it('row-refused', () => {
      expect(
        incomplete('row-refused', { detail: 'CommitmentMismatch' }).message,
      ).toBe(
        'Recovery stopped at an update that does not lead to the commitment the chain stored (CommitmentMismatch). Nothing was saved.',
      );
    });
    it('budgets', () => {
      expect(incomplete('read-budget')).toMatchObject({
        message:
          'This is taking more reading than one run allows (more than 60,000 reads of the node). Progress is kept while this dialog is open.',
        resumable: true,
      });
      expect(incomplete('update-budget').resumable).toBe(true);
      const leaves = incomplete('too-many-leaves');
      expect(leaves.message).toMatch(
        /An indexer is needed for a history this long\.$/,
      );
      expect(leaves.resumable).toBeUndefined();
    });
    it('locked', () => {
      expect(incomplete('locked')).toMatchObject({
        message:
          'The account locked before recovery finished. Progress is kept: continue to enter the password again.',
        resumable: true,
      });
    });
    it('registration findings', () => {
      expect(notFoundResult({ kind: 'registration-mismatch' }).message).toBe(
        "This account's registration can't be re-derived from this key (it was registered with another identity or counter), so its state can't be recovered here.",
      );
      expect(notFoundResult({ kind: 'registration-too-far' }).message).toBe(
        "This account's registration is further back in the chain's account leaves than this app reads (65,536), so recovery can't start from it.",
      );
      expect(notFoundResult({ kind: 'not-registered' }).message).toBe(
        'The chain has no registration of this account for the asset.',
      );
    });
  });

  it('what the chain sees', () => {
    expect(recoveredChainRows(found())).toEqual([
      { label: 'Commitment', value: '0x' + 'c1'.repeat(32), mono: true },
      { label: 'Leaf index', value: '120' },
      { label: 'Nullifier', value: '0xabcd' + '00'.repeat(30), mono: true },
      { label: 'Nullifier on chain', value: 'Not spent (block #1234)' },
      {
        label: 'Asked of the node (first 2 bytes)',
        value: '0xabcd',
        mono: true,
      },
    ]);
  });

  it('the transfers line', () => {
    expect(
      transfersLines({
        scanned: 40,
        mine: 1,
        chainOnly: false,
        complete: true,
      }),
    ).toEqual([
      'Checked 40 open transfer legs with your key, without decrypting amounts; 1 is yours. Open them on the Transfers page.',
    ]);
    expect(
      transfersLines({
        scanned: 5000,
        mine: 2,
        chainOnly: true,
        complete: false,
      }),
    ).toEqual([
      'Checked 5,000 open transfer legs with your key, without decrypting amounts; 2 are yours. Open them on the Transfers page.',
      'Read from the chain: every open transfer leg, the same request for every user.',
      'There are more open transfer legs than this scan reads (5,000): some of yours may not be listed.',
    ]);
    expect(
      transfersLines({
        scanned: 0,
        mine: 0,
        chainOnly: false,
        complete: true,
        known: 11,
      }),
    ).toEqual([
      "Checked 0 new open transfer legs since this device's last scan, with your key and without decrypting amounts; 0 are yours. This device now lists 11 legs of yours: open them on the Transfers page.",
    ]);
  });

  it('says how far behind a replaced state was', () => {
    expect(
      foundResult(
        found({ relation: 'behind', behindBy: 2 }),
        { kind: 'saved' },
        'recover',
        '7',
      ).message,
    ).toBe(
      'Recovered. Balance: 7. This state is now saved on this device. The state it replaced was 2 updates behind the chain.',
    );
  });

  it('words history-pruned without a leaf count when there is none', () => {
    expect(prunedMessage({ oldestStateBlock: 77, missingLeaves: '0' })).toBe(
      "This node no longer holds the chain's history before block #77. The next change to this state is older than that. Connect to a node that keeps history (an archive node) or use an indexer.",
    );
  });

  it('says when there was nothing to replay', () => {
    expect(
      updatesLine({
        replayed: 0,
        replayedFrom: { indexer: 0, chain: 0 },
        sourcesUsed: ['indexer'],
      }),
    ).toEqual({
      text: 'No updates to replay: the chain has recorded no change since this starting state.',
      captions: [
        "To find your updates, this browser asks the indexer for groups of updates by the first two bytes of their nullifier, never for a nullifier itself. Whoever runs the indexer can see which groups were asked for; taken in sequence, they can let the operator link this account's updates to each other.",
        "The indexer is not sent this account's key.",
      ],
    });
    expect(
      updatesLine({
        replayed: 0,
        replayedFrom: { indexer: 0, chain: 0 },
        sourcesUsed: [],
      }).captions,
    ).toEqual([
      'The check below showed this state is already the current one, so no source was asked for updates.',
    ]);
  });
});
