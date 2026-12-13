import { SettlementStatusBadge } from '@/components/status';
import { usePolymesh } from '@/hooks/usePolymesh';
import { readSettlementStatus } from '@/services/confidential/chainReads';
import { draftProgress } from '@/services/confidential/settlement';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import { shortenHex } from '@/utils/shortenHex';
import { Badge, Button, Table, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import { progressText } from '../draftCopy';
import { useAccountName } from './useDraftSubmit';

/**
 * This chain's drafts in this browser: name or short reference, submitter, progress and the
 * chain's status. A draft the chain shows settles the answers built here.
 */
export function DraftList({
  drafts,
  onOpen,
  onSettled,
}: {
  drafts: SettlementDraftRecord[];
  onOpen: (record: SettlementDraftRecord) => void;
  /** A draft with answers from this browser is on chain: check their states. */
  onSettled: (record: SettlementDraftRecord) => void;
}) {
  const { polkadotApi } = usePolymesh();
  const nameOf = useAccountName();
  const [statuses, setStatuses] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!polkadotApi) return;
    let live = true;
    void (async () => {
      const next: Record<string, string> = {};
      for (const record of drafts) {
        const ref = record.draft.settlementRef.toLowerCase();
        try {
          next[ref] = await readSettlementStatus({
            polkadotApi,
            settlementRef: ref,
          });
        } catch (err) {
          console.warn('[Settlement drafts] Status read failed:', err);
        }
        if (next[ref] && next[ref] !== 'absent' && record.answers.length > 0)
          onSettled(record);
      }
      if (live) setStatuses(next);
    })();
    return () => {
      live = false;
    };
    // Once per list; onSettled is a stable action of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts, polkadotApi]);

  if (drafts.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        No drafts in this browser.
      </Text>
    );
  }

  return (
    <Table.ScrollContainer minWidth={480}>
      <Table highlightOnHover data-testid="draft-list">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Draft</Table.Th>
            <Table.Th>Submitter</Table.Th>
            <Table.Th>Proofs</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {drafts.map((record) => {
            const ref = record.draft.settlementRef.toLowerCase();
            const status = statuses[ref];
            const total = record.mediatorCounts
              ? record.mediatorCounts.reduce((a, n) => a + n + 2, 0)
              : null;
            const { complete } = draftProgress(record);
            return (
              <Table.Tr key={ref}>
                <Table.Td>{record.label ?? shortenHex(ref)}</Table.Td>
                <Table.Td>{nameOf(record.draft.submitter)}</Table.Td>
                <Table.Td>
                  {record.mediatorCounts || record.received.length > 0
                    ? progressText(record.received.length, total)
                    : record.answers.length > 0
                      ? 'Answered'
                      : '—'}
                </Table.Td>
                <Table.Td>
                  {status === undefined ? (
                    <Text size="xs" c="dimmed">
                      …
                    </Text>
                  ) : status === 'absent' ? (
                    <Badge color={complete === true ? 'teal' : 'yellow'}>
                      {record.submitted && 'outcomeUnknown' in record.submitted
                        ? 'Outcome unknown'
                        : 'Not on chain'}
                    </Badge>
                  ) : (
                    <SettlementStatusBadge
                      status={status}
                      label={status === 'Finalized' ? 'Settled' : status}
                    />
                  )}
                </Table.Td>
                <Table.Td>
                  <Button
                    size="xs"
                    variant="light"
                    onClick={() => onOpen(record)}
                  >
                    Open
                  </Button>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
