import { frozenPickReason } from '@/components/asset-admin/assetAdminView';
import { ProcessingBody } from '@/components/common/ProcessingBody';
import { WizardStepper } from '@/components/common/WizardStepper';
import type { CreateDraftOutput } from '@/context/settlement/types';
import { useAsset } from '@/hooks/useAsset';
import { useCompactStepper } from '@/hooks/useCompactStepper';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import { useSettlementFormReset } from '@/hooks/useSettlementFormReset';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { SettlementOutcomeUnknownError } from '@/services/confidential/settlement';
import { getErrorMessage } from '@/utils/error';
import { with0x, without0x } from '@/utils/hex';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { decodeAddress } from '@polkadot/util-crypto';
import {
  IconAlertCircle,
  IconCheck,
  IconPlus,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import {
  DRAFT_CARD,
  SUBMITTER_FIELD,
  SUBMITTER_FIELD_LABEL,
} from './draftCopy';
import { InstantSettleOffer } from './InstantSettleOffer';
import { LegPartyKeyInput } from './LegPartyKeyInput';
import {
  checkLegAmount,
  sanitizeAmountInput,
  stateActionBlockReason,
} from './settlementForm';
import { PROCESSING_HINT, stepLabel } from './settlementStatusText';
import { CreatedStep } from './steps/CreatedStep';
import { useInstantSettleAction } from './useInstantSettleAction';
import type { OfferLeg } from './useInstantSettleOffer';
import { useInstantSettleOffer } from './useInstantSettleOffer';

interface Leg {
  assetId: string;
  amount: string;
  senderAccountKey: string;
  receiverAccountKey: string;
  // Derived/Fetched data
  assetName?: string;
  assetTicker?: string;
  assetDecimals?: number;
  senderEncryptionKey?: string;
  receiverEncryptionKey?: string;
  isSenderUser?: boolean;
  isReceiverUser?: boolean;
  assetExists?: boolean;
}

interface FormValues {
  legs: Leg[];
  memo: string;
}

interface MultiLegSettlementModalProps {
  opened: boolean;
  onClose: () => void;
  /**
   * `draft`: build a draft for proofs from other parties (a submitter field and "Create draft"
   * in place of the offer and Submit). A transfer form can switch to it from the offer's line.
   */
  mode?: 'transfer' | 'draft';
  /** After "Create draft": the dialog closes and hands the draft over. */
  onDraftCreated?: (out: CreateDraftOutput) => void;
}

/** An SS58 address the chain can take, else an error line. */
function submitterError(value: string): string | null {
  if (!value.trim()) return 'Name the account that will submit.';
  try {
    decodeAddress(value.trim());
    return null;
  } catch {
    return 'Not a valid account address.';
  }
}

export function MultiLegSettlementModal({
  opened,
  onClose,
  mode = 'transfer',
  onDraftCreated,
}: MultiLegSettlementModalProps) {
  const { registeredAssets, getAssetDetails, freezeStates, assetDetailsMap } =
    useAsset();
  // Who froze a leg's asset: live for owned and registered assets, else as last read.
  const legFrozenBy = (assetId: string) =>
    freezeStates.has(assetId)
      ? freezeStates.get(assetId)
      : assetDetailsMap.get(assetId)?.frozenBy;
  const { selectedKey } = useConfidentialKey();
  const { polkadotApi, selectedAccount } = usePolymesh();
  const { createSettlement, createDraft } = useSettlement();
  const [draftMode, setDraftMode] = useState(mode === 'draft');
  const [submitter, setSubmitter] = useState(selectedAccount?.address ?? '');
  const [submitterTouched, setSubmitterTouched] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  // On open: the mode asked for, and the selected wallet account as the default submitter.
  useEffect(() => {
    if (!opened) return;
    setDraftMode(mode === 'draft');
    setSubmitter(selectedAccount?.address ?? '');
    setSubmitterTouched(false);
    setDraftError(null);
    // Only when the dialog opens: a later account change doesn't overwrite a typed submitter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, mode]);

  const [activeStep, setActiveStep] = useState(0);
  const { narrow } = useCompactStepper();
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressMessage, setProgressMessage] = useState('');
  const [settlementId, setSettlementId] = useState<string>('');
  // Set when the create transaction's outcome is unknown.
  const [unknownRef, setUnknownRef] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string>('');
  const [blockNumber, setBlockNumber] = useState<number>(0);
  const [chainRecord, setChainRecord] = useState<ChainRecord | null>(null);
  // "Settle instantly": its last attempt and result.
  const instant = useInstantSettleAction();
  const [unknownInstant, setUnknownInstant] = useState(false);

  // Loading states for async validation
  const [validatingAssets, setValidatingAssets] = useState<
    Record<number, boolean>
  >({});

  const form = useForm<FormValues>({
    validateInputOnBlur: true,
    initialValues: {
      legs: [
        {
          assetId: '',
          amount: '',
          senderAccountKey: '',
          receiverAccountKey: '',
        },
      ],
      memo: '',
    },
    validate: {
      legs: {
        assetId: (value, values, path) => {
          if (!value) return 'Asset ID is required';
          if (!/^\d+$/.test(value)) return 'Asset ID must be a number';
          const index = parseInt(path.split('.')[1]);
          if (values.legs[index].assetExists === false)
            return 'Asset does not exist';
          return null;
        },
        amount: (value, values, path) => {
          if (!value.trim()) return 'Amount is required';
          const index = parseInt(path.split('.')[1]);
          const leg = values.legs[index];
          return legAmountCheck(leg).error ?? null;
        },
        senderAccountKey: (value, values, path) => {
          if (!value) return 'Sender account key is required';

          // Check if sender and receiver are the same
          const legIndex = parseInt(path.split('.')[1]);
          const receiverKey = values.legs[legIndex]?.receiverAccountKey;
          if (receiverKey) {
            if (
              without0x(value).toLowerCase() ===
              without0x(receiverKey).toLowerCase()
            ) {
              return 'Sender and receiver cannot be the same account';
            }
          }
          return null;
        },
        receiverAccountKey: (value, values, path) => {
          if (!value) return 'Receiver account key is required';

          // Check if sender and receiver are the same
          const legIndex = parseInt(path.split('.')[1]);
          const senderKey = values.legs[legIndex]?.senderAccountKey;
          if (senderKey) {
            if (
              without0x(value).toLowerCase() ===
              without0x(senderKey).toLowerCase()
            ) {
              return 'Sender and receiver cannot be the same account';
            }
          }
          return null;
        },
      },
    },
  });

  /**
   * A leg's amount in the smallest unit (exact; 0 is allowed). When the user sends the leg,
   * their saved state must be spendable and the amount within their balance.
   */
  function legAmountCheck(leg: Leg): { value?: bigint; error?: string } {
    const decimals = leg.assetDecimals ?? 0;
    if (leg.isSenderUser && leg.assetId) {
      const asset = registeredAssets.find((a) => a.assetId === leg.assetId);
      const blocked = stateActionBlockReason(asset?.stateStatus);
      if (blocked)
        return { error: `You can't send this asset now: ${blocked}` };
      return checkLegAmount(leg.amount, decimals, asset?.balance ?? '0');
    }
    return checkLegAmount(leg.amount, decimals);
  }

  const {
    values: formValues,
    errors,
    insertListItem,
    removeListItem,
    setFieldValue,
    setFieldError,
    clearFieldError,
    validate,
    reset,
    getInputProps,
  } = form;
  // Form reset is handled in handleClose

  const addLeg = () => {
    insertListItem('legs', {
      assetId: '',
      amount: '',
      senderAccountKey: '',
      receiverAccountKey: '',
    });
  };

  const removeLeg = (index: number) => {
    removeListItem('legs', index);
  };

  // Async Validation Helpers
  const validateAsset = async (index: number, assetId: string) => {
    if (!assetId || !/^\d+$/.test(assetId)) return;

    setValidatingAssets((prev) => ({ ...prev, [index]: true }));
    try {
      // Use getAssetDetails from useAsset hook which properly decodes metadata
      const assetDetails = await getAssetDetails(assetId);

      if (!assetDetails) {
        setFieldValue(`legs.${index}.assetExists`, false);
        setFieldError(`legs.${index}.assetId`, 'Asset does not exist on chain');
        setFieldValue(`legs.${index}.assetName`, undefined);
        setFieldValue(`legs.${index}.assetTicker`, undefined);
        setFieldValue(`legs.${index}.assetDecimals`, undefined);
      } else {
        setFieldValue(`legs.${index}.assetExists`, true);
        setFieldValue(`legs.${index}.assetName`, assetDetails.name);
        setFieldValue(`legs.${index}.assetTicker`, assetDetails.symbol);
        setFieldValue(`legs.${index}.assetDecimals`, assetDetails.decimals);
        clearFieldError(`legs.${index}.assetId`);

        // Clear amount to avoid decimal mismatch when asset changes
        setFieldValue(`legs.${index}.amount`, '');
      }
    } catch (error) {
      console.error('Asset validation error', error);
      setFieldError(`legs.${index}.assetId`, 'Failed to validate asset');
    } finally {
      setValidatingAssets((prev) => ({ ...prev, [index]: false }));
    }
  };

  /** The warning for a leg party that is not registered for the leg's asset. */
  const notRegisteredText = (field: 'sender' | 'receiver') =>
    `${field === 'sender' ? 'Sender' : 'Receiver'} is not registered for this asset. They will need to register before they can approve the transfer.`;

  const handleEncryptionKeyChange = (
    index: number,
    field: 'sender' | 'receiver',
    key: string | undefined,
  ) => {
    const keyField = `${field}EncryptionKey` as const;
    const userField = field === 'sender' ? 'isSenderUser' : 'isReceiverUser';

    setFieldValue(`legs.${index}.${keyField}`, key);

    if (key) {
      // Check if user
      const isUser = !!(selectedKey && selectedKey.encryptionPublicKey === key);
      setFieldValue(`legs.${index}.${userField}`, isUser);
    } else {
      setFieldValue(`legs.${index}.${userField}`, false);
    }
  };

  const handleAssetIdChange = (
    index: number,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    getInputProps(`legs.${index}.assetId`).onChange(e);
    // Clear asset metadata and amount when asset field is cleared
    if (!e.target.value) {
      setFieldValue(`legs.${index}.assetExists`, false);
      setFieldValue(`legs.${index}.assetName`, undefined);
      setFieldValue(`legs.${index}.assetTicker`, undefined);
      setFieldValue(`legs.${index}.assetDecimals`, undefined);
      setFieldValue(`legs.${index}.amount`, '');
    }
    validateAsset(index, e.target.value);
  };

  /** `0x` + the key, as the services take it (case kept). */
  const formatKey = (key: string) => with0x(key.trim());

  // "Settle instantly" when every leg's sender, receiver and mediator key is in this browser.
  const offerLegs = useMemo<OfferLeg[]>(
    () =>
      formValues.legs.map((leg) => ({
        assetId: leg.assetExists ? leg.assetId : '',
        amount: legAmountCheck(leg).value,
        senderAccountKey: leg.senderEncryptionKey
          ? formatKey(leg.senderAccountKey)
          : undefined,
        receiverAccountKey: leg.receiverEncryptionKey
          ? formatKey(leg.receiverAccountKey)
          : undefined,
      })),
    // legAmountCheck reads the registered assets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formValues.legs, registeredAssets],
  );
  const offer = useInstantSettleOffer(offerLegs);
  const hasFieldErrors = Object.keys(errors).length > 0;

  /** Flags a leg whose account was not looked up; true when one is missing. */
  const flagMissingKeys = (): boolean => {
    let missing = false;
    formValues.legs.forEach((leg, index) => {
      if (!leg.senderEncryptionKey) {
        setFieldError(
          `legs.${index}.senderAccountKey`,
          'Account validation required',
        );
        missing = true;
      }
      if (!leg.receiverEncryptionKey) {
        setFieldError(
          `legs.${index}.receiverAccountKey`,
          'Account validation required',
        );
        missing = true;
      }
    });
    return missing;
  };

  const handleCreateDraft = async () => {
    setSubmitterTouched(true);
    const validation = validate();
    if (validation.hasErrors || submitterError(submitter)) return;
    if (flagMissingKeys()) return;
    setDraftError(null);
    setIsProcessing(true);
    setProgressMessage('');
    setActiveStep(1);
    try {
      const legsParams = formValues.legs.map((leg) => {
        const amount = legAmountCheck(leg).value;
        if (amount === undefined) throw new Error('Invalid amount.');
        return {
          assetId: leg.assetId,
          amount,
          sender: {
            accountPublicKey: formatKey(leg.senderAccountKey),
            encryptionPublicKey: formatKey(leg.senderEncryptionKey!),
          },
          receiver: {
            accountPublicKey: formatKey(leg.receiverAccountKey),
            encryptionPublicKey: formatKey(leg.receiverEncryptionKey!),
          },
        };
      });
      const out = await createDraft({
        legs: legsParams,
        memo: formValues.memo || undefined,
        submitter: submitter.trim(),
        onProgress: setProgressMessage,
      });
      setIsProcessing(false);
      onDraftCreated?.(out);
      onClose();
    } catch (err) {
      console.error('[Settlement drafts] Create failed:', err);
      setDraftError(getErrorMessage(err));
      setIsProcessing(false);
      setActiveStep(0);
    }
  };

  const handleSettleInstantly = async () => {
    const validation = validate();
    if (validation.hasErrors || offer.status !== 'eligible') return;
    let legsParams;
    try {
      legsParams = formValues.legs.map((leg) => {
        const amount = legAmountCheck(leg).value;
        if (amount === undefined) throw new Error('Invalid amount.');
        return {
          assetId: leg.assetId,
          amount,
          sender: {
            accountPublicKey: formatKey(leg.senderAccountKey),
            encryptionPublicKey: formatKey(leg.senderEncryptionKey!),
          },
          receiver: {
            accountPublicKey: formatKey(leg.receiverAccountKey),
            encryptionPublicKey: formatKey(leg.receiverEncryptionKey!),
          },
        };
      });
    } catch {
      return;
    }
    await instant.start(
      { legs: legsParams, memo: formValues.memo || undefined },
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
    const validation = validate();
    if (validation.hasErrors) return;

    if (!selectedKey || !polkadotApi) {
      return;
    }

    // Ensure all legs have been validated and have encryption keys
    if (flagMissingKeys()) return;

    setIsProcessing(true);
    setActiveStep(1);

    try {
      // Prepare legs (the provider builds and frees the library key objects)
      const legsParams = formValues.legs.map((leg) => {
        const amount = legAmountCheck(leg).value;
        if (amount === undefined) throw new Error('Invalid amount.');
        return {
          assetId: leg.assetId,
          amount,
          sender: {
            accountPublicKey: formatKey(leg.senderAccountKey),
            encryptionPublicKey: formatKey(leg.senderEncryptionKey!),
          },
          receiver: {
            accountPublicKey: formatKey(leg.receiverAccountKey),
            encryptionPublicKey: formatKey(leg.receiverEncryptionKey!),
          },
        };
      });

      const result = await createSettlement({
        legs: legsParams,
        memo: formValues.memo || undefined,
        onProgress: setProgressMessage,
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

  // Form reset is handled in handleClose
  useSettlementFormReset(opened, () => {
    reset();
    setActiveStep(0);
    setSettlementId('');
    setUnknownRef(null);
    setTxHash('');
    setBlockNumber(0);
    setChainRecord(null);
    setProgressMessage('');
    setUnknownInstant(false);
    instant.reset();
    setDraftMode(mode === 'draft');
    setSubmitter(selectedAccount?.address ?? '');
    setSubmitterTouched(false);
    setDraftError(null);
  });

  const handleClose = () => {
    if (!isProcessing) {
      onClose();
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={draftMode ? 'Settlement draft' : 'Multi-leg transfer'}
      size="lg"
      closeOnClickOutside={!isProcessing}
      closeOnEscape={!isProcessing}
    >
      {/* Horizontal and small, so the form and its submit button fit without scrolling */}
      <WizardStepper active={activeStep}>
        <WizardStepper.Step
          label={narrow ? 'Set up' : 'Configure legs'}
          description={narrow ? undefined : 'Define the transfer legs'}
        >
          <Stack gap="md" mt="md">
            {formValues.legs.map((leg, index) => (
              <Paper key={index} withBorder p="md" radius="md">
                <Group justify="space-between" mb="sm">
                  <Badge size="lg">Leg {index + 1}</Badge>
                  {formValues.legs.length > 1 && (
                    <ActionIcon
                      color="red"
                      variant="subtle"
                      onClick={() => removeLeg(index)}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  )}
                </Group>

                <Stack gap="sm">
                  <Group grow align="flex-start">
                    <Stack gap={4}>
                      <TextInput
                        label="Asset ID"
                        placeholder="e.g. 123"
                        required
                        {...getInputProps(`legs.${index}.assetId`)}
                        onChange={(e) => handleAssetIdChange(index, e)}
                        // onBlur={(e) => {
                        //   getInputProps(`legs.${index}.assetId`).onBlur(e);
                        // }}
                        rightSection={
                          validatingAssets[index] ? (
                            <Loader size="xs" />
                          ) : leg.assetExists ? (
                            <IconCheck size={16} color="green" />
                          ) : errors[`legs.${index}.assetId`] ? (
                            <IconX size={16} color="red" />
                          ) : null
                        }
                      />
                      {leg.assetExists &&
                        (leg.assetName || leg.assetTicker) && (
                          <Text size="xs" c="dimmed" mt={-4}>
                            {leg.assetName || 'Asset exists'}
                            {leg.assetTicker && (
                              <Text span fw={500} ml={4}>
                                ({leg.assetTicker})
                              </Text>
                            )}
                            {leg.assetDecimals !== undefined && (
                              <Text span ml={4}>
                                • {leg.assetDecimals} decimals
                              </Text>
                            )}
                          </Text>
                        )}
                      {leg.assetExists &&
                        frozenPickReason(legFrozenBy(leg.assetId)) && (
                          <Text
                            size="xs"
                            c="red"
                            data-testid="frozen-pick-reason"
                          >
                            {frozenPickReason(legFrozenBy(leg.assetId))}
                          </Text>
                        )}
                    </Stack>
                    <TextInput
                      label="Amount"
                      placeholder="0.00"
                      required
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={!leg.assetExists}
                      {...getInputProps(`legs.${index}.amount`)}
                      onChange={(e) =>
                        setFieldValue(
                          `legs.${index}.amount`,
                          sanitizeAmountInput(e.currentTarget.value),
                        )
                      }
                    />
                  </Group>

                  {/* Sender */}
                  <LegPartyKeyInput
                    label="Sender"
                    placeholder="Sender's account public key (0x...)"
                    onChange={
                      getInputProps(`legs.${index}.senderAccountKey`).onChange
                    }
                    value={formValues.legs[index].senderAccountKey}
                    onEncryptionKeyChange={(key) =>
                      handleEncryptionKeyChange(index, 'sender', key)
                    }
                    encryptionKey={leg.senderEncryptionKey}
                    assetId={leg.assetExists ? leg.assetId : ''}
                    notRegisteredText={notRegisteredText('sender')}
                    error={errors[`legs.${index}.senderAccountKey`] as string}
                  />

                  {/* Receiver */}
                  <LegPartyKeyInput
                    label="Receiver"
                    placeholder="Receiver's account public key (0x...)"
                    onChange={
                      getInputProps(`legs.${index}.receiverAccountKey`).onChange
                    }
                    value={formValues.legs[index].receiverAccountKey}
                    onEncryptionKeyChange={(key) =>
                      handleEncryptionKeyChange(index, 'receiver', key)
                    }
                    encryptionKey={leg.receiverEncryptionKey}
                    assetId={leg.assetExists ? leg.assetId : ''}
                    notRegisteredText={notRegisteredText('receiver')}
                    error={errors[`legs.${index}.receiverAccountKey`] as string}
                  />
                </Stack>
              </Paper>
            ))}

            <Button
              variant="outline"
              leftSection={<IconPlus size={16} />}
              onClick={addLeg}
              fullWidth
            >
              Add another leg
            </Button>

            <Textarea
              label="Memo"
              description="Memos are publicly visible on chain"
              descriptionProps={{ c: 'red' }}
              placeholder="Optional memo for the transfer"
              {...getInputProps('memo')}
            />

            {draftMode ? (
              <Stack gap="xs" data-testid="draft-mode">
                <Text size="sm" c="dimmed">
                  {DRAFT_CARD}
                </Text>
                <TextInput
                  label={SUBMITTER_FIELD_LABEL}
                  description={SUBMITTER_FIELD}
                  placeholder="SS58 address"
                  required
                  value={submitter}
                  onChange={(e) => setSubmitter(e.currentTarget.value)}
                  onBlur={() => setSubmitterTouched(true)}
                  error={submitterTouched ? submitterError(submitter) : null}
                  data-testid="draft-submitter"
                />
                {draftError && (
                  <Alert color="red" icon={<IconAlertCircle size={16} />}>
                    <Text size="sm">{draftError}</Text>
                  </Alert>
                )}
              </Stack>
            ) : (
              <InstantSettleOffer
                offer={hasFieldErrors ? { status: 'none' } : offer}
                onSettle={handleSettleInstantly}
                disabled={isProcessing}
                notice={instant.notice}
                onShareDraft={
                  onDraftCreated ? () => setDraftMode(true) : undefined
                }
              />
            )}

            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={handleClose}>
                Cancel
              </Button>
              {draftMode ? (
                <Button
                  onClick={handleCreateDraft}
                  loading={isProcessing}
                  data-testid="create-draft"
                >
                  Create draft
                </Button>
              ) : (
                <Button onClick={handleSubmit} loading={isProcessing}>
                  Submit
                </Button>
              )}
            </Group>
          </Stack>
        </WizardStepper.Step>

        <WizardStepper.Step
          label="Processing"
          description={narrow ? undefined : 'Submitting transaction'}
        >
          <ProcessingBody
            message={
              progressMessage ||
              (draftMode ? 'Creating the draft…' : 'Processing transfer...')
            }
            hint={PROCESSING_HINT}
          />
        </WizardStepper.Step>

        <WizardStepper.Step
          label={stepLabel(unknownRef ? 'unknown' : 'done', narrow)}
          description={narrow ? undefined : 'Transfer created'}
        >
          <CreatedStep
            unknownRef={unknownRef}
            unknownInstant={unknownInstant}
            instantResult={instant.result}
            title="Transfer instruction created!"
            details={{
              heading: 'Transfer details',
              idLabel: 'Transfer ID',
              rows: [{ label: 'Legs:', value: formValues.legs.length }],
            }}
            settlementId={settlementId}
            txHash={txHash}
            blockNumber={blockNumber}
            chainRecord={chainRecord}
            nextSteps={[
              '1. Share the transfer ID with all counterparties',
              '2. All parties can affirm in any order',
              '3. Once all parties have affirmed, the transfer can be finalized and assets claimed',
            ]}
            onClose={handleClose}
          />
        </WizardStepper.Step>
      </WizardStepper>
    </Modal>
  );
}
