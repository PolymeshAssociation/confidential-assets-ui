import type { ChainRowItem } from '@/components/chain';
import {
  ChainRecordView,
  ChainRows,
  ChainSeesPanel,
  LEG_PUBLIC,
  LEG_STORED,
  signerSentence,
} from '@/components/chain';
import { SectionLabel } from '@/components/common/SectionLabel';
import { useChainRecords } from '@/hooks/useChainRecords';
import type { LegAffirmationStatus } from '@/types/settlement';
import { formatCount, plural } from '@/utils/formatText';
import { Button, Divider, Stack, Text } from '@mantine/core';
import { useMemo, useState } from 'react';
import { sortedMediators } from './settlementStatusText';

/** Records shown at once; the rest behind "Show older". */
const SHOWN = 5;

function legRows({
  encryptedLeg,
  affirmStatus,
  settlementStatus,
  legCount,
  memo,
}: LegChainViewProps): ChainRowItem[] {
  const rows: ChainRowItem[] = [
    { label: 'Transfer status', value: settlementStatus ?? 'unknown' },
    { label: 'Legs in this transfer', value: String(legCount) },
    { label: 'Memo (public)', value: memo ? `"${memo}"` : 'none' },
  ];
  if (encryptedLeg) {
    rows.push({
      label: `Encrypted leg (${formatCount((encryptedLeg.length - 2) / 2)} bytes)`,
      value: encryptedLeg,
      mono: true,
    });
  } else {
    rows.push({ label: 'Encrypted leg', value: 'not loaded' });
  }
  if (affirmStatus) {
    rows.push({
      label: 'Mediators on this leg',
      value: String(affirmStatus.mediators.size),
    });
    rows.push({
      label: 'Affirmations',
      value: [
        `sender ${affirmStatus.sender}`,
        `receiver ${affirmStatus.receiver}`,
        ...sortedMediators(affirmStatus.mediators).map(
          ([idx, status]) => `mediator ${idx + 1} ${status}`,
        ),
      ].join(', '),
    });
  }
  return rows;
}

interface LegChainViewProps {
  settlementId: string;
  legId: number;
  encryptedLeg: string | undefined;
  affirmStatus: LegAffirmationStatus | undefined;
  settlementStatus: string | undefined;
  legCount: number;
  memo: string | null;
  /** This account's side of the leg, when it is the sender or the receiver. */
  side: 'sender' | 'receiver' | null;
}

/**
 * "What the chain sees" of a leg: the leg as stored, what that means, and this browser's
 * transactions on it in this session (the leg's own, and the transfer's creation).
 */
export function LegChainView(props: LegChainViewProps) {
  const { settlementId, legId, side } = props;
  const legRecords = useChainRecords({ settlementId, legId });
  const transferRecords = useChainRecords({ settlementId });
  const records = useMemo(
    () => [...legRecords, ...transferRecords].sort((a, b) => b.id - a.id),
    [legRecords, transferRecords],
  );
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? records : records.slice(0, SHOWN);

  return (
    <ChainSeesPanel
      summary={`${plural(records.length, 'transaction')} from this browser in this session`}
    >
      <Stack gap={6}>
        <SectionLabel>This leg, as stored</SectionLabel>
        <ChainRows size="xs" rows={legRows(props)} />
        <Text size="xs" c="dimmed">
          {LEG_STORED}
        </Text>
        <Text size="xs" c="dimmed">
          {LEG_PUBLIC}
        </Text>
        <Text size="xs" c="dimmed" data-testid="chain-signer-note">
          {signerSentence(side)}
        </Text>
      </Stack>
      <Divider />
      <SectionLabel>Your transactions on this leg (this session)</SectionLabel>
      {records.length === 0 ? (
        <Text size="xs" c="dimmed">
          No transaction from this browser on this leg in this session.
        </Text>
      ) : (
        shown.map((r, i) => (
          <Stack gap="xs" key={r.id}>
            {i > 0 && <Divider variant="dashed" />}
            <ChainRecordView record={r.record} />
          </Stack>
        ))
      )}
      {!showAll && records.length > SHOWN && (
        <Button
          variant="subtle"
          size="compact-xs"
          onClick={() => setShowAll(true)}
        >
          Show older ({records.length - SHOWN})
        </Button>
      )}
    </ChainSeesPanel>
  );
}
