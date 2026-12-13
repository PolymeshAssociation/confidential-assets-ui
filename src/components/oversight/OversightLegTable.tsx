import { useAsset } from '@/hooks/useAsset';
import type { PartyLookup } from '@/hooks/usePartyAccounts';
import type { OversightLeg } from '@/services/confidential/oversightScan';
import { legKey } from '@/services/confidential/settlement/legKey';
import { plural } from '@/utils/formatText';
import { formatAmount } from '@/utils/tokenAmount';
import { Badge, Group, Stack, Text, Title } from '@mantine/core';
import { OversightLegRow } from './OversightLegRow';
import { groupByAsset } from './oversightView';

/** Every matched open leg, grouped by asset with a count and a total per asset. */
export function OversightLegTable({
  legs,
  lookups,
  partiesRequested,
  onLookUpParties,
  onOpen,
  onReadWithoutLimit,
  busy,
}: {
  legs: readonly OversightLeg[];
  lookups: ReadonlyMap<string, PartyLookup>;
  /** Whether the user asked to look up this leg's parties on the node. */
  partiesRequested: (leg: OversightLeg) => boolean;
  onLookUpParties: (leg: OversightLeg) => void;
  onOpen: (leg: OversightLeg) => void;
  onReadWithoutLimit: (leg: OversightLeg) => void;
  busy: boolean;
}) {
  const { assetDetailsMap } = useAsset();
  if (legs.length === 0) return null;
  return (
    <Stack gap="md" data-testid="oversight-legs">
      <Title order={4}>Open legs your key reads</Title>
      {groupByAsset(legs).map((g) => {
        const asset =
          g.assetId !== null
            ? assetDetailsMap.get(String(g.assetId))
            : undefined;
        return (
          <Stack key={String(g.assetId)} gap="xs">
            <Group gap="xs">
              <Text fw={600}>
                {g.assetId === null
                  ? 'Amount over the limit'
                  : `${asset?.name || 'Unknown asset'} (ID ${g.assetId})`}
              </Text>
              <Badge>{plural(g.count, 'leg')}</Badge>
              {g.assetId !== null && (
                <Text size="sm" c="dimmed">
                  total {formatAmount(g.total.toString(), asset?.decimals ?? 0)}{' '}
                  {asset?.symbol ?? 'smallest unit'}
                </Text>
              )}
            </Group>
            {g.legs.map((leg) => (
              <OversightLegRow
                key={legKey(leg)}
                leg={leg}
                asset={asset}
                lookups={lookups}
                partiesRequested={partiesRequested(leg)}
                onLookUpParties={() => onLookUpParties(leg)}
                onOpen={() => onOpen(leg)}
                onReadWithoutLimit={() => onReadWithoutLimit(leg)}
                busy={busy}
              />
            ))}
          </Stack>
        );
      })}
    </Stack>
  );
}
