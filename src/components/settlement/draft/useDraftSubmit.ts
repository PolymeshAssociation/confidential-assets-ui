/** A draft's status line, a submit's error notice and its progress: shared by the draft and bundle dialogs. */
import { instantSettlementRefusalNotice } from '@/context/settlement/instantSettlementRefusal';
import type { SubmitDraftOutput } from '@/context/settlement/types';
import { SignerChangedError } from '@/context/transaction';
import { usePolymesh } from '@/hooks/usePolymesh';
import type {
  OpenedDraft,
  SubmitBundleStep,
} from '@/services/confidential/settlement';
import {
  BundleIncompleteError,
  BundleRefusedLocallyError,
  InstantSettlementRefusedError,
  SettlementOutcomeUnknownError,
} from '@/services/confidential/settlement';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { sameAccount } from '@/utils/sameAccount';
import { useCallback, useState } from 'react';
import {
  ALREADY_ON_CHAIN,
  DRAFT_TOO_OLD,
  STEP_SUBMIT_CHECKING,
  partyStateSpent,
  stepBundling,
  stepSigning,
} from '../draftCopy';

/** The wallet's name for an address, else the address. */
export function useAccountName() {
  const { accounts } = usePolymesh();
  return useCallback(
    (address: string) =>
      accounts.find((a) => sameAccount(a.address, address))?.name ?? address,
    [accounts],
  );
}

/** What to show for a failed submit, by error class (never by message). */
export function submitErrorNotice(err: unknown): {
  color: 'red' | 'yellow';
  title: string;
  message: string;
} {
  if (err instanceof BundleRefusedLocallyError) {
    const message =
      err.reason === 'partyStateSpent'
        ? partyStateSpent(err.legId!, err.role!)
        : err.reason === 'expired'
          ? DRAFT_TOO_OLD
          : err.reason === 'alreadyOnChain'
            ? ALREADY_ON_CHAIN
            : err.message;
    return { color: 'yellow', title: 'Nothing sent', message };
  }
  if (err instanceof BundleIncompleteError) {
    return {
      color: 'yellow',
      title: 'Nothing sent',
      message: `${err.message} (${err.detail})`,
    };
  }
  if (err instanceof InstantSettlementRefusedError) {
    return {
      color: 'red',
      title: 'Refused by the chain',
      message: instantSettlementRefusalNotice(
        err.dispatchError,
        getErrorMessage(err),
        { draft: true },
      ).message,
    };
  }
  if (err instanceof SettlementOutcomeUnknownError) {
    return {
      color: 'yellow',
      title: 'Outcome unknown',
      message: `${getErrorMessage(err)} Transfer ${err.settlementRef}. Every party keeps its proof handed over until the chain shows it.`,
    };
  }
  if (err instanceof SignerChangedError || isPasswordEntryCancelled(err)) {
    return {
      color: 'yellow',
      title: 'Nothing sent',
      message: getErrorMessage(err),
    };
  }
  return { color: 'red', title: 'Not sent', message: getErrorMessage(err) };
}

/** A submit's progress text, result and error. */
export function useDraftSubmit(submitterName: string) {
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [result, setResult] = useState<SubmitDraftOutput | null>(null);
  const [error, setError] = useState<ReturnType<
    typeof submitErrorNotice
  > | null>(null);
  const onStep = useCallback(
    (proofCount: number) => (s: SubmitBundleStep) =>
      setStep(
        s === 'checking'
          ? STEP_SUBMIT_CHECKING
          : s === 'bundling'
            ? stepBundling(proofCount)
            : stepSigning(submitterName),
      ),
    [submitterName],
  );
  const run = useCallback(
    async (
      proofCount: number,
      go: (onStep: (s: SubmitBundleStep) => void) => Promise<SubmitDraftOutput>,
    ) => {
      setBusy(true);
      setError(null);
      try {
        setResult(await go(onStep(proofCount)));
      } catch (err) {
        console.error('[Settlement drafts] Submit failed:', err);
        setError(submitErrorNotice(err));
      } finally {
        setBusy(false);
        setStep('');
      }
    },
    [onStep],
  );
  return { busy, step, result, error, run };
}

/** Open, Settled (the chain says `Finalized`), Expired, or the chain's own status. */
export function draftStatus(
  opened: Pick<OpenedDraft, 'onChain' | 'expiresAtMs'>,
  now = Date.now(),
): { label: string; color: string } {
  if (opened.onChain === 'Finalized')
    return { label: 'Settled', color: 'green' };
  if (opened.onChain !== 'absent')
    return { label: `On chain: ${opened.onChain}`, color: 'blue' };
  if (opened.expiresAtMs === null || Number(opened.expiresAtMs) <= now)
    return { label: 'Expired', color: 'gray' };
  return { label: 'Open', color: 'yellow' };
}
