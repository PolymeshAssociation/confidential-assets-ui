import type { DraftProofEntry } from '@/services/confidential/settlement';
import { draftProgress } from '@/services/confidential/settlement';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import { ActionIcon, Badge, Table, Text, Tooltip } from '@mantine/core';
import { IconTrash } from '@tabler/icons-react';
import { PROOFS_RECEIVED } from '../draftCopy';

/** One row per leg and role: received or missing, with remove for a received proof. */
export function DraftProofTable({
  record,
  onRemove,
  disabled,
}: {
  record: SettlementDraftRecord;
  onRemove: (entry: DraftProofEntry) => void;
  disabled?: boolean;
}) {
  const { slots } = draftProgress(record);
  const rows: {
    legId: number;
    label: string;
    entry?: DraftProofEntry;
  }[] = [];
  for (const slot of slots) {
    const of = (role: DraftProofEntry['role']) =>
      record.received.filter((e) => e.legId === slot.legId && e.role === role);
    for (const role of ['sender', 'receiver'] as const) {
      rows.push({ legId: slot.legId, label: role, entry: of(role)[0] });
    }
    const mediators = of('mediator');
    const needed = slot.mediatorsNeeded ?? mediators.length;
    for (let i = 0; i < Math.max(needed, mediators.length); i++) {
      const entry = mediators[i];
      rows.push({
        legId: slot.legId,
        label:
          entry?.mediatorIndex !== undefined
            ? `mediator ${entry.mediatorIndex}`
            : 'mediator',
        entry,
      });
    }
  }

  return (
    <>
      <Text size="sm" fw={500}>
        {PROOFS_RECEIVED}
      </Text>
      <Table withTableBorder striped data-testid="draft-proof-table">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Leg ID</Table.Th>
            <Table.Th>Proof</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row, i) => (
            <Table.Tr key={i}>
              <Table.Td>{row.legId}</Table.Td>
              <Table.Td>{row.label}</Table.Td>
              <Table.Td>
                {row.entry ? (
                  <Badge color="green">
                    Received ({Math.floor((row.entry.proof.length - 2) / 2)}{' '}
                    bytes)
                  </Badge>
                ) : (
                  <Badge color="gray">Missing</Badge>
                )}
              </Table.Td>
              <Table.Td>
                {row.entry && (
                  <Tooltip label="Remove this proof, to replace it">
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      disabled={disabled}
                      aria-label="Remove proof"
                      onClick={() => onRemove(row.entry!)}
                    >
                      <IconTrash size={14} />
                    </ActionIcon>
                  </Tooltip>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </>
  );
}
