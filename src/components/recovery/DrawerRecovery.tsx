import { Button, Group } from '@mantine/core';
import { IconRestore } from '@tabler/icons-react';
import { RecoveryModal } from './RecoveryModal';

interface DrawerRecoveryProps {
  assetId: string;
  /** The row's state is one recovery can rebuild: shows the Recover button. */
  recoverable: boolean;
  /** An action is using the state: the button is disabled. */
  locked: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Recover in the asset drawer. The dialog stays mounted while it is open, whatever the row's
 * status becomes: a successful save turns the row to `ok`, and the dialog must still show its
 * result and run step 4 (unmounting it would abort the run).
 */
export function DrawerRecovery({
  assetId,
  recoverable,
  locked,
  open,
  onOpenChange,
}: DrawerRecoveryProps) {
  return (
    <>
      {recoverable && (
        <Group>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconRestore size={14} />}
            disabled={locked}
            onClick={() => onOpenChange(true)}
          >
            Recover
          </Button>
        </Group>
      )}
      {open && (
        <RecoveryModal
          opened
          onClose={() => onOpenChange(false)}
          mode="recover"
          assetIds={[assetId]}
        />
      )}
    </>
  );
}
