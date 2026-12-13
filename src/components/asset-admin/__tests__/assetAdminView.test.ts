import type { KeySetDiff } from '@/services/confidential/assetKeys';
import { hex32 } from '@/test/hex';
import { describe, expect, it } from 'vitest';
import {
  FROZEN_PICK_REASON,
  NO_SIGNER_TEXT,
  SHARED_KEY_TEXT,
  freezeBadge,
  freezeConfirmCopy,
  freezeControl,
  freezeNowText,
  freezeStatusLines,
  frozenPickReason,
  isAssetOwner,
  keyChangeLines,
  keySetNowText,
  keySetToForm,
  unknownOutcomeText,
  updateKeysBlockReason,
} from '../assetAdminView';

const DAY = 86_400_000;

describe('isAssetOwner', () => {
  it('compares hex case-insensitively; false without an identity', () => {
    expect(isAssetOwner(hex32('ab'), hex32('AB').replace('0X', '0x'))).toBe(
      true,
    );
    expect(isAssetOwner(hex32('ab'), hex32('cd'))).toBe(false);
    expect(isAssetOwner(null, hex32('ab'))).toBe(false);
    expect(isAssetOwner(undefined, hex32('ab'))).toBe(false);
  });
});

describe('freezeBadge', () => {
  it('null for null and undefined; Frozen for Issuer and Root, each with its tooltip', () => {
    expect(freezeBadge(null)).toBeNull();
    expect(freezeBadge(undefined)).toBeNull();
    expect(freezeBadge('Issuer')).toMatchObject({
      label: 'Frozen',
      color: 'blue',
      tooltip: expect.stringMatching(/^Frozen by the issuer/),
    });
    expect(freezeBadge('Root')).toMatchObject({
      label: 'Frozen',
      tooltip: expect.stringMatching(/^Frozen by the network \(Root\)/),
    });
  });

  it('the tooltip says a pre-freeze proof stays usable, with the window when it is known', () => {
    expect(freezeBadge('Issuer', 86_400_000)?.tooltip).toBe(
      'Frozen by the issuer: no new transfer of this asset can be built until it is unfrozen. A transfer proof built before the freeze can still be used for up to 24 hours.',
    );
    expect(freezeBadge('Root')?.tooltip).toBe(
      'Frozen by the network (Root): no new transfer of this asset can be built until Root unfreezes it. A transfer proof built before the freeze can still be used for a limited time.',
    );
  });
});

describe('freezeStatusLines', () => {
  it('Issuer and Root openings; the window sentence carries the formatted duration', () => {
    const issuer = freezeStatusLines('Issuer', DAY);
    expect(issuer[0]).toBe('Frozen by the issuer.');
    expect(freezeStatusLines('Root', DAY)[0]).toBe(
      'Frozen by the network (Root). Only Root can unfreeze it; the issuer cannot.',
    );
    expect(issuer[1]).toBe(
      'No new transfer of this asset can be built on the current asset tree. Transfers created before the freeze are not stopped: they can still be affirmed, settled and claimed.',
    );
    expect(issuer[2]).toBe(
      'Transfers hide which asset they move, so the chain enforces a freeze through the asset tree. A transfer proof built on a tree root from before the freeze is still accepted for up to 24 hours after the freeze.',
    );
    expect(issuer[3]).toBe(
      'Minting, registering for the asset and changing its auditors and mediators still work.',
    );
    expect(freezeStatusLines('Issuer', 60_000)[2]).toMatch(/up to 1 minute/);
  });
});

describe('freezeControl', () => {
  it('freeze when open, unfreeze for an issuer freeze, rootFrozen for Root, unknown for undefined, noAccount without a signer', () => {
    expect(freezeControl({ frozenBy: null, hasSigner: true })).toEqual({
      kind: 'freeze',
    });
    expect(freezeControl({ frozenBy: 'Issuer', hasSigner: true })).toEqual({
      kind: 'unfreeze',
    });
    expect(freezeControl({ frozenBy: 'Root', hasSigner: true })).toEqual({
      kind: 'rootFrozen',
      reason: 'Frozen by the network (Root). Only Root can change this.',
    });
    expect(freezeControl({ frozenBy: undefined, hasSigner: true })).toEqual({
      kind: 'unknown',
      reason: 'Could not read whether this asset is frozen.',
    });
    expect(freezeControl({ frozenBy: null, hasSigner: false })).toEqual({
      kind: 'noAccount',
      reason: NO_SIGNER_TEXT,
    });
  });
});

describe('freezeConfirmCopy', () => {
  it('freeze and unfreeze', () => {
    const freeze = freezeConfirmCopy(true, 'Euro', DAY);
    expect(freeze.title).toBe('Freeze transfers of Euro?');
    expect(freeze.confirm).toBe('Freeze transfers');
    expect(freeze.lines).toHaveLength(4);
    expect(freeze.lines[1]).toMatch(/up to 24 hours after the freeze/);
    expect(freeze.lines[3]).toBe(
      'Balances are not changed and no account is frozen.',
    );
    expect(freezeConfirmCopy(false, 'Euro', DAY)).toEqual({
      title: 'Unfreeze transfers of Euro?',
      lines: [
        'New transfers of this asset can be created again as soon as this is in a block. Nothing else changes.',
      ],
      confirm: 'Unfreeze transfers',
    });
  });
});

describe('frozenPickReason', () => {
  it('undefined unless frozen', () => {
    expect(frozenPickReason(null)).toBeUndefined();
    expect(frozenPickReason(undefined)).toBeUndefined();
    expect(frozenPickReason('Issuer')).toBe(FROZEN_PICK_REASON);
    expect(frozenPickReason('Root')).toBe(
      "This asset is frozen: this app can't build a new transfer of it until it is unfrozen.",
    );
  });
});

describe('keySetToForm', () => {
  it('local keys go to the selected lists, others to the manual lists', () => {
    const localA = hex32('AA').replace('0X', '0x');
    expect(
      keySetToForm(
        {
          auditors: [hex32('aa'), hex32('bb')],
          mediators: [
            { accountKey: hex32('01'), encryptionKey: hex32('cc') },
            { accountKey: hex32('02'), encryptionKey: hex32('dd') },
          ],
        },
        [{ encryptionPublicKey: localA }, { encryptionPublicKey: hex32('dd') }],
      ),
    ).toEqual({
      selectedAuditorKeys: [localA],
      auditors: [hex32('bb')],
      selectedMediatorKeys: [hex32('dd')],
      mediators: [hex32('cc')],
    });
  });
});

const diff = (over: Partial<KeySetDiff> = {}): KeySetDiff => ({
  auditors: { added: [], removed: [], kept: [] },
  mediators: { added: [], removed: [], kept: [] },
  changed: false,
  ...over,
});

describe('keyChangeLines', () => {
  it('one line per non-empty group; the root and balance lines always', () => {
    const always = [
      'A transfer proof built on a tree root from before the change still uses the old keys. The chain accepts such a proof for up to 24 hours after the change.',
      'Balances and account states are not changed. If the asset is frozen, it stays frozen.',
    ];
    expect(keyChangeLines(diff(), DAY)).toEqual(always);
    expect(
      keyChangeLines(
        diff({
          auditors: { added: ['a'], removed: ['b'], kept: [] },
          mediators: { added: [], removed: ['m'], kept: [] },
          changed: true,
        }),
        DAY,
      ),
    ).toEqual([
      "A removed auditor keeps access to transfers created while it was named. It can't read transfers created after the change.",
      'A removed mediator is still needed for transfers created while it was named: they wait for its decision, and it can still give it.',
      'A new auditor or mediator can read only transfers created after the change. A new mediator must accept each of them.',
      ...always,
    ]);
    expect(
      keyChangeLines(
        diff({
          mediators: { added: ['m'], removed: [], kept: [] },
          changed: true,
        }),
        DAY,
      ),
    ).toHaveLength(3);
  });
});

describe('updateKeysBlockReason', () => {
  it('shared key, no signer, nothing changed, then the role reason; undefined when clear', () => {
    const changed = diff({ changed: true });
    const args = {
      diff: changed,
      usesSharedKey: false,
      hasSigner: true,
      roleReason: undefined,
    };
    expect(
      updateKeysBlockReason({
        ...args,
        usesSharedKey: true,
        hasSigner: false,
        diff: diff(),
      }),
    ).toBe(SHARED_KEY_TEXT);
    expect(
      updateKeysBlockReason({ ...args, hasSigner: false, diff: diff() }),
    ).toBe(NO_SIGNER_TEXT);
    expect(
      updateKeysBlockReason({ ...args, diff: diff(), roleReason: 'role' }),
    ).toBe('Nothing changed.');
    expect(updateKeysBlockReason({ ...args, roleReason: 'role' })).toBe('role');
    expect(updateKeysBlockReason(args)).toBeUndefined();
  });
});

describe('unknownOutcomeText', () => {
  it('names the state read from the chain', () => {
    expect(unknownOutcomeText('freeze', freezeNowText('Issuer'))).toBe(
      'The outcome of this transaction is unknown: it may still be included. The chain now shows: the asset is frozen by the issuer. Check again before repeating it.',
    );
    expect(unknownOutcomeText('unfreeze', freezeNowText(null))).toMatch(
      /shows: the asset is not frozen\./,
    );
    expect(
      unknownOutcomeText(
        'updateKeys',
        keySetNowText({
          auditors: ['a'],
          mediators: [
            { accountKey: 'x', encryptionKey: 'y' },
            { accountKey: 'z', encryptionKey: 'w' },
          ],
        }),
      ),
    ).toMatch(/shows: the asset has 1 auditor and 2 mediators\./);
  });
});
