// The demo's public keys (production code) match the keys derived from the demo's phrases
// (dev only), with the library directly, as the chain tests do.
import {
  DEMO_ACCOUNT_PUBLIC_KEYS,
  DEMO_PHRASE_REFUSED,
  DemoPhraseRefusedError,
  assertNotDemoPhrase,
  isDemoKey,
} from '@/config/demoKeys';
import { keysFromMnemonic, newMnemonic, publicKeysOf } from '@/test/keys';
import { MasterSeed } from '@polymesh/dart-wasm';
import { describe, expect, it } from 'vitest';
import { DEMO_ACTORS } from '../demo/actors';
import { DEMO_ROLES } from '../devSigner';

describe('the demo keys', () => {
  it('are the keys derived from the demo phrases, in role order', () => {
    const derived = DEMO_ROLES.map((role) => {
      const { mnemonic, account } = DEMO_ACTORS[role];
      const keys = keysFromMnemonic(mnemonic, account);
      try {
        const pub = publicKeysOf(keys);
        expect(DEMO_ACTORS[role].publicKeys).toEqual(pub);
        return pub.accountPublicKey;
      } finally {
        keys.clear();
      }
    });
    expect([...DEMO_ACCOUNT_PUBLIC_KEYS]).toEqual(derived);
    for (const k of derived)
      expect(isDemoKey(k.toUpperCase().replace('0X', '0x'))).toBe(true);
    expect(isDemoKey('0x' + '00'.repeat(32))).toBe(false);
  });

  it('come from valid 24-word phrases, four of them, the investors sharing one', () => {
    const phrases = new Set(DEMO_ROLES.map((r) => DEMO_ACTORS[r].mnemonic));
    expect(phrases.size).toBe(4);
    for (const p of phrases) {
      expect(p.split(' ')).toHaveLength(24);
      // The library checks the words and the checksum.
      expect(() => MasterSeed.fromMnemonic(p).clear()).not.toThrow();
    }
    expect(DEMO_ACTORS.investorA.mnemonic).toBe(DEMO_ACTORS.investorB.mnemonic);
    expect([
      DEMO_ACTORS.investorA.account,
      DEMO_ACTORS.investorB.account,
    ]).toEqual([0, 1]);
  });
});

/** The account public key of `account` of `mnemonic`. */
function accountKey(mnemonic: string, account: number): string {
  const keys = keysFromMnemonic(mnemonic, account);
  try {
    return publicKeysOf(keys).accountPublicKey;
  } finally {
    keys.clear();
  }
}

describe('assertNotDemoPhrase', () => {
  it('a demo key itself passes', () => {
    for (const role of DEMO_ROLES) {
      const { mnemonic, account } = DEMO_ACTORS[role];
      expect(() =>
        assertNotDemoPhrase(
          accountKey(mnemonic, account),
          accountKey(mnemonic, 0),
        ),
      ).not.toThrow();
    }
  });

  it('another account of a demo phrase is refused', () => {
    for (const role of DEMO_ROLES) {
      const { mnemonic } = DEMO_ACTORS[role];
      const zero = accountKey(mnemonic, 0);
      expect(() => assertNotDemoPhrase(accountKey(mnemonic, 2), zero)).toThrow(
        DemoPhraseRefusedError,
      );
    }
    // The issuer's phrase at account 1 is not Investor B.
    const issuer = DEMO_ACTORS.issuer.mnemonic;
    expect(() =>
      assertNotDemoPhrase(accountKey(issuer, 1), accountKey(issuer, 0)),
    ).toThrow(DEMO_PHRASE_REFUSED);
  });

  it('a normal phrase passes', () => {
    const mnemonic = newMnemonic();
    expect(() =>
      assertNotDemoPhrase(accountKey(mnemonic, 3), accountKey(mnemonic, 0)),
    ).not.toThrow();
  });
});
