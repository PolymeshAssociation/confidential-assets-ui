import {
  BANNED_PHRASES,
  BANNED_PRIVACY_WORDING,
  expectCopyClean,
  stringExports,
} from '@/test/copyRules';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as copy from '../addAccountCopy';

const DID = '0x' + '42'.repeat(30) + 'abcd';

/** Every sentence of the module, with sample arguments. */
function allStrings(): string[] {
  return [
    ...stringExports(copy),
    copy.addAccountIntro('Savings'),
    copy.phraseMismatch('Savings', 3),
    copy.nextAccountNote(1),
    copy.noChainNote(1),
    copy.findDisclosure(19),
    copy.findDisclosure(1),
    copy.findFailed('disconnected'),
    copy.selectionLimit(5),
    copy.samePasswordLabel('Savings'),
    copy.encryptingProgress(1, 2),
    copy.accountAdded(1, 'Savings (account 1)'),
    copy.accountsAdded(2),
    copy.registeredNoState(1),
    copy.partialFailure(['A'], ['B'], 'Reason.'),
    copy.notListedRange(20, 999),
    ...(
      [
        { kind: 'stored', name: 'Savings' },
        { kind: 'next' },
        { kind: 'not-used' },
        { kind: 'registered', did: DID },
      ] as const
    ).map(copy.accountStatusLabel),
  ];
}

describe('addAccountCopy', () => {
  it('says the approved sentences, with their arguments', () => {
    expect(copy.addAccountIntro('Savings')).toBe(
      'One recovery phrase holds many accounts. Each has a number, starting at 0, and its own keys. Type the phrase of Savings to make another one. The phrase is used in this browser only and is not stored.',
    );
    expect(copy.phraseMismatch('Savings', 3)).toBe(
      'These words do not give Savings at account 3. Check the words, their order, and the passphrase if this phrase has one.',
    );
    expect(copy.nextAccountNote(1)).toBe(
      'Account 1 is the next one not in use. Using the lowest free number means another device can find all your accounts again by counting up from 0.',
    );
    expect(copy.findDisclosure(19)).toBe(
      'This asks the node whether each of the next 19 account keys of this phrase is registered. The node operator can see that these keys were asked about together, and can link them to earlier lookups made on the same connection, such as the check of the keys stored here.',
    );
    expect(copy.findDisclosure(1)).toBe(
      'This asks the node whether the next account key of this phrase is registered. The node operator can link this key to earlier lookups made on the same connection, such as the check of the keys stored here.',
    );
    expect(copy.registeredNoState(2)).toBe(
      'Account 2 is already registered on chain. Its balances are not on this device yet.',
    );
    expect(copy.partialFailure(['A', 'B'], ['C'], 'Wrong password.')).toBe(
      'Added: A, B. Not added: C. Wrong password.',
    );
    expect(copy.noChainNote(4)).toBe(
      'Not connected to a chain, so this browser cannot see which accounts are registered. Account 4 is the next one not stored here.',
    );
    expect(copy.samePasswordLabel('Savings')).toBe(
      'Use the password of Savings',
    );
    expect(copy.encryptingProgress(2, 3)).toBe(
      'Encrypting key 2 of 3. This takes a few seconds each.',
    );
    expect(copy.accountAdded(1, 'Savings (account 1)')).toBe(
      'Account 1 added as Savings (account 1).',
    );
    expect(copy.accountsAdded(3)).toBe('3 accounts added.');
    expect(copy.DEMO_PHRASE_REFUSED).toBe(
      'This is a recovery phrase of the guided demo. It is public, so no other account can be made from it.',
    );
  });

  it('labels the four statuses', () => {
    expect(copy.accountStatusLabel({ kind: 'stored', name: 'Savings' })).toBe(
      'On this device as Savings',
    );
    expect(copy.accountStatusLabel({ kind: 'next' })).toBe('Next account');
    expect(copy.accountStatusLabel({ kind: 'not-used' })).toBe('Not used');
    expect(copy.accountStatusLabel({ kind: 'registered', did: DID })).toBe(
      `Registered on chain to ${DID.slice(0, 8)}…${DID.slice(-6)}, not on this device`,
    );
  });

  it('names a new account after its source, and counts the submit label', () => {
    expect(copy.defaultAccountName('Savings', 1)).toBe('Savings (account 1)');
    expect(copy.submitLabel(1)).toBe('Add account');
    expect(copy.submitLabel(3)).toBe('Add 3 accounts');
    expect(copy.partialFailure([], ['A'], 'X.')).toBe(
      'Added: none. Not added: A. X.',
    );
    expect(copy.notListedRange(5, 5)).toBe('Account 5 is not listed.');
    expect(copy.notListedRange(20, 999)).toBe(
      'Accounts 20 to 999 are not listed.',
    );
    expect(copy.shortDid('0x12')).toBe('0x12');
  });

  it('never uses a banned phrase, nor says the node cannot know', () => {
    expectCopyClean(allStrings(), BANNED_PHRASES);
    expectCopyClean(allStrings(), BANNED_PRIVACY_WORDING);
    for (const s of allStrings()) {
      expect(s).not.toMatch(/anonymous/i);
      expect(s).not.toMatch(
        /(node|indexer)[^.]*(cannot|can't|can’t|never) (know|see|learn|tell)/i,
      );
    }
  });
});

describe('the files a recovery phrase passes through', () => {
  it('log nothing', () => {
    for (const file of [
      'src/components/key/AddAccountModal.tsx',
      'src/services/confidential/phraseAccounts.ts',
    ]) {
      const text = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(text, file).not.toMatch(/\bconsole\s*\./);
    }
  });
});
