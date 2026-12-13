import { TruncatedKey } from '@/components/TruncatedKey';
import { Alert, Button, Stack, Text } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';

interface OutcomeUnknownNoticeProps {
  /** The settlement reference the proof fixed: the settlement's ID if it landed. */
  settlementRef: string;
  onClose: () => void;
  /** One more line, e.g. what is kept for an instant settlement. */
  extra?: string;
}

/**
 * The end step of a create form whose transaction outcome is unknown. It offers no resubmit:
 * the settlement may already exist, and creating it again would make a second one.
 */
export function OutcomeUnknownNotice({
  settlementRef,
  onClose,
  extra,
}: OutcomeUnknownNoticeProps) {
  return (
    <Stack py="lg" gap="md">
      <Alert
        icon={<IconAlertTriangle size={16} />}
        title="Outcome unknown"
        color="yellow"
      >
        <Stack gap="xs">
          <Text size="sm">
            The transaction was sent, but whether it landed isn't known yet. The
            settlement may already exist, so don't create it again.
          </Text>
          <Text size="sm">
            It is listed under My transfers with an &quot;Outcome unknown&quot;
            badge until it is found on chain.
          </Text>
          {extra && <Text size="sm">{extra}</Text>}
        </Stack>
      </Alert>
      <TruncatedKey value={settlementRef} label="Settlement reference" />
      <Button onClick={onClose} variant="light" fullWidth>
        Close
      </Button>
    </Stack>
  );
}
