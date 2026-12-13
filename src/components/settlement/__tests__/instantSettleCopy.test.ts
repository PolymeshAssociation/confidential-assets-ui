import { describe, expect, it } from 'vitest';
import {
  instantStepText,
  keysWithRoles,
  nearMissMessage,
  partyRoleText,
  signerLabel,
} from '../instantSettleCopy';

const A = '0x' + 'aa'.repeat(32);
const B = '0x' + 'bb'.repeat(32);
const names: Record<string, string> = { [A]: 'Issuer', [B]: 'Receiver' };
const nameOf = (k: string) => names[k] ?? k;

describe('nearMissMessage', () => {
  it('names the mediator key that is not stored here', () => {
    expect(
      nearMissMessage(
        {
          reason: 'keyNotLocal',
          legId: 0,
          role: 'mediator',
          accountPublicKey: A,
        },
        nameOf,
      ),
    ).toBe(
      'Settle instantly needs every party’s key in this browser. The mediator’s key 0xaaaa…aaaa isn’t stored here.',
    );
  });

  it("gives the state's own status copy, or says what holds it", () => {
    expect(
      nearMissMessage(
        {
          reason: 'stateNotUsable',
          legId: 0,
          role: 'receiver',
          accountPublicKey: B,
          status: 'missing',
        },
        nameOf,
      ),
    ).toBe(
      'Settle instantly isn’t available: Receiver’s saved state for this asset can’t be spent now (No saved state for this asset on this device. Recover it from your key and the chain).',
    );
    expect(
      nearMissMessage(
        {
          reason: 'stateNotUsable',
          legId: 0,
          role: 'sender',
          accountPublicKey: A,
          status: 'locked',
        },
        nameOf,
      ),
    ).toMatch(/another action is using it/);
  });

  it('explains a state used twice', () => {
    expect(
      nearMissMessage(
        {
          reason: 'stateUsedTwice',
          accountPublicKey: A,
          assetId: '1',
          legIds: [0, 1],
        },
        nameOf,
      ),
    ).toBe(
      'Settle instantly isn’t available: Issuer appears twice for the same asset. One transaction can update an account’s balance of an asset once. Create the transfer and affirm each leg instead.',
    );
  });

  it('asks for a wallet', () => {
    expect(nearMissMessage({ reason: 'noSigner' }, nameOf)).toBe(
      'Connect a wallet to settle instantly: every proof is built for the account that signs.',
    );
  });

  it('shows nothing while the mediators load', () => {
    expect(
      nearMissMessage({ reason: 'mediatorsUnknown', legId: 0 }, nameOf),
    ).toBeNull();
  });

  it('has one sentence for balance, frozen and too many legs', () => {
    expect(
      nearMissMessage({ reason: 'insufficientBalance', legId: 1 }, nameOf),
    ).toMatch(/leg 2/);
    expect(
      nearMissMessage({ reason: 'assetFrozen', legId: 0 }, nameOf),
    ).toMatch(/frozen/);
    expect(nearMissMessage({ reason: 'tooManyLegs' }, nameOf, 10)).toMatch(
      /at most 10 legs/,
    );
  });
});

describe('keysWithRoles', () => {
  it('lists each key once with its roles', () => {
    expect(
      keysWithRoles(
        {
          keys: [
            {
              accountPublicKey: A,
              states: [{ legId: 0, role: 'sender', assetId: '1' }],
              mediates: [],
            },
            {
              accountPublicKey: B,
              states: [
                { legId: 0, role: 'receiver', assetId: '1' },
                { legId: 1, role: 'receiver', assetId: '2' },
              ],
              mediates: [0, 1],
            },
          ],
        },
        nameOf,
      ),
    ).toBe('Issuer (sender), Receiver (receiver, mediator)');
  });
});

describe('instantStepText', () => {
  it('words each step', () => {
    const signer = '5Grwva…GKutQY';
    expect(instantStepText({ phase: 'checking' }, nameOf, signer)).toBe(
      'Checking each account’s saved state…',
    );
    expect(instantStepText({ phase: 'settlementProof' }, nameOf, signer)).toBe(
      `Building the settlement proof for ${signer}…`,
    );
    expect(
      instantStepText(
        { phase: 'unlocking', accountPublicKey: B, index: 2, of: 3 },
        nameOf,
        signer,
      ),
    ).toBe('Unlock Receiver (2 of 3)');
    expect(
      instantStepText(
        {
          phase: 'partyProof',
          accountPublicKey: B,
          legId: 0,
          role: 'mediator',
        },
        nameOf,
        signer,
      ),
    ).toBe('Receiver: proof for leg ID 0 as mediator…');
    expect(
      instantStepText({ phase: 'bundling', proofs: 3 }, nameOf, signer),
    ).toBe('Bundling 3 proofs…');
    expect(instantStepText({ phase: 'submitting' }, nameOf, signer)).toBe(
      `Sign in your wallet as ${signer}. Waiting for the block to be finalized…`,
    );
  });
});

describe('signerLabel', () => {
  it('uses the wallet name and a short address', () => {
    const address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    expect(signerLabel({ address, name: 'Alice' })).toBe(
      'Alice (5Grwva…GKutQY)',
    );
    expect(signerLabel({ address })).toBe('5Grwva…GKutQY');
    expect(signerLabel(null)).toBe('the signing account');
  });
});

describe('partyRoleText', () => {
  it("numbers legs by the chain's leg ID, as the chain record does", () => {
    expect(partyRoleText('sender', 0)).toBe('sender, leg ID 0');
    expect(partyRoleText('receiver', 1)).toBe('receiver, leg ID 1');
  });
});
