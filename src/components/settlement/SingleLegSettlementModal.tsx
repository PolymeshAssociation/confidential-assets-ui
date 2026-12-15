/**
 * The one-leg transfer dialog, as the sender ("Send") or the receiver ("Receive"): the selected
 * key is one party, the other party's key is typed. What differs per side is in
 * `singleLegConfig.ts`.
 */

import { TruncatedKey } from '@/components';
import { frozenPickReason } from '@/components/asset-admin/assetAdminView';
import { ProcessingBody } from '@/components/common/ProcessingBody';
import { WizardStepper } from '@/components/common/WizardStepper';
import { useAccountKeyValidation } from '@/hooks/useAccountKeyValidation';
import { useAsset } from '@/hooks/useAsset';
import { useAssetRegistrationCheck } from '@/hooks/useAssetRegistrationCheck';
import { useCompactStepper } from '@/hooks/useCompactStepper';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { SettlementOutcomeUnknownError } from '@/services/confidential/settlement';
import {
  SELF_TRANSFER_REFUSED,
  isSelfLeg,
} from '@/services/confidential/settlement/legInputs';
import { getAccountAssetState } from '@/services/storage/assetStorage';
import { with0x } from '@/utils/hex';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Modal,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconAlertCircle, IconArrowsExchange } from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import { AccountKeyField } from './AccountKeyInput';
import { InstantSettleOffer } from './InstantSettleOffer';
import {
  assetPickOption,
  checkLegAmount,
  sanitizeAmountInput,
  spendableAssets,
} from './settlementForm';
import { PROCESSING_HINT, stepLabel } from './settlementStatusText';
import type { SingleLegSide } from './singleLegConfig';
import { SINGLE_LEG, legParties, registrationNotice } from './singleLegConfig';
import { CreatedStep } from './steps/CreatedStep';
import { useInstantSettleAction } from './useInstantSettleAction';
import type { OfferLeg } from './useInstantSettleOffer';
import { useInstantSettleOffer } from './useInstantSettleOffer';

interface SingleLegSettlementModalProps {
  side: SingleLegSide;
  opened: boolean;
  onClose: () => void;
}

export function SingleLegSettlementModal({
  side,
  opened,
  onClose,
}: SingleLegSettlementModalProps) {
  const config = SINGLE_LEG[side];
  const { registeredAssets, freezeStates } = useAsset();
  // Sending spends the account's state, and the receiver affirms and claims with it: only
  // assets whose state can be spent are offered.
  const usableAssets = spendableAssets(registeredAssets);
  const hiddenAssetCount = registeredAssets.length - usableAssets.length;
  const { createSettlement } = useSettlement();
  const { selectedKey } = useConfidentialKey();
  const { polkadotApi } = usePolymesh();

  // Form state
  const [activeStep, setActiveStep] = useState(0);
  const { narrow } = useCompactStepper();
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressMessage, setProgressMessage] = useState('');

  // Step 1: Transfer details
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [memo, setMemo] = useState('');
  // The other party's key, checked on chain (a late answer for an earlier key is dropped).
  const counterparty = useAccountKeyValidation(polkadotApi, config.keyMessages);
  const {
    accountKey: counterpartyAccountKey,
    setAccountKey: setCounterpartyAccountKey,
    encryptionKey: counterpartyEncryptionKey,
    error: counterpartyError,
    isValidating: isValidatingCounterparty,
  } = counterparty;

  // Result data
  const [settlementId, setSettlementId] = useState<string>('');
  // Set when the create transaction's outcome is unknown.
  const [unknownRef, setUnknownRef] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string>('');
  const [blockNumber, setBlockNumber] = useState<number>(0);
  const [chainRecord, setChainRecord] = useState<ChainRecord | null>(null);
  // "Settle instantly": its last attempt and result.
  const instant = useInstantSettleAction();
  const resetInstant = instant.reset;
  const [unknownInstant, setUnknownInstant] = useState(false);

  // Get selected asset details
  const selectedAsset = usableAssets.find((a) => a.assetId === selectedAssetId);

  // Reset form when modal closes
  useEffect(() => {
    if (!opened) {
      setTimeout(() => {
        setActiveStep(0);
        setIsProcessing(false);
        setProgressMessage('');
        setSelectedAssetId('');
        setAmount('');
        setCounterpartyAccountKey('');
        setMemo('');
        setSettlementId('');
        setUnknownRef(null);
        setTxHash('');
        setBlockNumber(0);
        setChainRecord(null);
        setUnknownInstant(false);
        resetInstant();
      }, 200);
    }
  }, [opened, resetInstant, setCounterpartyAccountKey]);

  // Whether the other party is registered for the asset, once its key is found
  const counterpartyRegistration = useAssetRegistrationCheck(
    polkadotApi,
    counterpartyEncryptionKey ? counterpartyAccountKey : '',
    selectedAssetId,
  );
  const registrationShown = registrationNotice(
    config,
    counterpartyRegistration.status,
  );

  // Get asset decimals for display
  const decimals = selectedAsset?.decimals || 0;

  // The amount in the smallest unit (exact; 0 is allowed). Sending checks it against the
  // balance; the sender's balance is private to a receiver.
  const amountCheck = selectedAsset
    ? config.checkBalance
      ? checkLegAmount(amount, decimals, selectedAsset.balance ?? '0')
      : checkLegAmount(amount, decimals)
    : {};

  // The selected key as the other party too: a transfer to yourself, which the chain refuses.
  const selfError =
    selectedKey && isSelfLeg(selectedKey.publicKey, counterpartyAccountKey)
      ? SELF_TRANSFER_REFUSED
      : undefined;

  // Validate step 1
  const canProceed =
    selectedAssetId &&
    amountCheck.value !== undefined &&
    counterpartyAccountKey.trim() !== '' &&
    counterpartyEncryptionKey.trim() !== '' &&
    !counterpartyError &&
    !selfError &&
    !isValidatingCounterparty;

  const counterpartyKeyHex = with0x(counterpartyAccountKey.trim());

  // "Settle instantly" when the other party's key (and, for a sender, its saved state) and the
  // asset's mediators are in this browser: then this device can build every proof.
  const offerLegs = useMemo<OfferLeg[]>(
    () =>
      selectedKey &&
      selectedAssetId &&
      counterpartyEncryptionKey &&
      !counterpartyError &&
      !selfError
        ? [
            {
              assetId: selectedAssetId,
              amount: amountCheck.value,
              ...(config.selectedParty === 'sender'
                ? {
                    senderAccountKey: selectedKey.publicKey,
                    receiverAccountKey: counterpartyKeyHex,
                  }
                : {
                    senderAccountKey: counterpartyKeyHex,
                    receiverAccountKey: selectedKey.publicKey,
                  }),
            },
          ]
        : [],
    [
      config.selectedParty,
      selectedKey,
      selectedAssetId,
      counterpartyEncryptionKey,
      counterpartyError,
      selfError,
      amountCheck.value,
      counterpartyKeyHex,
    ],
  );
  const offer = useInstantSettleOffer(offerLegs);

  const handleSettleInstantly = async () => {
    if (!canProceed || !selectedKey || amountCheck.value === undefined) return;
    if (offer.status !== 'eligible') return;
    await instant.start(
      {
        legs: [
          {
            assetId: selectedAssetId,
            amount: amountCheck.value,
            ...legParties(
              config,
              {
                accountPublicKey: selectedKey.publicKey,
                encryptionPublicKey: selectedKey.encryptionPublicKey,
              },
              {
                accountPublicKey: counterpartyKeyHex,
                encryptionPublicKey: counterpartyEncryptionKey,
              },
            ),
          },
        ],
        memo: memo || undefined,
      },
      { nameOf: offer.nameOf, signer: offer.signer },
      {
        onStart: () => {
          setIsProcessing(true);
          setProgressMessage('');
          setActiveStep(1);
        },
        onProgress: setProgressMessage,
        onSettled: () => {
          setIsProcessing(false);
          setActiveStep(2);
        },
        onUnknown: (ref) => {
          setIsProcessing(false);
          setUnknownInstant(true);
          setUnknownRef(ref);
          setActiveStep(2);
        },
        onFailed: () => {
          setIsProcessing(false);
          setActiveStep(0);
        },
      },
    );
  };

  const handleSubmit = async () => {
    if (!canProceed) return;
    if (!selectedKey) {
      throw new Error(config.noKeyError);
    }

    setIsProcessing(true);
    setActiveStep(1);

    try {
      // Get stored account asset state to verify registration
      setProgressMessage('Verifying asset registration...');
      const storedState = getAccountAssetState(
        selectedKey.publicKey,
        selectedAssetId,
      );

      if (!storedState) {
        throw new Error(
          'Account not registered with this asset. Please register first.',
        );
      }

      // Get asset details from selected asset (already includes mediators and auditors)
      if (!selectedAsset) {
        throw new Error('Selected asset not found.');
      }

      const amountInSmallestUnit = amountCheck.value;
      if (amountInSmallestUnit === undefined) {
        throw new Error('Invalid amount.');
      }
      const trimmedCounterpartyKey = counterpartyAccountKey.trim();

      // Create settlement
      setProgressMessage('Creating transfer instruction...');

      const result = await createSettlement({
        legs: [
          {
            assetId: selectedAssetId,
            amount: amountInSmallestUnit,
            ...legParties(
              config,
              {
                accountPublicKey: selectedKey.publicKey,
                encryptionPublicKey: selectedKey.encryptionPublicKey,
              },
              {
                accountPublicKey: with0x(trimmedCounterpartyKey),
                encryptionPublicKey: counterpartyEncryptionKey,
              },
            ),
          },
        ],
        memo: memo || undefined,
        onProgress: (step) => {
          setProgressMessage(step);
        },
      });

      setSettlementId(result.settlementId);
      setTxHash(result.txHash);
      setBlockNumber(result.blockNumber);
      setChainRecord(result.chainRecord ?? null);
      setActiveStep(2);
    } catch (error) {
      if (error instanceof SettlementOutcomeUnknownError) {
        // The settlement may exist: end here, with no way to submit it again.
        setUnknownRef(error.settlementRef);
        setActiveStep(2);
      } else {
        // The provider already showed the error; back to step 1 to allow a retry.
        setActiveStep(0);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleClose = () => {
    if (!isProcessing) {
      onClose();
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={config.title}
      size="lg"
      closeOnClickOutside={!isProcessing}
      closeOnEscape={!isProcessing}
    >
      {/* Horizontal and small, so the form and its submit button fit without scrolling */}
      <WizardStepper active={activeStep}>
        {/* Step 1: Configure Transfer */}
        <WizardStepper.Step
          label={narrow ? 'Set up' : config.setupLabel}
          description={narrow ? undefined : config.setupDescription}
        >
          <Stack gap="md" mt="md">
            {usableAssets.length === 0 ? (
              <Alert
                icon={<IconAlertCircle size={16} />}
                title="No assets available"
                color="yellow"
              >
                {hiddenAssetCount > 0
                  ? config.noUsableAssets
                  : 'You need to register for at least one asset before creating a transfer. Visit the Asset Management page to register for assets.'}
              </Alert>
            ) : (
              <>
                {/* Asset Selection */}
                <Select
                  label={config.assetLabel}
                  placeholder={config.assetPlaceholder}
                  description={config.assetDescription(hiddenAssetCount)}
                  data={usableAssets.map((asset) =>
                    assetPickOption(asset, freezeStates.get(asset.assetId)),
                  )}
                  value={selectedAssetId}
                  onChange={(value) => setSelectedAssetId(value || '')}
                  required
                  searchable
                />
                {selectedAssetId &&
                  frozenPickReason(freezeStates.get(selectedAssetId)) && (
                    <Text
                      size="xs"
                      c="red"
                      mt={-8}
                      data-testid="frozen-pick-reason"
                    >
                      {frozenPickReason(freezeStates.get(selectedAssetId))}
                    </Text>
                  )}

                {/* Show balance if asset selected */}
                {config.showBalance && selectedAsset && (
                  <Alert color="blue" styles={{ message: { padding: 0 } }}>
                    <Group justify="space-between" wrap="nowrap">
                      <Text size="sm" fw={500}>
                        Available balance:
                      </Text>
                      <Text size="sm" fw={600} c="blue.7">
                        {formatAmount(selectedAsset.balance || '0', decimals)}{' '}
                        {selectedAsset.symbol || 'tokens'}
                      </Text>
                    </Group>
                  </Alert>
                )}
                {/* Amount */}
                <TextInput
                  label={config.amountLabel}
                  placeholder={config.amountPlaceholder}
                  value={amount}
                  onChange={(e) =>
                    setAmount(sanitizeAmountInput(e.currentTarget.value))
                  }
                  required
                  inputMode="decimal"
                  autoComplete="off"
                  disabled={!selectedAssetId}
                  error={amountCheck.error}
                  description={
                    selectedAsset
                      ? `Up to ${decimals} decimal places. 0 is allowed.`
                      : undefined
                  }
                />

                {/* The other party's account public key */}
                <AccountKeyField
                  label={config.keyLabel}
                  placeholder="0x..."
                  value={counterpartyAccountKey}
                  onChange={setCounterpartyAccountKey}
                  validation={counterparty}
                  error={selfError}
                  required
                  description={config.keyDescription}
                  withMyKeyAction={false}
                />

                {/* Show encryption key (auto-fetched) */}
                {counterpartyEncryptionKey && (
                  <Card withBorder padding="sm">
                    <Stack gap="xs">
                      <Text size="xs" c="dimmed">
                        Encryption key retrieved from chain
                      </Text>
                      <TruncatedKey
                        value={counterpartyEncryptionKey}
                        label="Encryption key"
                      />
                    </Stack>
                  </Card>
                )}

                {/* Not registered for the asset, or the read failed (never shown as "not registered") */}
                {counterpartyEncryptionKey &&
                  selectedAssetId &&
                  registrationShown && (
                    <Alert icon={<IconAlertCircle size={16} />} color="yellow">
                      <Text size="sm">
                        {registrationShown.text}
                        {registrationShown.retry && (
                          <>
                            {' '}
                            <Anchor
                              component="button"
                              size="sm"
                              onClick={() =>
                                void counterpartyRegistration.checkRegistration()
                              }
                            >
                              Retry
                            </Anchor>
                          </>
                        )}
                      </Text>
                    </Alert>
                  )}

                {/* Memo */}
                <Textarea
                  label="Memo (max 256 characters)"
                  placeholder="Add a note about this transfer..."
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  minRows={2}
                  maxRows={4}
                  maxLength={256}
                  description="Memos are publicly visible on chain"
                  descriptionProps={{ c: 'red' }}
                />

                {config.note && (
                  <Alert icon={<IconAlertCircle size={16} />} color="blue">
                    <Text size="sm">{config.note}</Text>
                  </Alert>
                )}

                <InstantSettleOffer
                  offer={canProceed ? offer : { status: 'none' }}
                  onSettle={handleSettleInstantly}
                  disabled={!canProceed || isProcessing}
                  notice={instant.notice}
                />

                {/* Action Buttons */}
                <Group justify="flex-end" mt="md">
                  <Button variant="subtle" onClick={handleClose}>
                    Cancel
                  </Button>
                  <Button
                    onClick={handleSubmit}
                    disabled={!canProceed}
                    leftSection={<IconArrowsExchange size={16} />}
                  >
                    {config.submitLabel}
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        </WizardStepper.Step>

        {/* Step 2: Processing */}
        <WizardStepper.Step
          label="Processing"
          description={narrow ? undefined : config.processingDescription}
        >
          <ProcessingBody
            message={progressMessage || 'Processing...'}
            hint={PROCESSING_HINT}
          />
        </WizardStepper.Step>

        {/* Step 3: Complete */}
        <WizardStepper.Step
          label={stepLabel(unknownRef ? 'unknown' : 'done', narrow)}
          description={narrow ? undefined : config.doneDescription}
        >
          <CreatedStep
            unknownRef={unknownRef}
            unknownInstant={unknownInstant}
            instantResult={instant.result}
            title={config.createdTitle}
            details={{
              heading: 'Transfer details',
              idLabel: 'Transfer ID',
              rows: [
                {
                  label: 'Asset:',
                  value: selectedAsset?.name || selectedAssetId,
                },
                {
                  label: 'Amount:',
                  value: `${
                    amountCheck.value !== undefined
                      ? formatAmount(amountCheck.value, decimals)
                      : amount
                  } ${selectedAsset?.symbol || 'tokens'}`,
                },
              ],
            }}
            settlementId={settlementId}
            txHash={txHash}
            blockNumber={blockNumber}
            chainRecord={chainRecord}
            nextSteps={config.nextSteps}
            onClose={handleClose}
          />
        </WizardStepper.Step>
      </WizardStepper>
    </Modal>
  );
}
