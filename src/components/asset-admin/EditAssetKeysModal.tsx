import { willRecord } from '@/components/chain';
import { WizardStepper } from '@/components/common/WizardStepper';
import {
  accessControlLimitErrors,
  validateManualKeys,
} from '@/components/CreateAssetModal/accessControlValidation';
import { AccessControlStep } from '@/components/CreateAssetModal/steps/AccessControlStep';
import { RoleChecks } from '@/components/CreateAssetModal/steps/ReviewStep';
import type {
  AccessControlValues,
  CreateAssetRoles,
} from '@/components/CreateAssetModal/types';
import { roleBlockReason } from '@/components/roles/roleClaimView';
import { TruncatedWithCopy } from '@/components/TruncatedWithCopy';
import type { AssetAdminFailure } from '@/context/asset/assetAdminRefusal';
import { assetAdminFailure } from '@/context/asset/assetAdminRefusal';
import { useAsset } from '@/hooks/useAsset';
import { useAssetKeySet } from '@/hooks/useAssetKeySet';
import { useAssetRootMaxAgeMs, useChainLimits } from '@/hooks/useChainLimits';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useAssetRoleClaims, useRoleRequirements } from '@/hooks/useRoleClaims';
import type { AssetKeySet } from '@/services/confidential/assetKeys';
import { diffKeySets } from '@/services/confidential/assetKeys';
import type { UpdateAssetKeysResult } from '@/services/confidential/updateAssetKeys';
import { normalizeHexKey } from '@/utils/hex';
import { shortenHex } from '@/utils/shortenHex';
import {
  Alert,
  Anchor,
  Button,
  Code,
  Group,
  List,
  Loader,
  Modal,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconInfoCircle } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AssetAdminResult } from './AssetAdminResult';
import {
  KEY_CHANGE_INTRO,
  SHARED_KEY_TEXT,
  keyChangeLines,
  keySetToForm,
  updateKeysBlockReason,
} from './assetAdminView';

interface EditAssetKeysModalProps {
  opened: boolean;
  onClose: () => void;
  assetId: string;
  assetName: string;
  /** Called after the call reached the chain (the drawer reads the asset again). */
  onDone?: () => void;
}

type Phase =
  | { kind: 'edit' }
  | { kind: 'pending' }
  | { kind: 'done'; result: UpdateAssetKeysResult }
  | { kind: 'failed'; failure: AssetAdminFailure };

const EMPTY: AccessControlValues = {
  selectedAuditorKeys: [],
  selectedMediatorKeys: [],
  auditors: [],
  mediators: [],
};

const filled = (keys: readonly string[]) =>
  keys.map((k) => k.trim()).filter((k) => k !== '');

/** One role's Added / Removed / Kept lists on the Review step. */
function DiffColumn({
  title,
  keys,
  keyName,
  color,
}: {
  title: string;
  keys: string[];
  keyName: (key: string) => string;
  color?: string;
}) {
  return (
    <div>
      <Text size="xs" fw={600} c={color}>
        {title} ({keys.length})
      </Text>
      {keys.length === 0 ? (
        <Text size="xs" c="dimmed">
          None
        </Text>
      ) : (
        keys.map((key) => (
          <Tooltip key={key} label={key} withArrow>
            <Text size="xs" ff="monospace" truncate>
              {keyName(key)}
            </Text>
          </Tooltip>
        ))
      )}
    </div>
  );
}

/**
 * Replaces an asset's auditors and mediators: the form is prefilled with the chain's current
 * keys (read when it opens), the role-claim checks (`useAssetRoleClaims`) show for every key of the new list, and Review
 * shows what is added, removed and kept, and what that does to transfers. Submitting checks
 * the roles again, and the service stops if the chain's keys changed since the form opened.
 */
export function EditAssetKeysModal({
  opened,
  onClose,
  assetId,
  assetName,
  onDone,
}: EditAssetKeysModalProps) {
  const { updateAssetKeys } = useAsset();
  const { selectedAccount, polkadotApi } = usePolymesh();
  const { keys } = useConfidentialKey();
  const limits = useChainLimits();
  const rootMaxAgeMs = useAssetRootMaxAgeMs();
  const { lookup: keySetLookup, retry: reloadKeySet } = useAssetKeySet(
    opened ? assetId : null,
  );
  const keySet: AssetKeySet | null =
    keySetLookup.state === 'ready' ? keySetLookup.value : null;

  const [active, setActive] = useState(0);
  const [phase, setPhase] = useState<Phase>({ kind: 'edit' });
  const [isValidating, setIsValidating] = useState(false);
  // The account the change is signed by: the one selected when the modal opened.
  const [signer, setSigner] = useState<string | undefined>(undefined);
  // The key set the form was filled from (its encoding).
  const [filledFrom, setFilledFrom] = useState<string | null>(null);

  const form = useForm<AccessControlValues>({
    initialValues: EMPTY,
    validate: (values) =>
      active === 0 ? accessControlLimitErrors(values, limits) : {},
  });
  const { values, setValues, setFieldError, validate } = form;

  useEffect(() => {
    if (opened) {
      setActive(0);
      setPhase({ kind: 'edit' });
      setSigner(selectedAccount?.address);
    } else {
      setFilledFrom(null);
    }
    // Only on opening and closing: a later account switch must not change the signer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  // Fill the form from the chain's keys: on opening, and after "Reload".
  useEffect(() => {
    if (!keySet || keySet.encoded === filledFrom) return;
    setValues(keySetToForm(keySet, keys));
    setFilledFrom(keySet.encoded);
    setActive(0);
    setPhase({ kind: 'edit' });
  }, [keySet, filledFrom, keys, setValues]);

  // A new step starts at the top.
  const stepperRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stepperRef.current?.closest('.mantine-Modal-content')?.scrollTo({ top: 0 });
  }, [active]);

  const nextAuditors = useMemo(
    () => [...values.selectedAuditorKeys, ...filled(values.auditors)],
    [values.selectedAuditorKeys, values.auditors],
  );
  const nextMediators = useMemo(
    () => [...values.selectedMediatorKeys, ...filled(values.mediators)],
    [values.selectedMediatorKeys, values.mediators],
  );
  const diff = keySet
    ? diffKeySets(keySet, { auditors: nextAuditors, mediators: nextMediators })
    : null;

  // Role checks of every key of the new list (no AssetCreator row: not checked on an update).
  const requirementsRead = useRoleRequirements();
  const subjects = useMemo(
    () =>
      opened && keySet && !keySet.usesSharedKey
        ? { auditors: nextAuditors, mediators: nextMediators }
        : null,
    [opened, keySet, nextAuditors, nextMediators],
  );
  const assetRoles = useAssetRoleClaims(subjects);
  const keyName = useCallback(
    (encryptionKey: string) => {
      const target = normalizeHexKey(encryptionKey);
      const key = keys.find(
        (k) => normalizeHexKey(k.encryptionPublicKey) === target,
      );
      return key?.alias || shortenHex(encryptionKey);
    },
    [keys],
  );
  const roles: CreateAssetRoles = {
    requirements:
      requirementsRead.lookup.state === 'ready'
        ? requirementsRead.lookup.value.requirements
        : null,
    requirementsFailed: requirementsRead.lookup.state === 'failed',
    retryRequirements: requirementsRead.retry,
    lookup: assetRoles.lookup,
    retry: assetRoles.retry,
    keyName,
  };
  const roleReason = roleBlockReason(
    assetRoles.lookup,
    (row) => keyName(row.encryptionKey ?? ''),
    "Can't change the keys yet",
  );
  const blockReason =
    keySet && diff
      ? updateKeysBlockReason({
          diff,
          usesSharedKey: keySet.usesSharedKey,
          hasSigner: !!signer,
          roleReason,
        })
      : undefined;

  const pending = phase.kind === 'pending';

  const nextStep = async () => {
    if (validate().hasErrors) return;
    setIsValidating(true);
    try {
      if (!(await validateManualKeys(values, setFieldError, polkadotApi))) {
        return;
      }
    } finally {
      setIsValidating(false);
    }
    setActive(1);
  };

  const submit = async () => {
    if (!keySet || blockReason) return;
    setPhase({ kind: 'pending' });
    // A claim can lapse while the form is open: check again. A refusal stops here (the table
    // shows why); a failed check doesn't: the chain decides.
    try {
      const fresh = await assetRoles.recheck();
      if (!fresh.ok) {
        setPhase({ kind: 'edit' });
        return;
      }
    } catch (err) {
      console.warn('Role claims recheck failed, submitting anyway:', err);
    }
    try {
      const result = await updateAssetKeys({
        assetId,
        auditors: nextAuditors,
        mediators: nextMediators,
        expected: keySet,
        signer,
      });
      setPhase({ kind: 'done', result });
      onDone?.();
    } catch (err) {
      setPhase({
        kind: 'failed',
        failure: assetAdminFailure('updateKeys', err),
      });
      onDone?.();
    }
  };

  const reload = () => {
    setFilledFrom(null);
    reloadKeySet();
  };

  const close = () => {
    if (!pending) onClose();
  };

  // After a failure the form still holds the user's lists: offer them again. If the change
  // did land meanwhile, the key set re-read at submit differs and stops a second one.
  const formIntact =
    phase.kind === 'failed' &&
    !!keySet &&
    keySet.encoded === filledFrom &&
    !keySet.usesSharedKey;
  const backToEdit = () => {
    setPhase({ kind: 'edit' });
    setActive(1);
  };

  let body: React.ReactNode;
  if (phase.kind === 'done') {
    const { result } = phase;
    body = (
      <AssetAdminResult
        eventName="AssetUpdated"
        blockNumber={result.blockNumber}
        blockHash={result.blockHash}
        txIndex={result.txIndex}
        assetLeaf={result.assetLeaf}
        chainRecord={result.chainRecord}
      >
        <Text size="sm">
          Auditors ({result.auditors.length}):{' '}
          {result.auditors.map(keyName).join(', ') || 'none'}
        </Text>
        <Text size="sm">
          Mediators ({result.mediators.length}):{' '}
          {result.mediators.map((m) => keyName(m.encryptionKey)).join(', ') ||
            'none'}
        </Text>
      </AssetAdminResult>
    );
  } else if (keySetLookup.state === 'failed') {
    body = (
      <Text size="sm" c="dimmed">
        Could not read this asset&apos;s keys.{' '}
        <Anchor component="button" size="sm" onClick={reloadKeySet}>
          Retry
        </Anchor>
      </Text>
    );
  } else if (!keySet || keySet.encoded !== filledFrom) {
    body = (
      <Group justify="center" py="md">
        <Loader size="sm" />
      </Group>
    );
  } else if (keySet.usesSharedKey) {
    body = (
      <Stack gap="sm">
        <Alert color="yellow" icon={<IconInfoCircle size={16} />}>
          <Text size="sm">{SHARED_KEY_TEXT}</Text>
        </Alert>
        <Text size="sm" fw={500}>
          Encryption keys of this asset
        </Text>
        {[
          ...keySet.auditors,
          ...keySet.mediators.map((m) => m.encryptionKey),
        ].map((key) => (
          <TruncatedWithCopy key={key} value={key} size="xs" />
        ))}
      </Stack>
    );
  } else {
    body = (
      <WizardStepper
        ref={stepperRef}
        active={active}
        onStepClick={(step) => {
          if (step < active && !pending) setActive(step);
        }}
      >
        <WizardStepper.Step label="Keys" description="Auditors and mediators">
          <Text size="sm" mt="md" data-testid="edit-keys-intro">
            {KEY_CHANGE_INTRO}
          </Text>
          <AccessControlStep form={form} roles={roles} />
        </WizardStepper.Step>
        <WizardStepper.Step label="Review" description="Confirm the change">
          {diff && (
            <Stack gap="md" mt="xl" data-testid="edit-keys-review">
              <Paper p="md" withBorder>
                <Stack gap="sm">
                  <Text size="sm" fw={500} c="dimmed">
                    Auditors
                  </Text>
                  <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="xs">
                    <DiffColumn
                      title="Added"
                      keys={diff.auditors.added}
                      keyName={keyName}
                      color="green"
                    />
                    <DiffColumn
                      title="Removed"
                      keys={diff.auditors.removed}
                      keyName={keyName}
                      color="red"
                    />
                    <DiffColumn
                      title="Kept"
                      keys={diff.auditors.kept}
                      keyName={keyName}
                    />
                  </SimpleGrid>
                  <Text size="sm" fw={500} c="dimmed">
                    Mediators
                  </Text>
                  <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="xs">
                    <DiffColumn
                      title="Added"
                      keys={diff.mediators.added}
                      keyName={keyName}
                      color="green"
                    />
                    <DiffColumn
                      title="Removed"
                      keys={diff.mediators.removed}
                      keyName={keyName}
                      color="red"
                    />
                    <DiffColumn
                      title="Kept"
                      keys={diff.mediators.kept}
                      keyName={keyName}
                    />
                  </SimpleGrid>
                </Stack>
              </Paper>
              {rootMaxAgeMs !== null && (
                <Stack gap={4} data-testid="edit-keys-consequences">
                  {keyChangeLines(diff, rootMaxAgeMs).map((line) => (
                    <Text key={line} size="sm">
                      {line}
                    </Text>
                  ))}
                </Stack>
              )}
              <RoleChecks roles={roles} />
              <div>
                <Text size="sm" fw={600} mb={4}>
                  What the chain will record
                </Text>
                <List size="sm" spacing={4}>
                  <List.Item>
                    The call{' '}
                    <Code>
                      confidentialAssets.updateAssetKeys({assetId}, mediators,
                      auditors)
                    </Code>
                    .
                  </List.Item>
                  <List.Item>{willRecord('updateAssetKeys')}</List.Item>
                  <List.Item>
                    The asset&apos;s leaf in the asset tree changes.
                  </List.Item>
                </List>
              </div>
            </Stack>
          )}
        </WizardStepper.Step>
      </WizardStepper>
    );
  }

  const editing =
    (phase.kind === 'edit' || phase.kind === 'pending') &&
    !!keySet &&
    keySet.encoded === filledFrom &&
    !keySet.usesSharedKey;

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={`Change auditors and mediators of ${assetName}`}
      size="lg"
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
    >
      <Stack gap="md" data-testid="edit-keys-modal">
        {body}
        {phase.kind === 'failed' && (
          <Alert
            color={phase.failure.color}
            title={phase.failure.title}
            data-testid="asset-admin-failure"
          >
            <Stack gap="xs">
              <Text size="sm">{phase.failure.message}</Text>
              {phase.failure.effect === 'reload' && (
                <Group>
                  <Button size="xs" variant="light" onClick={reload}>
                    Reload
                  </Button>
                </Group>
              )}
            </Stack>
          </Alert>
        )}
        <Group justify="flex-end">
          {editing && active === 1 && (
            <Button
              variant="default"
              onClick={() => setActive(0)}
              disabled={pending}
            >
              Back
            </Button>
          )}
          {editing && active === 0 && (
            <Button onClick={() => void nextStep()} loading={isValidating}>
              Next step
            </Button>
          )}
          {editing && active === 1 && (
            <Tooltip
              label={blockReason}
              disabled={!blockReason}
              multiline
              w={320}
              withArrow
            >
              {/* data-disabled, not disabled: a disabled button gets no hover, so no tooltip. */}
              <Button
                onClick={blockReason ? undefined : () => void submit()}
                loading={pending}
                data-disabled={blockReason ? true : undefined}
                aria-disabled={!!blockReason}
                data-testid="edit-keys-submit"
              >
                Change keys
              </Button>
            </Tooltip>
          )}
          {formIntact && (
            <Button
              variant="light"
              onClick={backToEdit}
              data-testid="edit-keys-back-to-edit"
            >
              Back to edit
            </Button>
          )}
          {!editing && (
            <Button variant="default" onClick={close} disabled={pending}>
              Close
            </Button>
          )}
        </Group>
        {editing && active === 1 && blockReason && (
          <Text
            size="xs"
            c="red"
            ta="right"
            mt={-8}
            data-testid="edit-keys-block-reason"
          >
            {blockReason}
          </Text>
        )}
      </Stack>
    </Modal>
  );
}
