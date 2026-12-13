/**
 * A `ChainRecord` as rows of the "What the chain sees" panel. Pure: no React, no chain reads.
 */

import type {
  ChainRecord,
  ChainStateUpdate,
  StateUpdateKind,
} from '@/services/confidential/chainRecord';
import { formatBlock, formatCount } from '@/utils/formatText';
import { sameAccount } from '@/utils/sameAccount';

export interface ChainRow {
  label: string;
  value: string;
  /** Hex or an address: shown in monospace, long values shortened with a copy button. */
  mono?: boolean;
}

/** The chain's native token, for the fee row. */
export interface FeeUnit {
  decimals: number;
  symbol: string;
}

/** `amount` (smallest unit, decimal string) in whole tokens, with up to `decimals` digits. */
export function formatFee(amount: string, unit: FeeUnit | null): string {
  if (!unit) return `${amount} (smallest unit)`;
  const digits = amount
    .replace(/^0+(?=\d)/, '')
    .padStart(unit.decimals + 1, '0');
  const whole = digits.slice(0, digits.length - unit.decimals);
  const fraction = digits
    .slice(digits.length - unit.decimals)
    .replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''} ${unit.symbol}`;
}

const KIND_LABEL: Record<StateUpdateKind, string> = {
  AccountAssetRegistration: 'Asset registration',
  AssetMinting: 'Mint',
  SenderAffirmation: 'Sender affirmation',
  ReceiverAffirmation: 'Receiver affirmation',
  SenderUpdateCounter: 'Sender counter update',
  ReceiverClaim: 'Receiver claim',
  SenderRevertAffirmation: 'Sender revert',
  ReceiverRevertAffirmation: 'Receiver revert',
  InstantSenderAffirmation: 'Instant sender affirmation',
  InstantReceiverAffirmation: 'Instant receiver affirmation',
};

export function kindLabel(kind: StateUpdateKind): string {
  return KIND_LABEL[kind];
}

/** The transaction rows: call, signer, fee, block, proof size. */
export function envelopeRows(
  record: ChainRecord,
  options: { signerIdentity?: string | null; feeUnit?: FeeUnit | null } = {},
): ChainRow[] {
  const { envelope, proof } = record;
  const rows: ChainRow[] = [
    { label: 'Call', value: `confidentialAssets.${envelope.call}` },
  ];
  if (envelope.signer) {
    rows.push({ label: 'Signed by', value: envelope.signer, mono: true });
    if (options.signerIdentity) {
      rows.push({
        label: 'Signer’s identity',
        value: options.signerIdentity,
        mono: true,
      });
    }
  } else if (envelope.source === 'transaction') {
    rows.push({
      label: 'Signed by',
      value: 'not recorded by this build of the test',
    });
  }
  if (envelope.fee) {
    const payer =
      envelope.signer && sameAccount(envelope.fee.payer, envelope.signer)
        ? 'the signer'
        : envelope.fee.payer;
    rows.push({
      label: 'Fee',
      value: `${formatFee(envelope.fee.amount, options.feeUnit ?? null)}, paid by ${payer}`,
    });
  }
  if (envelope.protocolFee) {
    rows.push({
      label: 'Protocol fee',
      value: formatFee(envelope.protocolFee.amount, options.feeUnit ?? null),
    });
  }
  if (envelope.blockNumber !== null) {
    rows.push({
      label: 'Block',
      value: `#${formatBlock(envelope.blockNumber)}, ${envelope.final ? 'final' : 'not final yet'}`,
    });
  }
  if (envelope.txHash) {
    rows.push({
      label: 'Transaction hash',
      value: envelope.txHash,
      mono: true,
    });
  }
  if (proof) {
    rows.push({
      label: 'Proof',
      value:
        proof.count > 1
          ? `${formatCount(proof.bytes)} bytes, ${proof.count} proofs`
          : `${formatCount(proof.bytes)} bytes`,
    });
  }
  return rows;
}

/** The rows of one account state update. */
export function updateRows(update: ChainStateUpdate): ChainRow[] {
  const rows: ChainRow[] = [{ label: 'Kind', value: kindLabel(update.kind) }];
  if (update.legRef) {
    rows.push(
      { label: 'Transfer', value: update.legRef.settlementId, mono: true },
      { label: 'Leg ID', value: String(update.legRef.legId) },
    );
  }
  if (update.publicAccount !== undefined) {
    rows.push({
      label: 'Account (public)',
      value: update.publicAccount,
      mono: true,
    });
  }
  if (update.publicAssetId !== undefined) {
    rows.push({ label: 'Asset (public)', value: update.publicAssetId });
  }
  if (update.publicAmount !== undefined) {
    rows.push({
      label: 'Amount (public, smallest unit)',
      value: update.publicAmount,
    });
  }
  if (update.publicCounter !== undefined) {
    rows.push({
      label: 'Registration counter (public)',
      value: String(update.publicCounter),
    });
  }
  const nullifier = update.nullifier ?? update.event?.nullifier ?? null;
  rows.push(
    nullifier
      ? { label: 'Nullifier published', value: nullifier, mono: true }
      : {
          label: 'Nullifier published',
          value: 'none: a registration spends no earlier state',
        },
  );
  const commitment = update.proofCommitment ?? update.event?.commitment;
  if (commitment) {
    rows.push({ label: 'New commitment', value: commitment, mono: true });
  }
  if (update.event) {
    rows.push({ label: 'Leaf', value: update.event.leafIndex });
  }
  if (update.rootBlock !== null) {
    rows.push({
      label: 'Tree root used',
      value: `block #${formatBlock(update.rootBlock)}`,
    });
  }
  return rows;
}

/** The call's own public details (`record.details`). */
export function detailRows(record: ChainRecord): ChainRow[] {
  const d = record.details;
  if (!d) return [];
  switch (d.call) {
    case 'registerAccounts':
      return [
        { label: 'Account key', value: d.accountPublicKey, mono: true },
        { label: 'Encryption key', value: d.encryptionPublicKey, mono: true },
        ...(d.did ? [{ label: 'Identity', value: d.did, mono: true }] : []),
      ];
    case 'createAsset':
      return [
        { label: 'Asset ID', value: d.assetId },
        { label: 'Name and symbol', value: `${d.name} (${d.symbol})` },
        { label: 'Decimals', value: String(d.decimals) },
        ...d.auditors.map((k, i) => ({
          label: `Auditor ${i + 1} key`,
          value: k,
          mono: true,
        })),
        ...d.mediators.map((k, i) => ({
          label: `Mediator ${i + 1} account`,
          value: k,
          mono: true,
        })),
        { label: 'Data', value: `${d.dataBytes} bytes` },
      ];
    case 'createSettlement':
    case 'executeInstantSettlement':
      return [
        { label: 'Transfer', value: d.settlementId, mono: true },
        { label: 'Memo', value: d.memo ? `"${d.memo}"` : 'none' },
        {
          label: 'Asset tree root used',
          value: `block #${formatBlock(d.assetRootBlock)}`,
        },
        ...d.legs.map((leg) => ({
          label: `Leg ID ${leg.legId}`,
          value: `${formatCount(leg.encryptedBytes)} encrypted bytes`,
        })),
        ...(d.mediatorAcceptances !== undefined
          ? [
              {
                label: 'Mediator acceptances',
                value: String(d.mediatorAcceptances),
              },
            ]
          : []),
      ];
    case 'mediatorAffirmation':
      return [
        { label: 'Transfer', value: d.settlementId, mono: true },
        { label: 'Leg ID', value: String(d.legId) },
        { label: 'Decision', value: d.accept ? 'accepted' : 'rejected' },
        ...(d.keyIndex !== null
          ? [{ label: 'Mediator position', value: String(d.keyIndex + 1) }]
          : []),
      ];
    case 'setAssetFrozen':
      return [
        { label: 'Asset ID', value: d.assetId },
        {
          label: 'Freeze',
          value: d.changed
            ? `${d.frozen ? 'frozen' : 'unfrozen'}${d.origin ? ` (by ${d.origin === 'Root' ? 'the chain’s root' : 'the issuer'})` : ''}`
            : 'already in this state: nothing changed',
        },
        ...(d.assetLeaf
          ? [{ label: 'New asset leaf', value: d.assetLeaf, mono: true }]
          : []),
      ];
    case 'updateAssetKeys':
      return [
        { label: 'Asset ID', value: d.assetId },
        ...d.auditors.map((k, i) => ({
          label: `Auditor ${i + 1} key`,
          value: k,
          mono: true,
        })),
        ...d.mediators.map((k, i) => ({
          label: `Mediator ${i + 1} account`,
          value: k,
          mono: true,
        })),
        ...(d.assetLeaf
          ? [{ label: 'New asset leaf', value: d.assetLeaf, mono: true }]
          : []),
      ];
  }
}

/** The one-line summary shown beside the panel's title when it is collapsed. */
export function summary(record: ChainRecord): string {
  const parts = [`confidentialAssets.${record.envelope.call}`];
  if (record.envelope.blockNumber !== null) {
    parts.push(`block #${formatBlock(record.envelope.blockNumber)}`);
  }
  if (record.proof) {
    parts.push(`${formatCount(record.proof.bytes)}-byte proof`);
  }
  parts.push(
    record.updates.length === 0
      ? 'no account state changed'
      : record.updates.length === 1
        ? '1 state update'
        : `${record.updates.length} state updates`,
  );
  return parts.join(' · ');
}
