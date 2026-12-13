/**
 * The auditor and mediator console: every open transfer leg the selected key reads as an
 * auditor or mediator, beside what the chain holds for it. Decryption runs in the worker; the
 * decrypted values stay in memory (`useOversightScan`).
 */

import {
  FinishedLegs,
  MediatorDecisions,
  OVERSIGHT_COPY,
  OversightLegTable,
  OversightRolesCard,
  OversightScanBar,
  roleLabel,
  splitDecisions,
} from '@/components/oversight';
import { SettlementDetailsModal } from '@/components/settlement/SettlementDetailsModal';
import { RoleBadge } from '@/components/status';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useModal } from '@/hooks/useModal';
import { useOversightScan } from '@/hooks/useOversightScan';
import { usePartyAccounts } from '@/hooks/usePartyAccounts';
import type { OversightLeg } from '@/services/confidential/oversightScan';
import { legKey } from '@/services/confidential/settlement/legKey';
import {
  Alert,
  Button,
  Card,
  Container,
  Group,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useEffect, useMemo, useState } from 'react';

export function OversightPage() {
  const { selectedKey } = useConfidentialKey();
  const { openConfidentialAccountModal } = useModal();
  const { ensureAssetDetails } = useAsset();
  const scan = useOversightScan();
  const [open, setOpen] = useState<{
    settlementId: string;
    legId: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const legs = useMemo(() => scan.result?.legs ?? [], [scan.result]);
  // The legs whose parties the user asked to look up on the node: only those keys are sent.
  // Cleared with the rows (a lock, another key) and on a new result.
  const [lookUp, setLookUp] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setLookUp(new Set()), [selectedKey?.publicKey]);
  useEffect(() => {
    if (!scan.result) setLookUp(new Set());
  }, [scan.result]);
  const partyKeys = useMemo(
    () =>
      legs
        .filter((l) => lookUp.has(legKey(l)))
        .flatMap((l) =>
          [l.values?.sender, l.values?.receiver].filter(
            (k): k is string => !!k,
          ),
        ),
    [legs, lookUp],
  );
  const { lookups } = usePartyAccounts(partyKeys);

  // Names, symbols and decimals are public: read from the chain.
  useEffect(() => {
    void ensureAssetDetails(
      legs.flatMap((l) => (l.values ? [String(l.values.assetId)] : [])),
    );
  }, [legs, ensureAssetDetails]);

  const readWithoutLimit = async (leg: OversightLeg) => {
    setBusy(true);
    try {
      await scan.readWithoutLimit(leg);
    } finally {
      setBusy(false);
    }
  };

  const { decisions } = useMemo(() => splitDecisions(legs), [legs]);
  const locked = !scan.result && (scan.stored?.legs.length ?? 0) > 0;

  return (
    <Container size="xl" py="md">
      <Stack gap="lg" data-testid="oversight-page">
        <Stack gap="xs">
          <Title order={2}>Auditing and mediation</Title>
          <Text size="sm">{OVERSIGHT_COPY.intro}</Text>
          <Text size="sm" c="dimmed">
            {OVERSIGHT_COPY.roles}
          </Text>
        </Stack>

        {!selectedKey ? (
          <Alert color="gray">
            <Group gap="sm">
              <Text size="sm">
                Select a confidential account to see the legs its key reads.
              </Text>
              <Button
                size="xs"
                variant="light"
                onClick={openConfidentialAccountModal}
              >
                Select an account
              </Button>
            </Group>
          </Alert>
        ) : (
          <>
            <OversightRolesCard
              accountPublicKey={selectedKey.publicKey}
              encryptionPublicKey={selectedKey.encryptionPublicKey}
            />
            <OversightScanBar
              source={scan.source}
              running={scan.running}
              progress={scan.progress}
              result={scan.result}
              error={scan.error}
              onScan={() => void scan.scan()}
              onCancel={scan.cancel}
            />
            {locked && (
              <Stack gap="xs" data-testid="oversight-locked">
                <Title order={4}>Open legs your key read before</Title>
                {scan.stored!.legs.map((l) => (
                  <Card key={legKey(l)} withBorder padding="xs" radius="sm">
                    <Group gap="sm">
                      <RoleBadge
                        role={l.role}
                        label={roleLabel(l.role, l.roleIndex)}
                      />
                      <TruncatedWithCopy value={l.settlementId} size="xs" />
                      <Text size="xs">leg {l.legId}</Text>
                      <Text size="xs" c="dimmed">
                        {OVERSIGHT_COPY.locked}
                      </Text>
                    </Group>
                  </Card>
                ))}
              </Stack>
            )}
            <MediatorDecisions
              legs={decisions}
              onDecided={(settlementId) => scan.refreshSettlement(settlementId)}
            />
            <OversightLegTable
              legs={legs}
              lookups={lookups}
              partiesRequested={(l) => lookUp.has(legKey(l))}
              onLookUpParties={(l) =>
                setLookUp((s) => new Set(s).add(legKey(l)))
              }
              onOpen={(l) =>
                setOpen({ settlementId: l.settlementId, legId: l.legId })
              }
              onReadWithoutLimit={(l) => void readWithoutLimit(l)}
              busy={busy || scan.running}
            />
            <FinishedLegs />
          </>
        )}
      </Stack>
      {open && (
        <SettlementDetailsModal
          opened
          onClose={() => setOpen(null)}
          settlementId={open.settlementId}
          initialLegId={open.legId}
        />
      )}
    </Container>
  );
}
