import { ChangePasswordModal, PasswordModal } from '@/components';
import {
  DEMO_KEY_REFUSED,
  assertNotDemoPhrase,
  isDemoKey,
} from '@/config/demoKeys';
import { useDemoGate } from '@/hooks/useDemoGate';
import { useUnlockedAccount } from '@/hooks/useUnlockedAccount';
import { checkAccountRegistration } from '@/services/confidential/checkAccountRegistration';
import type { DartApi } from '@/services/confidential/dartApi';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import {
  changeKeyFilePassword,
  readKeyFileInfo,
  renameKeyFile,
} from '@/services/confidential/keyManager';
import { deleteAccountData } from '@/services/storage/accountData';
import * as keyStorage from '@/services/storage/keyStorage';
import { SELECTED_KEY_STORAGE_KEY } from '@/services/storage/keys';
import type { ConfidentialAccountPublicKeys } from '@/types/confidential';
import type { ConfidentialKeyRecordV2 } from '@/types/storage';
import { PasswordEntryCancelledError } from '@/utils/error';
import type { ApiPromise } from '@polkadot/api';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfidentialKeyContext } from './ConfidentialKeyContext';
import type { KeepChoice, UnlockChoice } from './keyActions';
import {
  createKeyActions,
  createUnlockPrompt,
  openKeyFile,
  unlockWithPassword,
} from './keyActions';
import {
  mergeRegistration,
  readConfidentialKeys,
  savedSelection,
  toConfidentialKey,
  type RegistrationLookup,
} from './keyList';
import type { ConfidentialKey } from './types';

/** How long keys stay unlocked with "keep unlocked". */
const KEEP_UNLOCKED_MS = 10 * 60 * 1000;

/** The stored v2 record of a key; throws for a missing or legacy key. */
function getUsableRecord(publicKey: string): ConfidentialKeyRecordV2 {
  const stored = keyStorage.getKey(publicKey);
  if (!stored) {
    throw new Error(`Key with public key "${publicKey}" not found`);
  }
  if (stored.version !== 2) {
    throw new Error(
      'This key was created before DART v1 and cannot be used. Create or import a new key.',
    );
  }
  return stored;
}

/** Throws if a key with this public key or name is already stored. */
function assertNewKey(publicKey: string, alias: string) {
  if (keyStorage.keyExistsByPublicKey(publicKey)) {
    throw new Error('This key already exists in your key store');
  }
  if (keyStorage.keyExists(alias)) {
    throw new Error(`A key named "${alias}" already exists`);
  }
}

/** Throws if a key with this name is already stored. */
function assertNewName(alias: string) {
  if (keyStorage.keyExists(alias)) {
    throw new Error(`A key named "${alias}" already exists`);
  }
}

/**
 * Holds the key list, the selected key, and the unlock flow. The unlocked keys themselves live
 * in the DART worker (`dartWorker`): this provider only knows which account is unlocked.
 */
export function ConfidentialKeyProvider({ children }: { children: ReactNode }) {
  // Read synchronously, so the saved selection is restored against the stored keys on the
  // first render (an empty first list made the restore forget the selection on every reload).
  const [allKeys, setAllKeys] =
    useState<ConfidentialKey[]>(readConfidentialKeys);
  const keys = useMemo(() => allKeys.filter((k) => !k.legacy), [allKeys]);
  const legacyKeys = useMemo(() => allKeys.filter((k) => k.legacy), [allKeys]);
  // The library is ready once its module has loaded; the worker starts at its first use.
  const isInitialized = true;
  const [isBusy, setIsBusy] = useState(false);

  const [selectedKey, setSelectedKey] = useState<ConfidentialKey | null>(null);
  // Demo keys (public recovery phrases) only where the demo's gate is open: never on a public
  // network. `null` while the gate is being read.
  const demoGate = useDemoGate();
  const demoKeysAllowed = demoGate?.ok === true;
  const isKeyRefused = useCallback(
    (publicKey: string) => isDemoKey(publicKey) && !demoKeysAllowed,
    [demoKeysAllowed],
  );
  const assertUsable = useCallback(
    (publicKey: string) => {
      if (isKeyRefused(publicKey)) throw new Error(DEMO_KEY_REFUSED);
    },
    [isKeyRefused],
  );
  const [keepUnlocked, setKeepUnlockedState] = useState(false);
  // The account whose keys the worker holds (null after a lock or a worker crash).
  const unlockedAccount = useUnlockedAccount();

  // The keep-unlocked choice actions read (keyActions' `keepUnlocked()`). Set together with
  // the state, not from an effect after a render: an action that starts before that render
  // must find the choice already in force.
  const keepUnlockedRef = useRef(false);
  const setKeepUnlocked = useCallback((keep: boolean) => {
    keepUnlockedRef.current = keep;
    setKeepUnlockedState(keep);
  }, []);

  // The ref alone, as `openKeyFile` records the choice before the unlock notifies listeners
  // (the state follows once the unlock succeeded).
  const [keepChoice] = useState<KeepChoice>(() => ({
    get: () => keepUnlockedRef.current,
    set: (keep) => {
      keepUnlockedRef.current = keep;
    },
  }));

  // When to ask for the password, when to lock, and the keep-unlocked window (keyActions.ts).
  const [actions] = useState(() =>
    createKeyActions({
      worker: dartWorker,
      keepUnlockedMs: KEEP_UNLOCKED_MS,
      keepUnlocked: () => keepUnlockedRef.current,
      onWindowEnd: () => setKeepUnlocked(false),
    }),
  );
  // The one pending password prompt: a new prompt cancels the one before.
  const [prompt] = useState(createUnlockPrompt);

  // Password modal state
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [pendingKeyAlias, setPendingKeyAlias] = useState<string | null>(null);
  // False while the prompt is for one operation only (`executeWithStoredKey`).
  const [promptAllowsKeep, setPromptAllowsKeep] = useState(true);
  const [keyToUnlock, setKeyToUnlock] = useState<{
    keyFile: string;
    publicKey: string;
  } | null>(null);
  const [changePasswordModalOpen, setChangePasswordModalOpen] = useState(false);
  const [changePasswordKeyPublicKey, setChangePasswordKeyPublicKey] = useState<
    string | null
  >(null);

  // Load keys from storage
  const loadKeys = useCallback(() => {
    // Preserve registration status from previous state if it exists
    setAllKeys((prevKeys) => readConfidentialKeys(prevKeys));
  }, []);

  // Load keys on mount
  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const clearUnlockTimer = useCallback(() => actions.clearWindow(), [actions]);

  // Keys gone (lock, or the worker crashed): nothing is kept unlocked any more.
  useEffect(() => {
    if (unlockedAccount === null) {
      setKeepUnlocked(false);
      clearUnlockTimer();
    }
  }, [unlockedAccount, clearUnlockTimer, setKeepUnlocked]);

  const selectKey = useCallback(
    ({ publicKey }: { publicKey: string }) => {
      assertUsable(publicKey);
      // Fall back to storage for a key added in this render cycle (the keys
      // state may not have caught up yet).
      const stored = keyStorage.getKey(publicKey);
      const key =
        keys.find((k) => k.publicKey === publicKey) ??
        (stored?.version === 2 ? toConfidentialKey(stored) : undefined);
      if (!key) {
        // Also the case for a legacy key: it is never selectable.
        throw new Error(`Key not found: ${publicKey}`);
      }

      // SECURITY: lock the keys held before (the worker zeroes them and ends), so that the
      // wrong key can't be used after a switch.
      void dartWorker.lock();
      clearUnlockTimer();

      // Reset keepUnlocked when changing keys
      setKeepUnlocked(false);

      setSelectedKey(key);

      // Save selection to localStorage
      localStorage.setItem(SELECTED_KEY_STORAGE_KEY, key.publicKey);
    },
    [keys, clearUnlockTimer, assertUsable, setKeepUnlocked],
  );

  /** Stores a new key file as a v2 record. */
  const saveNewKey = useCallback(
    ({
      alias,
      keyFile,
      publicKeys,
      account,
      created = Date.now(),
    }: {
      alias: string;
      keyFile: string;
      publicKeys: ConfidentialAccountPublicKeys;
      account: number | null;
      created?: number;
    }): ConfidentialKey => {
      const record: ConfidentialKeyRecordV2 = {
        version: 2,
        name: alias,
        public: {
          account: publicKeys.accountPublicKey,
          encryption: publicKeys.encryptionPublicKey,
        },
        keyFile,
        account,
        metadata: { created },
      };
      keyStorage.saveKey(record);
      loadKeys();
      return toConfidentialKey(record);
    },
    [loadKeys],
  );

  const addKeyFromMnemonic = useCallback(
    async ({
      alias,
      mnemonic,
      passphrase,
      account,
      password,
    }: {
      alias: string;
      mnemonic: string;
      passphrase?: string;
      account: number;
      password: string;
    }) => {
      assertNewName(alias);
      setIsBusy(true);
      try {
        // Another account of a guided-demo phrase is refused before anything is encrypted.
        // Account 0 is checked by the key itself: it is a demo key or the phrase is not a
        // demo phrase.
        if (account !== 0) {
          const [derived, indexZero] = await dartWorker.publicKeysFromMnemonic({
            mnemonic,
            passphrase,
            accounts: [account, 0],
          });
          assertNotDemoPhrase(
            derived.accountPublicKey,
            indexZero.accountPublicKey,
          );
        }
        // Derived and encrypted in the worker; the mnemonic itself is never stored.
        const { keyFile, publicKeys } = await dartWorker.keyFileFromMnemonic({
          mnemonic,
          passphrase,
          account,
          password,
          name: alias,
        });
        assertNewKey(publicKeys.accountPublicKey, alias);
        return saveNewKey({ alias, keyFile, publicKeys, account });
      } finally {
        setIsBusy(false);
      }
    },
    [saveNewKey],
  );

  const addKeyFromSecretKey = useCallback(
    async ({
      alias,
      secretKeyHex,
      password,
    }: {
      alias: string;
      secretKeyHex: string;
      password: string;
    }) => {
      assertNewName(alias);
      setIsBusy(true);
      try {
        const { keyFile, publicKeys } = await dartWorker.keyFileFromSecretKey({
          secretKeyHex,
          password,
          name: alias,
        });
        assertNewKey(publicKeys.accountPublicKey, alias);
        return saveNewKey({ alias, keyFile, publicKeys, account: null });
      } finally {
        setIsBusy(false);
      }
    },
    [saveNewKey],
  );

  const addKeyFile = useCallback(
    async ({
      alias,
      keyFile,
      password,
    }: {
      alias: string;
      keyFile: string;
      password: string;
    }) => {
      const info = readKeyFileInfo(keyFile);
      assertNewKey(info.publicKeys.accountPublicKey, alias);

      setIsBusy(true);
      try {
        // Checks the password, and that the clear-text public keys match the
        // encrypted keys (KeyMismatch otherwise).
        await dartWorker.checkKeyFile({ keyFile, password });
      } finally {
        setIsBusy(false);
      }

      return saveNewKey({
        alias,
        keyFile: alias === info.name ? keyFile : renameKeyFile(keyFile, alias),
        publicKeys: info.publicKeys,
        account: info.account,
        created: info.created || Date.now(),
      });
    },
    [saveNewKey],
  );

  /** Asks for the password; resolves once the worker holds the key's keys. */
  const requestUnlock = useCallback(
    (
      alias: string,
      keyFile: string,
      publicKey: string,
      allowKeep = true,
    ): Promise<UnlockChoice> => {
      setPromptAllowsKeep(allowKeep);
      setPendingKeyAlias(alias);
      setKeyToUnlock({ keyFile, publicKey });
      setPasswordModalOpen(true);
      return prompt.request();
    },
    [prompt],
  );

  const handlePasswordSubmit = useCallback(
    async (password: string, shouldKeepUnlocked: boolean) => {
      if (!keyToUnlock || !prompt.isPending()) return;

      // Only the selected key is kept unlocked.
      const keep = promptAllowsKeep && shouldKeepUnlocked;
      // Opening the key file in the worker checks the password (InvalidPassword otherwise,
      // shown by the modal). scrypt runs there: the page stays responsive. The keep choice is
      // recorded before the worker unlocks, so an action the unlock starts finds it.
      await openKeyFile({
        worker: dartWorker,
        keyFile: keyToUnlock.keyFile,
        publicKey: keyToUnlock.publicKey,
        password,
        keep,
        keepChoice,
      });

      if (keep) {
        setKeepUnlocked(true);
      }

      setPasswordModalOpen(false);
      setPendingKeyAlias(null);
      setKeyToUnlock(null);
      prompt.resolve({ keepUnlocked: keep });
    },
    [prompt, keyToUnlock, promptAllowsKeep, keepChoice, setKeepUnlocked],
  );

  const handlePasswordCancel = useCallback(() => {
    if (prompt.isPending()) {
      prompt.cancel(new PasswordEntryCancelledError());
      setPasswordModalOpen(false);
      setPendingKeyAlias(null);
      setKeyToUnlock(null);
    }
  }, [prompt]);

  const lockKey = useCallback(async () => {
    // Clear keep unlocked state
    setKeepUnlocked(false);
    clearUnlockTimer();
    // The worker zeroes the keys and ends.
    await dartWorker.lock();
  }, [clearUnlockTimer, setKeepUnlocked]);

  const deleteKey = useCallback(
    async ({ publicKey }: { publicKey: string }) => {
      const storedKey = keyStorage.getKey(publicKey);
      if (!storedKey) {
        throw new Error(`Key with public key "${publicKey}" not found`);
      }

      // If this is the selected key, deselect it first
      if (selectedKey?.publicKey === publicKey) {
        await lockKey();
        setSelectedKey(null);

        // Only clear localStorage if it matches the deleted key
        const savedPublicKey = localStorage.getItem(SELECTED_KEY_STORAGE_KEY);
        if (savedPublicKey === publicKey) {
          localStorage.removeItem(SELECTED_KEY_STORAGE_KEY);
        }
      }

      // Delete from storage
      const success = keyStorage.deleteKey(publicKey);

      if (!success) {
        throw new Error(`Failed to delete key: ${publicKey}`);
      }
      // The key's asset states, transfer scan results, saved registration leaves, amount limit and
      // console scan go with it.
      deleteAccountData(publicKey);

      // Refresh keys list
      loadKeys();
    },
    [selectedKey, lockKey, loadKeys],
  );

  const renameKey = useCallback(
    async ({
      publicKey,
      newAlias,
    }: {
      publicKey: string;
      newAlias: string;
    }) => {
      const storedKey = keyStorage.getKey(publicKey);
      if (!storedKey) {
        throw new Error(`Key with public key "${publicKey}" not found`);
      }

      // Update in storage
      const success = keyStorage.updateName(publicKey, newAlias);
      if (!success) {
        throw new Error('Failed to rename key');
      }

      // Update selected key alias if it's the one being renamed
      if (selectedKey?.publicKey === publicKey) {
        setSelectedKey({ ...selectedKey, alias: newAlias });
      }

      // Refresh keys list
      loadKeys();
    },
    [loadKeys, selectedKey],
  );

  const changeKeyPassword = useCallback(
    async ({ publicKey }: { publicKey: string }) => {
      getUsableRecord(publicKey);

      // Open the change password modal with the public key
      setChangePasswordKeyPublicKey(publicKey);
      setChangePasswordModalOpen(true);
    },
    [],
  );

  const handleChangePasswordSubmit = useCallback(
    async (oldPassword: string, newPassword: string) => {
      if (!changePasswordKeyPublicKey) return;

      const storedKey = getUsableRecord(changePasswordKeyPublicKey);

      // Opened with the old password (InvalidPassword otherwise) and re-encrypted with the new
      // one in the worker: two scrypt runs off the main thread.
      const keyFile = await changeKeyFilePassword(
        storedKey.keyFile,
        oldPassword,
        newPassword,
        dartWorker,
      );
      keyStorage.updateKey({ ...storedKey, keyFile });

      // Close modal on success
      setChangePasswordModalOpen(false);
      setChangePasswordKeyPublicKey(null);
    },
    [changePasswordKeyPublicKey],
  );

  const handleChangePasswordCancel = useCallback(() => {
    setChangePasswordModalOpen(false);
    setChangePasswordKeyPublicKey(null);
  }, []);

  const verifyKeyPassword = useCallback(
    async ({
      publicKey,
      password,
    }: {
      publicKey: string;
      password: string;
    }) => {
      const storedKey = getUsableRecord(publicKey);
      setIsBusy(true);
      try {
        await dartWorker.checkKeyFile({ keyFile: storedKey.keyFile, password });
      } finally {
        setIsBusy(false);
      }
    },
    [],
  );

  const executeWithKey = useCallback(
    async <T,>({
      operation,
    }: {
      operation: (dart: DartApi) => Promise<T>;
    }): Promise<T> => {
      if (!selectedKey) {
        throw new Error('No key selected');
      }
      assertUsable(selectedKey.publicKey);
      return actions.run({
        account: selectedKey.publicKey,
        unlock: () => {
          const storedKey = getUsableRecord(selectedKey.publicKey);
          return requestUnlock(
            storedKey.name,
            storedKey.keyFile,
            storedKey.public.account,
          );
        },
        operation,
      });
    },
    [selectedKey, requestUnlock, actions, assertUsable],
  );

  const executeWithStoredKey = useCallback(
    async <T,>({
      publicKey,
      operation,
      password,
    }: {
      publicKey: string;
      operation: (dart: DartApi) => Promise<T>;
      password?: string;
    }): Promise<T> => {
      const record = getUsableRecord(publicKey);
      assertUsable(record.public.account);
      return actions.run({
        account: record.public.account,
        // One operation only, for every key (the selected one too): the key is locked again
        // when the operation ends. A key already unlocked here is used without a prompt.
        // `run` ends the keep-unlocked window of the keys held before once this key is
        // unlocked, not before: a cancelled prompt leaves them under their window.
        unlock:
          password === undefined
            ? () =>
                requestUnlock(
                  record.name,
                  record.keyFile,
                  record.public.account,
                  false,
                )
            : unlockWithPassword({
                worker: dartWorker,
                prompt,
                keyFile: record.keyFile,
                publicKey: record.public.account,
                password,
              }),
        operation,
      });
    },
    [requestUnlock, actions, prompt, assertUsable],
  );

  const selectAndUnlock = useCallback(
    async ({
      publicKey,
      password,
    }: {
      publicKey: string;
      password: string;
    }) => {
      const record = getUsableRecord(publicKey);
      // Locks the keys held before and ends their window.
      selectKey({ publicKey });
      await dartWorker.lock();
      await actions.unlockAndKeep(
        unlockWithPassword({
          worker: dartWorker,
          prompt,
          keyFile: record.keyFile,
          publicKey: record.public.account,
          password,
          keepUnlocked: true,
          keepChoice,
        }),
      );
      setKeepUnlocked(true);
    },
    [actions, prompt, selectKey, keepChoice, setKeepUnlocked],
  );

  const refreshKeys = useCallback(() => {
    loadKeys();
  }, [loadKeys]);

  const updateRegistrationStatus = useCallback(
    ({
      publicKey,
      registeredDid,
    }: {
      publicKey: string;
      registeredDid: string | null;
    }) => {
      const lookups = [{ publicKey, registeredDid }];
      setSelectedKey((prev) =>
        prev ? mergeRegistration(prev, lookups) : prev,
      );
      setAllKeys((prevKeys) =>
        prevKeys.map((key) => mergeRegistration(key, lookups)),
      );
    },
    [],
  );

  const checkAllRegistrations = useCallback(
    async ({ polkadotApi }: { polkadotApi: ApiPromise }) => {
      if (!polkadotApi) return;

      try {
        // Get current keys to avoid dependency on keys state
        // Legacy keys can't be registered on DART v1: skip them.
        const currentKeys = keyStorage
          .listKeys()
          .filter((stored) => stored.version === 2)
          .map((stored) => ({
            alias: stored.name,
            publicKey: stored.public.account,
          }));

        // Check registration for all keys in parallel. A failed lookup is reported as failed,
        // not as "not registered".
        const lookups = await Promise.all(
          currentKeys.map(async (key): Promise<RegistrationLookup> => {
            try {
              const registeredDid = await checkAccountRegistration({
                accountPublicKey: key.publicKey,
                polkadotApi,
              });
              return { publicKey: key.publicKey, registeredDid };
            } catch (error) {
              console.error(
                `[Confidential Key Provider] Failed to check registration for ${key.alias}:`,
                error,
              );
              return { publicKey: key.publicKey, failed: true };
            }
          }),
        );

        setAllKeys((prevKeys) =>
          prevKeys.map((key) => mergeRegistration(key, lookups)),
        );
        setSelectedKey((prev) =>
          prev ? mergeRegistration(prev, lookups) : prev,
        );
      } catch (error) {
        console.error(
          '[Confidential Key Provider] Failed to check registrations:',
          error,
        );
      }
    },
    [],
  );

  // Auto-restore selected key on page load
  useEffect(() => {
    const restoreSelectedKey = () => {
      if (selectedKey) return; // Already selected

      // Never a legacy key; a saved key that no longer exists is forgotten.
      const { key, stale } = savedSelection(
        localStorage.getItem(SELECTED_KEY_STORAGE_KEY),
        keys,
      );
      if (stale) {
        localStorage.removeItem(SELECTED_KEY_STORAGE_KEY);
        return;
      }

      // A demo key is restored only where the demo's gate is open.
      if (key && isDemoKey(key.publicKey) && !demoKeysAllowed) return;

      // Restore selection (no unlock)
      if (key) setSelectedKey(key);
    };

    restoreSelectedKey();
  }, [selectedKey, keys, demoKeysAllowed]);

  // The gate closed (another network) with a demo key selected: deselect it, and lock.
  useEffect(() => {
    if (selectedKey && isKeyRefused(selectedKey.publicKey) && demoGate) {
      void dartWorker.lock();
      clearUnlockTimer();
      setSelectedKey(null);
    }
  }, [selectedKey, isKeyRefused, demoGate, clearUnlockTimer]);

  // End the worker (and the keys it holds) when the page goes away. Not on `beforeunload`:
  // a leave-page prompt can cancel that, and the page would stay with its worker gone.
  useEffect(() => {
    const endWorker = () => dartWorker.terminate();
    window.addEventListener('pagehide', endWorker);
    return () => {
      window.removeEventListener('pagehide', endWorker);
    };
  }, []);

  const exportKey = useCallback(
    ({ publicKey }: { publicKey: string }): string =>
      getUsableRecord(publicKey).keyFile,
    [],
  );

  const value = {
    keys,
    legacyKeys,
    isInitialized,
    isBusy,
    selectedKey,
    keepUnlocked,
    setKeepUnlocked,
    addKeyFromMnemonic,
    addKeyFromSecretKey,
    addKeyFile,
    selectKey,
    isKeyRefused,
    executeWithKey,
    executeWithStoredKey,
    selectAndUnlock,
    lockKey,
    deleteKey,
    renameKey,
    refreshKeys,
    updateRegistrationStatus,
    checkAllRegistrations,
    changeKeyPassword,
    verifyKeyPassword,
    exportKey,
  };

  return (
    <ConfidentialKeyContext.Provider value={value}>
      {children}
      <PasswordModal
        opened={passwordModalOpen}
        keyAlias={pendingKeyAlias}
        onSubmit={handlePasswordSubmit}
        onCancel={handlePasswordCancel}
        allowKeepUnlocked={promptAllowsKeep}
      />
      <ChangePasswordModal
        opened={changePasswordModalOpen}
        keyAlias={
          changePasswordKeyPublicKey
            ? keyStorage.getKey(changePasswordKeyPublicKey)?.name || null
            : null
        }
        onSubmit={handleChangePasswordSubmit}
        onCancel={handleChangePasswordCancel}
      />
    </ConfidentialKeyContext.Provider>
  );
}
