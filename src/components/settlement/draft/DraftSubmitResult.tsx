import { TruncatedKey } from '@/components';
import { ChainRecordPanel } from '@/components/chain';
import type { SubmitDraftOutput } from '@/context/settlement/types';
import { useAsset } from '@/hooks/useAsset';
import { formatBlock } from '@/utils/formatText';
import { formatAmount } from '@/utils/tokenAmount';
import { Alert, Card, Group, Stack, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { SETTLED_NOTHING_MORE } from '../draftCopy';
import { PartyBalancesTable } from '../PartyBalancesTable';
import { useAccountName } from './useDraftSubmit';

/** After a submit from this browser: hash, block, what the chain sees, local parties. */
export function DraftSubmitResult({ result }: { result: SubmitDraftOutput }) {
  const { registeredAssets } = useAsset();
  const nameOf = useAccountName();
  const assetOf = (assetId: string) =>
    registeredAssets.find((a) => a.assetId === assetId);
  return (
    <Stack gap="md" data-testid="draft-submit-result">
      <Group gap="xs">
        <IconCheck size={28} color="green" />
        <Text fw={500}>Settled in one transaction</Text>
      </Group>
      <Card withBorder p="md">
        <Stack gap="xs">
          <TruncatedKey value={result.settlementId} label="Transfer ID" />
          <TruncatedKey value={result.txHash} label="Transaction hash" />
          <Text size="sm">
            Block {formatBlock(result.blockNumber)}. Signed by{' '}
            {nameOf(result.submitter)}: a bundle of {result.proofCount} proofs (
            {result.proofBytes} bytes).
          </Text>
        </Stack>
      </Card>
      {result.localParties.length > 0 && (
        <PartyBalancesTable
          headings={['Key in this browser', 'Leg ID', 'New balance']}
          rows={result.localParties.map((p) => {
            const asset = assetOf(p.assetId);
            return {
              key: `${p.accountPublicKey}-${p.assetId}`,
              party: `${p.name} (${p.role})`,
              detail: p.legId,
              balance:
                p.status === 'flagged' || p.balance === undefined
                  ? 'Being checked against the chain'
                  : `${formatAmount(p.balance, asset?.decimals ?? 0)} ${asset?.symbol ?? ''}`,
            };
          })}
        />
      )}
      <Alert color="green">
        <Text size="sm">{SETTLED_NOTHING_MORE}</Text>
      </Alert>
      <ChainRecordPanel record={result.chainRecord} />
    </Stack>
  );
}
