import { TruncatedKey } from '@/components';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import type { SettlementBundleV1 } from '@/services/confidential/settlement';
import { plural } from '@/utils/formatText';
import { hexByteLength } from '@/utils/hex';
import { sameAccount } from '@/utils/sameAccount';
import { Alert, Button, Card, Group, Modal, Stack, Text } from '@mantine/core';
import { THIRD_PARTY_SUBMITTER, selectSubmitter } from '../draftCopy';
import { DraftSubmitResult } from './DraftSubmitResult';
import { useAccountName, useDraftSubmit } from './useDraftSubmit';

/**
 * A bundle file given to its submitter: what it is, and "Submit" when the selected wallet account
 * is the one every proof in it was built for.
 */
export function BundleFileView({
  opened,
  onClose,
  bundle,
}: {
  opened: boolean;
  onClose: () => void;
  bundle: SettlementBundleV1 | null;
}) {
  const { selectedAccount } = usePolymesh();
  const { submitBundleFile } = useSettlement();
  const nameOf = useAccountName();
  const submitterName = bundle ? nameOf(bundle.submitter) : '';
  const submit = useDraftSubmit(submitterName);

  if (!bundle) return null;
  const isSubmitter =
    !!selectedAccount && sameAccount(selectedAccount.address, bundle.submitter);

  return (
    <Modal
      opened={opened}
      onClose={() => !submit.busy && onClose()}
      title="Settlement bundle"
      size="lg"
      closeOnClickOutside={!submit.busy}
      closeOnEscape={!submit.busy}
    >
      {submit.result ? (
        <Stack gap="md">
          <DraftSubmitResult result={submit.result} />
          <Group justify="flex-end">
            <Button onClick={onClose}>Close</Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="md" data-testid="bundle-file-view">
          <Card withBorder p="md">
            <Stack gap="xs">
              <TruncatedKey value={bundle.settlementRef} label="Transfer ID" />
              <Text size="sm">
                {plural(bundle.legCount, 'leg')}, one proof of{' '}
                {hexByteLength(bundle.proof)} bytes. Submitted by{' '}
                {submitterName}.
              </Text>
            </Stack>
          </Card>
          <Text size="sm" c="dimmed">
            {THIRD_PARTY_SUBMITTER}
          </Text>
          {!isSubmitter && (
            <Text size="sm" data-testid="bundle-select-submitter">
              {selectSubmitter(submitterName)}
            </Text>
          )}
          {submit.busy && submit.step && (
            <Text size="xs" c="dimmed">
              {submit.step}
            </Text>
          )}
          {submit.error && (
            <Alert color={submit.error.color} title={submit.error.title}>
              <Text size="sm">{submit.error.message}</Text>
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={submit.busy}>
              Close
            </Button>
            <Button
              disabled={!isSubmitter}
              loading={submit.busy}
              data-testid="bundle-submit"
              onClick={() =>
                submit.run(0, (onStep) => submitBundleFile({ bundle, onStep }))
              }
            >
              Submit
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
