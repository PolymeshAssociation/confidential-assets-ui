import { AccountIndexInput } from '@/components/key/AccountIndexInput';
import { PasswordStrengthInput } from '@/components/PasswordStrengthInput';
import type { ConfidentialKey } from '@/context/confidential-key/types';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useNotification } from '@/hooks/useNotification';
import { usePasswordBreachCheck } from '@/hooks/usePasswordBreachCheck';
import type { KeyFileInfo } from '@/services/confidential/keyManager';
import {
  keyFileErrorMessage,
  readKeyFileInfo,
} from '@/services/confidential/keyManager';
import * as keyStorage from '@/services/storage/keyStorage';
import { isLegacyKeyRecord } from '@/services/storage/keyValidation';
import { isDartError } from '@/utils/error';
import { validatePasswordSync } from '@/utils/passwordValidation';
import { isValidAccountIndex } from '@/workers/dartProtocol';
import {
  Alert,
  Button,
  FileInput,
  Group,
  Modal,
  PasswordInput,
  Stack,
  Tabs,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconFileText,
  IconKey,
  IconListNumbers,
  IconUpload,
} from '@tabler/icons-react';
import { useState } from 'react';

interface ImportKeyModalProps {
  opened: boolean;
  onClose: () => void;
  /** Called with the imported key. */
  onKeyImported?: (key: ConfidentialKey) => void;
}

type ImportMethod = 'mnemonic' | 'file' | 'secret';

export function ImportKeyModal({
  opened,
  onClose,
  onKeyImported,
}: ImportKeyModalProps) {
  const { isBusy } = useConfidentialKey();
  const handleClose = () => {
    if (!isBusy) onClose();
  };

  // The modal unmounts its content when closed, which clears every field.
  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title="Import confidential key"
      size="lg"
      centered
      closeOnClickOutside={false}
      closeOnEscape={!isBusy}
      withCloseButton={!isBusy}
    >
      <ImportKeyForm
        onClose={handleClose}
        onImported={(key) => {
          onClose();
          onKeyImported?.(key);
        }}
      />
    </Modal>
  );
}

function nameError(alias: string, touched: boolean): string | null {
  const name = alias.trim();
  if (!name) return touched ? 'Account name is required' : null;
  if (keyStorage.keyExists(name)) return `A key named "${name}" already exists`;
  return null;
}

function ImportKeyForm({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (key: ConfidentialKey) => void;
}) {
  const { addKeyFromMnemonic, addKeyFromSecretKey, addKeyFile, isBusy } =
    useConfidentialKey();
  const { showSuccess } = useNotification();

  const [method, setMethod] = useState<ImportMethod>('mnemonic');
  const [error, setError] = useState<string | null>(null);

  // Name, shared by the three methods.
  const [alias, setAlias] = useState('');
  const [aliasTouched, setAliasTouched] = useState(false);

  // New password (mnemonic and secret key imports).
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Recovery phrase.
  const [mnemonic, setMnemonic] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [account, setAccount] = useState<number | string>(0);

  // Key file.
  const [file, setFile] = useState<File | null>(null);
  const [keyFileText, setKeyFileText] = useState('');
  const [keyFileInfo, setKeyFileInfo] = useState<KeyFileInfo | null>(null);
  const [keyFileError, setKeyFileError] = useState<string | null>(null);
  const [keyFilePassword, setKeyFilePassword] = useState('');
  const [keyFilePasswordError, setKeyFilePasswordError] = useState<
    string | null
  >(null);

  // Secret key.
  const [secretKeyHex, setSecretKeyHex] = useState('');

  const aliasError = nameError(alias, aliasTouched);
  const passwordError = newPassword ? validatePasswordSync(newPassword) : null;
  const breach = usePasswordBreachCheck(newPassword);
  const passwordsMatch = newPassword !== '' && newPassword === confirmPassword;
  const newPasswordValid = !passwordError && passwordsMatch;
  const nameValid = alias.trim() !== '' && !aliasError;

  const canImport =
    !isBusy &&
    nameValid &&
    (method === 'mnemonic'
      ? mnemonic.trim() !== '' &&
        isValidAccountIndex(account) &&
        newPasswordValid
      : method === 'secret'
        ? secretKeyHex.trim() !== '' && newPasswordValid
        : keyFileInfo !== null && !keyFileError && keyFilePassword !== '');

  const handleKeyFileText = (text: string) => {
    setKeyFileText(text);
    setKeyFileInfo(null);
    setKeyFileError(null);
    setKeyFilePasswordError(null);
    if (!text.trim()) return;
    try {
      const info = readKeyFileInfo(text);
      setKeyFileInfo(info);
      if (keyStorage.keyExistsByPublicKey(info.publicKeys.accountPublicKey)) {
        setKeyFileError('This key already exists in your key store');
      }
      // Offer to keep the file's name.
      if (!alias.trim() && info.name) {
        setAlias(info.name);
        setAliasTouched(true);
      }
    } catch (e) {
      let legacy = false;
      try {
        legacy = isLegacyKeyRecord(JSON.parse(text));
      } catch {
        // Not JSON: handled below.
      }
      setKeyFileError(
        legacy
          ? 'This backup is from an earlier version of this app. DART v1 cannot use keys from earlier versions: create or import a new key.'
          : e instanceof Error
            ? e.message
            : 'This is not a DART key file.',
      );
    }
  };

  const handleFileChange = async (payload: File | null) => {
    setFile(payload);
    if (!payload) {
      handleKeyFileText('');
      return;
    }
    try {
      handleKeyFileText(await payload.text());
    } catch {
      setKeyFileError('Could not read the file.');
    }
  };

  const handleImport = async () => {
    // A found password stops this submit once to show it; a check that could not run does not.
    if (method !== 'file' && !(await breach.confirm())) return;
    setError(null);
    setKeyFilePasswordError(null);
    const name = alias.trim();
    try {
      const key =
        method === 'mnemonic'
          ? await addKeyFromMnemonic({
              alias: name,
              mnemonic: mnemonic.trim(),
              passphrase: passphrase || undefined,
              account: account as number,
              password: newPassword,
            })
          : method === 'secret'
            ? await addKeyFromSecretKey({
                alias: name,
                secretKeyHex: secretKeyHex.trim(),
                password: newPassword,
              })
            : await addKeyFile({
                alias: name,
                keyFile: keyFileText,
                password: keyFilePassword,
              });
      showSuccess(`Key "${key.alias}" imported`);
      onImported(key);
    } catch (err) {
      if (
        method === 'file' &&
        isDartError(err) &&
        err.code === 'InvalidPassword'
      ) {
        setKeyFilePasswordError(keyFileErrorMessage(err));
      } else if (
        method === 'mnemonic' &&
        isDartError(err) &&
        err.code === 'InvalidInput'
      ) {
        setError(
          'This recovery phrase is not valid. Check that every word is spelled correctly and in order.',
        );
      } else if (
        method === 'secret' &&
        isDartError(err) &&
        (err.code === 'InvalidInput' ||
          err.code === 'DecodeFailed' ||
          err.code === 'TrailingBytes' ||
          err.code === 'KeyMismatch')
      ) {
        setError('This secret key is not valid.');
      } else {
        setError(keyFileErrorMessage(err));
      }
    }
  };

  const newPasswordFields = (
    <>
      <PasswordStrengthInput
        value={newPassword}
        onChange={setNewPassword}
        breachCheck={breach}
        label="New password"
        description="Encrypts the key in this browser"
        placeholder="Enter password"
        required
        error={passwordError || undefined}
      />
      <PasswordInput
        label="Confirm password"
        placeholder="Confirm password"
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.currentTarget.value)}
        error={
          confirmPassword && newPassword !== confirmPassword
            ? 'Passwords do not match'
            : null
        }
        required
        disabled={isBusy}
      />
    </>
  );

  const nameField = (
    <TextInput
      label="Confidential account name"
      placeholder="My key name"
      value={alias}
      onChange={(e) => setAlias(e.currentTarget.value)}
      onBlur={() => setAliasTouched(true)}
      maxLength={50}
      required
      error={aliasError}
      disabled={isBusy}
    />
  );

  return (
    <Stack>
      <Tabs
        value={method}
        onChange={(value) => {
          if (value && !isBusy) {
            setMethod(value as ImportMethod);
            setError(null);
          }
        }}
      >
        <Tabs.List grow>
          <Tabs.Tab
            value="mnemonic"
            leftSection={<IconListNumbers size={14} />}
          >
            Recovery phrase
          </Tabs.Tab>
          <Tabs.Tab value="file" leftSection={<IconFileText size={14} />}>
            Key file
          </Tabs.Tab>
          <Tabs.Tab value="secret" leftSection={<IconKey size={14} />}>
            Secret key (advanced)
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="mnemonic" pt="md">
          <Stack>
            <Textarea
              label="Recovery phrase"
              description="The 12 to 24 words, separated by spaces"
              value={mnemonic}
              onChange={(e) => setMnemonic(e.currentTarget.value)}
              autosize
              minRows={3}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              disabled={isBusy}
            />
            {nameField}
            {newPasswordFields}
            <AccountIndexInput
              value={account}
              onChange={setAccount}
              disabled={isBusy}
            >
              <PasswordInput
                label="BIP-39 passphrase (optional)"
                description="Only if the recovery phrase was created with one"
                value={passphrase}
                onChange={(e) => setPassphrase(e.currentTarget.value)}
                disabled={isBusy}
              />
            </AccountIndexInput>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="file" pt="md">
          <Stack>
            <FileInput
              label="Key file"
              description="A DART key file (.dart.json)"
              placeholder="Click to select file"
              accept=".json,application/json"
              leftSection={<IconUpload size={14} />}
              value={file}
              onChange={handleFileChange}
              clearable
              disabled={isBusy}
            />
            <Textarea
              label="Or paste the key file"
              value={keyFileText}
              onChange={(e) => {
                setFile(null);
                handleKeyFileText(e.currentTarget.value);
              }}
              autosize
              minRows={2}
              maxRows={6}
              spellCheck={false}
              styles={{ input: { fontFamily: 'monospace', fontSize: 12 } }}
              error={keyFileError}
              disabled={isBusy}
            />
            {keyFileInfo && (
              <>
                <TextInput
                  label="Account public key"
                  value={keyFileInfo.publicKeys.accountPublicKey}
                  readOnly
                  variant="filled"
                  styles={{
                    input: { fontFamily: 'monospace', fontSize: '12px' },
                  }}
                />
                {nameField}
                <PasswordInput
                  label="Key file password"
                  description="The password the key file was saved with"
                  value={keyFilePassword}
                  onChange={(e) => {
                    setKeyFilePassword(e.currentTarget.value);
                    setKeyFilePasswordError(null);
                  }}
                  error={keyFilePasswordError}
                  required
                  disabled={isBusy}
                />
              </>
            )}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="secret" pt="md">
          <Stack>
            <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
              A secret key controls the account, like a recovery phrase. Only
              paste one you exported yourself (AccountKeys.toSecretKeyHex).
            </Alert>
            <PasswordInput
              label="Secret key (hex)"
              value={secretKeyHex}
              onChange={(e) => setSecretKeyHex(e.currentTarget.value)}
              autoComplete="off"
              required
              disabled={isBusy}
            />
            {nameField}
            {newPasswordFields}
          </Stack>
        </Tabs.Panel>
      </Tabs>

      {error && (
        <Alert color="red" title="Error" icon={<IconAlertTriangle size={16} />}>
          {error}
        </Alert>
      )}

      {isBusy && (
        <Text size="sm" c="dimmed">
          {method === 'file'
            ? 'Checking the password. This takes a few seconds.'
            : 'Encrypting your key. This takes a few seconds.'}
        </Text>
      )}

      <Group justify="flex-end" mt="md">
        <Button variant="subtle" onClick={onClose} disabled={isBusy}>
          Cancel
        </Button>
        <Button
          onClick={handleImport}
          loading={isBusy || breach.checking}
          disabled={!canImport}
        >
          Import key
        </Button>
      </Group>
    </Stack>
  );
}
