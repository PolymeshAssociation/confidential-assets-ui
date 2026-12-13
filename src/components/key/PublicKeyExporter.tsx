import { CopyIconButton } from '@/components/common/CopyIconButton';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { Accordion, Alert, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertCircle, IconKey } from '@tabler/icons-react';

export function PublicKeyExporter() {
  const { selectedKey } = useConfidentialKey();

  if (!selectedKey) {
    return (
      <Alert
        icon={<IconAlertCircle size={16} />}
        title="No confidential account selected"
        color="yellow"
      >
        Please select a confidential account to view the associated public keys.
      </Alert>
    );
  }

  const { publicKey, encryptionPublicKey } = selectedKey;

  return (
    <Accordion variant="separated" radius="md" defaultValue={null}>
      <Accordion.Item value="keys">
        <Accordion.Control icon={<IconKey size={20} />}>
          <Text fw={500}>Your public keys</Text>
          <Text size="xs" c="dimmed">
            Share these keys to receive assets
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <Stack gap="md">
            <Alert icon={<IconAlertCircle size={16} />} color="blue">
              Share these keys with others so they can send you assets. These
              are safe to share publicly.
            </Alert>

            <TextInput
              label="Account public key"
              value={publicKey}
              readOnly
              rightSection={<CopyIconButton value={publicKey} timeout={2000} />}
            />

            <TextInput
              label="Encryption public key"
              value={encryptionPublicKey}
              readOnly
              rightSection={
                <CopyIconButton value={encryptionPublicKey} timeout={2000} />
              }
            />
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
