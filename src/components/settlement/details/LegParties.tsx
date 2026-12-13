import { RoleBadge } from '@/components/status';
import type { SettlementRole } from '@/types/settlement';
import { Button, Grid, Group, Paper, Stack, Text } from '@mantine/core';
import type { PartyView } from '../legActions';
import {
  PARTIES_LOOKED_UP,
  PARTIES_LOOKUP,
  PARTIES_LOOKUP_NOTE,
} from '../partyLookupCopy';
import { PartyAccountView } from './PartyAccountView';
import type { LegParty } from './partyActions';

/** The sender or the receiver of a decrypted leg, marked when it is this account. */
function PartyBox({
  party,
  label,
  isYou,
  view,
  onRetryLookup,
}: {
  party: LegParty;
  label: string;
  isYou: boolean;
  view: PartyView;
  onRetryLookup: (encryptionKey: string) => void;
}) {
  return (
    <Paper withBorder p="xs">
      <Stack gap={4}>
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            {label}
          </Text>
          {isYou && <RoleBadge role={party} label="You" size="xs" />}
        </Group>
        <PartyAccountView view={view} onRetry={onRetryLookup} />
      </Stack>
    </Paper>
  );
}

/**
 * The sender and the receiver of a decrypted leg (`useLegParties`), and what looking them up
 * tells the RPC node. Their accounts are looked up only on the user's click (`onLookUp`).
 * Shared by the transfer details and the settlement drafts.
 */
export function LegParties({
  senderEncryptionKey,
  receiverEncryptionKey,
  roles,
  partyOf,
  onRetryLookup,
  onLookUp,
}: {
  /** From the decrypted leg; `null` when the leg hides this party. */
  senderEncryptionKey: string | null;
  receiverEncryptionKey: string | null;
  /** This account's roles in the leg. */
  roles: readonly SettlementRole[];
  partyOf: (encryptionKey: string | null) => PartyView;
  onRetryLookup: (encryptionKey: string) => void;
  /** Asks the node about this leg's two keys. */
  onLookUp: () => void;
}) {
  const notLookedUp = [senderEncryptionKey, receiverEncryptionKey].some(
    (key) => partyOf(key).kind === 'notLookedUp',
  );
  return (
    <>
      <Grid>
        <Grid.Col span={{ base: 12, xs: 6 }}>
          <PartyBox
            party="sender"
            label="Sender"
            isYou={roles.includes('sender')}
            view={partyOf(senderEncryptionKey)}
            onRetryLookup={onRetryLookup}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, xs: 6 }}>
          <PartyBox
            party="receiver"
            label="Receiver"
            isYou={roles.includes('receiver')}
            view={partyOf(receiverEncryptionKey)}
            onRetryLookup={onRetryLookup}
          />
        </Grid.Col>
      </Grid>
      {notLookedUp ? (
        <Stack gap={2} data-testid="leg-parties-lookup">
          <Group gap="xs">
            <Button size="compact-xs" variant="light" onClick={onLookUp}>
              {PARTIES_LOOKUP}
            </Button>
          </Group>
          <Text size="xs" c="dimmed">
            {PARTIES_LOOKUP_NOTE}
          </Text>
        </Stack>
      ) : (
        <Text size="xs" c="dimmed">
          {PARTIES_LOOKED_UP}
        </Text>
      )}
    </>
  );
}
