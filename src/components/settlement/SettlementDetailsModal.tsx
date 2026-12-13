import { CopyIconButton } from '@/components/common/CopyIconButton';
import {
  Accordion,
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
  Tooltip,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconInfoCircle,
  IconLock,
  IconLockOpen,
  IconRefresh,
} from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { frozenPickReason } from '@/components/asset-admin/assetAdminView';
import { AssetDetailsDrawer } from '@/components/AssetDetailsDrawer';
import { SettlementStatusBadge } from '@/components/status';
import { legRefusalNotice } from '@/context/settlement/legRefusal';
import type { LegActionParams } from '@/context/settlement/types';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useDecryptedLegs } from '@/hooks/useDecryptedLegs';
import { useLegParties } from '@/hooks/useLegParties';
import { useNotification } from '@/hooks/useNotification';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import { useStateLocks } from '@/hooks/useStateLocks';
import {
  LegProofRefusedError,
  NotInvolvedInLegError,
} from '@/services/confidential/settlement';
import type {
  DecryptedLegResult,
  LegAffirmationStatus,
} from '@/types/settlement';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { shortenHex } from '@/utils/shortenHex';
import type {
  LegActionHandlers,
  LegNotice,
  SettlementSummary,
} from './details/LegActions';
import type { DecryptedLeg } from './details/LegCard';
import { LegCard } from './details/LegCard';
import type { LegParty, PartyActionKind } from './details/partyActions';
import { legActionId } from './details/partyActions';
import { IndexerFinalizedLegs } from './IndexerFinalizedLegs';
import { stateActionBlockReason } from './settlementForm';
import { finalizationText } from './settlementStatusText';

interface SettlementDetailsModalProps {
  opened: boolean;
  onClose: () => void;
  settlementId: string;
  initialLegId?: number;
  onAffirmationComplete?: () => void;
}

export function SettlementDetailsModal({
  opened,
  onClose,
  settlementId,
  initialLegId = 0,
  onAffirmationComplete,
}: SettlementDetailsModalProps) {
  const {
    decryptSettlement,
    decryptAllLegs,
    querySettlementDetails,
    affirmAsSender,
    affirmAsReceiver,
    affirmAsMediator,
    claimAssets,
    updateSenderCounter,
    revertSenderAffirmation,
    revertReceiverAffirmation,
    affirmAndSettleAsSender,
    affirmAndSettleAsReceiver,
  } = useSettlement();
  const { selectedKey } = useConfidentialKey();
  const { polkadotApi } = usePolymesh();
  const {
    ensureAssetDetails,
    assetDetailsMap,
    registeredAssets,
    freezeStates,
  } = useAsset();
  // Who froze a decrypted leg's asset now: live for owned and registered assets, else as last
  // read. Only for legs this account decrypted (it knows their asset).
  const legAssetFrozenBy = (assetId: string) =>
    freezeStates.has(assetId)
      ? freezeStates.get(assetId)
      : assetDetailsMap.get(assetId)?.frozenBy;
  const { showSuccess } = useNotification();

  // State
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [availableLegIds, setAvailableLegIds] = useState<number[]>([]);
  // The decrypted legs: cleared on a lock, another key or none (a one-operation unlock still
  // shows its own read), and on another transfer or a reopened dialog.
  const {
    legs: decryptedLegs,
    lockedOut: legsLockedOut,
    screen: legsScreen,
  } = useDecryptedLegs<DecryptedLeg>(
    selectedKey?.publicKey ?? null,
    `${opened}:${settlementId}`,
  );
  // Failed legs, with the reason shown to the user.
  const [failedLegs, setFailedLegs] = useState<Map<number, string>>(new Map());
  const [notInvolvedLegs, setNotInvolvedLegs] = useState<Set<number>>(
    new Set(),
  );
  const [settlementStatus, setSettlementStatus] =
    useState<SettlementSummary | null>(null);
  const [settlementMemo, setSettlementMemo] = useState<string | null>(null);
  const [legAffirmationStatus, setLegAffirmationStatus] = useState<
    Map<number, LegAffirmationStatus>
  >(new Map());
  const [encryptedLegs, setEncryptedLegs] = useState<Map<number, string>>(
    new Map(),
  );
  const [error, setError] = useState<string | null>(null);
  // One action at a time from this modal: every action button is disabled while one runs.
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  // A revert that would reject the whole settlement, waiting for the user's confirmation.
  const [confirmReject, setConfirmReject] = useState<{
    legId: number;
    party: LegParty;
  } | null>(null);
  // The last refused transaction of each leg.
  const [legNotices, setLegNotices] = useState<Map<number, LegNotice>>(
    new Map(),
  );
  const isStateLocked = useStateLocks();
  // Set when batch decryption ends without decrypting anything (e.g. the unlock prompt was
  // cancelled). Shows a manual "Decrypt legs" button instead of prompting again.
  const [decryptAllError, setDecryptAllError] = useState<string | null>(null);
  // `${settlementId}:${publicKey}` once auto-decrypt has run, so a cancelled or failed
  // attempt does not immediately retrigger the unlock prompt.
  const autoDecryptKeyRef = useRef<string | null>(null);
  const [viewAssetId, setViewAssetId] = useState<string | null>(null);

  // Every party key the decrypted legs show: looked up only on the user's click, per leg.
  const {
    partyOf,
    lookUp: lookUpParties,
    retry: retryPartyLookup,
  } = useLegParties(
    [...decryptedLegs.values()].flatMap(({ details }) => [
      details.senderEncryptionKey,
      details.receiverEncryptionKey,
    ]),
  );

  // Load settlement details from chain
  const loadSettlementDetails = useCallback(async () => {
    if (!polkadotApi) return;

    try {
      setIsLoadingDetails(true);
      const details = await querySettlementDetails(settlementId);

      setSettlementStatus({
        status: details.status,
        pendingAffirmations: details.pendingAffirmations,
        pendingFinalizations: details.pendingFinalizations,
      });
      setSettlementMemo(details.memo || null);
      setAvailableLegIds(details.legIds);
      setLegAffirmationStatus(details.legAffirmations);
      setEncryptedLegs(details.encryptedLegs);
    } catch (err) {
      console.error('Failed to query settlement details:', err);
      setError(getErrorMessage(err));
    } finally {
      setIsLoadingDetails(false);
    }
  }, [polkadotApi, querySettlementDetails, settlementId]);

  // Refresh just the affirmation status (called after actions)
  const refreshAffirmationStatus = useCallback(
    async (notify = true) => {
      if (!polkadotApi || availableLegIds.length === 0) return;

      try {
        const details = await querySettlementDetails(settlementId);
        setLegAffirmationStatus(details.legAffirmations);
        setEncryptedLegs(details.encryptedLegs);
        setSettlementStatus({
          status: details.status,
          pendingAffirmations: details.pendingAffirmations,
          pendingFinalizations: details.pendingFinalizations,
        });
        if (notify) showSuccess('Status refreshed');
      } catch (err) {
        console.error('Failed to refresh affirmation status:', err);
      }
    },
    [
      polkadotApi,
      querySettlementDetails,
      settlementId,
      availableLegIds,
      showSuccess,
    ],
  );

  // Batch decrypt all legs
  const handleDecryptAllLegs = useCallback(async () => {
    if (!selectedKey || availableLegIds.length === 0 || isDecrypting) return;

    setIsDecrypting(true);
    setDecryptAllError(null);
    setFailedLegs(new Map());
    setNotInvolvedLegs(new Set());
    const token = legsScreen.begin('all');
    // Legs still loading their asset details when the batch returns.
    const showing: Promise<void>[] = [];

    try {
      await decryptAllLegs({
        settlementId,
        onLegDecrypted: (result: DecryptedLegResult) => {
          // Called inside the keyed operation: whether the keys are still held at this step.
          legsScreen.step(token, result.legId);
          if (result.status === 'success') {
            // Load asset details if needed
            showing.push(
              ensureAssetDetails([result.leg.assetId]).then(() =>
                legsScreen.show(token, result.legId, {
                  details: result.leg,
                  roles: result.roles,
                }),
              ),
            );
          } else if (result.status === 'failed') {
            setFailedLegs((prev) =>
              new Map(prev).set(result.legId, result.error),
            );
          } else if (result.status === 'not-involved') {
            setNotInvolvedLegs((prev) => new Set(prev).add(result.legId));
          }
        },
      });
    } catch (err) {
      console.error('Batch decryption failed:', err);
      setDecryptAllError(
        isPasswordEntryCancelled(err)
          ? 'Unlock was cancelled. Unlock your confidential account to view and act on these legs.'
          : getErrorMessage(err),
      );
    } finally {
      // The keyed operation is over: a lock from now on is not this read's own.
      legsScreen.ended(token);
      await Promise.allSettled(showing);
      legsScreen.end(token);
      setIsDecrypting(false);
    }
  }, [
    selectedKey,
    availableLegIds,
    isDecrypting,
    decryptAllLegs,
    settlementId,
    ensureAssetDetails,
    legsScreen,
  ]);

  // Decrypt a specific leg (for retry)
  const handleDecryptLeg = useCallback(
    async (legId: number) => {
      if (!selectedKey) return;
      if (decryptedLegs.has(legId)) return;

      // Remove from failed/not-involved sets
      setFailedLegs((prev) => {
        const next = new Map(prev);
        next.delete(legId);
        return next;
      });
      setNotInvolvedLegs((prev) => {
        const newSet = new Set(prev);
        newSet.delete(legId);
        return newSet;
      });

      const token = legsScreen.begin('one');
      let result: Awaited<ReturnType<typeof decryptSettlement>>;
      try {
        // A retry re-reads the decryption bounds (the supply may have grown).
        result = await decryptSettlement({
          settlementId,
          legId,
          refreshBounds: true,
          // Inside the keyed operation, also when it fails: whether the keys are still held,
          // observed before a one-operation unlock's own lock.
          atOperationEnd: () => legsScreen.step(token, legId),
        });
      } catch (err) {
        // A failed read whose keys were held at its last step keeps the other legs through its
        // one-operation lock; a lock or a crash before then shows nothing.
        legsScreen.ended(token);
        legsScreen.end(token);
        console.error(`Decryption failed for leg ${legId}:`, err);
        if (err instanceof NotInvolvedInLegError) {
          setNotInvolvedLegs((prev) => new Set(prev).add(legId));
        } else {
          setFailedLegs((prev) =>
            new Map(prev).set(legId, getErrorMessage(err)),
          );
        }
        return;
      }
      legsScreen.ended(token);
      try {
        await ensureAssetDetails([result.leg.assetId]);
        legsScreen.show(token, legId, {
          details: result.leg,
          roles: result.roles,
        });
      } catch (err) {
        console.error(`Decryption failed for leg ${legId}:`, err);
        setFailedLegs((prev) => new Map(prev).set(legId, getErrorMessage(err)));
      } finally {
        legsScreen.end(token);
      }
    },
    [
      decryptSettlement,
      decryptedLegs,
      ensureAssetDetails,
      settlementId,
      selectedKey,
      legsScreen,
    ],
  );

  // Another key or none: what the earlier key's read found goes with its legs.
  const account = selectedKey?.publicKey ?? null;
  useEffect(() => {
    setFailedLegs(new Map());
    setNotInvolvedLegs(new Set());
    setLegNotices(new Map());
  }, [account]);

  // Auto-decrypt all available legs once when the modal opens (per settlement and key).
  // A cancelled unlock or a failure leaves the legs undecrypted; retrying here would
  // reopen the unlock prompt in a loop, so the user retries with the button instead.
  useEffect(() => {
    if (!selectedKey || availableLegIds.length === 0 || isDecrypting) return;
    const attemptKey = `${settlementId}:${selectedKey.publicKey}`;
    if (autoDecryptKeyRef.current === attemptKey) return;
    autoDecryptKeyRef.current = attemptKey;
    handleDecryptAllLegs();
  }, [
    selectedKey,
    settlementId,
    availableLegIds,
    isDecrypting,
    handleDecryptAllLegs,
  ]);

  useEffect(() => {
    if (opened && polkadotApi) {
      setFailedLegs(new Map());
      setNotInvolvedLegs(new Set());
      setAvailableLegIds([]);
      setEncryptedLegs(new Map());
      setSettlementStatus(null);
      setError(null);
      setDecryptAllError(null);
      setIsDecrypting(false);
      setConfirmReject(null);
      setLegNotices(new Map());
      autoDecryptKeyRef.current = null;
      loadSettlementDetails();
    }
  }, [opened, settlementId, polkadotApi, loadSettlementDetails]);

  const clearLegNotice = (legId: number) =>
    setLegNotices((prev) => {
      if (!prev.has(legId)) return prev;
      const next = new Map(prev);
      next.delete(legId);
      return next;
    });

  // Action handlers
  const handleAction = async <
    T extends {
      legId: number;
    },
  >(
    actionFn: (params: T) => Promise<void>,
    params: T,
    actionId: string,
  ) => {
    if (actionLoading !== null) return;
    clearLegNotice(params.legId);
    setConfirmReject(null);
    try {
      setActionLoading(actionId);
      await actionFn(params);
      await refreshAffirmationStatus();
      onAffirmationComplete?.();
    } catch (err) {
      console.error('Action failed:', err);
      if (err instanceof LegProofRefusedError) {
        const notice = legRefusalNotice(
          err.kind,
          err.dispatchError,
          getErrorMessage(err),
        );
        setLegNotices((prev) =>
          new Map(prev).set(params.legId, {
            notice,
            retry: () => void handleAction(actionFn, params, actionId),
          }),
        );
      }
      // A refusal or an unknown outcome may follow a change on chain: show the current status.
      await refreshAffirmationStatus(false);
    } finally {
      setActionLoading(null);
    }
  };

  // The leg actions, by party: each runs through `handleAction` with its loading ID.
  const partyRuns: Record<
    LegParty,
    Record<PartyActionKind, (params: LegActionParams) => Promise<void>>
  > = {
    sender: {
      affirm: affirmAsSender,
      instant: affirmAndSettleAsSender,
      revert: revertSenderAffirmation,
      finish: updateSenderCounter,
    },
    receiver: {
      affirm: affirmAsReceiver,
      instant: affirmAndSettleAsReceiver,
      revert: revertReceiverAffirmation,
      finish: claimAssets,
    },
  };
  const legHandlers: LegActionHandlers = {
    run: (legId, action) => {
      const leg = decryptedLegs.get(legId);
      if (!leg) return;
      const params: LegActionParams = {
        settlementId,
        legId,
        assetId: leg.details.assetId,
        amount: leg.details.amount,
      };
      const id = legActionId(action, legId);
      if (action.party === 'mediator') {
        void handleAction(
          affirmAsMediator,
          { ...params, accept: action.accept },
          id,
        );
      } else {
        void handleAction(partyRuns[action.party][action.kind], params, id);
      }
    },
    askReject: (legId, party) => setConfirmReject({ legId, party }),
    keep: () => setConfirmReject(null),
  };

  return (
    <>
      <Modal
        opened={opened}
        onClose={onClose}
        title={
          <Group>
            <Text fw={700} size="lg">
              Transfer details
            </Text>
            {settlementStatus && (
              <SettlementStatusBadge status={settlementStatus.status} />
            )}
          </Group>
        }
        size="lg"
        padding="lg"
      >
        <Stack gap="md">
          {/* Error Alert for No Key */}
          {!selectedKey && (
            <Alert
              icon={<IconAlertCircle size={16} />}
              title="No confidential account selected"
              color="red"
              variant="filled"
            >
              Please select a confidential account to view transfer details.
            </Alert>
          )}

          {/* Header Section */}
          <Paper withBorder p="sm">
            <Stack gap="xs">
              <Group justify="space-between">
                <Group gap="xs">
                  <Text size="xs" c="dimmed">
                    ID:
                  </Text>
                  <Text size="sm" ff="monospace" title={settlementId}>
                    {shortenHex(settlementId)}
                  </Text>
                  <CopyIconButton value={settlementId} size="xs" />
                </Group>

                <Group gap="xs">
                  {settlementStatus &&
                    settlementStatus.pendingAffirmations > 0 && (
                      <Tooltip
                        label="Affirmations still needed from the senders, receivers and mediators before the transfer can execute"
                        multiline
                        w={260}
                        withinPortal
                      >
                        <Badge color="orange">
                          Awaiting affirmation (
                          {settlementStatus.pendingAffirmations})
                        </Badge>
                      </Tooltip>
                    )}
                  {settlementStatus &&
                    settlementStatus.pendingFinalizations > 0 && (
                      <Tooltip
                        label={
                          finalizationText(
                            settlementStatus.status,
                            settlementStatus.pendingFinalizations,
                          ).tooltip
                        }
                        multiline
                        w={260}
                        withinPortal
                      >
                        <Badge color="yellow">
                          {
                            finalizationText(
                              settlementStatus.status,
                              settlementStatus.pendingFinalizations,
                            ).badge
                          }
                        </Badge>
                      </Tooltip>
                    )}
                  <Tooltip label="Refresh status">
                    <ActionIcon
                      variant="light"
                      onClick={() => {
                        setLegNotices(new Map());
                        void refreshAffirmationStatus();
                      }}
                      loading={isLoadingDetails}
                      size="sm"
                    >
                      <IconRefresh size={14} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
              </Group>

              {settlementMemo && (
                <Text size="xs" c="dimmed">
                  Memo: {settlementMemo}
                </Text>
              )}
            </Stack>
          </Paper>

          {/* Error Alert */}
          {error && (
            <Alert
              icon={<IconAlertCircle size={16} />}
              title="Error"
              color="red"
              withCloseButton
              onClose={() => setError(null)}
            >
              {error}
            </Alert>
          )}

          {/* Legs List */}
          <Stack gap="xs">
            <Group justify="space-between">
              <Text size="sm" fw={500} c="dimmed">
                Legs ({availableLegIds.length})
              </Text>
              {isDecrypting && (
                <Group gap="xs">
                  <Loader size="xs" />
                  <Text size="xs" c="dimmed">
                    Decrypting...
                  </Text>
                </Group>
              )}
            </Group>

            {(decryptAllError || legsLockedOut) &&
              !isDecrypting &&
              decryptedLegs.size === 0 && (
                <Alert
                  icon={<IconLock size={16} />}
                  title="Legs not decrypted"
                  color="yellow"
                >
                  <Group justify="space-between" wrap="nowrap" gap="md">
                    {decryptAllError && (
                      <Text size="sm">{decryptAllError}</Text>
                    )}
                    <Button
                      variant="default"
                      size="xs"
                      leftSection={<IconLockOpen size={14} />}
                      onClick={() => handleDecryptAllLegs()}
                      style={{ flexShrink: 0 }}
                    >
                      Unlock and decrypt
                    </Button>
                  </Group>
                </Alert>
              )}

            {/* From v8.2.0 the chain prunes legs, memo and affirmation status at finalization */}
            {!isLoadingDetails &&
              availableLegIds.length === 0 &&
              settlementStatus?.status === 'Finalized' && (
                <Alert icon={<IconInfoCircle size={16} />} color="blue">
                  <Stack gap="xs">
                    <Text size="sm">
                      This settlement is finalized. The chain removes its legs
                      once a settlement is finalized, so they can no longer be
                      decrypted from the chain.
                    </Text>
                    <IndexerFinalizedLegs settlementId={settlementId} />
                  </Stack>
                </Alert>
              )}

            <Accordion
              variant="separated"
              radius="md"
              defaultValue={initialLegId.toString()}
            >
              {availableLegIds.map((legId) => {
                const decryptedLeg = decryptedLegs.get(legId);
                const assetId = decryptedLeg?.details.assetId;

                // Actions that spend the account's state need a spendable saved state.
                const stateBlockReason =
                  assetId !== undefined
                    ? stateActionBlockReason(
                        registeredAssets.find((a) => a.assetId === assetId)
                          ?.stateStatus,
                        isStateLocked(selectedKey?.publicKey, assetId),
                      )
                    : undefined;

                return (
                  <LegCard
                    key={legId}
                    settlementId={settlementId}
                    legId={legId}
                    legCount={availableLegIds.length}
                    settlement={settlementStatus}
                    memo={settlementMemo}
                    affirmStatus={legAffirmationStatus.get(legId)}
                    encryptedLeg={encryptedLegs.get(legId)}
                    decrypted={decryptedLeg}
                    failedReason={failedLegs.get(legId)}
                    notInvolved={notInvolvedLegs.has(legId)}
                    isDecrypting={isDecrypting}
                    asset={
                      assetId !== undefined
                        ? assetDetailsMap.get(assetId)
                        : undefined
                    }
                    frozen={
                      assetId !== undefined &&
                      !!frozenPickReason(legAssetFrozenBy(assetId))
                    }
                    partyOf={partyOf}
                    onRetryLookup={retryPartyLookup}
                    onLookUpParties={() =>
                      decryptedLeg &&
                      lookUpParties([
                        decryptedLeg.details.senderEncryptionKey,
                        decryptedLeg.details.receiverEncryptionKey,
                      ])
                    }
                    onViewAsset={setViewAssetId}
                    onRetryDecrypt={
                      selectedKey ? () => handleDecryptLeg(legId) : undefined
                    }
                    actions={{
                      // The account's mediator index in this leg comes from the decryption (the
                      // leg's own mediator list), so it holds after the asset's mediators
                      // change. It is the `Mediator(i)` of `legAffirmationStatus`.
                      mediatorIndex: selectedKey
                        ? decryptedLeg?.details.mediatorIndex
                        : undefined,
                      notice: legNotices.get(legId),
                      actionLoading,
                      stateBlockReason,
                      confirmRejectParty:
                        confirmReject?.legId === legId
                          ? confirmReject.party
                          : undefined,
                      handlers: legHandlers,
                    }}
                  />
                );
              })}
            </Accordion>
          </Stack>

          {/* Close button */}
          <Group justify="flex-end" mt="md">
            <Button variant="light" onClick={onClose}>
              Close
            </Button>
          </Group>
        </Stack>
      </Modal>

      <AssetDetailsDrawer
        opened={!!viewAssetId}
        onClose={() => setViewAssetId(null)}
        assetId={viewAssetId}
      />
    </>
  );
}
