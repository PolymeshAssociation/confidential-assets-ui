import { TruncatedKey } from '@/components';
import { SectionLabel } from '@/components/common/SectionLabel';
import { confirmAction } from '@/components/common/confirmAction';
import { useAsset } from '@/hooks/useAsset';
import { useAssetMediators } from '@/hooks/useAssetMediators';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useLegParties } from '@/hooks/useLegParties';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useResetScope } from '@/hooks/useResetScope';
import { useSettlement } from '@/hooks/useSettlement';
import { useSettlementDraft } from '@/hooks/useSettlementDraft';
import type { AssetMediator } from '@/services/confidential/assetKeys';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import type {
  AddProofResult,
  AnswerLiveness,
  DraftLegRole,
  OpenedDraft,
  SettlementBundleV1,
  SettlementFile,
  SettlementProofsV1,
} from '@/services/confidential/settlement';
import {
  DraftProofsRefusedError,
  InstantSettlementUnavailableError,
  SettlementDraftError,
  draftProgress,
} from '@/services/confidential/settlement';
import { createDraftRolesReader } from '@/services/session/draftRolesReader';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import { getDraftRecord } from '@/services/storage/draftStorage';
import type { RoleLookup } from '@/types/lookup';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { plural } from '@/utils/formatText';
import { hexByteLength } from '@/utils/hex';
import { sameAccount } from '@/utils/sameAccount';
import { shortenHex } from '@/utils/shortenHex';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { IconAlertCircle, IconTrash } from '@tabler/icons-react';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { LegParties } from '../details/LegParties';
import {
  ALREADY_ANSWERED,
  ANSWER_OUT_OF_DATE,
  ANSWER_WITHDRAWN,
  CANNOT_VERIFY,
  DELETE_DRAFT_CONFIRM,
  DRAFT_CREATED,
  DRAFT_EXPIRED_TITLE,
  DRAFT_HOLDS,
  EACH_KEY_READS,
  MEDIATOR_ACCEPTS,
  MEMO_PUBLIC,
  MY_LEGS_AGAIN,
  MY_PART_INTRO,
  NOT_ANSWERABLE,
  NO_FOLLOW_UP,
  NO_ROLE,
  NULLIFIER_NOTE,
  OTHER_NETWORK,
  PROOFS_IN_DRAFT,
  PROOFS_READY,
  SHARE_DRAFT,
  STEP_CHECKING_ANSWER,
  STEP_READING,
  STORAGE_FULL,
  THIRD_PARTY_SUBMITTER,
  addProofReason,
  beforeBuilding,
  buildButton,
  draftDeadlineLine,
  incomplete,
  otherSubmitter,
  progressText,
  roleLine,
  selectOrGiveBundle,
  stepProof,
} from '../draftCopy';
import { DraftFileActions, DraftFileBox } from './DraftFileBox';
import { DraftLegMediators } from './DraftLegMediators';
import { DraftProofTable } from './DraftProofTable';
import { DraftSubmitResult } from './DraftSubmitResult';
import { draftStatus, useAccountName, useDraftSubmit } from './useDraftSubmit';

/** A proofs file's refusal, or the refused entries, as lines. */
function addProofLines(results: AddProofResult[]): string[] {
  return results
    .filter((r): r is Extract<AddProofResult, { ok: false }> => !r.ok)
    .map(
      (r) =>
        `Leg ID ${r.entry.legId} ${r.entry.role}: ${addProofReason(r.reason)}`,
    );
}

interface SettlementDraftModalProps {
  opened: boolean;
  onClose: () => void;
  record: SettlementDraftRecord | null;
  /** Set right after "Create draft" here. */
  justCreated?: { saved: boolean };
}

/**
 * One draft: its summary, what the file holds, sharing it, the selected key's part, the proofs
 * collected, and submitting them (or handing the bundle to the submitter).
 */
export function SettlementDraftModal({
  opened,
  onClose,
  record: initial,
  justCreated,
}: SettlementDraftModalProps) {
  const { selectedAccount } = usePolymesh();
  const { selectedKey } = useConfidentialKey();
  const { registeredAssets, getAssetDetails } = useAsset();
  // Assets of the legs this key reads that it holds no state for (a mediator's): name and decimals.
  const [otherAssets, setOtherAssets] = useState<
    Map<string, { symbol: string; decimals: number }>
  >(new Map());
  const { submitDraft } = useSettlement();
  const drafts = useSettlementDraft();
  const nameOf = useAccountName();

  const [record, setRecord] = useState<SettlementDraftRecord | null>(initial);
  const [openedDraft, setOpenedDraft] = useState<OpenedDraft | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState(false);

  // The key's legs, decrypted: they follow the worker (a lock or a crash clears them).
  const account = selectedKey?.publicKey ?? null;
  const [rolesReader] = useState(() => createDraftRolesReader(dartWorker));
  const rolesRead = useSyncExternalStore(
    rolesReader.subscribe,
    rolesReader.getSnapshot,
    rolesReader.getSnapshot,
  ).walk;
  // Another key or draft: the legs read before go, before they can render.
  const rolesCurrent = useResetScope(
    () => rolesReader.reset(account),
    [rolesReader, account, initial, opened],
  );
  const roles = rolesCurrent ? rolesRead : null;
  // The mediators of those legs' assets, as the chain holds them now.
  const { lookup: mediatorsRead, retry: retryMediators } = useAssetMediators(
    (roles ?? []).map((r) => r.leg.assetId),
  );
  const mediatorsOf = (
    assetId: string,
  ): RoleLookup<AssetMediator[] | undefined> =>
    mediatorsRead.state === 'ready'
      ? { state: 'ready', value: mediatorsRead.value.get(assetId) }
      : mediatorsRead;
  // The parties of those legs: a key stored here by its name, any other looked up on chain,
  // a decrypted one only on the user's click. The mediators come from the asset: public.
  const {
    partyOf,
    lookUp: lookUpParties,
    retry: retryPartyLookup,
  } = useLegParties(
    (roles ?? []).flatMap((r) => [
      r.leg.senderEncryptionKey,
      r.leg.receiverEncryptionKey,
    ]),
    mediatorsRead.state === 'ready'
      ? [...mediatorsRead.value.values()].flat().map((m) => m.encryptionKey)
      : [],
  );
  const [partBusy, setPartBusy] = useState(false);
  const [partStep, setPartStep] = useState('');
  const [partError, setPartError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{
    response: SettlementProofsV1;
    addedHere: boolean;
    again: boolean;
  } | null>(null);

  // This key's stored answer: still live, after a check against the chain?
  const [liveness, setLiveness] = useState<AnswerLiveness | 'checking' | null>(
    null,
  );

  const [addLines, setAddLines] = useState<string[]>([]);
  const [bundle, setBundle] = useState<SettlementBundleV1 | null>(null);

  const submitterName = record ? nameOf(record.draft.submitter) : '';
  const submit = useDraftSubmit(submitterName);

  const reload = useCallback(async () => {
    if (!initial) return;
    setOpenError(null);
    try {
      // Nothing stored (storage full at creation): the record shown so far stays whole.
      const out = await drafts.openDraft(initial.draft, initial);
      setOpenedDraft(out.opened);
      setRecord(out.record);
    } catch (err) {
      console.error('[Settlement drafts] Open failed:', err);
      setOpenError(getErrorMessage(err));
    }
    // Once per draft shown; the hook's functions change with the selected key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  useEffect(() => {
    if (!opened || !initial) return;
    setRecord(initial);
    setOpenedDraft(null);
    setPartError(null);
    setAnswer(null);
    setLiveness(null);
    setAddLines([]);
    setBundle(null);
    setStorageFull(justCreated ? !justCreated.saved : false);
    void reload();
  }, [opened, initial, justCreated, reload]);

  // Another key selected: its part is read again.
  useEffect(() => {
    setAnswer(null);
    setLiveness(null);
    setPartError(null);
  }, [selectedKey]);

  // A stored answer is offered again only while it is live (`answerLiveness`).
  const storedAnswer = record ? drafts.answerOf(record) : null;
  const storedKey = storedAnswer?.proofs.map((p) => p.proof).join(',') ?? '';
  const isOpen = !!openedDraft && draftStatus(openedDraft).label === 'Open';
  useEffect(() => {
    if (!record || !storedKey || !isOpen || answer) return;
    let live = true;
    setLiveness('checking');
    drafts
      .checkAnswer(record)
      .then((out) => live && setLiveness(out))
      .catch((err) => {
        // Unchecked: shown as before, with the chain left to refuse a dead proof.
        console.warn('[Settlement drafts] Answer check failed:', err);
        if (live) setLiveness({ live: true });
      });
    return () => {
      live = false;
    };
    // Once per answer and key; the record changes with every proof collected.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey, isOpen, selectedKey, answer]);

  const progress = record ? draftProgress(record) : null;
  const isSubmitter =
    !!record &&
    !!selectedAccount &&
    sameAccount(selectedAccount.address, record.draft.submitter);

  // Complete, and another account submits: the bundle to hand over.
  useEffect(() => {
    if (!record || !progress || progress.complete !== true || isSubmitter) {
      setBundle(null);
      return;
    }
    let live = true;
    drafts
      .buildBundle(record)
      .then((b) => live && setBundle(b))
      .catch((err) => {
        console.error('[Settlement drafts] Bundle failed:', err);
        if (live) setBundle(null);
      });
    return () => {
      live = false;
    };
    // The record changes with every proof added or removed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, isSubmitter]);

  if (!record) return null;
  const { draft } = record;
  const status = openedDraft ? draftStatus(openedDraft) : null;
  const deadline =
    openedDraft && openedDraft.onChain === 'absent'
      ? draftDeadlineLine(openedDraft.expiresAtMs)
      : null;
  const open = status?.label === 'Open';
  // An expired draft cannot be submitted: no more proofs are taken for it.
  const expired = status?.label === 'Expired';
  const previous = storedAnswer;
  const createdHere = !!record.mediatorCounts;
  const previousLive =
    !!previous && open && liveness !== null && liveness !== 'checking'
      ? liveness.live
      : false;
  const notLive =
    previous && liveness !== null && liveness !== 'checking' && !liveness.live
      ? liveness.reason
      : null;
  // An answer of this key already in the proofs collected here: nothing to send.
  const shown =
    answer ??
    (previous && previousLive
      ? {
          response: previous,
          addedHere:
            createdHere &&
            previous.proofs.every((p) =>
              record.received.some((e) => e.proof === p.proof),
            ),
          again: true,
        }
      : null);
  const showProofs = createdHere || record.received.length > 0;

  const assetOf = (assetId: string) =>
    registeredAssets.find((a) => a.assetId === assetId) ??
    otherAssets.get(assetId);
  const roleText = (r: DraftLegRole) => {
    const asset = assetOf(r.leg.assetId);
    return roleLine(
      r.legId,
      r.role,
      formatAmount(r.leg.amount, asset?.decimals ?? 0),
      asset?.symbol ?? `(asset ${r.leg.assetId})`,
    );
  };
  const checkMyPart = async () => {
    if (!openedDraft || !account) return;
    setPartBusy(true);
    setPartError(null);
    setPartStep(STEP_READING);
    try {
      const read = await rolesReader.read(account, (lastStep) =>
        drafts.checkMyPart(openedDraft, lastStep),
      );
      // Not shown (locked first, or another key or draft): nothing to name.
      if (!read) return;
      const missing = [...new Set(read.map((r) => r.leg.assetId))].filter(
        (id) => !registeredAssets.some((a) => a.assetId === id),
      );
      if (missing.length > 0) {
        const found = new Map<string, { symbol: string; decimals: number }>();
        for (const id of missing) {
          const details = await getAssetDetails(id).catch(() => null);
          if (details)
            found.set(id, {
              symbol: details.symbol,
              decimals: details.decimals ?? 0,
            });
        }
        setOtherAssets(found);
      }
    } catch (err) {
      if (!isPasswordEntryCancelled(err)) {
        console.error('[Settlement drafts] Reading the roles failed:', err);
        setPartError(getErrorMessage(err));
      }
    } finally {
      setPartBusy(false);
      setPartStep('');
    }
  };

  const buildMine = async () => {
    if (!openedDraft || !roles) return;
    setPartBusy(true);
    setPartError(null);
    try {
      const out = await drafts.buildMyProofs({
        opened: openedDraft,
        record,
        roles,
        onProgress: (s) => setPartStep(stepProof(s.legId, s.role)),
      });
      setRecord(out.record);
      setAnswer({
        response: out.built.response,
        addedHere: out.addedHere,
        again: false,
      });
      if (!out.saved) setStorageFull(true);
    } catch (err) {
      if (!isPasswordEntryCancelled(err)) {
        console.error('[Settlement drafts] Building the proofs failed:', err);
        setPartError(
          err instanceof SettlementDraftError && err.reason === 'stateUsedTwice'
            ? NOT_ANSWERABLE
            : err instanceof SettlementDraftError ||
                err instanceof InstantSettlementUnavailableError
              ? err.message
              : getErrorMessage(err),
        );
      }
    } finally {
      setPartBusy(false);
      setPartStep('');
    }
  };

  const addProofs = async (file: SettlementFile) => {
    if (file.type !== 'polymesh-confidential-settlement-proofs') return;
    setAddLines([]);
    try {
      const out = await drafts.addProofs(record, file);
      setRecord(out.record);
      setAddLines(addProofLines(out.results));
      if (!out.saved) setStorageFull(true);
    } catch (err) {
      setAddLines([
        err instanceof DraftProofsRefusedError
          ? err.reason === 'otherSubmitter'
            ? otherSubmitter(err.submitter ?? '')
            : err.reason === 'otherNetwork'
              ? OTHER_NETWORK
              : err.message
          : getErrorMessage(err),
      ]);
    }
  };

  const submitHere = () =>
    submit.run(record.received.length, async (onStep) => {
      const out = await submitDraft({
        record,
        missing: progress?.missing,
        onStep,
      });
      setRecord(
        getDraftRecord(draft.genesisHash, draft.settlementRef) ?? record,
      );
      drafts.refreshDrafts();
      return out;
    });

  const handleClose = () => {
    if (!partBusy && !submit.busy) onClose();
  };

  const roleRows = roles ?? [];
  const hasStateRole = roleRows.some((r) => r.role !== 'mediator');
  const hasMediatorRole = roleRows.some((r) => r.role === 'mediator');
  // Offered before building, again after, and on a closed draft: the legs read go with every
  // lock. Reading decrypts in this browser and needs nothing from the draft's state.
  const checkMyPartButton = (
    <Button
      variant="light"
      onClick={checkMyPart}
      loading={partBusy}
      disabled={!openedDraft}
      data-testid="draft-check-my-part"
    >
      Check my part
    </Button>
  );

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title="Settlement draft"
      size="lg"
      closeOnClickOutside={!partBusy && !submit.busy}
      closeOnEscape={!partBusy && !submit.busy}
    >
      <Stack gap="md" data-testid="settlement-draft-modal">
        {deadline?.expired && (
          <Alert
            color="red"
            icon={<IconAlertCircle size={16} />}
            title={DRAFT_EXPIRED_TITLE}
            data-testid="draft-expired"
          >
            <Text size="sm">{deadline.text}</Text>
          </Alert>
        )}
        {/* Summary */}
        <Card withBorder p="md">
          <Stack gap="xs">
            <Group justify="space-between">
              <SectionLabel>Draft</SectionLabel>
              {status ? (
                <Badge color={status.color}>{status.label}</Badge>
              ) : !openError ? (
                <Loader size="xs" />
              ) : null}
            </Group>
            <TruncatedKey value={draft.settlementRef} label="Transfer ID" />
            <Text size="sm">
              {plural(draft.legCount, 'leg')}. Submitted by {submitterName}
              {submitterName !== draft.submitter
                ? ` (${shortenHex(draft.submitter)})`
                : ''}
              .
            </Text>
            {openedDraft?.memoText !== undefined && (
              <Text size="sm">
                Memo (public): {openedDraft.memoText || '(empty)'}
              </Text>
            )}
            {deadline && !deadline.expired && (
              <Text size="sm" c="dimmed" data-testid="draft-deadline">
                {deadline.text}
              </Text>
            )}
            {openError && (
              <Alert color="red" icon={<IconAlertCircle size={16} />}>
                <Text size="sm">{openError}</Text>
              </Alert>
            )}
          </Stack>
        </Card>

        {storageFull && (
          <Alert color="yellow" data-testid="draft-storage-full">
            <Text size="sm">{STORAGE_FULL}</Text>
          </Alert>
        )}

        {/* What this file holds */}
        <Accordion
          variant="contained"
          defaultValue={justCreated ? 'holds' : null}
        >
          <Accordion.Item value="holds">
            <Accordion.Control>What this file holds</Accordion.Control>
            <Accordion.Panel>
              <Stack gap="sm">
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <Stack gap={4}>
                    <Text size="sm" fw={600}>
                      In the file
                    </Text>
                    <Text size="xs">
                      Settlement proof: {hexByteLength(draft.settlementProof)}{' '}
                      bytes
                    </Text>
                    {openedDraft?.legs.map((leg, i) => (
                      <Text size="xs" key={i}>
                        Leg ID {i}: {leg.length} encrypted bytes
                      </Text>
                    ))}
                    <Text size="xs">
                      Memo: {openedDraft?.memoText || '(none)'}
                    </Text>
                    <Text size="xs">Submitter: {draft.submitter}</Text>
                  </Stack>
                  <Stack gap={4}>
                    <Text size="sm" fw={600}>
                      With your key
                    </Text>
                    {roles === null ? (
                      <Text size="xs" c="dimmed">
                        Your legs, after “Check my part”.
                      </Text>
                    ) : roles.length === 0 ? (
                      <Text size="xs">{NO_ROLE}</Text>
                    ) : (
                      roles.map((r) => (
                        <Text size="xs" key={`${r.legId}-${r.role}`}>
                          {roleText(r)}
                        </Text>
                      ))
                    )}
                  </Stack>
                </SimpleGrid>
                <Text size="xs" c="dimmed">
                  {DRAFT_HOLDS} {EACH_KEY_READS} {MEMO_PUBLIC}
                </Text>
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>

        {/* Share */}
        {createdHere && (
          <Card withBorder p="md" data-testid="draft-share">
            <Stack gap="xs">
              {justCreated && (
                <Text size="sm" fw={500}>
                  {DRAFT_CREATED}
                </Text>
              )}
              <Text size="sm">{SHARE_DRAFT}</Text>
              <DraftFileActions file={draft} label="draft" />
            </Stack>
          </Card>
        )}

        {/* Your part */}
        {selectedKey && (
          <Card withBorder p="md" data-testid="draft-my-part">
            <Stack gap="xs">
              <SectionLabel>Your part ({selectedKey.alias})</SectionLabel>
              {notLive && !answer && (
                <Alert color="yellow" data-testid="draft-answer-not-live">
                  <Text size="sm">
                    {notLive === 'withdrawn'
                      ? ANSWER_WITHDRAWN
                      : ANSWER_OUT_OF_DATE}
                  </Text>
                </Alert>
              )}
              {previous && !answer && liveness === 'checking' ? (
                <Text size="sm" c="dimmed">
                  {STEP_CHECKING_ANSWER}
                </Text>
              ) : (
                <>
                  {roles?.map((r) => (
                    <Stack
                      gap="xs"
                      key={`${r.legId}-${r.role}`}
                      data-testid="draft-my-leg"
                    >
                      <Text size="sm" fw={500}>
                        {roleText(r)}
                      </Text>
                      <LegParties
                        senderEncryptionKey={r.leg.senderEncryptionKey}
                        receiverEncryptionKey={r.leg.receiverEncryptionKey}
                        roles={[r.role]}
                        partyOf={partyOf}
                        onRetryLookup={retryPartyLookup}
                        onLookUp={() =>
                          lookUpParties([
                            r.leg.senderEncryptionKey,
                            r.leg.receiverEncryptionKey,
                          ])
                        }
                      />
                      <DraftLegMediators
                        mediators={mediatorsOf(r.leg.assetId)}
                        selfAccount={account}
                        partyOf={partyOf}
                        onRetryLookup={retryPartyLookup}
                        onRetry={retryMediators}
                      />
                    </Stack>
                  ))}
                  {shown ? (
                    <>
                      <Text size="sm">
                        {shown.addedHere
                          ? PROOFS_IN_DRAFT
                          : shown.again
                            ? ALREADY_ANSWERED
                            : PROOFS_READY}
                      </Text>
                      {!shown.addedHere && (
                        <DraftFileActions
                          file={shown.response}
                          label="proofs"
                        />
                      )}
                      {shown.response.proofs.some(
                        (p) => p.role !== 'mediator',
                      ) && (
                        <Text size="xs" c="dimmed">
                          {NO_FOLLOW_UP}
                        </Text>
                      )}
                      {roles === null && (
                        <>
                          <Text size="xs" c="dimmed">
                            {MY_LEGS_AGAIN}
                          </Text>
                          <Group>{checkMyPartButton}</Group>
                        </>
                      )}
                    </>
                  ) : roles === null ? (
                    <>
                      <Text size="sm">
                        {open ? MY_PART_INTRO : MY_LEGS_AGAIN}
                      </Text>
                      <Group>{checkMyPartButton}</Group>
                    </>
                  ) : roles.length === 0 ? (
                    <Text size="sm">{NO_ROLE}</Text>
                  ) : !open ? null : (
                    <>
                      <Text size="sm">{beforeBuilding(submitterName)}</Text>
                      {hasStateRole && (
                        <Text size="xs" c="dimmed">
                          {NULLIFIER_NOTE}
                        </Text>
                      )}
                      {hasMediatorRole && (
                        <Text size="xs" c="dimmed">
                          {MEDIATOR_ACCEPTS}
                        </Text>
                      )}
                      {hasStateRole && (
                        <Text size="xs" c="dimmed">
                          {NO_FOLLOW_UP}
                        </Text>
                      )}
                      <Group>
                        <Button
                          onClick={buildMine}
                          loading={partBusy}
                          disabled={!open}
                          data-testid="draft-build-proofs"
                        >
                          {buildButton(submitterName)}
                        </Button>
                      </Group>
                    </>
                  )}
                </>
              )}
              {partBusy && partStep && (
                <Text size="xs" c="dimmed">
                  {partStep}
                </Text>
              )}
              {partError && (
                <Alert color="yellow">
                  <Text size="sm">{partError}</Text>
                </Alert>
              )}
            </Stack>
          </Card>
        )}

        {/* Proofs received */}
        {showProofs && (
          <Card withBorder p="md" data-testid="draft-proofs-received">
            <Stack gap="xs">
              <DraftProofTable
                record={record}
                disabled={submit.busy || !!submit.result}
                onRemove={(entry) =>
                  setRecord(drafts.removeProof(record, entry))
                }
              />
              <Text size="sm" c="dimmed">
                {progressText(
                  record.received.length,
                  record.mediatorCounts
                    ? record.mediatorCounts.reduce((a, n) => a + n + 2, 0)
                    : null,
                )}
              </Text>
              {!submit.result && !expired && (
                <DraftFileBox
                  label="Add proofs"
                  accept={['polymesh-confidential-settlement-proofs']}
                  onFile={addProofs}
                />
              )}
              {addLines.map((line, i) => (
                <Text size="xs" c="yellow.8" key={i}>
                  {line}
                </Text>
              ))}
            </Stack>
          </Card>
        )}

        {/* Submit, or the result */}
        {submit.result ? (
          <DraftSubmitResult result={submit.result} />
        ) : (
          showProofs &&
          progress &&
          !expired && (
            <Card withBorder p="md" data-testid="draft-submit">
              <Stack gap="xs">
                <Text size="xs" c="dimmed">
                  {THIRD_PARTY_SUBMITTER}
                </Text>
                <Text size="xs" c="dimmed">
                  {CANNOT_VERIFY}
                </Text>
                {progress.complete === false ? (
                  <Text size="sm" data-testid="draft-incomplete">
                    {incomplete(progress.missing)}
                  </Text>
                ) : isSubmitter ? null : (
                  <Stack gap="xs" data-testid="draft-give-bundle">
                    <Text size="sm">{selectOrGiveBundle(submitterName)}</Text>
                    {bundle ? (
                      <DraftFileActions file={bundle} label="bundle" />
                    ) : (
                      <Loader size="xs" />
                    )}
                  </Stack>
                )}
                {submit.busy && submit.step && (
                  <Text size="xs" c="dimmed">
                    {submit.step}
                  </Text>
                )}
                {submit.error && (
                  <Alert color={submit.error.color} title={submit.error.title}>
                    <Text size="sm">{submit.error.message}</Text>
                  </Alert>
                )}
                <Group justify="flex-end">
                  <Button
                    onClick={submitHere}
                    loading={submit.busy}
                    disabled={
                      progress.complete === false || !isSubmitter || !open
                    }
                    data-testid="draft-submit-button"
                  >
                    Submit
                  </Button>
                </Group>
              </Stack>
            </Card>
          )
        )}

        <Group justify="space-between">
          <Button
            variant="subtle"
            color="red"
            leftSection={<IconTrash size={16} />}
            onClick={() =>
              confirmAction({
                title: 'Delete draft',
                body: <Text size="sm">{DELETE_DRAFT_CONFIRM}</Text>,
                confirmLabel: 'Delete',
                cancelLabel: 'Keep it',
                confirmColor: 'red',
                size: 'sm',
                onConfirm: () => {
                  drafts.deleteDraft(record);
                  onClose();
                },
              })
            }
            disabled={partBusy || submit.busy}
          >
            Delete draft
          </Button>
          <Button variant="default" onClick={handleClose}>
            Close
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
