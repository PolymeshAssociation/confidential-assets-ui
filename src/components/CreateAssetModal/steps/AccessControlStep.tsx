import { RoleClaimBadge, RoleRequirementNote } from '@/components/roles';
import { pickStatuses } from '@/components/roles/roleClaimView';
import { useChainLimits } from '@/hooks/useChainLimits';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { isHex32Lower, normalizeHexKey } from '@/utils/hex';
import { shortenHex } from '@/utils/shortenHex';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  MultiSelect,
  Paper,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import type { UseFormReturnType } from '@mantine/form';
import { IconInfoCircle, IconPlus, IconTrash } from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import { prunePicks, registrationOption } from '../registrationOptions';
import type { AccessControlValues, CreateAssetRoles } from '../types';

interface AccessControlStepProps {
  /** Any form with the auditor and mediator fields (Create Asset, or an asset's key change). */
  form: UseFormReturnType<AccessControlValues>;
  roles: CreateAssetRoles;
}

/**
 * The role claim status of each picked key of one role. Picks are never disabled for a missing
 * claim: the status shows here, and "Create asset" stops a creation the chain would refuse.
 */
function PickedRoleStatuses({
  role,
  picked,
  roles,
}: {
  role: 'Auditor' | 'Mediator';
  picked: readonly string[];
  roles: CreateAssetRoles;
}) {
  const statuses = pickStatuses(
    role,
    picked.map(normalizeHexKey),
    roles.lookup,
    !!roles.requirements?.[role],
  ).filter((s) => s.badge);
  if (statuses.length === 0) return null;
  return (
    <Stack gap={4} mt={-8}>
      {statuses.map(({ encryptionKey, badge }) => (
        <Group key={encryptionKey} gap="xs" wrap="nowrap">
          <Text size="xs" truncate>
            {roles.keyName(encryptionKey)}
          </Text>
          <RoleClaimBadge badge={badge} />
        </Group>
      ))}
    </Stack>
  );
}

/** The role claim status of one manually entered key, next to its field. */
function ManualKeyStatus({
  role,
  value,
  roles,
}: {
  role: 'Auditor' | 'Mediator';
  value: string;
  roles: CreateAssetRoles;
}) {
  const [status] = pickStatuses(
    role,
    [normalizeHexKey(value)],
    roles.lookup,
    !!roles.requirements?.[role],
  );
  if (!status?.badge || !isHex32Lower(status.encryptionKey)) {
    return null;
  }
  return (
    <div style={{ marginTop: 8 }}>
      <RoleClaimBadge badge={status.badge} />
    </div>
  );
}

export function AccessControlStep({ form, roles }: AccessControlStepProps) {
  const { selectedKey, keys, checkAllRegistrations } = useConfidentialKey();
  const { polkadotApi } = usePolymesh();
  const { maxAuditors, maxMediators, maxEncryptionKeys } = useChainLimits();
  const {
    values,
    setFieldValue,
    getInputProps,
    clearFieldError,
    errors,
    removeListItem,
    insertListItem,
  } = form;

  // Totals
  const totalAuditors =
    values.selectedAuditorKeys.length + values.auditors.length;
  const totalMediators =
    values.selectedMediatorKeys.length + values.mediators.length;

  // Effective per-role maximums, constrained by the combined encryption key limit
  const effectiveMaxAuditors = Math.min(
    maxAuditors,
    maxEncryptionKeys - totalMediators,
  );
  const effectiveMaxMediators = Math.min(
    maxMediators,
    maxEncryptionKeys - totalAuditors,
  );

  // Only a key registered on chain can be an auditor or mediator: check them all on entry.
  const [registrationsChecked, setRegistrationsChecked] = useState(false);
  useEffect(() => {
    if (!polkadotApi) return;
    let cancelled = false;
    checkAllRegistrations({ polkadotApi })
      .catch((error) => {
        console.error('[Create Asset] Failed to check registrations:', error);
      })
      .finally(() => {
        if (!cancelled) setRegistrationsChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [polkadotApi, checkAllRegistrations]);

  // Prepare account options for multi-select. Keys that can't be picked are listed, disabled,
  // with the reason.
  const accountOptions = useMemo(() => {
    return keys.map((key) => {
      const name =
        key.alias || shortenHex(key.publicKey, { head: 10, tail: 0 });
      const { disabled, reason } = registrationOption(
        key,
        registrationsChecked,
      );
      return {
        value: key.encryptionPublicKey,
        label: reason ? `${name} (${reason})` : name,
        disabled,
      };
    });
  }, [keys, registrationsChecked]);
  const hasRegisteredOption = accountOptions.some((o) => !o.disabled);

  // Drop a picked key only once the chain confirms it is not registered, and say so. A failed
  // lookup never removes a pick.
  const [removedNote, setRemovedNote] = useState<string | null>(null);
  useEffect(() => {
    if (!registrationsChecked) return;
    const removedNames: string[] = [];
    for (const field of [
      'selectedAuditorKeys',
      'selectedMediatorKeys',
    ] as const) {
      const { kept, removed } = prunePicks(values[field], keys);
      if (removed.length > 0) {
        setFieldValue(field, kept);
        removedNames.push(...removed.map((k) => `"${k.alias}"`));
      }
    }
    if (removedNames.length > 0) {
      setRemovedNote(
        `Removed ${removedNames.join(', ')}: not registered on chain.`,
      );
    }
  }, [registrationsChecked, keys, values, setFieldValue]);

  const selectedKeyOption = selectedKey
    ? registrationOption(selectedKey, registrationsChecked)
    : null;
  const selectedKeyRegistered =
    !!selectedKeyOption && !selectedKeyOption.disabled;

  const auditorLimitReached = totalAuditors >= effectiveMaxAuditors;
  const mediatorLimitReached = totalMediators >= effectiveMaxMediators;

  const auditorLimitDescription = () => {
    if (!auditorLimitReached) return undefined;
    if (totalAuditors + totalMediators >= maxEncryptionKeys) {
      return `Combined auditor and mediator limit of ${maxEncryptionKeys} reached.`;
    }
    return `Maximum ${maxAuditors} auditors reached. Remove a selection to add a different one.`;
  };

  const mediatorLimitDescription = () => {
    if (!mediatorLimitReached) return undefined;
    if (totalAuditors + totalMediators >= maxEncryptionKeys) {
      return `Combined auditor and mediator limit of ${maxEncryptionKeys} reached.`;
    }
    return `Maximum ${maxMediators} mediators reached. Remove a selection to add a different one.`;
  };

  return (
    <Stack gap="md" mt="xl">
      <Alert icon={<IconInfoCircle size={16} />} color="blue">
        <Text size="sm">
          At least one <strong>auditor or mediator</strong> is required.
          <br />
          <br />
          <strong>Auditors</strong> can view encrypted transaction details for
          this asset (maximum {maxAuditors}).
          <br />
          <strong>Mediators</strong> can view encrypted transaction details for
          this asset and <strong>must approve transfers</strong> of this asset
          between parties before they can execute (maximum {maxMediators}).
          <br />
          <br />
          The combined total of auditors and mediators cannot exceed{' '}
          <strong>{maxEncryptionKeys}</strong>.
        </Text>
      </Alert>

      {removedNote && (
        <Alert
          color="yellow"
          withCloseButton
          onClose={() => setRemovedNote(null)}
        >
          <Text size="sm">{removedNote}</Text>
        </Alert>
      )}

      {/* Use own key as auditor toggle */}
      {selectedKey && (
        <Paper p="md" withBorder>
          <Group justify="space-between">
            <div>
              <Text size="sm" fw={500}>
                Use my key as auditor
              </Text>
              {selectedKeyOption?.disabled && (
                <Text size="xs" c="dimmed">
                  Your selected key can't be an auditor:{' '}
                  {selectedKeyOption.reason}.
                </Text>
              )}
            </div>
            <Switch
              checked={values.selectedAuditorKeys.includes(
                selectedKey.encryptionPublicKey,
              )}
              disabled={
                // Disable for an unregistered key, or when adding this key would exceed the
                // effective auditor limit
                (!selectedKeyRegistered &&
                  !values.selectedAuditorKeys.includes(
                    selectedKey.encryptionPublicKey,
                  )) ||
                (!values.selectedAuditorKeys.includes(
                  selectedKey.encryptionPublicKey,
                ) &&
                  values.selectedAuditorKeys.filter(
                    (key: string) => key !== selectedKey.encryptionPublicKey,
                  ).length +
                    values.auditors.length >=
                    effectiveMaxAuditors)
              }
              onChange={(e) => {
                const isChecked = e.currentTarget.checked;
                const myKey = selectedKey.encryptionPublicKey;

                if (isChecked) {
                  // Add to selected auditors if not already there
                  if (!values.selectedAuditorKeys.includes(myKey)) {
                    setFieldValue('selectedAuditorKeys', [
                      ...values.selectedAuditorKeys,
                      myKey,
                    ]);
                  }
                } else {
                  // Remove from selected auditors
                  setFieldValue(
                    'selectedAuditorKeys',
                    values.selectedAuditorKeys.filter(
                      (key: string) => key !== myKey,
                    ),
                  );
                }
              }}
            />
          </Group>
        </Paper>
      )}

      {/* Auditors */}
      <div>
        <Group gap="xs">
          <Text size="sm" fw={500}>
            Auditors
          </Text>
          {totalAuditors > 0 && (
            <Badge variant="filled" circle>
              {totalAuditors}
            </Badge>
          )}
        </Group>
        <Text size="xs" c="dimmed" mb="xs">
          Select <strong>encryption keys</strong> from your accounts registered
          on chain, or enter manually
        </Text>
        <div style={{ marginBottom: 8 }}>
          <RoleRequirementNote requirement={roles.requirements?.Auditor} />
        </div>

        <Stack gap="md">
          {/* MultiSelect for account selection */}
          <MultiSelect
            label="Select from your accounts"
            description={auditorLimitDescription()}
            placeholder={
              hasRegisteredOption
                ? 'Select accounts...'
                : 'No registered accounts available'
            }
            data={accountOptions}
            searchable
            clearable
            disabled={accountOptions.length === 0}
            maxValues={Math.max(
              0,
              effectiveMaxAuditors - values.auditors.length,
            )}
            {...getInputProps('selectedAuditorKeys')}
            onChange={(value) => {
              setFieldValue('selectedAuditorKeys', value);
              clearFieldError('auditors');
            }}
            error={errors.auditors}
          />
          {accountOptions.length === 0 && (
            <Text size="xs" c="dimmed" mt={-8}>
              No confidential accounts found. Create one in the Keys page first.
            </Text>
          )}

          <PickedRoleStatuses
            role="Auditor"
            picked={values.selectedAuditorKeys}
            roles={roles}
          />

          {/* Manual input fields */}
          <div>
            <Text size="sm" mb="xs" mt={-8} fw={500}>
              Or enter manually
            </Text>
            <Stack gap="xs">
              {values.auditors.map((_: string, index: number) => (
                <Group key={index} align="flex-start">
                  <TextInput
                    placeholder="0x..."
                    style={{ flex: 1 }}
                    {...getInputProps(`auditors.${index}`)}
                    onChange={(event) => {
                      setFieldValue(
                        `auditors.${index}`,
                        event.currentTarget.value,
                      );
                      clearFieldError(`auditors.${index}`);
                    }}
                  />
                  <ManualKeyStatus
                    role="Auditor"
                    value={values.auditors[index]}
                    roles={roles}
                  />
                  <ActionIcon
                    color="red"
                    variant="subtle"
                    onClick={() => removeListItem('auditors', index)}
                    mt={4}
                  >
                    <IconTrash size={18} />
                  </ActionIcon>
                </Group>
              ))}
              <Button
                variant="light"
                leftSection={<IconPlus size={16} />}
                onClick={() => insertListItem('auditors', '')}
                disabled={auditorLimitReached}
              >
                Add auditor{' '}
                {auditorLimitReached && `(Max ${effectiveMaxAuditors})`}
              </Button>
            </Stack>
          </div>
        </Stack>
      </div>
      <Divider />
      {/* Mediators */}
      <div>
        <Group gap="xs">
          <Text size="sm" fw={500}>
            Mediators
          </Text>
          {totalMediators > 0 && (
            <Badge variant="filled" circle>
              {totalMediators}
            </Badge>
          )}
        </Group>
        <Text size="xs" c="dimmed" mb="xs">
          Select <strong>encryption keys</strong> from your accounts registered
          on chain, or enter manually
        </Text>
        <div style={{ marginBottom: 8 }}>
          <RoleRequirementNote requirement={roles.requirements?.Mediator} />
        </div>

        <Stack gap="md">
          {/* MultiSelect for account selection */}
          <MultiSelect
            label="Select from your accounts"
            description={mediatorLimitDescription()}
            placeholder={
              hasRegisteredOption
                ? 'Select accounts...'
                : 'No registered accounts available'
            }
            data={accountOptions}
            searchable
            clearable
            disabled={accountOptions.length === 0}
            maxValues={Math.max(
              0,
              effectiveMaxMediators - values.mediators.length,
            )}
            {...getInputProps('selectedMediatorKeys')}
            onChange={(value) => {
              setFieldValue('selectedMediatorKeys', value);
              clearFieldError('mediators');
            }}
          />
          {accountOptions.length === 0 && (
            <Text size="xs" c="dimmed" mt={-8}>
              No confidential accounts found. Create one in the Keys page first.
            </Text>
          )}

          <PickedRoleStatuses
            role="Mediator"
            picked={values.selectedMediatorKeys}
            roles={roles}
          />

          {/* Manual input fields */}
          <div>
            <Text size="sm" mb="xs" mt={-8} fw={500}>
              Or enter manually
            </Text>
            <Stack gap="xs">
              {values.mediators.map((_: string, index: number) => (
                <Group key={index} align="flex-start">
                  <TextInput
                    placeholder="0x..."
                    style={{ flex: 1 }}
                    {...getInputProps(`mediators.${index}`)}
                    onChange={(event) => {
                      setFieldValue(
                        `mediators.${index}`,
                        event.currentTarget.value,
                      );
                      clearFieldError(`mediators.${index}`);
                    }}
                  />
                  <ManualKeyStatus
                    role="Mediator"
                    value={values.mediators[index]}
                    roles={roles}
                  />
                  <ActionIcon
                    color="red"
                    variant="subtle"
                    onClick={() => removeListItem('mediators', index)}
                    mt={4}
                  >
                    <IconTrash size={18} />
                  </ActionIcon>
                </Group>
              ))}
              <Button
                variant="light"
                leftSection={<IconPlus size={16} />}
                onClick={() => insertListItem('mediators', '')}
                disabled={mediatorLimitReached}
              >
                Add mediator{' '}
                {mediatorLimitReached && `(Max ${effectiveMaxMediators})`}
              </Button>
            </Stack>
          </div>
        </Stack>
      </div>
    </Stack>
  );
}
