/**
 * The messages between the page and the DART worker (`dart.worker.ts`).
 *
 * The worker holds the unlocked `AccountKeys` of one account and nothing else. The page sends
 * an encrypted key file and its password at unlock, and afterwards only public inputs (state
 * bytes, curve tree paths, encrypted legs). It gets back proofs, public keys, key files and
 * state bytes. All 64-bit values cross as `bigint`; nothing is stringified to cross.
 *
 * Imports in `src/workers/**` are relative or from `@polymesh/dart-wasm`: no `@/` alias, no
 * `@polkadot/*`, no React. This keeps the worker chunk small and independent of the page.
 */

import type {
  BalanceLike,
  LegCheck,
  LegRef,
  LegRole,
  TransitionKind,
} from '@polymesh/dart-wasm';

/** A Polymesh identity: 32 bytes, as `0x` hex or bytes. */
export type Did = string | Uint8Array;

/** An account's public keys, as `0x` hex (`AccountPublicKeys.toJs()`). */
export interface PublicKeysHex {
  accountPublicKey: string;
  encryptionPublicKey: string;
}

/** The `AccountAssetState` proof builders that spend the state for a settlement leg. */
export type LegStateProofKind =
  | 'senderAffirmation'
  | 'receiverAffirmation'
  | 'senderRevertAffirmation'
  | 'senderCounterUpdate'
  | 'receiverClaim'
  | 'instantSenderAffirmation'
  | 'instantReceiverAffirmation'
  | 'receiverRevertAffirmation';

/** What each leg proof kind is on chain and what it does to the balance. */
export interface LegProofKindInfo {
  /** The `confidentialAssets` call that submits it. */
  call: string;
  /** The `TransitionKind` it leaves pending, as `AccountStateUpdated` names it. */
  transition: TransitionKind;
  /** Built for a submitter: an affirmation inside an `executeInstantSettlement` bundle. */
  takesSubmitter: boolean;
  /** The update moves the leg's amount (an amountless one is replayed without its leg). */
  movesAmount: boolean;
  /** Which way the amount moves the balance; `null` when it moves none. */
  direction: 'in' | 'out' | null;
}

/**
 * The one table of the leg proof kinds. The proof kind, the call and the transition are three
 * names of one thing (`senderCounterUpdate`, `senderUpdateCounter`, `SenderUpdateCounter`).
 */
export const LEG_PROOF_KINDS = {
  senderAffirmation: {
    call: 'senderAffirmation',
    transition: 'SenderAffirmation',
    takesSubmitter: false,
    movesAmount: true,
    direction: 'out',
  },
  receiverAffirmation: {
    call: 'receiverAffirmation',
    transition: 'ReceiverAffirmation',
    takesSubmitter: false,
    movesAmount: false,
    direction: null,
  },
  senderRevertAffirmation: {
    call: 'senderRevertAffirmation',
    transition: 'SenderRevertAffirmation',
    takesSubmitter: false,
    movesAmount: true,
    direction: 'in',
  },
  senderCounterUpdate: {
    call: 'senderUpdateCounter',
    transition: 'SenderUpdateCounter',
    takesSubmitter: false,
    movesAmount: false,
    direction: null,
  },
  receiverClaim: {
    call: 'receiverClaim',
    transition: 'ReceiverClaim',
    takesSubmitter: false,
    movesAmount: true,
    direction: 'in',
  },
  instantSenderAffirmation: {
    call: 'instantSenderAffirmation',
    transition: 'InstantSenderAffirmation',
    takesSubmitter: true,
    movesAmount: true,
    direction: 'out',
  },
  instantReceiverAffirmation: {
    call: 'instantReceiverAffirmation',
    transition: 'InstantReceiverAffirmation',
    takesSubmitter: true,
    movesAmount: true,
    direction: 'in',
  },
  receiverRevertAffirmation: {
    call: 'receiverRevertAffirmation',
    transition: 'ReceiverRevertAffirmation',
    takesSubmitter: false,
    movesAmount: false,
    direction: null,
  },
} as const satisfies Record<LegStateProofKind, LegProofKindInfo>;

/** The `confidentialAssets` call of a leg proof kind. */
export type LegProofCall = (typeof LEG_PROOF_KINDS)[LegStateProofKind]['call'];

const LEG_PROOF_KIND_LIST = Object.keys(LEG_PROOF_KINDS) as LegStateProofKind[];

/** The kinds built for a submitter (an affirmation in an instant settlement bundle). */
export const SUBMITTER_KINDS: ReadonlySet<LegStateProofKind> = new Set(
  LEG_PROOF_KIND_LIST.filter((k) => LEG_PROOF_KINDS[k].takesSubmitter),
);

/** The update kinds (transitions) that move no amount: their leg is not needed to replay them. */
export const AMOUNTLESS_KINDS: ReadonlySet<string> = new Set(
  LEG_PROOF_KIND_LIST.filter((k) => !LEG_PROOF_KINDS[k].movesAmount).map(
    (k) => LEG_PROOF_KINDS[k].transition,
  ),
);

/** Every transition an account state update can have: minting and the leg proofs. */
export const TRANSITION_KINDS: ReadonlySet<string> = new Set([
  'AssetMinting',
  ...LEG_PROOF_KIND_LIST.map((k) => LEG_PROOF_KINDS[k].transition),
]);

/** The leg proof kind of a transition, or `undefined` (minting, a registration, unknown). */
export function legProofKindOfTransition(
  transition: string,
): LegStateProofKind | undefined {
  return LEG_PROOF_KIND_LIST.find(
    (k) => LEG_PROOF_KINDS[k].transition === transition,
  );
}

/** A party of a leg: the side that holds an account state for it. */
export type PartyRole = 'sender' | 'receiver';

/**
 * A role that affirms a leg: a party or a mediator. Also the role of a proof in an instant
 * settlement bundle or a draft. (The library's `LegRole` is another union: the capitalised
 * roles a decrypted leg reports, auditor included.)
 */
export type AffirmRole = PartyRole | 'mediator';

/** A leg party as the chain's `LegParty` names it (a mediator holds no account state). */
export type LegParty = 'Sender' | 'Receiver';

/** A proof that left a pending update in the state. */
export interface PendingStateProof {
  proofHex: string;
  transition: { kind: TransitionKind; rootBlock: number };
  /**
   * What the proof says it does, as the extrinsic publishes it: `proof.nullifier()` (the state
   * it spends) and `proof.updatedCommitment()` (the leaf the chain inserts on success). Public
   * values, kept apart from `transition`, whose shape is stored in a pending record.
   */
  publicValues: { nullifier: string; updatedCommitment: string };
  /** `state.toBytes()` after the proof: it holds the pending update. */
  stateBytes: Uint8Array;
}

/** The plain values of a decrypted `SettlementLeg`. */
export interface DecryptedLegValues {
  role: LegRole;
  roleIndex?: number;
  /** Sender encryption key (hex), `undefined` when the leg hides it. */
  sender?: string;
  /** Receiver encryption key (hex), `undefined` when the leg hides it. */
  receiver?: string;
  assetId: number;
  amount: bigint;
}

/** A leg decrypted as its sender or receiver (`tryDecrypt`). */
export interface PartyDecryption {
  leg: DecryptedLegValues;
  /** `mediatorIndex(encryptionKeyPair, accountPublicKey)`: a party that also mediates. */
  mediatorIndex?: number;
  /** The account's encryption public key (hex), to spot a self-transfer. */
  ownEncryptionKey: string;
}

/**
 * What a curve tree leaf path is built from, as read from the chain at one block: the builder's
 * arguments, the leaves (`setLeaf`), the inner nodes by their index in `nodeLocations()`
 * (`setNodeAtIndex`) and, for a path with root, the root (`setRoot`). Absent leaves and nodes are
 * left out. The first path built in a wasm instance takes most of a second (the library's
 * one-time setup), so paths are built in the worker.
 */
export interface CurveTreePathInputs {
  leafIndex: bigint;
  treeHeight: number;
  blockNumber: number;
  leaves: { index: bigint; bytes: Uint8Array }[];
  nodes: { index: number; bytes: Uint8Array }[];
  /** Required for an account path (`buildLeafPathWithRoot`); unused for an asset path. */
  root?: Uint8Array;
}

/** The part of the two leaf path builders that `fillPathBuilder` uses. */
export interface PathBuilder {
  setLeaf(leafIndex: bigint, leaf?: Uint8Array | null): void;
  setNodeAtIndex(locationIndex: number, node?: Uint8Array | null): void;
  setRoot(root: Uint8Array): void;
}

/**
 * Sets the leaves, nodes and (if given) root of `inputs` on `builder`. Shared by the worker and
 * the page-side builders in `src/utils/curveTreeQueries.ts`.
 */
export function fillPathBuilder(
  builder: PathBuilder,
  inputs: CurveTreePathInputs,
): void {
  for (const leaf of inputs.leaves) builder.setLeaf(leaf.index, leaf.bytes);
  for (const node of inputs.nodes) {
    builder.setNodeAtIndex(node.index, node.bytes);
  }
  if (inputs.root) builder.setRoot(inputs.root);
}

/** Most legs one `scanLegs` call takes: the caller sends larger sets in chunks. */
export const MAX_SCAN_LEGS = 200;

/** What `scanLegs` found for one leg, in the order the legs were sent. */
export type LegScanResult =
  | {
      ok: true;
      /** `identifyRole`: `Sender` also for a self-transfer. */
      role?: LegParty;
      /** `mediatorIndex`: the index the chain records the mediator's affirmation under. */
      mediatorIndex?: number;
    }
  /** The leg could not be read (`DecodeFailed`, ...): skip it. */
  | { ok: false; code: string };

/** Most legs one `readLegsAsKeyHolder` call takes: each may search an amount. */
export const MAX_KEY_HOLDER_LEGS = 50;

/** What `readLegsAsKeyHolder` found for one leg, in the order the legs were sent. */
export type KeyHolderLegResult =
  /** The key reads the leg. `leg.role` is `Mediator` or `Auditor`, with `roleIndex`. */
  | {
      ok: true;
      read: 'yes';
      leg: DecryptedLegValues;
      /** `identifyRole`: the key is also the leg's sender or receiver. */
      partyRole?: LegParty;
    }
  /**
   * The key reads the leg, but its amount is over `maxAmount` (`AmountMismatch`). Only a leg
   * that hides its asset ID can say so; for one that reveals it the library gives `no`.
   */
  | {
      ok: true;
      read: 'over-limit';
      /** `mediatorIndex`: the key mediates the leg. */
      mediatorIndex?: number;
      partyRole?: LegParty;
    }
  /** Not a key holder of the leg within the bounds. */
  | { ok: true; read: 'no'; partyRole?: LegParty }
  /** `DecodeFailed`, `AssetMismatch`, ...: this leg only. */
  | { ok: false; code: string };

/** How many upcoming nullifiers a history call may ask for (`upcomingNullifiers`). */
export const MAX_HISTORY_LOOKAHEAD = 256;

/** One observed account state update, to replay with `applyObservedTransition`. */
export interface HistoryUpdateInput {
  kind: TransitionKind;
  /** `AssetMinting` only: the minted amount, which is public. */
  amount?: bigint;
  /** Every settlement kind: the leg's SCALE bytes, decrypted here for its amount. */
  legBytes?: Uint8Array;
  /** The account tree leaf the update inserted. */
  newCommitment: string;
  leafIndex: bigint;
}

/** What an applied update did, for display. */
export interface HistoryAppliedRow {
  /** The amount the update moved; absent for the three kinds that move none. */
  amount?: bigint;
  /** The leg decrypted with the keys, also for the kinds that move no amount. */
  leg?: DecryptedLegValues;
  balanceAfter: bigint;
  counterAfter: number;
}

interface KeyFileResult {
  keyFile: string;
  publicKeys: PublicKeysHex;
}

/** Most account indices one `publicKeysFromMnemonic` call derives. */
export const MAX_DERIVED_ACCOUNTS = 64;

/** The largest account index of `deriveAccountKeys`: 2^31 - 1. */
export const MAX_ACCOUNT_INDEX = 0x7fffffff;

/** True for an integer account index from 0 to 2^31 - 1. */
export function isValidAccountIndex(account: unknown): account is number {
  return (
    typeof account === 'number' &&
    Number.isInteger(account) &&
    account >= 0 &&
    account <= MAX_ACCOUNT_INDEX
  );
}

/** The arguments of an op that needs the unlocked keys of `session`. */
type Keyed<T> = T & { session: number };

/** Every op the worker runs: its arguments and its result. */
export interface DartOps {
  // No unlocked keys needed.
  generateMnemonic: {
    args: Record<string, never>;
    result: { mnemonic: string };
  };
  keyFileFromMnemonic: {
    args: {
      mnemonic: string;
      passphrase?: string;
      account: number;
      password: string;
      name: string;
    };
    result: KeyFileResult;
  };
  /**
   * `MasterSeed.fromMnemonic(mnemonic, passphrase)`, then for each index
   * `deriveAccountKeys(account).publicKeys()`. No scrypt, no key file, nothing kept. The
   * result is in the order of `accounts`.
   */
  publicKeysFromMnemonic: {
    args: { mnemonic: string; passphrase?: string; accounts: number[] };
    result: { publicKeys: PublicKeysHex[] };
  };
  keyFileFromSecretKey: {
    args: { secretKeyHex: string; password: string; name: string };
    result: KeyFileResult;
  };
  checkKeyFile: {
    args: { keyFile: string; password: string };
    result: { publicKeys: PublicKeysHex };
  };
  changeKeyFilePassword: {
    args: {
      keyFile: string;
      oldPassword: string;
      newPassword: string;
      name: string;
      derivationPath?: string;
    };
    result: { keyFile: string };
  };
  unlock: {
    /**
     * `session` is chosen by the client, from a counter that never repeats for the life of the
     * page. The worker is ended on every lock, so a counter in the worker would restart at 1
     * and an `api()` taken for one account would match the next account's session.
     */
    args: { keyFile: string; password: string; session: number };
    result: { publicKeys: PublicKeysHex; session: number };
  };
  lock: { args: Record<string, never>; result: Record<string, never> };
  settlementProof: {
    args: {
      memo: string;
      /**
       * Only for an `executeInstantSettlement` bundle: the account that signs it (SS58 address or
       * `0x` hex account ID). Leave it out for a settlement submitted on its own.
       */
      submitter?: string;
      rootBlock: number;
      root: Uint8Array;
      assetPaths: { assetId: number; pathBytes: Uint8Array }[];
      legs: {
        sender: Uint8Array;
        receiver: Uint8Array;
        assetState: Uint8Array;
        amount: BalanceLike;
      }[];
    };
    result: {
      proofHex: string;
      settlementRef: string;
      memoText?: string;
      legCount: number;
      rootBlock: number;
      /** Each leg's `SettlementLegEncrypted.toBytes()`, by leg index (what the parties prove against). */
      legs: Uint8Array[];
    };
  };
  /**
   * `InstantSettlementProofBuilder`: bundles a settlement proof with every leg's instant sender
   * and receiver affirmations and every mediator's acceptance, all built for the same submitter.
   * Needs no keys: every input is a proof.
   */
  instantSettlementProof: {
    args: {
      /** `SettlementProof.toHex()`, built with the bundle's submitter. */
      settlementProofHex: string;
      /** `InstantSenderAffirmationProof` hex, any order. */
      senderProofs: string[];
      /** `InstantReceiverAffirmationProof` hex, any order. */
      receiverProofs: string[];
      /** Accepting `MediatorAffirmationProof` hex, any order. */
      mediatorProofs: string[];
    };
    result: { proofHex: string; settlementRef: string; legCount: number };
  };
  /**
   * `SettlementProof.fromHex`: what a draft's settlement proof says, and each leg's
   * `SettlementLegEncrypted.toBytes()`. Needs no keys.
   */
  readSettlementProof: {
    args: { proofHex: string };
    result: {
      settlementRef: string;
      legCount: number;
      rootBlock: number;
      memoText?: string;
      legs: Uint8Array[];
    };
  };
  /**
   * The public values of one proof of a bundle, read from its hex with the class its role names
   * (`InstantSenderAffirmationProof`, `InstantReceiverAffirmationProof`,
   * `MediatorAffirmationProof`). Needs no keys.
   */
  readInstantProof: {
    args: { role: AffirmRole; proofHex: string };
    result: {
      legRef: LegRef;
      /** Sender and receiver proofs only. */
      nullifier?: string;
      updatedCommitment?: string;
      updateKind?: TransitionKind;
      rootBlock?: number;
    };
  };
  /** `InstantSettlementProof.fromHex`: what a bundle's proof says. Needs no keys. */
  readInstantSettlementProof: {
    args: { proofHex: string };
    result: { settlementRef: string; legCount: number };
  };
  /** `AccountLeafPathBuilder.buildLeafPathWithRoot()`, as `AccountLeafPathAndRoot` bytes. */
  accountLeafPath: {
    args: CurveTreePathInputs;
    result: { pathBytes: Uint8Array };
  };
  /** `AssetLeafPathBuilder.buildLeafPath()`, as `AssetLeafPath` bytes. */
  assetLeafPath: {
    args: CurveTreePathInputs;
    result: { pathBytes: Uint8Array };
  };
  // Need the unlocked keys of `session`.
  publicKeys: { args: Keyed<Record<never, never>>; result: PublicKeysHex };
  accountRegistrationProof: {
    args: Keyed<{ did: Did }>;
    result: { proofHex: string };
  };
  accountAssetRegistration: {
    args: Keyed<{ assetId: number; did: Did }>;
    result: { proofHex: string; stateBytes: Uint8Array };
  };
  assetMintingProof: {
    args: Keyed<{
      stateBytes: Uint8Array;
      pathBytes: Uint8Array;
      did: Did;
      amount: bigint;
    }>;
    result: PendingStateProof;
  };
  legStateProof: {
    args: Keyed<{
      kind: LegStateProofKind;
      stateBytes: Uint8Array;
      pathBytes: Uint8Array;
      legRef: LegRef;
      legBytes: Uint8Array;
      check: LegCheck;
      /**
       * Only with an instant kind, for a leg's affirmation in an `executeInstantSettlement`
       * bundle: the account that signs it (SS58 address or `0x` hex account ID).
       */
      submitter?: string;
    }>;
    result: PendingStateProof;
  };
  mediatorAffirmationProof: {
    args: Keyed<{
      legRef: LegRef;
      legBytes: Uint8Array;
      accept: boolean;
      check: LegCheck;
      /**
       * Only for an accepting affirmation in an `executeInstantSettlement` bundle: the account
       * that signs it.
       */
      submitter?: string;
    }>;
    result: { proofHex: string };
  };
  decryptLegAsParty: {
    args: Keyed<{ legBytes: Uint8Array }>;
    result: PartyDecryption | null;
  };
  /**
   * For each leg (SCALE bytes, as the other leg ops take): `identifyRole(keys)` and
   * `mediatorIndex(encryptionKeyPair, accountPublicKey)`. Neither decrypts the amount, so the
   * cost does not depend on it. At most `MAX_SCAN_LEGS` legs.
   */
  scanLegs: {
    args: Keyed<{ legs: Uint8Array[] }>;
    result: { results: LegScanResult[] };
  };
  /**
   * `keys.deriveAccountAssetState(assetId, did, counter)`: the registration state, with its
   * commitment and `upcomingNullifiers(lookahead)`. Recovery step 1 (`docs/RECOVERY.md`).
   */
  historyStart: {
    args: Keyed<{
      assetId: number;
      did: Did;
      counter?: number;
      lookahead: number;
    }>;
    result: {
      stateBytes: Uint8Array;
      commitment: string;
      nullifiers: string[];
    };
  };
  /**
   * Replays `updates` in order on the state with `applyObservedTransition` (recovery step 2).
   * It stops at the first update the library refuses (`stoppedAt`), keeping the updates
   * before it. The state must have no pending update.
   */
  historyApply: {
    args: Keyed<{
      stateBytes: Uint8Array;
      updates: HistoryUpdateInput[];
      lookahead: number;
    }>;
    result: {
      stateBytes: Uint8Array;
      applied: HistoryAppliedRow[];
      stoppedAt?: { index: number; code: string };
      balance: bigint;
      counter: number;
      commitment: string;
      nullifiers: string[];
    };
  };
  /**
   * For each leg (SCALE bytes): `identifyRole(keys)`, `mediatorIndex(encryptionKeyPair,
   * accountPublicKey)` and `tryDecryptAsMediatorOrAuditor(encryptionKeyPair, { affirmationKey:
   * accountPublicKey, maxAmount, maxAssetId })`. Each leg on its own: one leg's error is its
   * result only. At most `MAX_KEY_HOLDER_LEGS` legs.
   */
  readLegsAsKeyHolder: {
    args: Keyed<{
      legs: Uint8Array[];
      maxAmount: BalanceLike | null;
      maxAssetId: number | null;
    }>;
    result: { results: KeyHolderLegResult[] };
  };
  decryptLegAsKeyHolder: {
    args: Keyed<{
      legBytes: Uint8Array;
      maxAmount: BalanceLike | null;
      maxAssetId?: number | null;
    }>;
    result: DecryptedLegValues | null;
  };
}

export type DartOp = keyof DartOps;

/** The ops whose args carry a `session`: `unlock`, which opens one, and the keyed ops. */
type SessionOp = {
  [K in DartOp]: DartOps[K]['args'] extends { session: number } ? K : never;
}[DartOp];

/** An op that needs the unlocked keys of a session (every `Keyed<>` op). */
export type KeyedOp = Exclude<SessionOp, 'unlock'>;

/**
 * Compile-time check that `ops` lists every `KeyedOp` and nothing else: a keyed op added to
 * `DartOps` and missing here fails the build.
 */
function everyKeyedOp<const T extends readonly KeyedOp[]>(
  ops: T & (KeyedOp extends T[number] ? unknown : never),
): T {
  return ops;
}

/** The keyed ops. The client ends the worker on a lock while one of them is in flight. */
export const KEYED_OPS = everyKeyedOp([
  'publicKeys',
  'accountRegistrationProof',
  'accountAssetRegistration',
  'assetMintingProof',
  'legStateProof',
  'mediatorAffirmationProof',
  'decryptLegAsParty',
  'decryptLegAsKeyHolder',
  'scanLegs',
  'readLegsAsKeyHolder',
  'historyStart',
  'historyApply',
]);

/**
 * Ops that carry a recovery phrase in or out. The client ends the worker after one when no keys
 * are held and nothing else runs, so that no copy of the phrase stays in the worker's heap.
 */
export const MNEMONIC_OPS: ReadonlySet<DartOp> = new Set<DartOp>([
  'generateMnemonic',
  'publicKeysFromMnemonic',
]);

/** Ops that run scrypt (and so grow the worker's memory to about 130 MiB). */
export const SCRYPT_OPS: ReadonlySet<DartOp> = new Set<DartOp>([
  'keyFileFromMnemonic',
  'keyFileFromSecretKey',
  'checkKeyFile',
  'changeKeyFilePassword',
  'unlock',
]);

export interface DartRequest<K extends DartOp = DartOp> {
  /** An integer from the client's counter, unique per client. */
  id: number;
  op: K;
  args: DartOps[K]['args'];
}

/** The codes of the errors the handler itself raises. */
export type DartHandlerErrorCode = 'Locked' | 'BadRequest';

/** An error as it crosses the boundary. */
export interface WireError {
  name: 'DartWasmError' | 'DartWorkerError';
  code: string;
  message: string;
  /** DartWasmError `TransactionRefused` only. */
  dispatchError?: string;
  /** The worker's wasm instance may be unusable: the client terminates it. */
  fatal?: boolean;
}

/** One response per request, carrying the request's `id`. */
export type DartResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: WireError };

/** Sent by the worker without a request (no `id`). */
export type DartSignal =
  | { type: 'ready'; version: string }
  | { type: 'init-error'; message: string };

/** An error raised by the handler (`Locked`, `BadRequest`), as `toWireError` recognises it. */
export function handlerError(
  code: DartHandlerErrorCode,
  message: string,
): Error {
  return Object.assign(new Error(message), {
    name: 'DartWorkerError',
    code,
  });
}

/**
 * True for an object named `name` with a string `code`: how a `DartWasmError` (whose class the
 * library does not export as a value) and a `DartWorkerError` are told apart, by shape.
 */
export function isNamedCodeError(
  e: unknown,
  name: string,
): e is Error & { code: string } {
  return (
    e !== null &&
    typeof e === 'object' &&
    (e as { name?: unknown }).name === name &&
    typeof (e as { code?: unknown }).code === 'string'
  );
}

/**
 * The wire form of a thrown value:
 * - a `DartWasmError` (an object so named with a string `code`) keeps its code and
 *   `dispatchError`;
 * - a handler error (`handlerError`) becomes `DartWorkerError` with its code;
 * - anything else (a wasm-bindgen `Error` or `TypeError`, a `WebAssembly.RuntimeError`, a
 *   string) is `DartWorkerError` `Internal`, `fatal`: the wasm instance may be unusable.
 */
export function toWireError(e: unknown): WireError {
  if (isNamedCodeError(e, 'DartWasmError')) {
    const wire: WireError = {
      name: 'DartWasmError',
      code: e.code,
      message: String(e.message),
    };
    const dispatchError = (e as { dispatchError?: unknown }).dispatchError;
    if (typeof dispatchError === 'string') wire.dispatchError = dispatchError;
    return wire;
  }
  if (isNamedCodeError(e, 'DartWorkerError')) {
    return {
      name: 'DartWorkerError',
      code: e.code,
      message: String(e.message),
    };
  }
  let message: string;
  if (e instanceof Error) message = e.message;
  else if (typeof e === 'string') message = e;
  else message = String(e);
  return {
    name: 'DartWorkerError',
    code: 'Internal',
    message: message || 'Internal error in the proof worker.',
    fatal: true,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The buffers of every `Uint8Array` in `value` (depth-first, through plain objects and arrays
 * only) that owns its whole buffer. A view into a larger buffer is skipped: transferring it
 * would detach bytes that are not ours. Each buffer is listed once.
 */
export function collectTransferables(value: unknown): Transferable[] {
  const found = new Set<ArrayBuffer>();
  const visit = (v: unknown): void => {
    if (v instanceof Uint8Array) {
      const buffer = v.buffer;
      if (
        buffer instanceof ArrayBuffer &&
        v.byteOffset === 0 &&
        v.byteLength === buffer.byteLength
      ) {
        found.add(buffer);
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    if (isPlainObject(v)) {
      for (const key of Object.keys(v)) visit(v[key]);
    }
  };
  visit(value);
  return [...found];
}

/** True for a message the worker sends without a request (`ready`, `init-error`). */
export function isSignal(data: unknown): data is DartSignal {
  if (data === null || typeof data !== 'object' || 'id' in data) return false;
  const signal = data as {
    type?: unknown;
    version?: unknown;
    message?: unknown;
  };
  return (
    (signal.type === 'ready' && typeof signal.version === 'string') ||
    (signal.type === 'init-error' && typeof signal.message === 'string')
  );
}
