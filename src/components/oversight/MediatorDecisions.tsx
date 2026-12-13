import { RecentChainRecordPanel } from '@/components/chain';
import { InlineConfirm } from '@/components/common/InlineConfirm';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import type { OversightLeg } from '@/services/confidential/oversightScan';
import { legKey } from '@/services/confidential/settlement/legKey';
import {
  createMediatorDecisionLog,
  rejectedSettlements,
} from '@/services/session/mediatorDecisionLog';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { shortenHex } from '@/utils/shortenHex';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { OVERSIGHT_COPY, roleLabel } from './oversightCopy';

/**
 * The legs waiting for this mediator's decision (`isDecisionRow`: from the chain's state), each
 * with Accept and Reject. One decision per transaction (`affirmAsMediator`, which binds the
 * signer first and builds the proof with the asset and amount shown as its check). Reject asks
 * again in place. After a decision every shown leg of that transfer is re-read from the chain
 * (`onDecided`), and the transaction's public record is shown. A rejected transfer's other legs
 * leave the list at once, before that re-read.
 *
 * The decisions shown keep no decrypted value, and go on a lock or a key change
 * (`mediatorDecisionLog.ts`).
 */
export function MediatorDecisions({
  legs,
  onDecided,
}: {
  legs: readonly OversightLeg[];
  /** Re-reads every shown leg of the transfer from the chain. */
  onDecided: (settlementId: string) => Promise<void>;
}) {
  const { affirmAsMediator } = useSettlement();
  const { assetDetailsMap } = useAsset();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmReject, setConfirmReject] = useState<string | null>(null);
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const { selectedKey } = useConfidentialKey();
  const { genesisHash } = usePolymesh();
  const account = selectedKey?.publicKey ?? null;
  const [log] = useState(() => createMediatorDecisionLog(dartWorker));
  const decided = useSyncExternalStore(
    log.subscribe,
    log.getSnapshot,
    log.getSnapshot,
  );

  // Another key or network: nothing of the last one's decisions stays.
  useEffect(() => {
    log.reset(account);
    setConfirmReject(null);
    setErrors(new Map());
  }, [log, account, genesisHash]);

  const rejected = rejectedSettlements(decided);
  const open = legs.filter((l) => !rejected.has(l.settlementId));

  const decide = async (leg: OversightLeg, accept: boolean) => {
    if (!leg.values) return;
    const key = legKey(leg);
    setBusy(key);
    setErrors((m) => {
      const next = new Map(m);
      next.delete(key);
      return next;
    });
    const since = Date.now();
    try {
      await affirmAsMediator({
        settlementId: leg.settlementId,
        legId: leg.legId,
        assetId: String(leg.values.assetId),
        amount: leg.values.amount,
        accept,
      });
      log.add({
        settlementId: leg.settlementId,
        legId: leg.legId,
        accept,
        since,
      });
      setConfirmReject(null);
      await onDecided(leg.settlementId);
    } catch (e) {
      if (!isPasswordEntryCancelled(e)) {
        setErrors((m) => new Map(m).set(key, getErrorMessage(e)));
      }
    } finally {
      setBusy(null);
    }
  };

  if (open.length === 0 && decided.length === 0) return null;

  return (
    <Stack gap="xs" data-testid="oversight-decisions">
      <Title order={4}>{OVERSIGHT_COPY.decisionsHeading}</Title>
      {open.length > 0 && (
        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.decisionProof}
          </Text>
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.decisionPublic}
          </Text>
          <Text size="xs" c="dimmed">
            {OVERSIGHT_COPY.decisionSigner}
          </Text>
        </Stack>
      )}
      {open.map((leg) => {
        const key = legKey(leg);
        const asset = leg.values
          ? assetDetailsMap.get(String(leg.values.assetId))
          : undefined;
        return (
          <Card
            key={key}
            withBorder
            padding="sm"
            radius="sm"
            data-testid="oversight-decision"
          >
            <Stack gap="xs">
              <Group gap="xs" justify="space-between">
                <Group gap="xs">
                  <Badge color="orange">
                    {roleLabel(leg.role, leg.roleIndex)}
                  </Badge>
                  <TruncatedWithCopy value={leg.settlementId} size="xs" />
                  <Text size="xs">leg {leg.legId}</Text>
                </Group>
                {leg.values ? (
                  <Text size="sm" fw={600}>
                    {formatAmount(
                      leg.values.amount.toString(),
                      asset?.decimals ?? 0,
                    )}{' '}
                    <Text span size="xs" c="dimmed">
                      {asset
                        ? `${asset.symbol} (${asset.name}, ID ${leg.values.assetId})`
                        : `asset ${leg.values.assetId}, smallest unit`}
                    </Text>
                  </Text>
                ) : (
                  <Text size="sm">{OVERSIGHT_COPY.overLimit}</Text>
                )}
              </Group>
              {confirmReject === key ? (
                <InlineConfirm
                  text={OVERSIGHT_COPY.rejectConfirm}
                  confirmLabel={OVERSIGHT_COPY.rejectYes}
                  busy={busy === key}
                  onConfirm={() => void decide(leg, false)}
                  onCancel={() => setConfirmReject(null)}
                  testId="oversight-reject-confirm"
                />
              ) : (
                <Group gap="xs">
                  <Button
                    size="xs"
                    color="green"
                    disabled={!leg.values || busy !== null}
                    loading={busy === key}
                    onClick={() => void decide(leg, true)}
                  >
                    Accept
                  </Button>
                  <Button
                    size="xs"
                    color="red"
                    variant="light"
                    disabled={!leg.values || busy !== null}
                    onClick={() => setConfirmReject(key)}
                  >
                    Reject
                  </Button>
                </Group>
              )}
              {errors.get(key) && (
                <Text size="sm" c="red">
                  {errors.get(key)}
                </Text>
              )}
            </Stack>
          </Card>
        );
      })}
      {decided.map(({ settlementId, legId, accept, since }) => (
        <Alert
          key={legKey({ settlementId, legId })}
          color={accept ? 'green' : 'red'}
          data-testid="oversight-decided"
        >
          <Stack gap="xs">
            <Text size="sm">
              Leg {legId} of{' '}
              <Text span ff="monospace" size="xs">
                {shortenHex(settlementId, { head: 8, tail: 0 })}
              </Text>
              : {accept ? OVERSIGHT_COPY.accepted : OVERSIGHT_COPY.rejected}
            </Text>
            <RecentChainRecordPanel
              scope={{ settlementId, legId }}
              call="mediatorAffirmation"
              since={since}
            />
          </Stack>
        </Alert>
      ))}
    </Stack>
  );
}
