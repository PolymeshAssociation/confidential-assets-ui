import { SummaryRow, TxSummary } from '@/components/chain/TxSummary';
import { SectionLabel } from '@/components/common/SectionLabel';
import { SuccessBody } from '@/components/common/SuccessBody';
import { TruncatedKey } from '@/components/TruncatedKey';
import type { SettleInstantlyOutput } from '@/context/settlement/types';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { Alert, Button, Card, Stack, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { INSTANT_UNKNOWN_KEPT } from '../instantSettleCopy';
import { InstantSettleResult } from '../InstantSettleResult';
import { OutcomeUnknownNotice } from '../OutcomeUnknownNotice';

export interface CreatedStepProps {
  /** Set when the transaction's outcome is unknown: the settlement reference. */
  unknownRef: string | null;
  /** The unknown outcome is an instant settlement's (every party's state is kept). */
  unknownInstant: boolean;
  /** "Settle instantly" went through: its result. */
  instantResult: SettleInstantlyOutput | null;
  /** E.g. "Transfer instruction created!" */
  title: string;
  /** The details card: its heading, the ID's label and the lines under the ID. */
  details: {
    heading: string;
    idLabel: string;
    rows: readonly { label: string; value: ReactNode }[];
  };
  settlementId: string;
  txHash: string;
  blockNumber: number;
  chainRecord: ChainRecord | null;
  /** The "Next steps" lines, numbered as written. */
  nextSteps: readonly string[];
  onClose: () => void;
}

/**
 * The last step of a transfer dialog: an unknown outcome, the instant settlement's result, or
 * the created transfer (its ID and details, the transaction, what to do next).
 */
export function CreatedStep({
  unknownRef,
  unknownInstant,
  instantResult,
  title,
  details,
  settlementId,
  txHash,
  blockNumber,
  chainRecord,
  nextSteps,
  onClose,
}: CreatedStepProps) {
  if (unknownRef) {
    return (
      <OutcomeUnknownNotice
        settlementRef={unknownRef}
        onClose={onClose}
        extra={unknownInstant ? INSTANT_UNKNOWN_KEPT : undefined}
      />
    );
  }
  if (instantResult) {
    return <InstantSettleResult result={instantResult} onClose={onClose} />;
  }
  return (
    <SuccessBody title={title}>
      <Stack gap="md" w="100%">
        <Card withBorder p="md">
          <Stack gap="sm">
            <SectionLabel>{details.heading}</SectionLabel>
            <Stack gap="xs">
              <TruncatedKey value={settlementId} label={details.idLabel} />
              {details.rows.map((row) => (
                <SummaryRow key={row.label} label={row.label}>
                  {row.value}
                </SummaryRow>
              ))}
            </Stack>
          </Stack>
        </Card>
        <TxSummary
          txHash={txHash}
          blockNumber={blockNumber}
          record={chainRecord}
        />
      </Stack>

      <Alert
        icon={<IconAlertCircle size={16} />}
        title="Next steps"
        color="blue"
      >
        <Stack gap="xs">
          {nextSteps.map((line) => (
            <Text size="sm" key={line}>
              {line}
            </Text>
          ))}
        </Stack>
      </Alert>

      <Button onClick={onClose} variant="light" fullWidth>
        Close
      </Button>
    </SuccessBody>
  );
}
