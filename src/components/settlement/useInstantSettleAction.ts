/**
 * Runs "Settle instantly" for a transfer form: the progress line, the result, and what to show
 * after an attempt that did not settle. The form keeps its own steps.
 */

import { instantSettlementRefusalNotice } from '@/context/settlement/instantSettlementRefusal';
import type {
  CreateSettlementInput,
  SettleInstantlyOutput,
} from '@/context/settlement/types';
import { SignerChangedError } from '@/context/transaction';
import { useSettlement } from '@/hooks/useSettlement';
import {
  InstantSettlementRefusedError,
  SettlementOutcomeUnknownError,
} from '@/services/confidential/settlement';
import { getErrorMessage, isPasswordEntryCancelled } from '@/utils/error';
import { useCallback, useState } from 'react';
import type { NameOf } from './instantSettleCopy';
import { instantStepText } from './instantSettleCopy';

/** A line under the offer after an attempt that sent nothing, or that is worth repeating. */
export interface InstantSettleNotice {
  kind: 'cancelled' | 'signerChanged' | 'rebuild';
  message: string;
}

export interface InstantSettleCallbacks {
  /** The form moves to its processing step. */
  onStart: () => void;
  onProgress: (message: string) => void;
  /** Settled: the form moves to its completion step. */
  onSettled: (result: SettleInstantlyOutput) => void;
  /** The outcome is unknown: the form shows `OutcomeUnknownNotice`. */
  onUnknown: (settlementRef: string) => void;
  /** Anything else: the form goes back to its first step (the provider showed the error). */
  onFailed: () => void;
}

export function useInstantSettleAction() {
  const { settleInstantly } = useSettlement();
  const [result, setResult] = useState<SettleInstantlyOutput | null>(null);
  const [notice, setNotice] = useState<InstantSettleNotice | null>(null);

  const start = useCallback(
    async (
      input: CreateSettlementInput,
      copy: { nameOf: NameOf; signer: string },
      callbacks: InstantSettleCallbacks,
    ) => {
      setNotice(null);
      setResult(null);
      callbacks.onStart();
      try {
        const out = await settleInstantly({
          ...input,
          onStep: (step) =>
            callbacks.onProgress(
              instantStepText(step, copy.nameOf, copy.signer),
            ),
        });
        setResult(out);
        callbacks.onSettled(out);
      } catch (err) {
        if (err instanceof SettlementOutcomeUnknownError) {
          callbacks.onUnknown(err.settlementRef);
          return;
        }
        if (isPasswordEntryCancelled(err)) {
          setNotice({
            kind: 'cancelled',
            message: 'Cancelled. Nothing was sent and no saved state changed.',
          });
        } else if (err instanceof SignerChangedError) {
          setNotice({ kind: 'signerChanged', message: getErrorMessage(err) });
        } else if (err instanceof InstantSettlementRefusedError) {
          const refusal = instantSettlementRefusalNotice(
            err.dispatchError,
            getErrorMessage(err),
          );
          if (refusal.effect === 'rebuild') {
            setNotice({ kind: 'rebuild', message: refusal.message });
          }
        }
        callbacks.onFailed();
      }
    },
    [settleInstantly],
  );

  const reset = useCallback(() => {
    setResult(null);
    setNotice(null);
  }, []);

  return { result, notice, start, reset };
}
