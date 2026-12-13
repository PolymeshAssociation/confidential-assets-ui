import type { ConfidentialKey } from '@/context/confidential-key/types';
import { keyFileErrorMessage } from '@/services/confidential/keyManager';
import { getErrorMessage } from '@/utils/error';
import {
  Alert,
  Anchor,
  Button,
  Group,
  PasswordInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconAlertTriangle, IconDownload } from '@tabler/icons-react';
import { useState } from 'react';

interface DeleteKeyModalProps {
  keyToDelete: ConfidentialKey;
  /** Throws unless the password opens the key file. */
  verifyKeyPassword: (params: {
    publicKey: string;
    password: string;
  }) => Promise<void>;
  onDelete: () => Promise<void>;
  onCancel: () => void;
}

/**
 * Confirms deleting a key. By default the key's password confirms it, so a passer-by can't
 * delete a key. A forgotten password, or a key file that can't be opened, must not trap the
 * entry in this browser: the user can instead type the key's name, after a stronger warning.
 */
export function DeleteKeyModal({
  keyToDelete,
  verifyKeyPassword,
  onDelete,
  onCancel,
}: DeleteKeyModalProps) {
  const [withoutPassword, setWithoutPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [typedName, setTypedName] = useState('');
  const [error, setError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const nameConfirmed = typedName === keyToDelete.alias;

  const runDelete = async () => {
    try {
      await onDelete();
    } catch (e) {
      setError(getErrorMessage(e, 'Failed to delete key'));
      setIsDeleting(false);
    }
  };

  const handleDelete = async () => {
    if (withoutPassword) {
      if (!nameConfirmed) {
        setError('Type the key name exactly as shown');
        return;
      }
      setIsDeleting(true);
      await runDelete();
      return;
    }

    if (!password) {
      setError('Please enter your password');
      return;
    }

    setIsDeleting(true);
    try {
      await verifyKeyPassword({ publicKey: keyToDelete.publicKey, password });
    } catch (e) {
      setError(keyFileErrorMessage(e));
      setIsDeleting(false);
      return;
    }
    // The password has done its job: don't keep it in memory while deleting.
    setPassword('');
    await runDelete();
  };

  const switchMode = (next: boolean) => {
    setWithoutPassword(next);
    setPassword('');
    setTypedName('');
    setError('');
  };

  return (
    <Stack gap="sm">
      <Text size="sm">
        Are you sure you want to delete the key "{keyToDelete.alias}"? This
        action cannot be undone.
      </Text>
      <Text size="sm">
        This also deletes the account's saved states in this browser, on every
        network. Recovery can rebuild them from chain history.
      </Text>
      <Alert color="yellow" icon={<IconDownload size={16} />}>
        Make sure you have the recovery phrase, or download a key file backup,
        before deleting.
      </Alert>

      {withoutPassword ? (
        <>
          <Alert color="red" icon={<IconAlertTriangle size={16} />}>
            Without the password, nothing checks that you can restore this key.
            If you have neither its recovery phrase nor a key file backup you
            can open, the key, and any balance it holds, is lost for good.
          </Alert>
          <TextInput
            label="Type the key name to confirm"
            description={`Key name: ${keyToDelete.alias}`}
            data-autofocus
            required
            value={typedName}
            error={error}
            disabled={isDeleting}
            autoComplete="off"
            onChange={(e) => {
              setTypedName(e.currentTarget.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleDelete();
            }}
          />
          <Anchor
            component="button"
            type="button"
            size="xs"
            onClick={() => switchMode(false)}
            disabled={isDeleting}
          >
            Confirm with the password instead
          </Anchor>
        </>
      ) : (
        <>
          <PasswordInput
            label="Enter password to confirm deletion"
            placeholder="Password"
            data-autofocus
            required
            value={password}
            error={error}
            disabled={isDeleting}
            onChange={(e) => {
              setPassword(e.currentTarget.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleDelete();
            }}
          />
          <Anchor
            component="button"
            type="button"
            size="xs"
            onClick={() => switchMode(true)}
            disabled={isDeleting}
          >
            Forgot the password, or the key file can't be opened?
          </Anchor>
        </>
      )}

      <Group justify="flex-end" gap="sm">
        <Button variant="subtle" onClick={onCancel} disabled={isDeleting}>
          Cancel
        </Button>
        <Button
          color="red"
          loading={isDeleting}
          disabled={withoutPassword && !nameConfirmed}
          onClick={handleDelete}
        >
          Delete
        </Button>
      </Group>
    </Stack>
  );
}
