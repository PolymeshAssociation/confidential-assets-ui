import type {
  AssetRoleClaims,
  AssetRoleRow,
  RequiredClaimView,
  RoleRequirement,
} from '@/services/confidential/roleClaims';
import type { RoleLookup } from '@/types/lookup';
import { formatDateTime } from '@/utils/formatDate';
import { describe, expect, it } from 'vitest';
import {
  BLOCKED_TEXT,
  EXPIRES_SOON_MS,
  LOOKUP_FAILED_TEXT,
  assetRoleRows,
  claimLabel,
  createAssetBlockReason,
  creatorBanner,
  lookupBadge,
  pickStatuses,
  requirementLine,
  roleBlockReason,
  roleGates,
  statusBadge,
} from '../roleClaimView';

const ALICE = `0x01${'00'.repeat(31)}`;
const BOB = `0x${'0b'.repeat(32)}`;
const NOW = 1_800_000_000_000;
// The app's one date style (`formatDateTime`).
const date = (ms: number) => formatDateTime(ms);

const kyc = (text: string): RequiredClaimView => ({
  type: 'KnowYourCustomer',
  scope: { kind: 'Custom', value: '0x00', text },
  encoded: '0x00',
});

describe('claimLabel', () => {
  it('names the variant and scope as the chain does', () => {
    expect(claimLabel(kyc('DART:AssetCreator'))).toBe(
      'KnowYourCustomer, scope "DART:AssetCreator"',
    );
    expect(
      claimLabel({
        type: 'KnowYourCustomer',
        scope: { kind: 'Custom', value: '0x0001ff0203' },
        encoded: '0x',
      }),
    ).toBe('KnowYourCustomer, scope 0x0001…0203');
    expect(
      claimLabel({
        type: 'Accredited',
        scope: { kind: 'Identity', value: BOB },
        encoded: '0x',
      }),
    ).toBe('Accredited, scope identity 0x0b0b…0b0b');
    expect(
      claimLabel({
        type: 'Exempted',
        scope: { kind: 'Asset', value: '0x1234' },
        encoded: '0x',
      }),
    ).toBe('Exempted, scope asset 0x1234');
    expect(
      claimLabel({
        type: 'Jurisdiction',
        jurisdiction: 'CH',
        scope: { kind: 'Custom', value: '0x', text: 'X' },
        encoded: '0x',
      }),
    ).toBe('Jurisdiction CH, scope "X"');
    expect(
      claimLabel({ type: 'CustomerDueDiligence', scope: null, encoded: '0x' }),
    ).toBe('CustomerDueDiligence');
    expect(
      claimLabel({
        type: 'Custom',
        customTypeId: 7,
        scope: null,
        encoded: '0x',
      }),
    ).toBe('Custom claim #7');
    expect(
      claimLabel({
        type: 'Custom',
        customTypeId: 7,
        scope: { kind: 'Custom', value: '0x', text: 'Y' },
        encoded: '0x',
      }),
    ).toBe('Custom claim #7, scope "Y"');
  });
});

describe('statusBadge', () => {
  it('held with no expiry', () => {
    expect(
      statusBadge({ status: 'held', issuer: ALICE, expiresAt: null }, NOW),
    ).toEqual({
      label: 'Held',
      color: 'green',
      detail: 'From 0x0100…0000. No expiry.',
    });
  });

  it('held, expiring 7 days or more away', () => {
    const at = NOW + EXPIRES_SOON_MS;
    expect(
      statusBadge({ status: 'held', issuer: ALICE, expiresAt: at }, NOW),
    ).toEqual({
      label: 'Held',
      color: 'green',
      detail: `From 0x0100…0000. Expires ${date(at)}.`,
    });
  });

  it('held, expiring under 7 days away', () => {
    const at = NOW + EXPIRES_SOON_MS - 1;
    expect(
      statusBadge({ status: 'held', issuer: ALICE, expiresAt: at }, NOW),
    ).toEqual({
      label: 'Expires soon',
      color: 'yellow',
      detail: `Expires ${date(at)}. A transaction included after that is refused.`,
    });
  });

  it('expired, missing, blocked and notRequired', () => {
    expect(
      statusBadge({ status: 'expired', issuer: ALICE, expiredAt: 5 }, NOW),
    ).toEqual({
      label: 'Expired',
      color: 'red',
      detail: `Expired ${date(5)}. An issuer must renew it.`,
    });
    expect(statusBadge({ status: 'missing' }, NOW)).toEqual({
      label: 'Not held',
      color: 'red',
      detail: 'No claim from a trusted issuer.',
    });
    expect(statusBadge({ status: 'blocked' }, NOW)).toEqual({
      label: 'Role not open',
      color: 'gray',
      detail: BLOCKED_TEXT,
    });
    expect(statusBadge({ status: 'notRequired' }, NOW)).toBeNull();
  });

  it('a lookup that is loading or failed', () => {
    expect(lookupBadge('loading')).toEqual({
      label: 'Checking…',
      color: 'gray',
    });
    expect(lookupBadge('failed')).toEqual({
      label: 'Not checked',
      color: 'yellow',
      detail: LOOKUP_FAILED_TEXT,
    });
    expect(lookupBadge('idle')).toBeNull();
  });
});

describe('roleGates', () => {
  it('appends the fallback sentence only when specRole differs', () => {
    expect(roleGates('Mediator')).not.toContain('auditor requirement applies');
    expect(roleGates('Mediator', 'Auditor')).toMatch(
      / This network sets no separate mediator requirement, so the auditor requirement applies\.$/,
    );
  });
});

describe('requirementLine', () => {
  const req = (issuers: string[]): RoleRequirement => ({
    role: 'Auditor',
    specRole: 'Auditor',
    claim: kyc('DART:Auditor'),
    trustedIssuers: issuers,
  });

  it('one issuer, two issuers, and the blocked wording', () => {
    expect(requirementLine(req([ALICE]))).toEqual({
      kind: 'gated',
      claim: 'KnowYourCustomer, scope "DART:Auditor"',
      issuerWord: 'issuer',
      issuers: [ALICE],
      text: `Requires the claim KnowYourCustomer, scope "DART:Auditor" from issuer: ${ALICE}.`,
    });
    expect(requirementLine(req([ALICE, BOB]))).toMatchObject({
      issuerWord: 'one of these issuers',
      text: `Requires the claim KnowYourCustomer, scope "DART:Auditor" from one of these issuers: ${ALICE}, ${BOB}.`,
    });
    expect(requirementLine(req([]))).toEqual({
      kind: 'blocked',
      text: "This role is not open on this network yet: a requirement is set, but no issuer is trusted for it. Only the network's governance can change that.",
    });
  });
});

const ready = (rows: AssetRoleRow[]): RoleLookup<AssetRoleClaims> => ({
  state: 'ready',
  value: {
    blockHash: '0x',
    chainNowMs: NOW,
    requirements: { AssetCreator: null, Auditor: null, Mediator: null },
    rows,
    ok: false,
  },
});
const name = (row: AssetRoleRow) => `key ${row.encryptionKey}`;

describe('roleBlockReason', () => {
  it('roleBlockReason uses the given lead; createAssetBlockReason is unchanged', () => {
    const lookup = ready([
      {
        role: 'Auditor',
        encryptionKey: 'A',
        did: BOB,
        status: { status: 'missing' },
      },
    ]);
    expect(roleBlockReason(lookup, name, "Can't change the keys yet")).toBe(
      "Can't change the keys yet: auditor key A: Not held (auditor role).",
    );
    expect(createAssetBlockReason(lookup, name)).toBe(
      "Can't create this asset yet: auditor key A: Not held (auditor role).",
    );
    expect(roleBlockReason({ state: 'failed' }, name, 'Lead')).toBeUndefined();
  });
});

describe('createAssetBlockReason', () => {
  it('undefined when nothing is gated, while loading, and after a failed lookup', () => {
    expect(
      createAssetBlockReason(
        ready([
          {
            role: 'AssetCreator',
            did: ALICE,
            status: { status: 'notRequired' },
          },
        ]),
        name,
      ),
    ).toBeUndefined();
    expect(createAssetBlockReason({ state: 'loading' }, name)).toBeUndefined();
    expect(createAssetBlockReason({ state: 'failed' }, name)).toBeUndefined();
    expect(createAssetBlockReason({ state: 'idle' }, name)).toBeUndefined();
  });

  it("names each refusing row, the creator as 'your identity'", () => {
    expect(
      createAssetBlockReason(
        ready([
          { role: 'AssetCreator', did: ALICE, status: { status: 'missing' } },
          {
            role: 'Auditor',
            encryptionKey: 'A',
            did: BOB,
            status: { status: 'expired', issuer: ALICE, expiredAt: 1 },
          },
          {
            role: 'Mediator',
            encryptionKey: 'M',
            did: BOB,
            status: { status: 'blocked' },
          },
          {
            role: 'Auditor',
            encryptionKey: 'H',
            did: BOB,
            status: { status: 'held', issuer: ALICE, expiresAt: null },
          },
        ]),
        name,
      ),
    ).toBe(
      "Can't create this asset yet: your identity: Not held (asset creator role); auditor key A: Expired (auditor role); mediator key M: Role not open (mediator role).",
    );
  });

  it('an expires-soon claim does not block', () => {
    expect(
      createAssetBlockReason(
        ready([
          {
            role: 'AssetCreator',
            did: ALICE,
            status: { status: 'held', issuer: ALICE, expiresAt: NOW + 1 },
          },
        ]),
        name,
      ),
    ).toBeUndefined();
  });

  it('a row with a null DID does not block', () => {
    expect(
      createAssetBlockReason(
        ready([{ role: 'Auditor', encryptionKey: 'X', did: null }]),
        name,
      ),
    ).toBeUndefined();
  });
});

describe('pickStatuses', () => {
  const rows: AssetRoleRow[] = [
    {
      role: 'Auditor',
      encryptionKey: 'a',
      did: BOB,
      status: { status: 'missing' },
    },
    { role: 'Auditor', encryptionKey: 'b', did: null },
    {
      role: 'Mediator',
      encryptionKey: 'a',
      did: BOB,
      status: { status: 'held', issuer: ALICE, expiresAt: null },
    },
  ];

  it('gives each pick of the role its badge, nothing for an unregistered key', () => {
    expect(pickStatuses('Auditor', ['a', 'b'], ready(rows), true)).toEqual([
      {
        encryptionKey: 'a',
        badge: expect.objectContaining({ label: 'Not held' }),
      },
      { encryptionKey: 'b', badge: null },
    ]);
    expect(pickStatuses('Mediator', ['a'], ready(rows), true)).toEqual([
      { encryptionKey: 'a', badge: expect.objectContaining({ label: 'Held' }) },
    ]);
  });

  it('nothing when the role is not gated; the lookup badge while not ready', () => {
    expect(pickStatuses('Auditor', ['a'], ready(rows), false)).toEqual([]);
    expect(pickStatuses('Auditor', ['a'], { state: 'failed' }, true)).toEqual([
      { encryptionKey: 'a', badge: lookupBadge('failed') },
    ]);
  });
});

describe('creatorBanner', () => {
  const creator = (status: AssetRoleRow['status']) =>
    ready([{ role: 'AssetCreator', did: ALICE, status }]);

  it('none when not gated, while loading, or when held', () => {
    expect(creatorBanner(creator({ status: 'missing' }), false)).toBeNull();
    expect(creatorBanner({ state: 'loading' }, true)).toBeNull();
    expect(
      creatorBanner(
        creator({ status: 'held', issuer: ALICE, expiresAt: null }),
        true,
      ),
    ).toBeNull();
  });

  it('red for missing or expired, gray for blocked, yellow for expires soon or not checked', () => {
    expect(creatorBanner(creator({ status: 'missing' }), true)).toMatchObject({
      color: 'red',
      title: 'Not held',
    });
    expect(
      creatorBanner(
        creator({ status: 'expired', issuer: ALICE, expiredAt: 1 }),
        true,
      ),
    ).toMatchObject({ color: 'red', title: 'Expired' });
    expect(creatorBanner(creator({ status: 'blocked' }), true)).toMatchObject({
      color: 'gray',
      title: 'Role not open',
    });
    expect(
      creatorBanner(
        creator({ status: 'held', issuer: ALICE, expiresAt: NOW + 1 }),
        true,
      ),
    ).toMatchObject({ color: 'yellow', title: 'Expires soon' });
    expect(creatorBanner({ state: 'failed' }, true)).toMatchObject({
      color: 'yellow',
      title: 'Not checked',
    });
  });
});

describe('assetRoleRows', () => {
  it('one row per check of a gated role; the creator is You; an unregistered key gets a note', () => {
    const req = (role: 'AssetCreator' | 'Auditor'): RoleRequirement => ({
      role,
      specRole: role,
      claim: kyc(`DART:${role}`),
      trustedIssuers: [ALICE],
    });
    const value: AssetRoleClaims = {
      blockHash: '0x',
      chainNowMs: NOW,
      requirements: {
        AssetCreator: req('AssetCreator'),
        Auditor: req('Auditor'),
        Mediator: null,
      },
      rows: [
        { role: 'AssetCreator', did: ALICE, status: { status: 'missing' } },
        { role: 'Auditor', encryptionKey: 'A', did: null },
        {
          role: 'Mediator',
          encryptionKey: 'M',
          did: BOB,
          status: { status: 'notRequired' },
        },
      ],
      ok: false,
    };
    expect(assetRoleRows(value, name)).toEqual([
      {
        key: 'AssetCreator::0',
        who: 'You',
        role: 'AssetCreator',
        claim: 'KnowYourCustomer, scope "DART:AssetCreator"',
        badge: expect.objectContaining({ label: 'Not held' }),
      },
      {
        key: 'Auditor:A:1',
        who: 'key A',
        role: 'Auditor',
        claim: 'KnowYourCustomer, scope "DART:Auditor"',
        badge: null,
        note: 'Key not registered',
      },
    ]);
  });
});
