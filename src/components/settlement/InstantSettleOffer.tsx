import { Anchor, Button, Card, Group, Stack, Text } from '@mantine/core';
import { IconBolt, IconRefresh } from '@tabler/icons-react';
import { SHARE_DRAFT_INSTEAD } from './draftCopy';
import { keysWithRoles } from './instantSettleCopy';
import type { InstantSettleNotice } from './useInstantSettleAction';
import type { InstantOffer } from './useInstantSettleOffer';

interface InstantSettleOfferProps {
  offer: InstantOffer;
  onSettle: () => void;
  disabled?: boolean;
  /** What happened to the last attempt (a cancelled prompt, a refusal worth retrying). */
  notice?: InstantSettleNotice | null;
  /** When a key is in another browser: switch the form to a draft for proofs from other parties. */
  onShareDraft?: () => void;
}

/**
 * "Settle instantly", above a transfer form's buttons: a card when every key of the transfer is
 * stored here, one dimmed line when it nearly is, nothing otherwise.
 */
export function InstantSettleOffer({
  offer,
  onSettle,
  disabled,
  notice,
  onShareDraft,
}: InstantSettleOfferProps) {
  const noticeLine = notice ? (
    <Text size="xs" c={notice.kind === 'rebuild' ? 'yellow.8' : 'dimmed'}>
      {notice.message}
    </Text>
  ) : null;

  if (offer.status === 'nearMiss') {
    return (
      <Stack gap={4}>
        {noticeLine}
        <Text size="xs" c="dimmed" data-testid="instant-settle-near-miss">
          {offer.message}
        </Text>
        {offer.blocker.reason === 'keyNotLocal' && onShareDraft && (
          <Anchor
            component="button"
            type="button"
            size="xs"
            onClick={onShareDraft}
            data-testid="instant-settle-share-draft"
          >
            {SHARE_DRAFT_INSTEAD}
          </Anchor>
        )}
      </Stack>
    );
  }
  if (offer.status !== 'eligible') return noticeLine;

  const { plan, prompts, signer, nameOf } = offer;
  return (
    <Card withBorder padding="sm" data-testid="instant-settle-offer">
      <Stack gap="xs">
        <Text size="sm">
          <Text span fw={700}>
            Settle instantly.
          </Text>{' '}
          Every key of this transfer is stored in this browser:{' '}
          {keysWithRoles(plan, nameOf)}. One transaction creates the transfer,
          affirms it for every party and moves the amount. No affirmation, claim
          or counter update follows.
        </Text>
        <Text size="xs" c="dimmed">
          Every proof is built for the account that signs it,{' '}
          <Text span fw={700} inherit>
            {signer}
          </Text>
          . The chain refuses the transaction (<code>InvalidProof</code>) if any
          other account submits it, so no proof can be taken out and used
          elsewhere. Don&apos;t change the signing account until it is sent.
        </Text>
        <Text size="xs" c="dimmed">
          {prompts.length > 0
            ? `You will be asked for the password of each key in turn (${prompts.length}): ${prompts.join(', ')}. Each key is locked again when its proofs are built.`
            : 'Every key it needs is unlocked already. Each key is locked when its proofs are built.'}
        </Text>
        {noticeLine}
        <Group justify="flex-end">
          <Button
            variant="light"
            onClick={onSettle}
            disabled={disabled}
            leftSection={
              notice?.kind === 'rebuild' ? (
                <IconRefresh size={16} />
              ) : (
                <IconBolt size={16} />
              )
            }
          >
            {notice?.kind === 'rebuild'
              ? 'Settle instantly again'
              : 'Settle instantly'}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
