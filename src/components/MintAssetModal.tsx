/**
 * Mint Asset Modal
 *
 * Modal for minting tokens for a confidential asset
 */

import { TruncatedKey } from '@/components';
import { FrozenBadge } from '@/components/asset-admin/FrozenBadge';
import {
  MINT_FROZEN_TEXT,
  frozenPickReason,
} from '@/components/asset-admin/assetAdminView';
import { ChainRecordPanel } from '@/components/chain';
import { TxSummary } from '@/components/chain/TxSummary';
import { ProcessingBody } from '@/components/common/ProcessingBody';
import { SuccessBody } from '@/components/common/SuccessBody';
import { WizardStepper } from '@/components/common/WizardStepper';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { getErrorMessage } from '@/utils/error';
import { formatAmount, parseAmount } from '@/utils/tokenAmount';
import {
  Alert,
  Button,
  Code,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconInfoCircle,
} from '@tabler/icons-react';
import { useMemo, useState } from 'react';

/** Balances are u64 on chain. */
const MAX_U64 = 2n ** 64n - 1n;

interface MintAssetModalProps {
  opened: boolean;
  onClose: () => void;
  assetId: string;
  assetName?: string;
  decimals?: number;
}

export function MintAssetModal({
  opened,
  onClose,
  assetId,
  assetName,
  decimals = 6,
}: MintAssetModalProps) {
  const [active, setActive] = useState(0);
  const [isMinting, setIsMinting] = useState(false);
  const [mintingStep, setMintingStep] = useState<string>('');
  const [progressDetails, setProgressDetails] = useState<string>('');
  const [amount, setAmount] = useState('');
  const [txHash, setTxHash] = useState<string>('');
  const [blockNumber, setBlockNumber] = useState<number>(0);
  const [chainRecord, setChainRecord] = useState<ChainRecord | null>(null);
  const {
    mintAsset,
    refreshOwnedAssets,
    refreshRegisteredAssets,
    freezeStates,
  } = useAsset();
  const { selectedKey } = useConfidentialKey();

  // The amount in the smallest unit, exact (no floats), or the reason it can't be minted.
  const parsed = useMemo((): { value?: bigint; error?: string } => {
    if (amount.trim() === '') return {};
    try {
      const value = parseAmount(amount, decimals);
      if (value <= 0n) {
        return { error: 'The amount must be greater than zero' };
      }
      if (value > MAX_U64) {
        return { error: 'The amount is larger than the chain allows' };
      }
      return { value };
    } catch (err) {
      return { error: getErrorMessage(err) };
    }
  }, [amount, decimals]);

  const handleMint = async () => {
    const scaledAmount = parsed.value;
    if (scaledAmount === undefined) return;

    setIsMinting(true);
    setActive(1);
    setProgressDetails('');

    try {
      // e.g. 10.5 with decimals=2 is 1050n
      const result = await mintAsset({
        assetId,
        amount: scaledAmount,
        onProgress: (step) => {
          setMintingStep(step);

          // Provide more detailed user-friendly descriptions
          if (step.includes('Generating proof')) {
            setProgressDetails(
              'Generating zero-knowledge proof (includes fetching curve tree data from blockchain)... This is computationally intensive and may take some time.',
            );
          } else if (step.includes('Submitting transaction')) {
            setProgressDetails(
              'Broadcasting transaction to blockchain and waiting for confirmation...',
            );
          } else {
            setProgressDetails(step);
          }
        },
      });

      // Store transaction result
      setTxHash(result.txHash);
      setBlockNumber(result.blockNumber);
      setChainRecord(result.chainRecord ?? null);

      // Refresh assets to update total supply and balances
      await Promise.all([refreshOwnedAssets(), refreshRegisteredAssets()]);

      // Success - move to completion step
      setActive(2);
    } catch (error) {
      console.error('Minting failed:', error);
      // Close modal on error or cancellation
      setIsMinting(false);
      setActive(0);
      setAmount('');
      setMintingStep('');
      setProgressDetails('');
      setTxHash('');
      setBlockNumber(0);
      setChainRecord(null);
      onClose();
      return;
    } finally {
      setIsMinting(false);
    }
  };

  const handleClose = () => {
    if (!isMinting) {
      setActive(0);
      setAmount('');
      setMintingStep('');
      setProgressDetails('');
      setTxHash('');
      setBlockNumber(0);
      setChainRecord(null);
      onClose();
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title="Mint tokens"
      size="md"
      closeOnClickOutside={!isMinting}
      closeOnEscape={!isMinting}
    >
      <WizardStepper active={active} orientation="vertical">
        {/* Step 1: Enter Amount */}
        <WizardStepper.Step
          label="Enter amount"
          description="Specify how many tokens to mint"
        >
          <Stack gap="md" mt="md">
            <Alert icon={<IconInfoCircle size={16} />} color="blue">
              <Text size="sm">
                Minting creates new tokens and adds them to your confidential
                balance. This operation requires generating a zero-knowledge
                proof.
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
                  <FrozenBadge assetId={assetId} />
                </Group>
                {frozenPickReason(freezeStates.get(assetId)) && (
                  <Text size="xs" c="dimmed" data-testid="mint-frozen-note">
                    {MINT_FROZEN_TEXT}
                  </Text>
                )}
              </Stack>
            </Paper>

            {selectedKey ? (
              <Paper p="md" withBorder>
                <Stack gap="xs">
                  <Group justify="space-between">
                    <Text size="sm" fw={500}>
                      Minting to account
                    </Text>
                    <IconCheck size={16} color="green" />
                  </Group>
                  <Text size="sm" c="dimmed" mb={4}>
                    {selectedKey.alias}
                  </Text>
                  <TruncatedKey value={selectedKey.publicKey} />
                </Stack>
              </Paper>
            ) : (
              <Alert icon={<IconAlertCircle size={16} />} color="red">
                No confidential account selected. Please select an account
                first.
              </Alert>
            )}

            <TextInput
              label="Amount"
              placeholder="Enter amount to mint"
              description={`Number of tokens (up to ${decimals} decimal places)`}
              value={amount}
              onChange={(event) => setAmount(event.currentTarget.value)}
              error={parsed.error}
              inputMode="decimal"
              autoComplete="off"
              required
            />

            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={handleClose}>
                Cancel
              </Button>
              <Button
                onClick={handleMint}
                disabled={!selectedKey || parsed.value === undefined}
              >
                Mint tokens
              </Button>
            </Group>
          </Stack>
        </WizardStepper.Step>

        {/* Step 2: Minting */}
        <WizardStepper.Step
          label="Minting"
          description="Processing minting operation"
          loading={isMinting}
        >
          <ProcessingBody
            message={
              <div style={{ textAlign: 'center' }}>
                <Text size="sm" fw={500} mb="xs">
                  Minting{' '}
                  {parsed.value !== undefined
                    ? formatAmount(parsed.value, decimals)
                    : amount}{' '}
                  tokens...
                </Text>
                {mintingStep && (
                  <Text size="sm" c="blue" fw={500} mb="xs">
                    {mintingStep}
                  </Text>
                )}
                {progressDetails && (
                  <Text size="xs" c="dimmed">
                    {progressDetails}
                  </Text>
                )}
              </div>
            }
          >
            <Alert icon={<IconInfoCircle size={16} />} color="blue">
              <Text size="xs" fw={500} mb="xs">
                Minting process:
              </Text>
              <Stack gap={4}>
                <Text size="xs">
                  1. Generate zero-knowledge proof (fetches curve tree data and
                  computes proof)
                </Text>
                <Text size="xs">
                  2. Submit transaction and wait for blockchain confirmation
                </Text>
              </Stack>
              <Text size="xs" mt="xs" fs="italic">
                Proof generation is computationally intensive and may take
                several seconds. Please be patient.
              </Text>
            </Alert>
          </ProcessingBody>
        </WizardStepper.Step>

        {/* Step 3: Complete */}
        <WizardStepper.Step
          label="Complete"
          description="Tokens minted successfully"
        >
          <SuccessBody
            title="Minting successful!"
            subtitle={
              <>
                {parsed.value !== undefined
                  ? formatAmount(parsed.value, decimals)
                  : amount}{' '}
                tokens have been minted to your account.
              </>
            }
          >
            <Stack gap="md" w="100%">
              {selectedKey && (
                <Paper p="md" withBorder>
                  <Stack gap="xs">
                    <Text size="xs" c="dimmed" fw={500}>
                      Minted to account
                    </Text>
                    <Text size="sm" fw={500}>
                      {selectedKey.alias}
                    </Text>
                    <TruncatedKey value={selectedKey.publicKey} />
                  </Stack>
                </Paper>
              )}

              {txHash ? (
                <TxSummary
                  txHash={txHash}
                  blockNumber={blockNumber}
                  record={chainRecord}
                />
              ) : (
                chainRecord && <ChainRecordPanel record={chainRecord} />
              )}
            </Stack>

            <Group justify="center" mt="md">
              <Button onClick={handleClose}>Close</Button>
            </Group>
          </SuccessBody>
        </WizardStepper.Step>
      </WizardStepper>
    </Modal>
  );
}
