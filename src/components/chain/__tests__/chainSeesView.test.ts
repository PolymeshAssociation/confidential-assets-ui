import type { ChainRecord } from '@/services/confidential/chainRecord';
import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import {
  detailRows,
  envelopeRows,
  formatFee,
  summary,
  updateRows,
} from '../chainSeesView';

const N = '0x' + 'aa'.repeat(32);
const C = '0x' + 'bb'.repeat(32);
const REF = '0x' + '77'.repeat(32);
/** One account under the generic prefix (42) and under Polymesh's (12), and another account. */
const SIGNER = encodeAddress(new Uint8Array(32).fill(1), 42);
const SIGNER_PREFIX_12 = encodeAddress(new Uint8Array(32).fill(1), 12);
const RELAYER = encodeAddress(new Uint8Array(32).fill(2), 42);

const legRecord = (
  over: Partial<ChainRecord['envelope']> = {},
): ChainRecord => ({
  envelope: {
    call: 'receiverAffirmation',
    source: 'transaction',
    txHash: '0xhash',
    blockHash: '0xblock',
    blockNumber: 1234,
    txIndex: 1,
    final: true,
    signer: SIGNER,
    fee: { payer: SIGNER, amount: '1287698', tip: '0' },
    protocolFee: null,
    ...over,
  },
  proof: { bytes: 2345, count: 1 },
  updates: [
    {
      kind: 'ReceiverAffirmation',
      nullifier: N,
      proofCommitment: C,
      rootBlock: 1200,
      legRef: { settlementId: REF, legId: 0 },
      event: {
        leafIndex: '9',
        commitment: C,
        nullifier: N,
        kind: 'ReceiverAffirmation',
      },
      matches: true,
    },
  ],
  details: null,
});

const value = (rows: { label: string; value: string }[], label: string) =>
  rows.find((r) => r.label === label)?.value;

describe('chainSeesView', () => {
  const unit = { decimals: 6, symbol: 'POLYX' };

  it('formats a fee in whole tokens', () => {
    expect(formatFee('1287698', unit)).toBe('1.287698 POLYX');
    expect(formatFee('1000000', unit)).toBe('1 POLYX');
    expect(formatFee('500', unit)).toBe('0.0005 POLYX');
    expect(formatFee('42', null)).toBe('42 (smallest unit)');
  });

  it('envelope rows: call, signer, fee paid by the signer, block, hash, proof', () => {
    const rows = envelopeRows(legRecord(), { feeUnit: unit });
    expect(rows.map((r) => r.label)).toEqual([
      'Call',
      'Signed by',
      'Fee',
      'Block',
      'Transaction hash',
      'Proof',
    ]);
    expect(value(rows, 'Call')).toBe('confidentialAssets.receiverAffirmation');
    // Shown in full: a call name is not shortened like a key.
    expect(rows.find((r) => r.label === 'Call')?.mono).toBeFalsy();
    expect(value(rows, 'Fee')).toBe('1.287698 POLYX, paid by the signer');
    expect(value(rows, 'Block')).toBe('#1,234, final');
    expect(value(rows, 'Proof')).toBe('2,345 bytes');
  });

  it('says "the signer" when the payer is the signer under another SS58 prefix', () => {
    expect(SIGNER_PREFIX_12).not.toBe(SIGNER);
    const rows = envelopeRows(
      legRecord({ fee: { payer: SIGNER_PREFIX_12, amount: '1', tip: '0' } }),
      { feeUnit: unit },
    );
    expect(value(rows, 'Fee')).toBe('0.000001 POLYX, paid by the signer');
  });

  it('names another payer, omits the fee row without a fee, adds the identity when known', () => {
    expect(
      value(
        envelopeRows(
          legRecord({ fee: { payer: RELAYER, amount: '1', tip: '0' } }),
          { feeUnit: unit },
        ),
        'Fee',
      ),
    ).toBe(`0.000001 POLYX, paid by ${RELAYER}`);
    const rows = envelopeRows(legRecord({ fee: null }), {
      signerIdentity: '0xdid',
    });
    expect(rows.map((r) => r.label)).not.toContain('Fee');
    expect(value(rows, 'Signer’s identity')).toBe('0xdid');
  });

  it('an indexer row has no signer or fee rows', () => {
    const rows = envelopeRows(
      legRecord({ source: 'indexer', signer: null, fee: null, final: false }),
    );
    expect(rows.map((r) => r.label)).not.toContain('Signed by');
    expect(value(rows, 'Block')).toBe('#1,234, not final yet');
  });

  it('update rows: kind, leg, nullifier, commitment, leaf, root', () => {
    const rows = updateRows(legRecord().updates[0]);
    expect(rows.map((r) => r.label)).toEqual([
      'Kind',
      'Transfer',
      'Leg ID',
      'Nullifier published',
      'New commitment',
      'Leaf',
      'Tree root used',
    ]);
    expect(value(rows, 'Tree root used')).toBe('block #1,200');
    // The chain's leg ID, as the transfer's details number legs.
    expect(value(rows, 'Leg ID')).toBe('0');
  });

  it('a registration says it spends nothing, and shows its public fields', () => {
    const rows = updateRows({
      kind: 'AccountAssetRegistration',
      nullifier: null,
      proofCommitment: C,
      rootBlock: null,
      legRef: null,
      event: null,
      matches: null,
      publicAccount: '0x01',
      publicAssetId: '3',
      publicCounter: 0,
    });
    expect(value(rows, 'Nullifier published')).toMatch(/^none/);
    expect(value(rows, 'Asset (public)')).toBe('3');
    expect(value(rows, 'Registration counter (public)')).toBe('0');
  });

  it("a mint's amount is labelled as the chain carries it, in the smallest unit", () => {
    const rows = updateRows({
      kind: 'AssetMinting',
      nullifier: N,
      proofCommitment: C,
      rootBlock: 10,
      legRef: null,
      event: null,
      matches: null,
      publicAccount: '0x01',
      publicAssetId: '12',
      publicAmount: '100',
    });
    expect(value(rows, 'Amount (public, smallest unit)')).toBe('100');
  });

  it('detail rows of a settlement and a mediator affirmation', () => {
    const settlement: ChainRecord = {
      ...legRecord({ call: 'createSettlement' }),
      updates: [],
      details: {
        call: 'createSettlement',
        settlementId: REF,
        memo: 'hello',
        assetRootBlock: 10,
        legs: [{ legId: 0, encryptedBytes: 876 }],
      },
    };
    expect(value(detailRows(settlement), 'Leg ID 0')).toBe(
      '876 encrypted bytes',
    );
    expect(value(detailRows(settlement), 'Memo')).toBe('"hello"');
    const mediator: ChainRecord = {
      ...legRecord({ call: 'mediatorAffirmation' }),
      updates: [],
      details: {
        call: 'mediatorAffirmation',
        settlementId: REF,
        legId: 0,
        accept: false,
        keyIndex: 1,
      },
    };
    expect(value(detailRows(mediator), 'Decision')).toBe('rejected');
    expect(value(detailRows(mediator), 'Mediator position')).toBe('2');
    expect(detailRows(legRecord())).toEqual([]);
  });

  it('summarises a record in one line', () => {
    expect(summary(legRecord())).toBe(
      'confidentialAssets.receiverAffirmation · block #1,234 · 2,345-byte proof · 1 state update',
    );
    expect(summary({ ...legRecord(), updates: [], proof: null })).toBe(
      'confidentialAssets.receiverAffirmation · block #1,234 · no account state changed',
    );
  });
});
