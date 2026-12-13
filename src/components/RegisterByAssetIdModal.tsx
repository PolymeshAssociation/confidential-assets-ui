/**
 * Register by Asset ID Modal
 *
 * Modal for registering an account with a confidential asset by entering the asset ID
 */

import { RecentChainRecordPanel } from '@/components/chain';
import { ProcessingBody } from '@/components/common/ProcessingBody';
import { SectionLabel } from '@/components/common/SectionLabel';
import { SuccessBody } from '@/components/common/SuccessBody';
import { WizardStepper } from '@/components/common/WizardStepper';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import type { AssetDetails } from '@/types/asset';
import {
  Alert,
  Badge,
  Button,
  Code,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconEye,
  IconInfoCircle,
} from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { AssetDetailsDrawer } from './AssetDetailsDrawer';
import { TruncatedKey } from './TruncatedKey';

interface RegisterByAssetIdModalProps {
  opened: boolean;
  onClose: () => void;
}

export function RegisterByAssetIdModal({
  opened,
  onClose,
}: RegisterByAssetIdModalProps) {
  const [active, setActive] = useState(0);
  const [isRegistering, setIsRegistering] = useState(false);
  const [registrationStep, setRegistrationStep] = useState<string>('');
  // When the registration started: its public record is the first one after it.
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [assetId, setAssetId] = useState<string>('');
  const [isFetchingAsset, setIsFetchingAsset] = useState(false);
  const [assetDetails, setAssetDetails] = useState<AssetDetails | null>(null);
  const [assetNotFound, setAssetNotFound] = useState(false);
  const [detailsDrawerOpened, setDetailsDrawerOpened] = useState(false);
  const { registerAsset, getAssetDetails, registeredAssets } = useAsset();
  const { selectedKey } = useConfidentialKey();

  // Normalize asset ID by removing leading zeros
  // Asset ID 0 is valid, so we handle it explicitly
  const normalizedAssetId = assetId.trim()
    ? String(parseInt(assetId, 10) || (assetId.trim() === '0' ? 0 : ''))
    : '';

  // Reset form when modal closes
  useEffect(() => {
    if (!opened) {
      setTimeout(() => {
        setActive(0);
        setAssetId('');
        setRegistrationStep('');
        setAssetDetails(null);
        setAssetNotFound(false);
      }, 200);
    }
  }, [opened]);

  // Fetch asset details when normalized asset ID changes
  useEffect(() => {
    const fetchDetails = async () => {
      if (!normalizedAssetId && normalizedAssetId !== '0') {
        setAssetDetails(null);
        setAssetNotFound(false);
        return;
      }

      setIsFetchingAsset(true);
      setAssetNotFound(false);

      try {
        const details = await getAssetDetails(normalizedAssetId);
        if (details) {
          setAssetDetails(details);
          setAssetNotFound(false);
        } else {
          setAssetDetails(null);
          setAssetNotFound(true);
        }
      } catch (error) {
        console.error('Failed to fetch asset details:', error);
        setAssetDetails(null);
        setAssetNotFound(true);
      } finally {
        setIsFetchingAsset(false);
      }
    };

    // Debounce the fetch
    const timeoutId = setTimeout(fetchDetails, 300);
    return () => clearTimeout(timeoutId);
  }, [normalizedAssetId, getAssetDetails]);

  // Already registered with a usable state on this device. A row without one (an interrupted
  // registration) may register again.
  const existingRow = registeredAssets.find(
    (a) => a.assetId === normalizedAssetId,
  );
  const canRetry = !!existingRow?.canRegisterAgain;
  const isAlreadyRegistered = !!existingRow && !canRetry;

  const canProceed =
    (normalizedAssetId || normalizedAssetId === '0') &&
    !isAlreadyRegistered &&
    !assetNotFound &&
    !isFetchingAsset;

  const handleRegister = async () => {
    if (!canProceed || !selectedKey) return;

    setIsRegistering(true);
    setActive(1);
    setStartedAt(Date.now());

    try {
      await registerAsset({
        assetId: normalizedAssetId,
        onProgress: (step) => {
          setRegistrationStep(step);
        },
      });

      // Success - move to completion step
      setActive(2);
    } catch (error) {
      console.error('Registration failed:', error);
      // Error shown in notification
      // Reset to step 0
      setActive(0);
    } finally {
      setIsRegistering(false);
    }
  };

  const handleClose = () => {
    if (!isRegistering) {
      onClose();
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title="Register for asset"
      size="md"
      closeOnClickOutside={!isRegistering}
      closeOnEscape={!isRegistering}
    >
      <WizardStepper active={active} orientation="vertical">
        {/* Step 1: Enter Asset ID */}
        <WizardStepper.Step
          label="Enter asset ID"
          description="Specify which asset to register for"
        >
          <Stack gap="md" mt="md">
            <Alert icon={<IconInfoCircle size={16} />} color="blue">
              <Text size="sm">
                Registration links your confidential account with an asset,
                allowing you to receive and hold tokens. You need the asset ID
                from the sender.
              </Text>
            </Alert>

            {!selectedKey ? (
              <Alert icon={<IconAlertCircle size={16} />} color="red">
                No confidential account selected. Please select an account in
                the Confidential accounts page first.
              </Alert>
            ) : (
              <Paper p="md" withBorder>
                <Stack gap="xs">
                  <SectionLabel>Registering account</SectionLabel>
                  <Text size="sm" fw={500}>
                    {selectedKey.alias}
                  </Text>
                  <TruncatedKey value={selectedKey.publicKey} />
                </Stack>
              </Paper>
            )}

            <TextInput
              label="Asset ID"
              placeholder="Enter asset ID (e.g., 123)"
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
              required
              disabled={!selectedKey}
              description={
                assetId && normalizedAssetId !== assetId
                  ? `Normalized to: ${normalizedAssetId}`
                  : 'The numeric ID of the asset you want to register for'
              }
            />

            {assetDetails && (
              <Paper p="md" withBorder>
                <Stack gap="xs">
                  <Group justify="space-between" align="start">
                    <div>
                      <Text size="sm" fw={500}>
                        {assetDetails.name || 'Unknown asset'}
                      </Text>
                      {assetDetails.symbol && (
                        <Text size="xs" c="dimmed">
                          {assetDetails.symbol}
                        </Text>
                      )}
                    </div>
                    {isAlreadyRegistered && (
                      <Badge color="green">Already registered</Badge>
                    )}
                  </Group>
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconEye size={14} />}
                    onClick={() => setDetailsDrawerOpened(true)}
                  >
                    View details
                  </Button>
                </Stack>
              </Paper>
            )}

            {isFetchingAsset && assetId && (
              <Alert icon={<Loader size={16} />} color="blue">
                <Text size="sm">Loading asset details...</Text>
              </Alert>
            )}

            {assetNotFound && assetId && !isFetchingAsset && (
              <Alert icon={<IconAlertCircle size={16} />} color="red">
                <Text size="sm">
                  Asset ID {assetId} not found on chain. Please verify the asset
                  ID is correct.
                </Text>
              </Alert>
            )}

            {canRetry && (
              <Alert icon={<IconAlertCircle size={16} />} color="yellow">
                <Text size="sm">
                  This device has no usable saved state for this asset, for
                  example after an interrupted registration. You can register
                  again. If the chain already registered this account, nothing
                  is sent: use Recover on the asset's row to rebuild its state
                  from your key and the chain.
                </Text>
              </Alert>
            )}

            {isAlreadyRegistered && (
              <Alert icon={<IconCheck size={16} />} color="green">
                <Text size="sm">
                  You are already registered for this asset. You can receive and
                  send this asset.
                </Text>
              </Alert>
            )}

            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={handleClose}>
                Cancel
              </Button>
              <Button onClick={handleRegister} disabled={!canProceed}>
                Register for asset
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
                  Registering for asset {normalizedAssetId}...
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
            subtitle="You can now receive and send this asset."
          >
            {assetDetails && (
              <Paper p="md" withBorder w="100%">
                <Stack gap="xs">
                  <SectionLabel>Registered asset</SectionLabel>
                  <Text size="sm" fw={500}>
                    {assetDetails.name || `Asset ${normalizedAssetId}`}
                  </Text>
                  {assetDetails.symbol && (
                    <Text size="sm" c="dimmed">
                      {assetDetails.symbol}
                    </Text>
                  )}
                  <Code style={{ fontSize: '11px' }}>
                    ID: {normalizedAssetId}
                  </Code>
                </Stack>
              </Paper>
            )}

            {selectedKey && (
              <Paper p="md" withBorder w="100%">
                <Stack gap="xs">
                  <SectionLabel>Registered account</SectionLabel>
                  <Text size="sm" fw={500}>
                    {selectedKey.alias}
                  </Text>
                  <TruncatedKey value={selectedKey.publicKey} />
                </Stack>
              </Paper>
            )}

            <RecentChainRecordPanel
              scope={
                selectedKey
                  ? {
                      accountPublicKey: selectedKey.publicKey,
                      assetId: normalizedAssetId,
                    }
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

      <AssetDetailsDrawer
        opened={detailsDrawerOpened}
        onClose={() => setDetailsDrawerOpened(false)}
        assetId={normalizedAssetId}
      />
    </Modal>
  );
}
