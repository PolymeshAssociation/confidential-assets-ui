/**
 * Sign, send and watch an extrinsic until it is finalized.
 *
 * Shared by the TransactionProvider (browser wallet) and the chain tests (keyring pairs). It
 * resolves with the finalized result of a successful extrinsic, and rejects with a
 * `TransactionError` whose `submission` says how far the extrinsic got, so callers can map
 * the failure to a `TxOutcome`.
 */

import type { ApiPromise, SubmittableResult } from '@polkadot/api';
import type { Signer, SubmittableExtrinsic } from '@polkadot/api/types';
import type { EventRecord } from '@polkadot/types/interfaces';
import type {
  IKeyringPair,
  ISubmittableResult,
  Registry,
  SignerPayloadJSON,
} from '@polkadot/types/types';
import { hexToNumber } from '@polkadot/util';
import {
  TransactionError,
  classifySendError,
  extrinsicFailure,
  isUserRejection,
} from './outcome';
import type { SignedInfo, TransactionResult } from './types';

export interface InBlockInfo {
  txHash: string;
  blockHash: string;
  blockNumber?: number;
  txIndex?: number;
  events: EventRecord[];
  /** The dispatch error message if the extrinsic failed. */
  error?: string;
}

export interface SignAndWatchParams {
  tx: SubmittableExtrinsic<'promise', ISubmittableResult>;
  polkadotApi: ApiPromise;
  /** A local keyring pair, or an address signed for by `signer`. */
  account: string | IKeyringPair;
  signer?: Signer;
  /**
   * The wallet signed and the extrinsic is about to be sent: called before anything is sent,
   * so the caller can record that the transaction may land from here (e.g. persist a pending
   * state as "sent"). If it throws, nothing is sent and the failure is `notSent`. A local
   * keyring pair signs inside `signAndSend`, so for it this is called before `signAndSend`,
   * with no info. For a wallet's `signPayload`, `info.mortalUntilBlock` is the era's end.
   */
  onSigned?: (info?: SignedInfo) => void;
  /** The extrinsic is in the transaction pool. */
  onReady?: (txHash: string) => void;
  /** The extrinsic is in a block (called before the promise rejects for a failure). */
  onInBlock?: (info: InBlockInfo) => void;
}

/**
 * The era death of a payload about to be signed: `ExtrinsicEra.death(blockNumber)`, the first
 * block at which the signed extrinsic can no longer be included. `payload.blockNumber` is the
 * signing header polkadot.js built the era from, so this is exact. An immortal era (or a payload
 * without one) gives `{}`.
 */
export function mortalityOfPayload(
  payload: Pick<SignerPayloadJSON, 'era' | 'blockNumber'>,
  registry: Registry,
): SignedInfo {
  if (!payload.era || !payload.blockNumber) return {};
  const era = registry.createType('ExtrinsicEra', payload.era);
  if (!era.isMortalEra) return {};
  return {
    mortalUntilBlock: era.asMortalEra.death(hexToNumber(payload.blockNumber)),
  };
}

/** Thrown by a tracked signer when the signature arrives after the submission settled. */
const ABANDONED_SIGNATURE_MESSAGE =
  'The transaction was abandoned before it was signed, so the signature is not used.';

/**
 * Wraps a signer to report the signature (`onSigned`) before polkadot.js sends the extrinsic.
 * A signature that arrives once the submission has settled (e.g. it failed as `notSent` when the
 * node disconnected while the wallet prompt was open, and the caller has moved on) is refused:
 * the wrapper throws, so `signAndSend` rejects before anything is sent.
 */
function trackSigning(
  signer: Signer,
  onSigned: (info: SignedInfo) => void,
  isSettled: () => boolean,
  registry: Registry | undefined,
): Signer {
  const tracked: Signer = {};
  if (signer.signPayload) {
    const signPayload = signer.signPayload.bind(signer);
    tracked.signPayload = async (payload) => {
      const result = await signPayload(payload);
      if (isSettled()) throw new Error(ABANDONED_SIGNATURE_MESSAGE);
      onSigned(registry ? mortalityOfPayload(payload, registry) : {});
      return result;
    };
  }
  if (signer.signRaw) {
    const signRaw = signer.signRaw.bind(signer);
    tracked.signRaw = async (raw) => {
      const result = await signRaw(raw);
      if (isSettled()) throw new Error(ABANDONED_SIGNATURE_MESSAGE);
      onSigned({});
      return result;
    };
  }
  if (signer.update) tracked.update = signer.update.bind(signer);
  return tracked;
}

export function signAndWatch(
  params: SignAndWatchParams,
): Promise<TransactionResult> {
  const { tx, polkadotApi, account, signer, onSigned, onReady, onInBlock } =
    params;

  const signerAddress = typeof account === 'string' ? account : account.address;

  return new Promise<TransactionResult>((resolve, reject) => {
    // A keyring pair signs locally, before anything can be refused by a wallet.
    let signed = typeof account !== 'string';
    let settled = false;
    let unsub: (() => void) | undefined;
    let inBlockEvents: EventRecord[] | undefined;

    const onDisconnected = () => {
      // Before the signature exists nothing can have been sent.
      fail(
        new TransactionError(
          signed
            ? {
                stage: 'lost',
                error:
                  'Connection to the node closed before the transaction was finalized',
              }
            : {
                stage: 'notSent',
                error:
                  'Connection to the node closed before the transaction was signed',
              },
        ),
      );
    };

    const cleanup = () => {
      polkadotApi.off('disconnected', onDisconnected);
      unsub?.();
    };

    function fail(error: TransactionError) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    }

    function succeed(result: TransactionResult) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    }

    polkadotApi.on('disconnected', onDisconnected);

    // `onSigned` runs first: if it throws, the signer throws, nothing is sent and `signed`
    // stays false, so the failure is `notSent`.
    const options = signer
      ? {
          signer: trackSigning(
            signer,
            (info) => {
              onSigned?.(info);
              signed = true;
            },
            () => settled,
            polkadotApi.registry,
          ),
        }
      : {};

    if (!signer && onSigned) {
      try {
        onSigned();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        fail(new TransactionError({ stage: 'notSent', error: message }));
        return;
      }
    }

    const callback = (result: SubmittableResult) => {
      if (settled) return;
      const { events, status } = result;
      const txHash = result.txHash.toString();
      const blockNumber = result.blockNumber?.toNumber();
      const txIndex = result.txIndex;

      try {
        if (status.isReady) onReady?.(txHash);

        if (status.isInBlock) {
          const blockHash = status.asInBlock.toString();
          const error = extrinsicFailure(events, polkadotApi);
          inBlockEvents = events;
          onInBlock?.({
            txHash,
            blockHash,
            blockNumber,
            txIndex,
            events,
            error,
          });
          // Trade-off: a dispatch error in a block that is not finalized yet is reported as a
          // refusal at once instead of waiting for finality. It is marked `finalized: false`:
          // the caller discards its pending update but shelves it (`settleRecord`), because if
          // that block were retracted the extrinsic could still succeed on another fork. The
          // state check then restores and commits the shelved update if its commitment turns up
          // as a leaf (rule A2). A refusal seen at finality is final and nothing is shelved.
          if (error !== undefined) {
            fail(
              new TransactionError(
                { stage: 'included', events, error, finalized: false },
                error,
              ),
            );
            return;
          }
        }

        if (status.isFinalized) {
          const error = extrinsicFailure(events, polkadotApi);
          if (error !== undefined) {
            fail(
              new TransactionError({ stage: 'included', events, error }, error),
            );
            return;
          }
          succeed({
            txHash,
            blockHash: status.asFinalized.toString(),
            blockNumber: blockNumber ?? 0,
            txIndex: txIndex ?? 0,
            events,
            signer: signerAddress,
          });
          return;
        }

        if (
          status.isDropped ||
          status.isInvalid ||
          status.isUsurped ||
          status.isFinalityTimeout
        ) {
          fail(
            new TransactionError({
              stage: 'lost',
              error: inBlockEvents
                ? `Transaction was in a block but not finalized (${status.type})`
                : `Transaction ${status.type.toLowerCase()} before it was in a block`,
            }),
          );
        }
      } catch (err) {
        fail(
          new TransactionError({
            stage: 'lost',
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    };

    tx.signAndSend(account, options, callback)
      .then((unsubscribe) => {
        unsub = unsubscribe;
        if (settled) unsubscribe();
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        const stage = classifySendError(message, signed);
        fail(
          new TransactionError(
            stage === 'notSent'
              ? {
                  stage,
                  error: message,
                  userRejected: !signed && isUserRejection(message),
                }
              : { stage, error: message },
            message,
          ),
        );
      });
  });
}
