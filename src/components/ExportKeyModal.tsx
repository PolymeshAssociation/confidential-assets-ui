import { downloadKeyFile } from '@/components/key/keyFileDownload';
import type { ConfidentialKey } from '@/context/confidential-key/types';
import { keyFileErrorMessage } from '@/services/confidential/keyManager';
import { Button, Group, PasswordInput, Stack, Text } from '@mantine/core';
import { useState } from 'react';

interface ExportKeyModalProps {
  keyToExport: ConfidentialKey;
  /** The stored DART key file JSON. */
  exportKey: (params: { publicKey: string }) => string;
  /** Throws unless the password opens the key file. */
  verifyKeyPassword: (params: {
    publicKey: string;
    password: string;
  }) => Promise<void>;
  onSuccess: () => void;
  onCancel: () => void;
}

/**
 * Downloads the stored DART key file. The file is encrypted with the key's
 * password; asking for it first makes sure the backup can be opened.
 */
export function ExportKeyModal({
  keyToExport,
  exportKey,
  verifyKeyPassword,
  onSuccess,
  onCancel,
}: ExportKeyModalProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    if (!password) {
      setError('Please enter your password');
      return;
    }

    setIsExporting(true);
    try {
      await verifyKeyPassword({ publicKey: keyToExport.publicKey, password });
      downloadKeyFile(
        exportKey({ publicKey: keyToExport.publicKey }),
        keyToExport.alias,
      );
      onSuccess();
    } catch (e) {
      setError(keyFileErrorMessage(e));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Stack gap="sm">
      <Text size="sm">
        Download "{keyToExport.alias}" as a DART key file. The file is encrypted
        with this key's password: you need the password to import it. Enter it
        to confirm.
      </Text>
      <PasswordInput
        label="Password"
        placeholder="Enter password"
        data-autofocus
        required
        value={password}
        error={error}
        disabled={isExporting}
        onChange={(e) => {
          setPassword(e.currentTarget.value);
          setError('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleExport();
        }}
      />
      {isExporting && (
        <Text size="xs" c="dimmed">
          Checking the password. This takes a few seconds.
        </Text>
      )}
      <Group justify="flex-end" gap="sm">
        <Button variant="subtle" onClick={onCancel} disabled={isExporting}>
          Cancel
        </Button>
        <Button color="polyPink" loading={isExporting} onClick={handleExport}>
          Export
        </Button>
      </Group>
    </Stack>
  );
}
