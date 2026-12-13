import { useAssetRegistrationCheck } from '@/hooks/useAssetRegistrationCheck';
import { usePolymesh } from '@/hooks/usePolymesh';
import { Alert, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { AccountKeyInput } from './AccountKeyInput';

/**
 * A leg's sender or receiver key in the multi-leg form, with the warning when that account,
 * once found, is not registered for the leg's asset.
 */
export function LegPartyKeyInput({
  label,
  placeholder,
  value,
  onChange,
  onEncryptionKeyChange,
  encryptionKey,
  assetId,
  notRegisteredText,
  error,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onEncryptionKeyChange: (key: string | undefined) => void;
  /** The encryption key the form holds for this party (set once the account is found). */
  encryptionKey: string | undefined;
  /** The leg's asset, '' while it is not known to exist. */
  assetId: string;
  notRegisteredText: string;
  error?: string;
}) {
  const { polkadotApi } = usePolymesh();
  const registration = useAssetRegistrationCheck(
    polkadotApi,
    encryptionKey ? value : '',
    assetId,
  );
  return (
    <>
      <AccountKeyInput
        label={label}
        placeholder={placeholder}
        onChange={onChange}
        value={value}
        onEncryptionKeyChange={onEncryptionKeyChange}
        error={error}
      />
      {registration.status === 'not-registered' && (
        <Alert icon={<IconAlertCircle size={16} />} color="yellow" py="xs">
          <Text size="sm">{notRegisteredText}</Text>
        </Alert>
      )}
    </>
  );
}
