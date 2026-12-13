/**
 * DartApi: what a proof service needs from the holder of the account's keys.
 *
 * In the browser it is the DART worker (`dartWorkerClient.ts`): the keys never exist on the
 * page. In Node (chain tests, integrators without a worker) it is the same handler run in
 * process (`dartDirect.ts`). Both send the same requests (`src/workers/dartProtocol.ts`).
 */

import type {
  CurveTreePathInputs,
  DartOp,
  DartOps,
  DecryptedLegValues,
  Did,
  HistoryAppliedRow,
  HistoryUpdateInput,
  KeyHolderLegResult,
  LegScanResult,
  LegStateProofKind,
  PartyDecryption,
  PendingStateProof,
  PublicKeysHex,
  WireError,
} from '@/workers/dartProtocol';
import type { BalanceLike, LegCheck, LegRef } from '@polymesh/dart-wasm';

export { MAX_KEY_HOLDER_LEGS } from '@/workers/dartProtocol';
export type {
  CurveTreePathInputs,
  DecryptedLegValues,
  Did,
  HistoryAppliedRow,
  HistoryUpdateInput,
  KeyHolderLegResult,
  LegScanResult,
  LegStateProofKind,
  PartyDecryption,
  PendingStateProof,
  PublicKeysHex,
} from '@/workers/dartProtocol';

/** The calls that need no keys: they work while the keys are locked. */
export interface DartKeylessApi {
  /** Builds an account leaf path with root (`AccountLeafPathAndRoot` bytes). */
  accountLeafPath(
    args: CurveTreePathInputs,
  ): Promise<{ pathBytes: Uint8Array }>;
  /** Builds an asset leaf path (`AssetLeafPath` bytes). */
  assetLeafPath(args: CurveTreePathInputs): Promise<{ pathBytes: Uint8Array }>;
  /** `SettlementBuilder(...).build(submitter?)`, with each leg's encrypted bytes. */
  settlementProof(
    args: DartOps['settlementProof']['args'],
  ): Promise<DartOps['settlementProof']['result']>;
  /** `SettlementProof.fromHex`: a draft's settlement proof, with each leg's encrypted bytes. */
  readSettlementProof(
    args: DartOps['readSettlementProof']['args'],
  ): Promise<DartOps['readSettlementProof']['result']>;
  /** The public values of one instant sender, receiver or mediator proof, from its hex. */
  readInstantProof(
    args: DartOps['readInstantProof']['args'],
  ): Promise<DartOps['readInstantProof']['result']>;
  /** `InstantSettlementProof.fromHex`: a bundle's reference and leg count. */
  readInstantSettlementProof(
    args: DartOps['readInstantSettlementProof']['args'],
  ): Promise<DartOps['readInstantSettlementProof']['result']>;
  /** `InstantSettlementProofBuilder`: bundles the proofs of an instant settlement. */
  instantSettlementProof(
    args: DartOps['instantSettlementProof']['args'],
  ): Promise<DartOps['instantSettlementProof']['result']>;
}

/**
 * What a proof service needs: one method per library call. The keyed methods below are bound
 * to one unlocked account: after a lock, or an unlock of other keys, they reject with
 * `Locked`. The keyless ones (`DartKeylessApi`) always work.
 */
export interface DartApi extends DartKeylessApi {
  /** The unlocked account's public keys. */
  publicKeys(): Promise<PublicKeysHex>;
  /** `keys.accountRegistrationProof(did)`, as hex. */
  accountRegistrationProof(args: { did: Did }): Promise<{ proofHex: string }>;
  /** `keys.accountAssetRegistration(assetId, did)`: its batched proof and its state's bytes. */
  accountAssetRegistration(args: {
    assetId: number;
    did: Did;
  }): Promise<{ proofHex: string; stateBytes: Uint8Array }>;
  /** `state.assetMintingProof(keys, path, did, amount)`, and the state after it. */
  assetMintingProof(args: {
    stateBytes: Uint8Array;
    pathBytes: Uint8Array;
    did: Did;
    amount: bigint;
  }): Promise<PendingStateProof>;
  /**
   * One of the state's leg proofs (`kind`), and the state after it. `submitter` only with an
   * instant kind, for a bundle signed by that account (`BadRequest` otherwise).
   */
  legStateProof(args: {
    kind: LegStateProofKind;
    stateBytes: Uint8Array;
    pathBytes: Uint8Array;
    legRef: LegRef;
    legBytes: Uint8Array;
    check: LegCheck;
    submitter?: string;
  }): Promise<PendingStateProof>;
  /**
   * `keys.mediatorAffirmationProof(legRef, leg, accept, check, submitter?)`, as hex. A
   * `submitter` (a bundle) only with `accept: true`.
   */
  mediatorAffirmationProof(args: {
    legRef: LegRef;
    legBytes: Uint8Array;
    accept: boolean;
    check: LegCheck;
    submitter?: string;
  }): Promise<{ proofHex: string }>;
  /** `leg.tryDecrypt(keys)`; `null` when the account is neither sender nor receiver. */
  decryptLegAsParty(args: {
    legBytes: Uint8Array;
  }): Promise<PartyDecryption | null>;
  /**
   * For each leg: `leg.identifyRole(keys)` (sender or receiver) and
   * `leg.mediatorIndex(encryptionKeyPair, accountPublicKey)`, without decrypting amounts. A
   * leg that can't be read gives `{ ok: false, code }`. At most 200 legs per call.
   */
  scanLegs(args: { legs: Uint8Array[] }): Promise<{ results: LegScanResult[] }>;
  /**
   * `keys.deriveAccountAssetState(assetId, did, counter)` (the registration state, re-derived
   * from the keys), its `commitment()` and `upcomingNullifiers(lookahead)`.
   */
  historyStart(args: {
    assetId: number;
    did: Did;
    counter?: number;
    lookahead: number;
  }): Promise<{
    stateBytes: Uint8Array;
    commitment: string;
    nullifiers: string[];
  }>;
  /**
   * Replays observed updates on a committed state with `state.applyObservedTransition`, each
   * leg amount from `leg.tryDecrypt(keys)`. Stops at the first refused update (`stoppedAt`,
   * with the library's code, or `NotAParty`); every applied update reproduced the chain's
   * commitment.
   */
  historyApply(args: {
    stateBytes: Uint8Array;
    updates: HistoryUpdateInput[];
    lookahead: number;
  }): Promise<{
    stateBytes: Uint8Array;
    applied: HistoryAppliedRow[];
    stoppedAt?: { index: number; code: string };
    balance: bigint;
    counter: number;
    commitment: string;
    nullifiers: string[];
  }>;
  /**
   * For each leg: `identifyRole`, `mediatorIndex` and `tryDecryptAsMediatorOrAuditor` with the
   * account public key as `affirmationKey` and the bounds given. `AmountMismatch` is
   * `read: 'over-limit'`; any other library error is that leg's `{ ok: false, code }`. At most
   * `MAX_KEY_HOLDER_LEGS` (50) legs per call.
   */
  readLegsAsKeyHolder(args: {
    legs: Uint8Array[];
    maxAmount: BalanceLike | null;
    maxAssetId: number | null;
  }): Promise<{ results: KeyHolderLegResult[] }>;
  /** `leg.tryDecryptAsMediatorOrAuditor(...)`; `null` when the key can't decrypt it. */
  decryptLegAsKeyHolder(args: {
    legBytes: Uint8Array;
    maxAmount: BalanceLike | null;
    maxAssetId?: number | null;
  }): Promise<DecryptedLegValues | null>;
}

export type DartWorkerErrorCode =
  | 'Locked'
  | 'WorkerCrashed'
  | 'WorkerInitFailed'
  | 'BadRequest'
  | 'Internal';

/** The user copy of each `DartWorkerError` code (`Internal` and `BadRequest` carry the worker's). */
export const DART_WORKER_MESSAGES = {
  Locked: 'The confidential keys were locked. Unlock and try again.',
  WorkerCrashed:
    'The proof worker stopped unexpectedly (the device may be out of memory). Unlock and try again.',
  WorkerInitFailed:
    'The proof worker could not start. Reload the page and try again.',
} as const;

/** An error of the worker or its transport (not of the library: those are `DartWasmError`s). */
export class DartWorkerError extends Error {
  readonly code: DartWorkerErrorCode;
  constructor(code: DartWorkerErrorCode, message: string) {
    super(message);
    this.name = 'DartWorkerError';
    this.code = code;
  }
}

/** A `DartWorkerError` with its code's standard copy. */
export function dartWorkerError(
  code: keyof typeof DART_WORKER_MESSAGES,
): DartWorkerError {
  return new DartWorkerError(code, DART_WORKER_MESSAGES[code]);
}

const WORKER_CODES: ReadonlySet<string> = new Set<DartWorkerErrorCode>([
  'Locked',
  'WorkerCrashed',
  'WorkerInitFailed',
  'BadRequest',
  'Internal',
]);

/**
 * The page's error for a wire error: a `DartWasmError`-shaped `Error` (`isDartError` is true
 * for it; match on `code`) or a `DartWorkerError`.
 */
export function fromWireError(error: WireError): Error {
  if (error.name === 'DartWasmError') {
    return Object.assign(new Error(error.message), {
      name: 'DartWasmError',
      code: error.code,
      ...(error.dispatchError !== undefined
        ? { dispatchError: error.dispatchError }
        : {}),
    });
  }
  if (error.code === 'Locked') return dartWorkerError('Locked');
  const code = WORKER_CODES.has(error.code)
    ? (error.code as DartWorkerErrorCode)
    : 'Internal';
  return new DartWorkerError(code, error.message);
}

/**
 * Checks that the worker holds the keys of `accountPublicKey` (another key may have been
 * selected since the caller started).
 * @throws Error with `message` when it holds another account's keys
 */
export async function assertWorkerHolds(
  dart: Pick<DartApi, 'publicKeys'>,
  accountPublicKey: string,
  message: string,
): Promise<void> {
  const keys = await dart.publicKeys();
  if (keys.accountPublicKey !== accountPublicKey) throw new Error(message);
}

/** Sends one op over a transport and resolves with its result. */
export type DartCall = <K extends DartOp>(
  op: K,
  args: DartOps[K]['args'],
) => Promise<DartOps[K]['result']>;

/**
 * The typed methods over a transport. `session()` is read at each keyed call; `null` rejects
 * that call with `Locked` without sending. `settlementProof` and the two path builders are never
 * keyed.
 */
export function createDartApi(
  call: DartCall,
  session: () => number | null,
): DartApi {
  const keyed = <K extends DartOp>(
    op: K,
    args: Omit<DartOps[K]['args'], 'session'>,
  ): Promise<DartOps[K]['result']> => {
    const current = session();
    if (current === null) return Promise.reject(dartWorkerError('Locked'));
    return call(op, { ...args, session: current } as DartOps[K]['args']);
  };
  return {
    publicKeys: () => keyed('publicKeys', {}),
    accountRegistrationProof: (args) => keyed('accountRegistrationProof', args),
    accountAssetRegistration: (args) => keyed('accountAssetRegistration', args),
    assetMintingProof: (args) => keyed('assetMintingProof', args),
    legStateProof: (args) => keyed('legStateProof', args),
    mediatorAffirmationProof: (args) => keyed('mediatorAffirmationProof', args),
    decryptLegAsParty: (args) => keyed('decryptLegAsParty', args),
    decryptLegAsKeyHolder: (args) => keyed('decryptLegAsKeyHolder', args),
    scanLegs: (args) => keyed('scanLegs', args),
    readLegsAsKeyHolder: (args) => keyed('readLegsAsKeyHolder', args),
    historyStart: (args) => keyed('historyStart', args),
    historyApply: (args) => keyed('historyApply', args),
    accountLeafPath: (args) => call('accountLeafPath', args),
    assetLeafPath: (args) => call('assetLeafPath', args),
    settlementProof: (args) => call('settlementProof', args),
    instantSettlementProof: (args) => call('instantSettlementProof', args),
    readSettlementProof: (args) => call('readSettlementProof', args),
    readInstantProof: (args) => call('readInstantProof', args),
    readInstantSettlementProof: (args) =>
      call('readInstantSettlementProof', args),
  };
}
