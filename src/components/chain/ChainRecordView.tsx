import { SectionLabel } from '@/components/common/SectionLabel';
import { usePolymesh } from '@/hooks/usePolymesh';
import type {
  ChainRecord,
  ChainStateUpdate,
} from '@/services/confidential/chainRecord';
import { sameAccount } from '@/utils/sameAccount';
import { List, Stack, Text } from '@mantine/core';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconCircleDashed,
} from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { ChainRows } from './ChainRows';
import {
  MATCH_TEXT,
  RELAYER_NOTE,
  hidden,
  inferable,
  showsRelayerNote,
} from './chainSeesCopy';
import type { FeeUnit } from './chainSeesView';
import { detailRows, envelopeRows, updateRows } from './chainSeesView';
import { ExplorerLink } from './ExplorerLink';

function Heading({ children }: { children: ReactNode }) {
  return <SectionLabel>{children}</SectionLabel>;
}

function MatchLine({
  update,
  unmatchedText,
}: {
  update: ChainStateUpdate;
  unmatchedText?: string;
}) {
  if (update.matches === true) {
    return (
      <Text size="xs" c="green" data-testid="chain-match">
        <IconCircleCheck size={12} style={{ verticalAlign: 'middle' }} />{' '}
        {MATCH_TEXT.true}
      </Text>
    );
  }
  if (update.matches === false) {
    return (
      <Text size="xs" c="red" data-testid="chain-match">
        <IconAlertTriangle size={12} style={{ verticalAlign: 'middle' }} />{' '}
        {MATCH_TEXT.false}
      </Text>
    );
  }
  return (
    <Text
      size="xs"
      c={unmatchedText ? 'dimmed' : 'yellow'}
      data-testid="chain-match"
    >
      <IconCircleDashed size={12} style={{ verticalAlign: 'middle' }} />{' '}
      {unmatchedText ?? MATCH_TEXT.null}
    </Text>
  );
}

/** The native token's decimals and symbol, from the connected chain's registry. */
function useFeeUnit(): FeeUnit | null {
  const { polkadotApi } = usePolymesh();
  const decimals = polkadotApi?.registry.chainDecimals[0];
  const symbol = polkadotApi?.registry.chainTokens[0];
  return decimals !== undefined && symbol ? { decimals, symbol } : null;
}

/**
 * One transaction's public record: the transaction, its account state updates, the call's
 * public details, and what is not in it and what can still be worked out.
 */
export function ChainRecordView({
  record,
  unmatchedText,
  extra,
}: {
  record: ChainRecord;
  /** Replaces "Not matched to an event yet." (an indexer row has no proof side). */
  unmatchedText?: string;
  /** More public rows of the call, shown under "Also public". */
  extra?: ReactNode;
}) {
  const { selectedAccount, accountIdentity } = usePolymesh();
  const feeUnit = useFeeUnit();
  const { envelope } = record;
  const signerIdentity =
    envelope.signer &&
    selectedAccount &&
    sameAccount(selectedAccount.address, envelope.signer)
      ? accountIdentity
      : null;
  const details = detailRows(record);
  const rootBlock = record.updates.find((u) => u.rootBlock !== null)?.rootBlock;
  const notIn = hidden(envelope.call, rootBlock ?? null);
  const workOut = inferable(envelope.call);

  return (
    <Stack gap="sm" data-testid="chain-record">
      <Stack gap={6}>
        <Heading>Transaction</Heading>
        <ChainRows
          size="xs"
          rows={envelopeRows(record, { signerIdentity, feeUnit })}
        />
        {envelope.blockNumber !== null && (
          <div>
            <ExplorerLink
              blockNumber={envelope.blockNumber}
              blockHash={envelope.blockHash ?? undefined}
              extrinsicHash={envelope.txHash ?? undefined}
              txIndex={envelope.txIndex ?? undefined}
            />
          </div>
        )}
      </Stack>

      <Stack gap={6}>
        <Heading>Account state</Heading>
        {record.updates.length === 0 ? (
          <Text size="xs" c="dimmed">
            This transaction changes no account state.
          </Text>
        ) : (
          record.updates.map((u, i) => (
            <Stack
              gap={4}
              key={`${u.label ?? ''}${u.nullifier ?? u.proofCommitment ?? i}`}
            >
              {u.label && (
                <Text size="xs" fw={600}>
                  {u.label}
                </Text>
              )}
              <ChainRows size="xs" rows={updateRows(u)} />
              <MatchLine update={u} unmatchedText={unmatchedText} />
            </Stack>
          ))
        )}
      </Stack>

      {(details.length > 0 || extra) && (
        <Stack gap={6}>
          <Heading>Also public</Heading>
          {details.length > 0 && <ChainRows size="xs" rows={details} />}
          {extra}
        </Stack>
      )}

      {notIn.length > 0 && (
        <Stack gap={4}>
          <Heading>Not in the transaction</Heading>
          <List size="xs" spacing={2}>
            {notIn.map((line) => (
              <List.Item key={line}>{line}</List.Item>
            ))}
          </List>
        </Stack>
      )}
      {workOut.length > 0 && (
        <Stack gap={4}>
          <Heading>What an observer can still work out</Heading>
          <List size="xs" spacing={2}>
            {workOut.map((line) => (
              <List.Item key={line}>{line}</List.Item>
            ))}
          </List>
        </Stack>
      )}
      {showsRelayerNote(envelope.call) && (
        <Text size="xs" c="dimmed">
          {RELAYER_NOTE}
        </Text>
      )}
    </Stack>
  );
}
