import { usePolymesh } from '@/hooks/usePolymesh';
import { openedRecord, useSettlementDraft } from '@/hooks/useSettlementDraft';
import type {
  SettlementBundleV1,
  SettlementFile,
} from '@/services/confidential/settlement';
import { DraftProofsRefusedError } from '@/services/confidential/settlement';
import type { SettlementDraftRecord } from '@/services/storage/draftStorage';
import { getDraftRecord } from '@/services/storage/draftStorage';
import { getErrorMessage } from '@/utils/error';
import { plural } from '@/utils/formatText';
import { Card, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import {
  NO_MATCHING_DRAFT,
  OTHER_NETWORK,
  addProofReason,
  otherSubmitter,
} from '../draftCopy';
import { DraftFileBox } from './DraftFileBox';
import { DraftList } from './DraftList';

/**
 * The Drafts tab: this chain's drafts, and a box that opens a draft, adds a proofs file to its
 * draft, or opens a bundle for its submitter.
 */
export function DraftsPanel({
  version,
  onOpenDraft,
  onOpenBundle,
}: {
  /** Changes when a dialog closes, so the list is read again. */
  version: number;
  onOpenDraft: (record: SettlementDraftRecord) => void;
  onOpenBundle: (bundle: SettlementBundleV1) => void;
}) {
  const { genesisHash } = usePolymesh();
  const drafts = useSettlementDraft();
  const [lines, setLines] = useState<string[]>([]);
  const [seen, setSeen] = useState(version);
  if (seen !== version) {
    setSeen(version);
    drafts.refreshDrafts();
  }

  const onFile = async (file: SettlementFile) => {
    setLines([]);
    if (file.type === 'polymesh-confidential-settlement-draft') {
      onOpenDraft(
        getDraftRecord(file.genesisHash, file.settlementRef) ??
          openedRecord(file),
      );
      return;
    }
    if (file.type === 'polymesh-confidential-settlement-bundle') {
      onOpenBundle(file);
      return;
    }
    if (
      genesisHash &&
      file.genesisHash.toLowerCase() !== genesisHash.toLowerCase()
    ) {
      setLines([OTHER_NETWORK]);
      return;
    }
    const record = getDraftRecord(file.genesisHash, file.settlementRef);
    if (!record) {
      setLines([NO_MATCHING_DRAFT]);
      return;
    }
    try {
      const out = await drafts.addProofs(record, file);
      const added = out.results.filter((r) => r.ok).length;
      setLines([
        `${plural(added, 'proof')} added to draft ${record.label ?? record.draft.settlementRef.slice(0, 10)}.`,
        ...out.results.flatMap((r) =>
          r.ok
            ? []
            : [
                `Leg ID ${r.entry.legId} ${r.entry.role}: ${addProofReason(r.reason)}`,
              ],
        ),
      ]);
    } catch (err) {
      setLines([
        err instanceof DraftProofsRefusedError &&
        err.reason === 'otherSubmitter'
          ? otherSubmitter(err.submitter ?? '')
          : getErrorMessage(err),
      ]);
    }
  };

  return (
    <Stack gap="md" data-testid="drafts-panel">
      <Card withBorder padding="lg" radius="md">
        <Stack gap="xs">
          <DraftFileBox onFile={onFile} />
          {lines.map((line, i) => (
            <Text size="sm" key={i}>
              {line}
            </Text>
          ))}
        </Stack>
      </Card>
      <Card withBorder padding="lg" radius="md">
        <DraftList
          drafts={drafts.drafts}
          onOpen={onOpenDraft}
          onSettled={(record) => void drafts.settleAnswers(record)}
        />
      </Card>
    </Stack>
  );
}
