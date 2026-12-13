import { SectionLabel } from '@/components/common/SectionLabel';
import { RoleBadge } from '@/components/status';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import type { PartyLookup } from '@/hooks/usePartyAccounts';
import type { OversightLeg } from '@/services/confidential/oversightScan';
import type { AssetDetails } from '@/types/asset';
import { normalizeHexKey } from '@/utils/hex';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Badge,
  Button,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import type { ReactNode } from 'react';
import { OVERSIGHT_COPY } from './oversightCopy';
import { keyView, publicCells } from './oversightView';

function Party({
  label,
  encryptionKey,
  lookup,
}: {
  label: string;
  encryptionKey: string | null;
  lookup: PartyLookup | undefined;
}) {
  return (
    <Stack gap={0}>
      <Group gap="xs">
        <Text size="xs" c="dimmed" w={60}>
          {label}
        </Text>
        {encryptionKey ? (
          <TruncatedWithCopy value={encryptionKey} size="xs" />
        ) : (
          <Text size="xs">Hidden</Text>
        )}
      </Group>
      {encryptionKey && lookup?.status === 'done' && (
        <Group gap="xs" pl={68}>
          {lookup.account.accountPublicKey ? (
            <>
              <Text size="xs" c="dimmed">
                account
              </Text>
              <TruncatedWithCopy
                value={lookup.account.accountPublicKey}
                size="xs"
              />
            </>
          ) : (
            <Text size="xs" c="dimmed">
              no registered account
            </Text>
          )}
          {lookup.account.did && (
            <>
              <Text size="xs" c="dimmed">
                identity
              </Text>
              <TruncatedWithCopy value={lookup.account.did} size="xs" />
            </>
          )}
        </Group>
      )}
    </Stack>
  );
}

/**
 * One open leg: what the chain holds beside what the key reads. Under 48em the two columns
 * stack.
 */
export function OversightLegRow({
  leg,
  asset,
  lookups,
  partiesRequested,
  onLookUpParties,
  onOpen,
  onReadWithoutLimit,
  busy,
  children,
}: {
  leg: OversightLeg;
  asset: AssetDetails | undefined;
  lookups: ReadonlyMap<string, PartyLookup>;
  /** The user asked to look this leg's parties up on the node: only then are lookups shown. */
  partiesRequested: boolean;
  onLookUpParties: () => void;
  onOpen: () => void;
  onReadWithoutLimit: () => void;
  busy: boolean;
  /** Extra content under the row (the decision buttons). */
  children?: ReactNode;
}) {
  const k = keyView(leg);
  return (
    <Card withBorder padding="sm" radius="sm" data-testid="oversight-leg">
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Stack gap={4}>
          <SectionLabel>{OVERSIGHT_COPY.publicHeading}</SectionLabel>
          {publicCells(leg).map((c) => (
            <Group key={c.label} gap="xs" wrap="nowrap">
              <Text size="xs" c="dimmed" w={150} style={{ flexShrink: 0 }}>
                {c.label}
              </Text>
              {c.mono ? (
                <TruncatedWithCopy value={c.value} size="xs" />
              ) : (
                <Text size="xs">{c.value}</Text>
              )}
            </Group>
          ))}
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.legSize}
          </Text>
        </Stack>
        <Stack gap={4}>
          <SectionLabel>{OVERSIGHT_COPY.keyHeading}</SectionLabel>
          <Group gap="xs">
            <RoleBadge role={leg.role} label={k.role} />
            {k.partyRole && <Badge>also {k.partyRole.toLowerCase()}</Badge>}
            {leg.fromChainCopy && <Badge color="yellow">chain copy</Badge>}
          </Group>
          {leg.fromChainCopy && (
            <Text size="xs" c="dimmed">
              {OVERSIGHT_COPY.chainCopyDiffers}
            </Text>
          )}
          {leg.read === 'over-limit' ? (
            <Stack gap={4} data-testid="oversight-over-limit">
              <Text size="sm">{OVERSIGHT_COPY.overLimit}</Text>
              <Button
                size="xs"
                variant="light"
                loading={busy}
                onClick={onReadWithoutLimit}
              >
                {OVERSIGHT_COPY.readWithoutLimit}
              </Button>
            </Stack>
          ) : (
            <>
              <Group justify="space-between" gap="xs">
                <Text size="sm" fw={600}>
                  {asset?.name || 'Unknown asset'}{' '}
                  <Text span size="xs" c="dimmed">
                    ID {k.assetId}
                  </Text>
                </Text>
                <Text size="sm" fw={600} data-testid="oversight-amount">
                  {k.amount !== null
                    ? formatAmount(k.amount.toString(), asset?.decimals ?? 0)
                    : ''}
                  <Text span c="dimmed" size="xs" ml={4}>
                    {asset ? asset.symbol : 'smallest unit'}
                  </Text>
                </Text>
              </Group>
              <Party
                label="Sender"
                encryptionKey={k.sender}
                lookup={
                  partiesRequested && k.sender
                    ? lookups.get(normalizeHexKey(k.sender))
                    : undefined
                }
              />
              <Party
                label="Receiver"
                encryptionKey={k.receiver}
                lookup={
                  partiesRequested && k.receiver
                    ? lookups.get(normalizeHexKey(k.receiver))
                    : undefined
                }
              />
              <Text size="xs" c="dimmed">
                {OVERSIGHT_COPY.parties}
              </Text>
              {(k.sender || k.receiver) && !partiesRequested && (
                <Stack gap={2} data-testid="oversight-parties-lookup">
                  <Group gap="xs">
                    <Button
                      size="compact-xs"
                      variant="light"
                      onClick={onLookUpParties}
                    >
                      {OVERSIGHT_COPY.partiesLookup}
                    </Button>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {OVERSIGHT_COPY.partiesLookupNote}
                  </Text>
                </Stack>
              )}
            </>
          )}
          <Group gap="xs">
            <Button size="compact-xs" variant="subtle" onClick={onOpen}>
              Open transfer
            </Button>
          </Group>
        </Stack>
      </SimpleGrid>
      {children}
    </Card>
  );
}
