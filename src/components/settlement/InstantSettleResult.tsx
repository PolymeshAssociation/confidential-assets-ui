import { TruncatedKey } from '@/components';
import { TxSummary } from '@/components/chain/TxSummary';
import { SectionLabel } from '@/components/common/SectionLabel';
import { SuccessBody } from '@/components/common/SuccessBody';
import type { SettleInstantlyOutput } from '@/context/settlement/types';
import { useAsset } from '@/hooks/useAsset';
import { formatAmount } from '@/utils/tokenAmount';
import { Alert, Badge, Button, Card, Stack, Text } from '@mantine/core';
import { IconCircleCheck } from '@tabler/icons-react';
import { partyRoleText } from './instantSettleCopy';
import { PartyBalancesTable } from './PartyBalancesTable';

interface InstantSettleResultProps {
  result: SettleInstantlyOutput;
  onClose: () => void;
}

/**
 * The completion step of "Settle instantly": every party's new balance (every key is in this
 * browser, so the page knows each side), and nothing left to do. Built from what the page
 * sent, not from chain storage: an executed instant settlement's legs are pruned.
 */
export function InstantSettleResult({
  result,
  onClose,
}: InstantSettleResultProps) {
  const { registeredAssets } = useAsset();
  const assetOf = (assetId: string) =>
    registeredAssets.find((a) => a.assetId === assetId);

  return (
    <SuccessBody
      title="Settled in one transaction"
      testId="instant-settle-result"
    >
      <Stack gap="md" w="100%">
        <TxSummary
          title="Transfer"
          rows={
            <TruncatedKey value={result.settlementId} label="Transfer ID" />
          }
          txHash={result.txHash}
          blockNumber={result.blockNumber}
          record={result.chainRecord}
        />

        <Card withBorder p="md">
          <Stack gap="xs">
            <SectionLabel>Every party</SectionLabel>
            <PartyBalancesTable
              headings={['Key', 'Role', 'New balance']}
              rows={result.parties.map((p) => {
                const asset = assetOf(p.assetId);
                return {
                  key: `${p.legId}-${p.role}`,
                  party: p.name,
                  detail: partyRoleText(p.role, p.legId),
                  balance:
                    p.status === 'committed' ? (
                      `${formatAmount(p.balance, asset?.decimals ?? 0)} ${asset?.symbol || `asset ${p.assetId}`}`
                    ) : (
                      <Badge color="yellow">
                        being checked against the chain
                      </Badge>
                    ),
                };
              })}
            />
          </Stack>
        </Card>
      </Stack>

      <Alert
        icon={<IconCircleCheck size={16} />}
        title="Nothing more to do"
        color="green"
        w="100%"
      >
        <Text size="sm">
          No party affirms, claims or updates a counter for this transfer.
        </Text>
      </Alert>

      <Button onClick={onClose} variant="light" fullWidth>
        Close
      </Button>
    </SuccessBody>
  );
}
