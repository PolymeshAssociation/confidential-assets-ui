/**
 * Register Asset Modal
 *
 * Modal for registering an account with a confidential asset
 */

import { RecentChainRecordPanel } from '@/components/chain';
import { ProcessingBody } from '@/components/common/ProcessingBody';
import { SuccessBody } from '@/components/common/SuccessBody';
import { WizardStepper } from '@/components/common/WizardStepper';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { AlreadyRegisteredOnChainError } from '@/services/confidential/registerAsset';
import {
  Alert,
  Button,
  Code,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconInfoCircle,
} from '@tabler/icons-react';
import { useState } from 'react';

interface RegisterAssetModalProps {
  opened: boolean;
  onClose: () => void;
  assetId: string;
  assetName?: string;
}

export function RegisterAssetModal({
  opened,
  onClose,
  assetId,
  assetName,
}: RegisterAssetModalProps) {
  const [active, setActive] = useState(0);
  const [isRegistering, setIsRegistering] = useState(false);
  const [registrationStep, setRegistrationStep] = useState<string>('');
  // When the registration started: its public record is the first one after it.
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const { registerAsset } = useAsset();
  const { selectedKey, keys } = useConfidentialKey();
  const [selectedKeyAlias, setSelectedKeyAlias] = useState<string | null>(null);

  const handleRegister = async () => {
    // Require either unlocked key or selected key
    if (!selectedKey && !selectedKeyAlias) return;

    setIsRegistering(true);
    setActive(1);
    setStartedAt(Date.now());

    try {
      await registerAsset({
        assetId,
        onProgress: (step) => {
          setRegistrationStep(step);
        },
      });

      // Success - move to completion step
      setActive(2);
    } catch (error) {
      if (error instanceof AlreadyRegisteredOnChainError) {
        // An interrupted registration that had landed after all: the state was rebuilt and
        // saved, and the chain check finds its leaf (its notification follows). Nothing was
        // sent.
        setIsRegistering(false);
        setActive(0);
        setRegistrationStep('');
        onClose();
        return;
      }
      console.error('Registration failed:', error);
      setActive(0);
      // Stay on registration step to show error
    } finally {
      setIsRegistering(false);
    }
  };

  const handleClose = () => {
    if (!isRegistering) {
      setActive(0);
      setSelectedKeyAlias(null);
      setRegistrationStep('');
      onClose();
    }
  };

  // Get currently unlocked key or find selected key
  const activeKey =
    selectedKey || keys.find((k) => k.alias === selectedKeyAlias);

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title="Register with asset"
      size="md"
      closeOnClickOutside={!isRegistering}
      closeOnEscape={!isRegistering}
    >
      <WizardStepper active={active} orientation="vertical">
        {/* Step 1: Select Key */}
        <WizardStepper.Step
          label="Select account"
          description="Choose which confidential account to register"
        >
          <Stack gap="md" mt="md">
            <Alert icon={<IconInfoCircle size={16} />} color="blue">
              <Text size="sm">
                Registration links your confidential account with this asset,
                allowing you to receive and hold tokens.
              </Text>
            </Alert>

            <Paper p="md" withBorder>
              <Stack gap="xs">
                <Text size="sm" fw={500}>
                  Asset
                </Text>
                <Group gap="xs">
                  <Text size="sm" c="dimmed">
                    {assetName || 'Unknown asset'}
                  </Text>
                  <Code style={{ fontSize: '11px' }}>ID: {assetId}</Code>
                </Group>
              </Stack>
            </Paper>

            {selectedKey ? (
              <Paper p="md" withBorder>
                <Stack gap="xs">
                  <Group justify="space-between">
                    <Text size="sm" fw={500}>
                      Using selected key
                    </Text>
                    <IconCheck size={16} color="green" />
                  </Group>
                  <Text size="sm" c="dimmed">
                    {selectedKey.alias}
                  </Text>
                  <Code block style={{ fontSize: '10px' }}>
                    {selectedKey.publicKey}
                  </Code>
                </Stack>
              </Paper>
            ) : (
              <Alert icon={<IconAlertCircle size={16} />} color="blue">
                <Text size="sm">
                  No confidential account selected. Please go to the{' '}
                  <Text span fw={600}>
                    Keys page
                  </Text>{' '}
                  to select a confidential account first.
                </Text>
              </Alert>
            )}

            {!selectedKey && keys.length === 0 && (
              <Alert icon={<IconAlertCircle size={16} />} color="red">
                No confidential accounts found. Please create one in the
                Confidential AAccounts page first.
              </Alert>
            )}

            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={handleClose}>
                Cancel
              </Button>
              <Button
                onClick={handleRegister}
                disabled={!selectedKey && !selectedKeyAlias}
              >
                Register
              </Button>
            </Group>
          </Stack>
        </WizardStepper.Step>

        {/* Step 2: Registering */}
        <WizardStepper.Step
          label="Registering"
          description="Generating proof and submitting transaction"
          loading={isRegistering}
        >
          <ProcessingBody
            message={
              <>
                <Text size="sm" fw={500}>
                  Registering with asset...
                </Text>
                {registrationStep && (
                  <Text size="xs" c="dimmed">
                    {registrationStep}
                  </Text>
                )}
              </>
            }
          >
            <Alert icon={<IconInfoCircle size={16} />} color="blue">
              <Text size="xs">
                This may take a moment while we generate the zero-knowledge
                proof and submit the transaction to the blockchain.
              </Text>
            </Alert>
          </ProcessingBody>
        </WizardStepper.Step>

        {/* Step 3: Complete */}
        <WizardStepper.Step
          label="Complete"
          description="Successfully registered"
        >
          <SuccessBody
            title="Registration successful!"
            subtitle="Your account is now registered with this asset."
          >
            {activeKey && (
              <Paper p="md" withBorder w="100%">
                <Stack gap="xs">
                  <Text size="xs" c="dimmed">
                    Registered account
                  </Text>
                  <Text size="sm" fw={500}>
                    {activeKey.alias}
                  </Text>
                  <Code block style={{ fontSize: '10px' }}>
                    {activeKey.publicKey}
                  </Code>
                </Stack>
              </Paper>
            )}

            <RecentChainRecordPanel
              scope={
                activeKey
                  ? { accountPublicKey: activeKey.publicKey, assetId }
                  : null
              }
              call="registerAccountAssets"
              since={startedAt}
            />

            <Group justify="center" mt="md">
              <Button onClick={handleClose}>Close</Button>
            </Group>
          </SuccessBody>
        </WizardStepper.Step>
      </WizardStepper>
    </Modal>
  );
}
