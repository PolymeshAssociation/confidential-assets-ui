import { confirmAction } from '@/components/common/confirmAction';
import { CopyIconButton } from '@/components/common/CopyIconButton';
import { SectionLabel } from '@/components/common/SectionLabel';
import { deleteSettlement } from '@/services/storage/settlementStorage';
import type { SettlementRecord } from '@/types/settlement';
import {
  Badge,
  Button,
  Code,
  Group,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';

/**
 * The "Outcome unknown" badge of a settlement whose creating transaction's outcome is unknown
 * and that is not found on chain (yet), with a Remove action. The flag clears by itself once
 * the settlement is found on chain; if the transaction never landed, Remove deletes the local
 * record.
 */
export function OutcomeUnknownBadge({
  settlement,
  onRemoved,
}: {
  settlement: SettlementRecord;
  onRemoved: () => void;
}) {
  const confirmRemove = () =>
    confirmAction({
      title: 'Remove this transfer from My transfers?',
      body: (
        <Stack gap="xs">
          <Text size="sm">
            This deletes only this device's record of the transfer. If the
            creating transaction did land, the settlement is still on chain and
            you can open it again by its ID under View transfer.
          </Text>
          <div>
            <SectionLabel>Transfer ID</SectionLabel>
            <Group gap="xs" wrap="nowrap" align="flex-start">
              <Code
                block
                style={{
                  flex: 1,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                }}
              >
                {settlement.settlementId}
              </Code>
              <CopyIconButton
                value={settlement.settlementId}
                label="Copy the transfer ID"
              />
            </Group>
          </div>
        </Stack>
      ),
      confirmLabel: 'Remove',
      confirmColor: 'red',
      onConfirm: () => {
        deleteSettlement(
          settlement.settlementId,
          settlement.accountPublicKey,
          settlement.genesisHash,
        );
        onRemoved();
      },
    });

  return (
    <Group gap={4} wrap="nowrap">
      <Tooltip
        label="The creating transaction's outcome is unknown. It is checked on chain each time the list loads."
        withinPortal
        multiline
        w={260}
      >
        <Badge color="orange">Outcome unknown</Badge>
      </Tooltip>
      <Button
        size="compact-xs"
        variant="subtle"
        color="red"
        onClick={(e) => {
          e.stopPropagation();
          confirmRemove();
        }}
      >
        Remove
      </Button>
    </Group>
  );
}
