import {
  DeleteKeyModal,
  ExportKeyModal,
  GenerateKeyModal,
  ImportKeyModal,
  RenameKeyModal,
} from '@/components';
import { ViewModeSwitch } from '@/components/ListToolbar';
import { confirmAction } from '@/components/common/confirmAction';
import { AddAccountModal } from '@/components/key/AddAccountModal';
import { KeyCard } from '@/components/key/KeyCard';
import { KeyTable } from '@/components/key/KeyTable';
import type {
  KeyListHandlers,
  KeyListItem,
} from '@/components/key/keyListItem';
import { RecoveryModal } from '@/components/recovery/RecoveryModal';
import type { RecoveryMode } from '@/components/recovery/recoveryCopy';
import { KEY_REGISTRATION_NOTE } from '@/components/roles/roleClaimView';
import { sortKeysForDisplay } from '@/context/confidential-key/keyList';
import type { ConfidentialKey } from '@/context/confidential-key/types';
import { SignerChangedError } from '@/context/transaction';
import { useChainRecordStore } from '@/hooks/useChainRecords';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useNotification } from '@/hooks/useNotification';
import { usePolymesh } from '@/hooks/usePolymesh';
import {
  useIdentitiesRoleClaims,
  useRoleRequirements,
} from '@/hooks/useRoleClaims';
import { useTransaction } from '@/hooks/useTransaction';
import { registerConfidentialAccount } from '@/services/confidential/registerAccount';
import {
  listRecoverableAssets,
  listRegisteredAssetIds,
} from '@/services/confidential/stateRecovery';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { pluralWord } from '@/utils/formatText';
import {
  Alert,
  Button,
  Container,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { modals } from '@mantine/modals';
import {
  IconAlertTriangle,
  IconCloudUpload,
  IconFileImport,
  IconPlus,
  IconRefresh,
  IconRestore,
  IconSearch,
  IconUserShield,
} from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

export function KeyManagementPage() {
  const {
    keys,
    selectedKey,
    selectKey,
    isKeyRefused,
    executeWithKey,
    legacyKeys,
    lockKey,
    deleteKey,
    renameKey,
    updateRegistrationStatus,
    checkAllRegistrations,
    changeKeyPassword,
    verifyKeyPassword,
    keepUnlocked,
    exportKey,
  } = useConfidentialKey();

  const { showSuccess, showError, showWarning } = useNotification();
  const { sdk, polkadotApi, selectedAccount } = usePolymesh();
  const { bindSigner } = useTransaction();
  const chainRecords = useChainRecordStore();

  // View state
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal states
  const [generateDialogOpen, setGenerateDialogOpen] = useState(false);
  const [importDialogOpen, setImportDialogOpen] = useState(false);

  // Generation form state
  const [isRegistering, setIsRegistering] = useState(false);

  // "Add account": the key whose recovery phrase it is opened for.
  const [addAccountSource, setAddAccountSource] =
    useState<ConfidentialKey | null>(null);

  // Recovery: the prompts after an import or an added account (one per key, in turn), and the
  // dialog.
  const [importPrompts, setImportPrompts] = useState<
    { key: ConfidentialKey; assetIds: string[] }[]
  >([]);
  const [recovery, setRecovery] = useState<{
    mode: RecoveryMode;
    assetIds: string[];
  } | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const importPrompt = importPrompts[0] ?? null;

  /**
   * After keys were imported or added: the registration check, and for each key registered on
   * chain with no usable state here, a recovery prompt. Recovery never starts by itself (it
   * needs the password, and the user should see what it reads first).
   */
  const afterKeysAdded = (added: ConfidentialKey[]) => {
    if (!polkadotApi || added.length === 0) return;
    checkAllRegistrations({ polkadotApi }).catch((error) => {
      console.error('Failed to check registrations after adding keys:', error);
    });
    for (const key of added) {
      listRecoverableAssets({
        polkadotApi,
        accountPublicKey: key.publicKey,
      })
        .then((assetIds) => {
          if (assetIds.length > 0) {
            setImportPrompts((prev) => [...prev, { key, assetIds }]);
          }
        })
        .catch((error: unknown) => {
          console.warn('Could not list recoverable assets:', error);
        });
    }
  };

  /** Verify state: every asset the chain lists for the selected key. */
  const handleVerifyState = async (key: ConfidentialKey) => {
    if (!polkadotApi || selectedKey?.publicKey !== key.publicKey) return;
    setVerifyLoading(true);
    try {
      const assetIds = await listRegisteredAssetIds(polkadotApi, key.publicKey);
      setRecovery({ mode: 'verify', assetIds });
    } catch (error) {
      showError(
        `Could not list this account's registrations: ${getErrorMessage(error)}`,
      );
    } finally {
      setVerifyLoading(false);
    }
  };

  const [hasCheckedRegistrations, setHasCheckedRegistrations] = useState(false);

  // Check registrations on mount, and again on request after a failed lookup
  const [isCheckingRegistrations, setIsCheckingRegistrations] = useState(false);
  const runRegistrationCheck = useCallback(async () => {
    if (!polkadotApi) return;
    setIsCheckingRegistrations(true);
    try {
      await checkAllRegistrations({ polkadotApi });
    } catch (error) {
      console.error('[Key Management] Failed to check registrations:', error);
    } finally {
      setHasCheckedRegistrations(true);
      setIsCheckingRegistrations(false);
    }
  }, [polkadotApi, checkAllRegistrations]);
  useEffect(() => {
    runRegistrationCheck();
  }, [runRegistrationCheck]);

  // Role claims of the identities the keys are registered to: one read per identity, and only
  // when the network gates the auditor or mediator role.
  const roleRequirements = useRoleRequirements();
  const requirements =
    roleRequirements.lookup.state === 'ready'
      ? roleRequirements.lookup.value.requirements
      : null;
  const keyRolesGated = !!(requirements?.Auditor || requirements?.Mediator);
  const registeredDids = useMemo(
    () =>
      keyRolesGated
        ? keys.flatMap((k) =>
            typeof k.registeredDid === 'string' ? [k.registeredDid] : [],
          )
        : [],
    [keys, keyRolesGated],
  );
  const { lookups: roleLookups } = useIdentitiesRoleClaims(registeredDids);
  const keyRequirements = keyRolesGated ? requirements : null;

  // Filter keys. Both views list them by name; legacy (pre-v1) keys come after the usable ones.
  const allKeys = [
    ...sortKeysForDisplay(keys),
    ...sortKeysForDisplay(legacyKeys),
  ];
  const filteredKeys = allKeys.filter((key) =>
    key.alias.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const handleLockKey = async () => {
    try {
      await lockKey();
      showSuccess('Key locked');
    } catch (error) {
      showError(getErrorMessage(error, 'Failed to lock key'));
    }
  };

  const handleChangePassword = async (key: ConfidentialKey) => {
    try {
      await changeKeyPassword({ publicKey: key.publicKey });
    } catch (error) {
      showError(getErrorMessage(error, 'Failed to change password'));
    }
  };

  const handleRenameKey = (key: ConfidentialKey) => {
    const modalId: string = modals.open({
      title: 'Rename key',
      children: (
        <RenameKeyModal
          keyToRename={key}
          onRename={async (newAlias) => {
            try {
              await renameKey({ publicKey: key.publicKey, newAlias });
              showSuccess(`Key renamed from "${key.alias}" to "${newAlias}"`);
              modals.close(modalId);
            } catch (error) {
              showError(getErrorMessage(error, 'Failed to rename key'));
            }
          }}
          onCancel={() => modals.close(modalId)}
          onError={showError}
        />
      ),
    });
  };

  const afterDelete = (key: ConfidentialKey) => {
    // Select another key if this was the selected one
    if (selectedKey?.publicKey === key.publicKey) {
      const nextKey = keys.find((k) => k.publicKey !== key.publicKey);
      if (nextKey) {
        selectKey({ publicKey: nextKey.publicKey });
      }
    }
    showSuccess(`Key "${key.alias}" deleted`);
  };

  const handleDeleteKey = (key: ConfidentialKey) => {
    if (!key.legacy) {
      // Confirm with the password (so a passer-by can't delete a key), or, for a forgotten
      // password or a key file that can't be opened, by typing the key's name
      const modalId: string = modals.open({
        title: `Delete key "${key.alias}"?`,
        children: (
          <DeleteKeyModal
            keyToDelete={key}
            verifyKeyPassword={verifyKeyPassword}
            onDelete={async () => {
              await deleteKey({ publicKey: key.publicKey });
              afterDelete(key);
              modals.close(modalId);
            }}
            onCancel={() => modals.close(modalId)}
          />
        ),
      });
    } else {
      // A legacy key can't be opened by DART v1: confirm only
      confirmAction({
        title: `Delete key "${key.alias}"?`,
        body: (
          <Stack gap="sm">
            <Text size="sm">
              Are you sure you want to delete the key "{key.alias}"? This action
              cannot be undone.
            </Text>
            <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
              This key was created before DART v1, which cannot use it. Delete
              it only if you no longer need it with an earlier version of this
              app.
            </Alert>
          </Stack>
        ),
        confirmLabel: 'Delete',
        confirmColor: 'red',
        onConfirm: async () => {
          try {
            await deleteKey({ publicKey: key.publicKey });
            afterDelete(key);
          } catch (error) {
            showError(getErrorMessage(error, 'Failed to delete key'));
          }
        },
      });
    }
  };

  const handleSelectKey = (key: ConfidentialKey) => {
    if (key.legacy) return; // never selectable
    try {
      selectKey({ publicKey: key.publicKey });
    } catch (error) {
      showError(getErrorMessage(error, 'Failed to select key'));
    }
  };

  const handleRegisterAccount = async () => {
    // Signed by the account selected now, whose identity the proof is for, or not at all.
    const submit = bindSigner();
    if (!selectedAccount || !sdk) {
      showError('Please connect your wallet first');
      return;
    }

    if (!polkadotApi) {
      showError('Polkadot API not available');
      return;
    }

    if (!selectedKey) {
      showError('No key is currently selected');
      return;
    }

    try {
      setIsRegistering(true);

      const identity = await sdk.getSigningIdentity();
      if (!identity) {
        throw new Error('No identity found for connected account');
      }

      const did = identity.did;

      await executeWithKey({
        operation: async (dart) => {
          const registered = await registerConfidentialAccount({
            did,
            polkadotApi,
            dart,
            submitTransaction: submit,
            onProofGenerating: () => {
              showSuccess('Generating proof... This may take a moment');
            },
            onProofGenerated: () => {
              showSuccess('Proof generated, submitting transaction');
            },
          });
          // No completion step here (a notification only): the key's card shows the record.
          chainRecords?.remember(registered.chainRecord, [
            { accountPublicKey: registered.publicKeys.accountPublicKey },
          ]);
        },
      });

      updateRegistrationStatus({
        publicKey: selectedKey.publicKey,
        registeredDid: did,
      });
      showSuccess(`Confidential account registered successfully to ${did}`);
    } catch (error) {
      // The user closed the password prompt: nothing failed.
      if (isPasswordEntryCancelled(error)) return;
      // The wallet's account changed after the registration started: nothing was sent.
      if (error instanceof SignerChangedError) {
        showWarning(error.message);
        return;
      }
      console.error('Registration failed:', error);
      showError(getErrorMessage(error, 'Failed to register account'));
    } finally {
      setIsRegistering(false);
    }
  };

  const handleExportKey = (key: ConfidentialKey) => {
    if (key.legacy) return;
    const modalId: string = modals.open({
      title: `Export key "${key.alias}"`,
      children: (
        <ExportKeyModal
          keyToExport={key}
          exportKey={exportKey}
          verifyKeyPassword={verifyKeyPassword}
          onSuccess={() => {
            showSuccess('Key file downloaded');
            modals.close(modalId);
          }}
          onCancel={() => modals.close(modalId)}
        />
      ),
    });
  };

  // What both views show of each key, and what their actions do.
  const items: KeyListItem[] = filteredKeys.map((key) => {
    const selected = selectedKey?.publicKey === key.publicKey;
    return {
      key,
      selected,
      unlocked: selected && keepUnlocked,
      refused: isKeyRefused(key.publicKey),
      roleRequirements: keyRequirements,
      roleLookup: key.registeredDid
        ? roleLookups.get(key.registeredDid)
        : undefined,
    };
  });
  const handlers: KeyListHandlers = {
    select: handleSelectKey,
    lock: () => void handleLockKey(),
    exportKey: handleExportKey,
    rename: handleRenameKey,
    changePassword: (key) => void handleChangePassword(key),
    delete: handleDeleteKey,
    addAccount: setAddAccountSource,
  };

  return (
    <Container size="xl" py="xl">
      <Stack gap="lg">
        {/* Header */}
        <Group justify="space-between">
          <div>
            <Title order={2}>Confidential account management</Title>
            <Text size="sm" c="dimmed" mt={4}>
              Manage your confidential accounts and encryption keys
            </Text>
          </div>
          <Group>
            <Button
              leftSection={<IconFileImport size={20} />}
              variant="light"
              onClick={() => setImportDialogOpen(true)}
            >
              Import key
            </Button>
            <Button
              leftSection={<IconPlus size={20} />}
              onClick={() => setGenerateDialogOpen(true)}
            >
              Generate new keys
            </Button>
          </Group>
        </Group>

        <Group justify="space-between">
          <TextInput
            placeholder="Search keys..."
            leftSection={<IconSearch size={16} />}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.currentTarget.value)}
            style={{ flex: 1, maxWidth: 400 }}
          />
          <ViewModeSwitch
            values={['grid', 'list']}
            value={viewMode}
            onChange={setViewMode}
          />
        </Group>

        {legacyKeys.length > 0 && (
          <Alert
            color="yellow"
            title="Unsupported keys from an earlier version"
            icon={<IconAlertTriangle size={20} />}
          >
            <Text size="sm">
              {legacyKeys.length === 1
                ? 'One stored key was'
                : `${legacyKeys.length} stored keys were`}{' '}
              created before DART v1. DART v1 cannot use keys from earlier
              versions: they can't be selected or unlocked. Create or import a
              new key. You can rename or delete the old ones.
            </Text>
          </Alert>
        )}

        {/* The lookup failed: don't claim the key is unregistered */}
        {hasCheckedRegistrations &&
          selectedKey &&
          !selectedKey.registeredDid &&
          selectedKey.registrationCheckFailed && (
            <Alert
              color="yellow"
              title="Registration not checked"
              icon={<IconAlertTriangle size={20} />}
            >
              <Group justify="space-between" align="center">
                <Text size="sm">
                  Could not check whether "{selectedKey.alias}" is registered on
                  chain. Check the connection to the node, then check again.
                </Text>
                <Button
                  variant="light"
                  color="yellow"
                  leftSection={<IconRefresh size={16} />}
                  loading={isCheckingRegistrations}
                  disabled={!polkadotApi}
                  onClick={runRegistrationCheck}
                >
                  Check again
                </Button>
              </Group>
            </Alert>
          )}

        {/* Prominent alert for an unregistered selected key (confirmed by the chain) */}
        {hasCheckedRegistrations &&
          selectedKey &&
          !selectedKey.registeredDid &&
          !selectedKey.registrationCheckFailed && (
            <Alert
              color="red"
              title="Register key on-chain"
              icon={<IconCloudUpload size={24} />}
              mb="md"
            >
              <Group justify="space-between" align="center">
                <Stack gap={4} style={{ flex: 1 }}>
                  <Text size="sm">
                    Account "{selectedKey.alias}" needs to be registered to an
                    identity on-chain before it can be used for confidential
                    transactions.
                  </Text>
                  {keyRolesGated && (
                    <Text
                      size="xs"
                      c="dimmed"
                      data-testid="role-key-registration-note"
                    >
                      {KEY_REGISTRATION_NOTE}
                    </Text>
                  )}
                </Stack>
                <Button
                  variant="filled"
                  leftSection={<IconCloudUpload size={16} />}
                  onClick={handleRegisterAccount}
                  loading={isRegistering}
                  disabled={!selectedAccount || !sdk}
                >
                  Register on-chain
                </Button>
              </Group>
            </Alert>
          )}

        {filteredKeys.length === 0 ? (
          <Alert
            icon={<IconUserShield size={32} />}
            title={
              allKeys.length === 0
                ? 'No confidential accounts yet'
                : 'No accounts match your search'
            }
            color="gray"
          >
            <Text size="sm" mb="md">
              {allKeys.length === 0
                ? 'Generate your first confidential accounts to get started'
                : 'Try adjusting your search query'}
            </Text>
            {allKeys.length === 0 && (
              <Button
                leftSection={<IconPlus size={18} />}
                onClick={() => setGenerateDialogOpen(true)}
              >
                Generate new keys
              </Button>
            )}
          </Alert>
        ) : viewMode === 'grid' ? (
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
            {items.map((item) => (
              <KeyCard
                key={item.key.publicKey}
                item={item}
                handlers={handlers}
                verify={{
                  available: !!polkadotApi,
                  loading: verifyLoading,
                  run: () => void handleVerifyState(item.key),
                }}
              />
            ))}
          </SimpleGrid>
        ) : (
          <KeyTable items={items} handlers={handlers} />
        )}
      </Stack>

      {/* Import Key Modal */}
      <ImportKeyModal
        opened={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        onKeyImported={(key) => afterKeysAdded([key])}
      />

      {/* Add an account of a key's recovery phrase */}
      <AddAccountModal
        source={addAccountSource}
        onClose={() => setAddAccountSource(null)}
        onAdded={afterKeysAdded}
      />

      {/* After an import or an added account: the account has registrations this device holds
          no state for. Shown once the dialog that added it has closed, one key at a time. */}
      <Modal
        opened={
          importPrompts.length > 0 &&
          !importDialogOpen &&
          addAccountSource === null &&
          recovery === null
        }
        onClose={() => setImportPrompts((prev) => prev.slice(1))}
        title="Recover balances?"
        centered
      >
        {importPrompt && (
          <Stack gap="md">
            <Text size="sm" fw={600}>
              {importPrompt.key.alias}
            </Text>
            <Text size="sm">
              This account is registered for {importPrompt.assetIds.length}{' '}
              {pluralWord(importPrompt.assetIds.length, 'asset')} on chain. This
              device has no state for{' '}
              {pluralWord(importPrompt.assetIds.length, 'it', 'them')}, so{' '}
              {pluralWord(
                importPrompt.assetIds.length,
                'its balance',
                'their balances',
              )}{' '}
              can't be shown or spent yet. Recover{' '}
              {pluralWord(importPrompt.assetIds.length, 'it', 'them')} now?
            </Text>
            <Group justify="flex-end">
              <Button
                variant="default"
                onClick={() => setImportPrompts((prev) => prev.slice(1))}
              >
                Later
              </Button>
              <Button
                leftSection={<IconRestore size={16} />}
                onClick={() => {
                  const { key, assetIds } = importPrompt;
                  setImportPrompts((prev) => prev.slice(1));
                  try {
                    selectKey({ publicKey: key.publicKey });
                  } catch (error) {
                    showError(getErrorMessage(error, 'Failed to select key'));
                    return;
                  }
                  setRecovery({ mode: 'recover', assetIds });
                }}
              >
                Recover now
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {recovery && (
        <RecoveryModal
          opened
          onClose={() => setRecovery(null)}
          mode={recovery.mode}
          assetIds={recovery.assetIds}
        />
      )}

      {/* Generate Key Modal */}
      <GenerateKeyModal
        opened={generateDialogOpen}
        onClose={() => setGenerateDialogOpen(false)}
      />
    </Container>
  );
}
