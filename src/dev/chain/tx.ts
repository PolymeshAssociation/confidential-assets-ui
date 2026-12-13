/**
 * Submitting extrinsics in chain tests, through the app's own `signAndWatch` (so the tests
 * exercise the same outcome mapping as the UI).
 */

import { waitForFinalizedBlock } from '@/services/confidential/finalizedBlock';
import { signAndWatch } from '@/services/transaction/submit';
import type {
  SignedInfo,
  TransactionResult,
} from '@/services/transaction/types';
import type { ApiPromise } from '@polkadot/api';
import type { Signer, SubmittableExtrinsic } from '@polkadot/api/types';
import type { ISubmittableResult } from '@polkadot/types/types';
import type { KeyringPair } from './accounts';

type Tx = SubmittableExtrinsic<'promise', ISubmittableResult>;

/**
 * How long a send waits: until the extrinsic is in a block, or until that block is finalized.
 * Setup waits for `'inBlock'` (the next transaction is validated against the best block, so
 * it sees the change); anything whose finality is under test waits for `'finalized'`.
 */
export type WaitFor = 'inBlock' | 'finalized';

/**
 * Signs `tx` with `pair` through `signAndWatch` and waits until it is finalized, or with
 * `waitFor: 'inBlock'` until it is in a block. Rejects with a `TransactionError` for a refusal
 * (at once, in either mode) or an unknown outcome. In `'inBlock'` mode the result is the
 * in-block one, and `signAndWatch` keeps watching in the background until finality.
 */
export function sendAs(
  api: ApiPromise,
  pair: KeyringPair,
  tx: Tx,
  onSigned?: (info?: SignedInfo) => void,
  waitFor: WaitFor = 'finalized',
): Promise<TransactionResult> {
  if (waitFor === 'finalized') {
    return signAndWatch({ tx, polkadotApi: api, account: pair, onSigned });
  }
  return new Promise<TransactionResult>((resolve, reject) => {
    // A refusal in the block rejects `signAndWatch` itself; a later rejection (e.g. the
    // connection closing before finality) is ignored once this has resolved.
    signAndWatch({
      tx,
      polkadotApi: api,
      account: pair,
      onSigned,
      onInBlock: (info) => {
        if (info.error) return;
        resolve({
          txHash: info.txHash,
          blockHash: info.blockHash,
          blockNumber: info.blockNumber ?? 0,
          txIndex: info.txIndex ?? 0,
          events: info.events,
          signer: pair.address,
        });
      },
    }).then(resolve, reject);
  });
}

/**
 * A `submitTransaction` for the confidential services, signing with `pair` (the services'
 * `submitTransaction` parameter shape).
 */
export function submitterFor(api: ApiPromise, pair: KeyringPair) {
  return ({
    tx,
    onSigned,
  }: {
    tx: Tx;
    tag: string;
    onSigned?: (info?: SignedInfo) => void;
  }) => sendAs(api, pair, tx, onSigned);
}

/**
 * A polkadot.js `Signer` backed by a keyring pair: the wallet path of `signAndWatch`, where the
 * signer sees the payload (with its era and signing block) as a browser wallet does.
 */
function signerFor(api: ApiPromise, pair: KeyringPair): Signer {
  return {
    signPayload: async (payload) => ({
      id: 1,
      signature: api.registry
        .createType('ExtrinsicPayload', payload, { version: payload.version })
        .sign(pair).signature,
    }),
  };
}

/**
 * As `submitterFor`, but signing through `signerFor`, so `onSigned` gets the era's end
 * (`SignedInfo.mortalUntilBlock`) as it does with a browser wallet.
 */
export function walletSubmitterFor(api: ApiPromise, pair: KeyringPair) {
  return ({
    tx,
    onSigned,
  }: {
    tx: Tx;
    tag: string;
    onSigned?: (info?: SignedInfo) => void;
  }) =>
    signAndWatch({
      tx,
      polkadotApi: api,
      account: pair.address,
      signer: signerFor(api, pair),
      onSigned,
    });
}

/** Resolves with the finalized block number once the finalized head is at or past `blockNumber`. */
export function waitForFinalized(
  api: ApiPromise,
  blockNumber: number,
  timeoutMs = 120_000,
): Promise<number> {
  return waitForFinalizedBlock(api, blockNumber, timeoutMs);
}
