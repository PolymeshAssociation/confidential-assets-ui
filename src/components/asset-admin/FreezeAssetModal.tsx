import { willRecord } from '@/components/chain';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import type { AssetAdminFailure } from '@/context/asset/assetAdminRefusal';
import { assetAdminFailure } from '@/context/asset/assetAdminRefusal';
import { useAsset } from '@/hooks/useAsset';
import { useAssetFreeze } from '@/hooks/useAssetFreeze';
import { useAssetRootMaxAgeMs } from '@/hooks/useChainLimits';
import { usePolymesh } from '@/hooks/usePolymesh';
import type { SetAssetFrozenResult } from '@/services/confidential/setAssetFrozen';
import {
  Alert,
  Anchor,
  Button,
  Code,
  Group,
  List,
  Loader,
  Modal,
  Stack,
  Text,
} from '@mantine/core';
import { useEffect, useState } from 'react';
import { AssetAdminResult } from './AssetAdminResult';
import {
  FREEZE_UNKNOWN_TEXT,
  freezeConfirmCopy,
  freezeNowText,
} from './assetAdminView';

interface FreezeAssetModalProps {
  opened: boolean;
  onClose: () => void;
  assetId: string;
  assetName: string;
  /** true: freeze; false: unfreeze. */
  frozen: boolean;
  /** Called after the chain recorded the call (the drawer reads the asset again). */
  onDone?: () => void;
}

type Phase =
  | { kind: 'confirm' }
  | { kind: 'pending' }
  | { kind: 'done'; result: SetAssetFrozenResult }
  | { kind: 'failed'; failure: AssetAdminFailure };

/**
 * Confirms a freeze or unfreeze with what it does and what the chain will record, submits it
 * through the provider (signed by the account selected when the modal opened), and shows the
 * result. Reads the freeze state on open: when it no longer matches the action (frozen or
 * unfrozen elsewhere, or by Root), it shows the current state instead of the action.
 */
export function FreezeAssetModal({
  opened,
  onClose,
  assetId,
  assetName,
  frozen,
  onDone,
}: FreezeAssetModalProps) {
  const { setAssetFrozen } = useAsset();
  const { selectedAccount } = usePolymesh();
  const rootMaxAgeMs = useAssetRootMaxAgeMs();
  const { lookup, retry } = useAssetFreeze(opened ? assetId : null);
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' });
  // The account the action is signed by: the one selected when the modal opened.
  const [signer, setSigner] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (opened) {
      setPhase({ kind: 'confirm' });
      setSigner(selectedAccount?.address);
    }
    // Only on opening: a later account switch must not change the signer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const pending = phase.kind === 'pending';
  const action = frozen ? 'freeze' : 'unfreeze';
  const copy =
    rootMaxAgeMs !== null
      ? freezeConfirmCopy(frozen, assetName, rootMaxAgeMs)
      : null;
  const stateMatches =
    lookup.state === 'ready' &&
    (frozen
      ? lookup.value.frozenBy === null
      : lookup.value.frozenBy === 'Issuer');

  const confirm = async () => {
    setPhase({ kind: 'pending' });
    try {
      const result = await setAssetFrozen({ assetId, frozen, signer });
      setPhase({ kind: 'done', result });
      onDone?.();
    } catch (err) {
      const failure = assetAdminFailure(action, err);
      setPhase({ kind: 'failed', failure });
      if (failure.effect === 'reload') retry();
      onDone?.();
    }
  };

  const close = () => {
    if (!pending) onClose();
  };

  let body: React.ReactNode;
  if (phase.kind === 'done') {
    const { result } = phase;
    body = (
      <AssetAdminResult
        eventName={
          result.changed
            ? frozen
              ? 'AssetFrozen'
              : 'AssetUnfrozen'
            : undefined
        }
        blockNumber={result.blockNumber}
        blockHash={result.blockHash}
        txIndex={result.txIndex}
        assetLeaf={result.assetLeaf}
        chainRecord={result.chainRecord}
      >
        {result.origin && (
          <Text size="sm">
            {frozen ? 'Frozen by' : 'Unfrozen by'}:{' '}
            {result.origin === 'Root' ? 'the network (Root)' : 'the issuer'}
          </Text>
        )}
      </AssetAdminResult>
    );
  } else if (phase.kind === 'failed') {
    body = (
      <Alert
        color={phase.failure.color}
        title={phase.failure.title}
        data-testid="asset-admin-failure"
      >
        <Text size="sm">{phase.failure.message}</Text>
      </Alert>
    );
  } else if (lookup.state === 'loading' || lookup.state === 'idle') {
    body = (
      <Group justify="center" py="md">
        <Loader size="sm" />
      </Group>
    );
  } else if (lookup.state === 'failed') {
    body = (
      <Text size="sm" c="dimmed">
        {FREEZE_UNKNOWN_TEXT}{' '}
        <Anchor component="button" size="sm" onClick={retry}>
          Retry
        </Anchor>
      </Text>
    );
  } else if (!stateMatches) {
    body = (
      <Alert color="blue" title="Nothing to do">
        <Text size="sm">
          The chain now shows: {freezeNowText(lookup.value.frozenBy)}.
        </Text>
      </Alert>
    );
  } else if (copy) {
    body = (
      <Stack gap="sm">
        {copy.lines.map((line) => (
          <Text key={line} size="sm">
            {line}
          </Text>
        ))}
        <div>
          <Text size="sm" fw={600} mb={4}>
            What the chain will record
          </Text>
          <List size="sm" spacing={4}>
            <List.Item>
              The call{' '}
              <Code>
                confidentialAssets.setAssetFrozen({assetId}, {String(frozen)})
              </Code>
              .
            </List.Item>
            <List.Item>{willRecord('setAssetFrozen')}</List.Item>
            <List.Item>
              <Group gap={6} wrap="nowrap">
                <Text size="sm">
                  The asset&apos;s leaf in the asset tree changes. Now:
                </Text>
                {lookup.value.assetLeaf ? (
                  <TruncatedWithCopy value={lookup.value.assetLeaf} size="xs" />
                ) : (
                  <Text size="sm" c="dimmed">
                    none
                  </Text>
                )}
              </Group>
            </List.Item>
          </List>
        </div>
      </Stack>
    );
  }

  const showConfirm =
    (phase.kind === 'confirm' || phase.kind === 'pending') &&
    stateMatches &&
    !!copy;

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={
        copy?.title ?? (frozen ? 'Freeze transfers' : 'Unfreeze transfers')
      }
      size="lg"
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
    >
      <Stack gap="md" data-testid="freeze-asset-modal">
        {body}
        <Group justify="flex-end">
          {showConfirm ? (
            <>
              <Button variant="default" onClick={close} disabled={pending}>
                Cancel
              </Button>
              <Button
                color={frozen ? 'blue' : 'green'}
                onClick={() => void confirm()}
                loading={pending}
                data-testid="freeze-confirm"
              >
                {copy!.confirm}
              </Button>
            </>
          ) : (
            <Button variant="default" onClick={close} disabled={pending}>
              Close
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
