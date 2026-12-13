import { useAccountKeyValidation } from '@/hooks/useAccountKeyValidation';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import type { AccountKeyState } from '@/services/confidential/accountKeyCheck';
import { ActionIcon, Group, Loader, TextInput, Tooltip } from '@mantine/core';
import { IconCheck, IconUser, IconX } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';

interface AccountKeyFieldProps {
  label?: string;
  placeholder?: string;
  description?: string;
  value: string;
  onChange: (value: string) => void;
  /** The key check's state (`useAccountKeyValidation`). */
  validation: AccountKeyState;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  withMyKeyAction?: boolean;
}

/**
 * An account key input showing its check: a loader while looking it up, a check once its
 * encryption key is found, a cross and the line on an error. "Use my key" fills in the
 * selected key.
 */
export function AccountKeyField({
  label,
  placeholder = 'Account public key (0x...)',
  description,
  value,
  onChange,
  validation,
  error,
  required,
  disabled,
  withMyKeyAction = true,
}: AccountKeyFieldProps) {
  const { selectedKey } = useConfidentialKey();
  const { encryptionKey, isValidating, error: validationError } = validation;

  const handleUseMyKey = () => {
    if (!selectedKey) return;
    // The check runs for this key when the value updates
    onChange(selectedKey.publicKey);
  };

  const isMyKey = selectedKey && value === selectedKey.publicKey;

  return (
    <Group gap="xs" align="flex-start">
      <TextInput
        label={label}
        placeholder={placeholder}
        description={description}
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ flex: 1 }}
        error={error || validationError}
        rightSection={
          isValidating ? (
            <Loader size="xs" />
          ) : encryptionKey ? (
            <IconCheck size={16} color="green" />
          ) : error || validationError ? (
            <IconX size={16} color="red" />
          ) : null
        }
      />
      {withMyKeyAction && (
        <Tooltip label="Use my key">
          <ActionIcon
            variant={isMyKey ? 'filled' : 'light'}
            color={isMyKey ? 'blue' : 'gray'}
            size="lg"
            onClick={handleUseMyKey}
            disabled={disabled || !selectedKey}
            mt={label ? 25 : 0}
          >
            <IconUser size={18} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}

interface AccountKeyInputProps
  extends Omit<AccountKeyFieldProps, 'validation'> {
  onEncryptionKeyChange: (key: string | undefined) => void;
}

/** `AccountKeyField` with its own check, reporting the encryption key it finds. */
export function AccountKeyInput({
  value,
  onEncryptionKeyChange,
  ...field
}: AccountKeyInputProps) {
  const { polkadotApi } = usePolymesh();

  const validation = useAccountKeyValidation(polkadotApi);
  const { accountKey, setAccountKey, encryptionKey, error } = validation;

  // Sync internal state with external value
  useEffect(() => {
    if (value !== accountKey) {
      setAccountKey(value);
    }
  }, [value, accountKey, setAccountKey]);

  // Use a ref for the callback to avoid infinite loops when the callback identity changes
  const onEncryptionKeyChangeRef = useRef(onEncryptionKeyChange);

  useEffect(() => {
    onEncryptionKeyChangeRef.current = onEncryptionKeyChange;
  }, [onEncryptionKeyChange]);

  // Propagate encryption key changes
  useEffect(() => {
    if (onEncryptionKeyChangeRef.current) {
      if (encryptionKey) {
        onEncryptionKeyChangeRef.current(encryptionKey);
      } else if (error || !value) {
        onEncryptionKeyChangeRef.current(undefined);
      }
    }
  }, [encryptionKey, error, value]);

  return <AccountKeyField {...field} value={value} validation={validation} />;
}
