import { describe, expect, it } from 'vitest';
import type {
  SettlementBundleV1,
  SettlementDraftV1,
  SettlementFile,
  SettlementProofsV1,
} from '../draftFormat';
import {
  BUNDLE_TYPE,
  DRAFT_TYPE,
  MAX_SETTLEMENT_FILE_BYTES,
  PROOFS_TYPE,
  SettlementFileError,
  parseSettlementFile,
  serializeSettlementFile,
  settlementFileName,
} from '../draftFormat';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const GENESIS = `0x${'ab'.repeat(32)}`;
const REF = `0x${'12345678'}${'cd'.repeat(28)}`;

const draft: SettlementDraftV1 = {
  type: DRAFT_TYPE,
  version: 1,
  genesisHash: GENESIS,
  submitter: ALICE,
  settlementRef: REF,
  settlementProof: '0x0102',
  legCount: 2,
  rootBlock: 120,
  createdAt: 1_700_000_000_000,
};
const proofs: SettlementProofsV1 = {
  type: PROOFS_TYPE,
  version: 1,
  genesisHash: GENESIS,
  settlementRef: REF,
  submitter: ALICE,
  proofs: [
    { role: 'sender', legId: 0, proof: '0xaa' },
    { role: 'mediator', legId: 1, mediatorIndex: 1, proof: '0xbb' },
  ],
};
const bundle: SettlementBundleV1 = {
  type: BUNDLE_TYPE,
  version: 1,
  genesisHash: GENESIS,
  submitter: ALICE,
  settlementRef: REF,
  legCount: 2,
  proof: '0xcc',
};

const reasonOf = (text: string) => {
  try {
    parseSettlementFile(text);
  } catch (err) {
    expect(err).toBeInstanceOf(SettlementFileError);
    return (err as SettlementFileError).reason;
  }
  return 'parsed';
};
const withField = (file: SettlementFile, field: string, value: unknown) =>
  JSON.stringify({ ...file, [field]: value });

/** Every key of every object in `value`, recursively. */
const keysOf = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]);
  }
  return [];
};

describe('settlement draft, proofs and bundle files', () => {
  it.each([draft, proofs, bundle] as SettlementFile[])(
    'round trip of a $type file',
    (file) => {
      expect(parseSettlementFile(serializeSettlementFile(file))).toEqual(file);
    },
  );

  it('a serialised file has only the listed keys', () => {
    const extra = { secretKey: '0x01', mnemonic: 'words' };
    const keys = (file: SettlementFile) =>
      Object.keys(
        JSON.parse(serializeSettlementFile({ ...file, ...extra } as never)),
      );
    expect(keys(draft)).toEqual([
      'type',
      'version',
      'genesisHash',
      'submitter',
      'settlementRef',
      'settlementProof',
      'legCount',
      'rootBlock',
      'createdAt',
    ]);
    expect(keys(proofs)).toEqual([
      'type',
      'version',
      'genesisHash',
      'settlementRef',
      'submitter',
      'proofs',
    ]);
    expect(
      JSON.parse(
        serializeSettlementFile({
          ...proofs,
          proofs: [{ ...proofs.proofs[1], amount: 5 } as never],
        }),
      ).proofs.map((p: object) => Object.keys(p)),
    ).toEqual([['role', 'legId', 'mediatorIndex', 'proof']]);
    expect(keys(bundle)).toEqual([
      'type',
      'version',
      'genesisHash',
      'submitter',
      'settlementRef',
      'legCount',
      'proof',
    ]);
  });

  it('no file text contains a secret word', () => {
    const banned = [
      'mnemonic',
      'secret',
      'password',
      'keyFile',
      'stateBytes',
      'balance',
      'amount',
      'assetId',
    ];
    for (const file of [draft, proofs, bundle] as SettlementFile[]) {
      const keys = keysOf(JSON.parse(serializeSettlementFile(file)));
      for (const key of keys) {
        for (const word of banned) {
          expect(key.toLowerCase()).not.toContain(word.toLowerCase());
        }
      }
    }
  });

  it('refuses text over 2 MiB without parsing it', () => {
    const parse = JSON.parse;
    let parsed = 0;
    JSON.parse = (...args: Parameters<typeof parse>) => {
      parsed += 1;
      return parse(...args);
    };
    try {
      expect(reasonOf(' '.repeat(MAX_SETTLEMENT_FILE_BYTES + 1))).toBe(
        'tooLarge',
      );
      // Multi-byte characters count as bytes.
      expect(reasonOf('é'.repeat(MAX_SETTLEMENT_FILE_BYTES / 2 + 1))).toBe(
        'tooLarge',
      );
    } finally {
      JSON.parse = parse;
    }
    expect(parsed).toBe(0);
  });

  it('refuses text that is not JSON, or not an object', () => {
    expect(reasonOf('not json')).toBe('notJson');
    expect(reasonOf('[1]')).toBe('notJson');
  });

  it('refuses an unknown type, and another version', () => {
    expect(reasonOf(withField(draft, 'type', 'something-else'))).toBe(
      'unknownType',
    );
    expect(reasonOf(withField(draft, 'version', 2))).toBe('unsupportedVersion');
  });

  it('drops unknown properties', () => {
    const parsed = parseSettlementFile(
      JSON.stringify({
        ...proofs,
        note: 'hello',
        proofs: [{ ...proofs.proofs[0], amount: '5' }],
      }),
    );
    expect(parsed).not.toHaveProperty('note');
    expect((parsed as SettlementProofsV1).proofs[0]).toEqual(proofs.proofs[0]);
  });

  it('refuses hex with upper case or an odd length', () => {
    expect(reasonOf(withField(draft, 'settlementProof', '0xAB'))).toBe(
      'malformed',
    );
    expect(reasonOf(withField(draft, 'settlementProof', '0xabc'))).toBe(
      'malformed',
    );
    expect(reasonOf(withField(bundle, 'proof', 'abcd'))).toBe('malformed');
    expect(reasonOf(withField(draft, 'settlementRef', '0x12'))).toBe(
      'malformed',
    );
  });

  it('refuses a submitter that does not decode', () => {
    expect(reasonOf(withField(draft, 'submitter', 'not-an-address'))).toBe(
      'malformed',
    );
  });

  it('refuses 41 proofs, none, and out-of-range leg and mediator indexes', () => {
    const many = Array.from({ length: 41 }, () => proofs.proofs[0]);
    expect(reasonOf(withField(proofs, 'proofs', many))).toBe('malformed');
    expect(reasonOf(withField(proofs, 'proofs', []))).toBe('malformed');
    expect(
      reasonOf(
        withField(proofs, 'proofs', [{ ...proofs.proofs[0], legId: 256 }]),
      ),
    ).toBe('malformed');
    expect(
      reasonOf(
        withField(proofs, 'proofs', [
          { ...proofs.proofs[1], mediatorIndex: -1 },
        ]),
      ),
    ).toBe('malformed');
    expect(
      reasonOf(
        withField(proofs, 'proofs', [{ ...proofs.proofs[0], role: 'x' }]),
      ),
    ).toBe('malformed');
  });

  it('names files by kind and the reference', () => {
    expect(settlementFileName(draft)).toBe('settlement-draft-12345678.json');
    expect(settlementFileName(proofs)).toBe('settlement-proofs-12345678.json');
    expect(settlementFileName(bundle)).toBe('settlement-bundle-12345678.json');
  });
});
