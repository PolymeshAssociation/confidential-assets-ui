/**
 * The DART worker's request handler: one synchronous function per op of `DartOps`.
 *
 * It holds the unlocked `AccountKeys` of one account and a session number, and nothing else.
 * Account states are not kept: a proof op takes the state's bytes and returns the bytes of the
 * state after the proof (with its pending update), so that the page keeps the only copy of
 * every state.
 *
 * The library is injected: the worker passes the web build, Node (tests, `dartDirect.ts`) the
 * root entry. Every library object made for a call is freed (or cleared) before the call
 * returns; only the unlocked keys outlive a call.
 */

import type * as Lib from '@polymesh/dart-wasm';
import type {
  AccountKeys,
  AccountLeafPathAndRoot,
  AccountPublicKey,
  EncryptionKeyPair,
  EncryptionPublicKey,
  LegCheck,
  LegRef,
  SettlementLeg,
  SettlementLegEncrypted,
  TransitionKind,
} from '@polymesh/dart-wasm';
import type {
  DartOp,
  DartOps,
  DartRequest,
  DartResponse,
  DecryptedLegValues,
  HistoryAppliedRow,
  KeyHolderLegResult,
  LegScanResult,
  LegStateProofKind,
  PendingStateProof,
  PublicKeysHex,
} from './dartProtocol';
import {
  AMOUNTLESS_KINDS,
  MAX_ACCOUNT_INDEX,
  MAX_DERIVED_ACCOUNTS,
  MAX_HISTORY_LOOKAHEAD,
  MAX_KEY_HOLDER_LEGS,
  MAX_SCAN_LEGS,
  SUBMITTER_KINDS,
  TRANSITION_KINDS,
  fillPathBuilder,
  handlerError,
  isNamedCodeError,
  isValidAccountIndex,
  toWireError,
} from './dartProtocol';

export type DartLib = typeof Lib;

export interface DartHandler {
  /** Runs one request synchronously. Never throws: an error becomes an `ok: false` response. */
  handle(request: DartRequest): DartResponse;
  /**
   * Direct transport only: uses `keys` as the unlocked keys and returns the session. The
   * caller keeps ownership of `keys`: `lock` does not clear adopted keys.
   */
  adoptKeys(keys: AccountKeys): number;
}

/** A proof that leaves a pending update in the state. */
interface StateProof {
  toHex(): string;
  updateKind(): TransitionKind;
  rootBlock(): number;
  nullifier(): string;
  updatedCommitment(): string;
  free(): void;
}

type LegStateProofBuilder = (
  state: Lib.AccountAssetState,
  keys: AccountKeys,
  path: AccountLeafPathAndRoot,
  ref: LegRef,
  leg: SettlementLegEncrypted,
  check: LegCheck,
  submitter?: string,
) => StateProof;

/** The `AccountAssetState` builder of each leg proof kind. */
const LEG_STATE_PROOF_BUILDERS: Record<
  LegStateProofKind,
  LegStateProofBuilder
> = {
  senderAffirmation: (s, k, p, r, l, c) =>
    s.senderAffirmationProof(k, p, r, l, c),
  receiverAffirmation: (s, k, p, r, l, c) =>
    s.receiverAffirmationProof(k, p, r, l, c),
  senderRevertAffirmation: (s, k, p, r, l, c) =>
    s.senderRevertAffirmationProof(k, p, r, l, c),
  senderCounterUpdate: (s, k, p, r, l, c) =>
    s.senderCounterUpdateProof(k, p, r, l, c),
  receiverClaim: (s, k, p, r, l, c) => s.receiverClaimProof(k, p, r, l, c),
  // Without a submitter the proof is submitted on its own; with one it is a leg's affirmation in
  // an `executeInstantSettlement` bundle signed by that account (README 'Instant settlement').
  // The chain refuses either kind in the other place.
  instantSenderAffirmation: (s, k, p, r, l, c, submitter) =>
    s.instantSenderAffirmationProof(k, p, r, l, c, submitter),
  // As above.
  instantReceiverAffirmation: (s, k, p, r, l, c, submitter) =>
    s.instantReceiverAffirmationProof(k, p, r, l, c, submitter),
  receiverRevertAffirmation: (s, k, p, r, l, c) =>
    s.receiverRevertAffirmationProof(k, p, r, l, c),
};

/** Runs `fn`, then `release` (whatever happens; an error from `release` is ignored). */
function using<T extends { free(): void }, R>(value: T, fn: (v: T) => R): R {
  try {
    return fn(value);
  } finally {
    try {
      value.free();
    } catch {
      // Already freed.
    }
  }
}

/** Runs `fn` with `keys`, then zeroes them. */
function usingKeys<R>(keys: AccountKeys, fn: (k: AccountKeys) => R): R {
  try {
    return fn(keys);
  } finally {
    try {
      keys.clear();
    } catch {
      // Already cleared.
    }
  }
}

function publicKeysOf(keys: AccountKeys): PublicKeysHex {
  return using(keys.publicKeys(), (p) => p.toJs());
}

/** Reads a `SettlementLeg`'s values and frees it, with the key objects its getters return. */
function readAndFreeLeg(leg: SettlementLeg): DecryptedLegValues {
  return using(leg, (l) => {
    const sender = l.sender;
    const receiver = l.receiver;
    try {
      const values: DecryptedLegValues = {
        role: l.role,
        assetId: l.assetId,
        amount: l.amount,
      };
      if (l.roleIndex !== undefined) values.roleIndex = l.roleIndex;
      if (sender) values.sender = sender.toHex();
      if (receiver) values.receiver = receiver.toHex();
      return values;
    } finally {
      sender?.free();
      receiver?.free();
    }
  });
}

/** The account's key objects that decryption needs, released by `withKeyObjects`. */
interface KeyObjects {
  accountPublicKey: AccountPublicKey;
  encryptionPublicKey: EncryptionPublicKey;
  encryptionKeyPair: EncryptionKeyPair;
}

/** Runs `fn` with the account's key objects, releasing every one of them afterwards. */
function withKeyObjects<T>(
  accountKeys: AccountKeys,
  fn: (keys: KeyObjects) => T,
): T {
  // Every library object made here is released in the `finally`, even if a later one throws.
  const cleanup: (() => void)[] = [];
  try {
    const publicKeys = accountKeys.publicKeys();
    cleanup.push(() => publicKeys.free());
    const accountPublicKey = publicKeys.accountPublicKey();
    cleanup.push(() => accountPublicKey.free());
    const encryptionPublicKey = publicKeys.encryptionPublicKey();
    cleanup.push(() => encryptionPublicKey.free());
    const encryptionKeyPair = accountKeys.encryptionKeyPair();
    // SECURITY: clear the secret key material.
    cleanup.push(() => encryptionKeyPair.clear());
    return fn({ accountPublicKey, encryptionPublicKey, encryptionKeyPair });
  } finally {
    for (const release of cleanup.reverse()) {
      try {
        release();
      } catch {
        // Already released.
      }
    }
  }
}

function checkLookahead(lookahead: unknown): number {
  if (
    typeof lookahead !== 'number' ||
    !Number.isInteger(lookahead) ||
    lookahead < 1 ||
    lookahead > MAX_HISTORY_LOOKAHEAD
  ) {
    throw handlerError(
      'BadRequest',
      `lookahead must be an integer from 1 to ${MAX_HISTORY_LOOKAHEAD}.`,
    );
  }
  return lookahead;
}

/**
 * Checks the `accounts` of `publicKeysFromMnemonic`: 1 to `MAX_DERIVED_ACCOUNTS` distinct
 * integers from 0 to 2^31 - 1 (`isValidAccountIndex`).
 */
function checkAccountList(accounts: unknown): asserts accounts is number[] {
  if (
    !Array.isArray(accounts) ||
    accounts.length === 0 ||
    accounts.length > MAX_DERIVED_ACCOUNTS
  ) {
    throw handlerError(
      'BadRequest',
      `accounts must list 1 to ${MAX_DERIVED_ACCOUNTS} account indices.`,
    );
  }
  for (const account of accounts) {
    if (!isValidAccountIndex(account)) {
      throw handlerError(
        'BadRequest',
        `An account index must be an integer from 0 to ${MAX_ACCOUNT_INDEX}.`,
      );
    }
  }
  if (new Set(accounts).size !== accounts.length) {
    throw handlerError('BadRequest', 'accounts must not repeat an index.');
  }
}

/** A library error's code, or `undefined` for anything else (which is rethrown). */
function dartErrorCode(e: unknown): string | undefined {
  return isNamedCodeError(e, 'DartWasmError') ? e.code : undefined;
}

type OpTable = {
  [K in DartOp]: (args: DartOps[K]['args']) => DartOps[K]['result'];
};

/** A handler over `lib` (the web build in the worker, the root entry in Node). */
export function createDartHandler(lib: DartLib): DartHandler {
  let keys: AccountKeys | null = null;
  let session = 0;
  /** False for keys given with `adoptKeys`: their owner clears them. */
  let owned = false;

  function dropKeys(): void {
    if (keys && owned) {
      try {
        keys.clear();
      } catch {
        // Already cleared.
      }
    }
    keys = null;
    owned = false;
  }

  /** The unlocked keys, if `args.session` is the current session. */
  function keysOf(args: { session: number }): AccountKeys {
    if (!keys || args.session !== session) {
      throw handlerError('Locked', 'The keys are locked.');
    }
    return keys;
  }

  /** Opens a key file (scrypt). The caller owns the returned keys. */
  function openKeyFile(keyFile: string, password: string): AccountKeys {
    return using(lib.decryptKeyFile(keyFile, password), (file) =>
      file.accountKeys(),
    );
  }

  function stateProof(
    stateBytes: Uint8Array,
    pathBytes: Uint8Array,
    build: (
      state: Lib.AccountAssetState,
      path: AccountLeafPathAndRoot,
    ) => StateProof,
  ): PendingStateProof {
    return using(lib.AccountAssetState.fromBytes(stateBytes), (state) =>
      using(lib.AccountLeafPathAndRoot.fromBytes(pathBytes), (path) => {
        const { proofHex, transition, publicValues } = using(
          build(state, path),
          (p) => ({
            proofHex: p.toHex(),
            transition: { kind: p.updateKind(), rootBlock: p.rootBlock() },
            publicValues: {
              nullifier: p.nullifier(),
              updatedCommitment: p.updatedCommitment(),
            },
          }),
        );
        return {
          proofHex,
          transition,
          publicValues,
          stateBytes: state.toBytes(),
        };
      }),
    );
  }

  const ops: OpTable = {
    generateMnemonic: () => ({ mnemonic: lib.generateMnemonic(24) }),

    keyFileFromMnemonic: ({
      mnemonic,
      passphrase,
      account,
      password,
      name,
    }) => {
      // The BIP-39 English words are lower case and the library refuses upper case; the
      // passphrase is used as given (it is case-sensitive).
      const seed = lib.MasterSeed.fromMnemonic(
        mnemonic.toLowerCase(),
        passphrase || undefined,
      );
      let derived: AccountKeys;
      try {
        derived = seed.deriveAccountKeys(account);
      } finally {
        seed.clear();
      }
      const path = lib.MasterSeed.DART_KEY_PATH_TEMPLATE.replace(
        '{account}',
        String(account),
      );
      return usingKeys(derived, (k) => ({
        keyFile: lib.encryptKeyFile(k, password, name, path),
        publicKeys: publicKeysOf(k),
      }));
    },

    publicKeysFromMnemonic: ({ mnemonic, passphrase, accounts }) => {
      checkAccountList(accounts);
      // As `keyFileFromMnemonic`: the words in lower case, the passphrase as given.
      const seed = lib.MasterSeed.fromMnemonic(
        mnemonic.toLowerCase(),
        passphrase || undefined,
      );
      try {
        return {
          publicKeys: accounts.map((account) =>
            usingKeys(seed.deriveAccountKeys(account), publicKeysOf),
          ),
        };
      } finally {
        seed.clear();
      }
    },

    keyFileFromSecretKey: ({ secretKeyHex, password, name }) =>
      usingKeys(lib.AccountKeys.fromSecretKeyHex(secretKeyHex.trim()), (k) => ({
        keyFile: lib.encryptKeyFile(k, password, name, undefined),
        publicKeys: publicKeysOf(k),
      })),

    checkKeyFile: ({ keyFile, password }) =>
      usingKeys(openKeyFile(keyFile, password), (k) => ({
        publicKeys: publicKeysOf(k),
      })),

    changeKeyFilePassword: ({
      keyFile,
      oldPassword,
      newPassword,
      name,
      derivationPath,
    }) =>
      usingKeys(openKeyFile(keyFile, oldPassword), (k) => ({
        keyFile: lib.encryptKeyFile(k, newPassword, name, derivationPath),
      })),

    unlock: ({ keyFile, password, session: requested }) => {
      if (!Number.isSafeInteger(requested) || requested <= session) {
        throw handlerError(
          'BadRequest',
          'unlock needs a new session number, greater than the last one.',
        );
      }
      // A wrong password throws here and leaves the keys held before as they were.
      const next = openKeyFile(keyFile, password);
      let publicKeys: PublicKeysHex;
      try {
        publicKeys = publicKeysOf(next);
      } catch (e) {
        next.clear();
        throw e;
      }
      dropKeys();
      keys = next;
      owned = true;
      session = requested;
      return { publicKeys, session };
    },

    lock: () => {
      // With no keys every keyed call is refused, whatever its session.
      dropKeys();
      return {};
    },

    settlementProof: ({
      memo,
      submitter,
      rootBlock,
      root,
      assetPaths,
      legs,
    }) => {
      const cleanup: (() => void)[] = [];
      try {
        const treeRoot = lib.AssetTreeRoot.fromBytes(root);
        cleanup.push(() => treeRoot.free());
        const builder = new lib.SettlementBuilder(memo, rootBlock, treeRoot);
        cleanup.push(() => builder.free());
        for (const { assetId, pathBytes } of assetPaths) {
          const path = lib.AssetLeafPath.fromBytes(pathBytes);
          cleanup.push(() => path.free());
          builder.addAssetPath(assetId, path);
        }
        for (const leg of legs) {
          using(lib.AccountPublicKeys.fromBytes(leg.sender), (sender) =>
            using(lib.AccountPublicKeys.fromBytes(leg.receiver), (receiver) =>
              using(lib.AssetState.fromBytes(leg.assetState), (asset) =>
                using(
                  new lib.LegBuilder(sender, receiver, asset, leg.amount),
                  (legBuilder) => builder.addLeg(legBuilder),
                ),
              ),
            ),
          );
        }
        return using(builder.build(submitter ?? undefined), (proof) => {
          const legCount = proof.legCount();
          // The legs as the proof encrypted them: a bundle's parties prove against these, as the
          // settlement is not on chain yet.
          const legBytes = using(proof.encryptedLegs(), (encrypted) => {
            const out: Uint8Array[] = [];
            for (let i = 0; i < legCount; i++) {
              const leg = encrypted.getLeg(i);
              if (!leg) {
                throw handlerError(
                  'BadRequest',
                  `Settlement leg ${i} missing.`,
                );
              }
              out.push(using(leg, (l) => l.toBytes()));
            }
            return out;
          });
          const result: DartOps['settlementProof']['result'] = {
            proofHex: proof.toHex(),
            settlementRef: proof.settlementRef(),
            legCount,
            rootBlock: proof.rootBlock(),
            legs: legBytes,
          };
          const memoText = proof.memoText();
          if (memoText !== undefined) result.memoText = memoText;
          return result;
        });
      } finally {
        for (const release of cleanup.reverse()) {
          try {
            release();
          } catch {
            // Already freed.
          }
        }
      }
    },

    instantSettlementProof: ({
      settlementProofHex,
      senderProofs,
      receiverProofs,
      mediatorProofs,
    }) => {
      const cleanup: (() => void)[] = [];
      try {
        const settlement = lib.SettlementProof.fromHex(settlementProofHex);
        cleanup.push(() => settlement.free());
        const builder = new lib.InstantSettlementProofBuilder(settlement);
        cleanup.push(() => builder.free());
        for (const hex of senderProofs) {
          using(lib.InstantSenderAffirmationProof.fromHex(hex), (p) =>
            builder.addSenderAffirmation(p),
          );
        }
        for (const hex of receiverProofs) {
          using(lib.InstantReceiverAffirmationProof.fromHex(hex), (p) =>
            builder.addReceiverAffirmation(p),
          );
        }
        for (const hex of mediatorProofs) {
          using(lib.MediatorAffirmationProof.fromHex(hex), (p) =>
            builder.addMediatorAffirmation(p),
          );
        }
        return using(builder.build(), (proof) => ({
          proofHex: proof.toHex(),
          settlementRef: proof.settlementRef(),
          legCount: proof.legCount(),
        }));
      } finally {
        for (const release of cleanup.reverse()) {
          try {
            release();
          } catch {
            // Already freed.
          }
        }
      }
    },

    readSettlementProof: ({ proofHex }) =>
      using(lib.SettlementProof.fromHex(proofHex), (proof) => {
        const legCount = proof.legCount();
        const legs = using(proof.encryptedLegs(), (encrypted) => {
          const out: Uint8Array[] = [];
          for (let i = 0; i < legCount; i++) {
            const leg = encrypted.getLeg(i);
            if (!leg) {
              throw handlerError('BadRequest', `Settlement leg ${i} missing.`);
            }
            out.push(using(leg, (l) => l.toBytes()));
          }
          return out;
        });
        const result: DartOps['readSettlementProof']['result'] = {
          settlementRef: proof.settlementRef(),
          legCount,
          rootBlock: proof.rootBlock(),
          legs,
        };
        const memoText = proof.memoText();
        if (memoText !== undefined) result.memoText = memoText;
        return result;
      }),

    readInstantProof: ({ role, proofHex }) => {
      const partyValues = (p: {
        legRef(): LegRef;
        nullifier(): string;
        updatedCommitment(): string;
        updateKind(): TransitionKind;
        rootBlock(): number;
      }): DartOps['readInstantProof']['result'] => ({
        legRef: p.legRef(),
        nullifier: p.nullifier(),
        updatedCommitment: p.updatedCommitment(),
        updateKind: p.updateKind(),
        rootBlock: p.rootBlock(),
      });
      switch (role) {
        case 'sender':
          return using(
            lib.InstantSenderAffirmationProof.fromHex(proofHex),
            partyValues,
          );
        case 'receiver':
          return using(
            lib.InstantReceiverAffirmationProof.fromHex(proofHex),
            partyValues,
          );
        case 'mediator':
          return using(lib.MediatorAffirmationProof.fromHex(proofHex), (p) => ({
            legRef: p.legRef(),
          }));
        default:
          throw handlerError(
            'BadRequest',
            `Unknown proof role: ${String(role)}`,
          );
      }
    },

    readInstantSettlementProof: ({ proofHex }) =>
      using(lib.InstantSettlementProof.fromHex(proofHex), (proof) => ({
        settlementRef: proof.settlementRef(),
        legCount: proof.legCount(),
      })),

    accountLeafPath: (inputs) => {
      if (!inputs.root) {
        throw handlerError(
          'BadRequest',
          'An account leaf path needs the root.',
        );
      }
      return using(
        new lib.AccountLeafPathBuilder(
          inputs.leafIndex,
          inputs.treeHeight,
          inputs.blockNumber,
        ),
        (builder) => {
          fillPathBuilder(builder, inputs);
          return using(builder.buildLeafPathWithRoot(), (path) => ({
            pathBytes: path.toBytes(),
          }));
        },
      );
    },

    assetLeafPath: (inputs) =>
      using(
        new lib.AssetLeafPathBuilder(
          inputs.leafIndex,
          inputs.treeHeight,
          inputs.blockNumber,
        ),
        (builder) => {
          fillPathBuilder(builder, { ...inputs, root: undefined });
          return using(builder.buildLeafPath(), (path) => ({
            pathBytes: path.toBytes(),
          }));
        },
      ),

    publicKeys: (args) => publicKeysOf(keysOf(args)),

    accountRegistrationProof: (args) => {
      const k = keysOf(args);
      return using(k.accountRegistrationProof(args.did), (proof) => ({
        proofHex: proof.toHex(),
      }));
    },

    accountAssetRegistration: (args) => {
      const k = keysOf(args);
      return using(
        k.accountAssetRegistration(args.assetId, args.did),
        (registration) => ({
          proofHex: using(registration.batchedProof(), (p) => p.toHex()),
          stateBytes: using(registration.accountAssetState(), (s) =>
            s.toBytes(),
          ),
        }),
      );
    },

    assetMintingProof: (args) => {
      const k = keysOf(args);
      return stateProof(args.stateBytes, args.pathBytes, (state, path) =>
        state.assetMintingProof(k, path, args.did, args.amount),
      );
    },

    legStateProof: (args) => {
      const k = keysOf(args);
      const build = LEG_STATE_PROOF_BUILDERS[args.kind];
      if (!build) {
        throw handlerError(
          'BadRequest',
          `Unknown leg proof kind: ${String(args.kind)}`,
        );
      }
      const submitter = args.submitter ?? undefined;
      if (submitter !== undefined && !SUBMITTER_KINDS.has(args.kind)) {
        throw handlerError(
          'BadRequest',
          'A submitter is only for an instant affirmation in a bundle.',
        );
      }
      // The state is decoded first, so that a bad state reports the state's error.
      return stateProof(args.stateBytes, args.pathBytes, (state, path) =>
        using(lib.SettlementLegEncrypted.fromBytes(args.legBytes), (leg) =>
          build(state, k, path, args.legRef, leg, args.check, submitter),
        ),
      );
    },

    mediatorAffirmationProof: (args) => {
      const k = keysOf(args);
      const submitter = args.submitter ?? undefined;
      if (submitter !== undefined && !args.accept) {
        throw handlerError(
          'BadRequest',
          'An instant settlement bundle takes no rejection: a mediator affirmation with a submitter must accept.',
        );
      }
      return using(lib.SettlementLegEncrypted.fromBytes(args.legBytes), (leg) =>
        using(
          k.mediatorAffirmationProof(
            args.legRef,
            leg,
            args.accept,
            args.check,
            submitter,
          ),
          (proof) => ({ proofHex: proof.toHex() }),
        ),
      );
    },

    decryptLegAsParty: (args) => {
      const accountKeys = keysOf(args);
      return using(lib.SettlementLegEncrypted.fromBytes(args.legBytes), (leg) =>
        withKeyObjects(accountKeys, (k) => {
          const asParty = leg.tryDecrypt(accountKeys);
          if (!asParty) return null;
          const values = readAndFreeLeg(asParty);
          // A sender or receiver can also mediate the leg: tryDecrypt reports only the
          // party role.
          const mediatorIndex = leg.mediatorIndex(
            k.encryptionKeyPair,
            k.accountPublicKey,
          );
          return {
            leg: values,
            ...(mediatorIndex !== undefined ? { mediatorIndex } : {}),
            ownEncryptionKey: k.encryptionPublicKey.toHex(),
          };
        }),
      );
    },

    scanLegs: (args) => {
      const accountKeys = keysOf(args);
      if (!Array.isArray(args.legs) || args.legs.length > MAX_SCAN_LEGS) {
        throw handlerError(
          'BadRequest',
          `scanLegs takes an array of at most ${MAX_SCAN_LEGS} legs.`,
        );
      }
      return withKeyObjects(accountKeys, (k) => ({
        results: args.legs.map((bytes): LegScanResult => {
          // Each leg on its own: one malformed leg must not stop the scan.
          try {
            return using(lib.SettlementLegEncrypted.fromBytes(bytes), (leg) => {
              const role = leg.identifyRole(accountKeys);
              const mediatorIndex = leg.mediatorIndex(
                k.encryptionKeyPair,
                k.accountPublicKey,
              );
              return {
                ok: true,
                ...(role !== undefined ? { role } : {}),
                ...(mediatorIndex !== undefined ? { mediatorIndex } : {}),
              };
            });
          } catch (e) {
            const wire = toWireError(e);
            if (wire.fatal) throw e;
            return { ok: false, code: wire.code };
          }
        }),
      }));
    },

    historyStart: (args) => {
      const k = keysOf(args);
      const lookahead = checkLookahead(args.lookahead);
      return using(
        k.deriveAccountAssetState(args.assetId, args.did, args.counter ?? null),
        (state) => ({
          stateBytes: state.toBytes(),
          commitment: state.commitment(),
          nullifiers: state.upcomingNullifiers(lookahead),
        }),
      );
    },

    historyApply: (args) => {
      const accountKeys = keysOf(args);
      const lookahead = checkLookahead(args.lookahead);
      if (!Array.isArray(args.updates)) {
        throw handlerError(
          'BadRequest',
          'historyApply takes an array of updates.',
        );
      }
      return using(
        lib.AccountAssetState.fromBytes(args.stateBytes),
        (state) => {
          if (state.hasPendingState()) {
            throw handlerError(
              'BadRequest',
              'historyApply replays committed states only: this state has a pending update.',
            );
          }
          /** The leg decrypted as a party, or `undefined` when the keys are not a party. */
          const decrypt = (
            legBytes: Uint8Array,
          ): DecryptedLegValues | undefined =>
            using(lib.SettlementLegEncrypted.fromBytes(legBytes), (leg) => {
              const asParty = leg.tryDecrypt(accountKeys);
              return asParty ? readAndFreeLeg(asParty) : undefined;
            });
          const applied: HistoryAppliedRow[] = [];
          let stoppedAt: { index: number; code: string } | undefined;
          for (let index = 0; index < args.updates.length; index++) {
            const update = args.updates[index];
            try {
              if (!TRANSITION_KINDS.has(update.kind)) {
                stoppedAt = { index, code: 'UnknownTransitionKind' };
                break;
              }
              let amount: bigint | undefined;
              let leg: DecryptedLegValues | undefined;
              if (update.kind === 'AssetMinting') {
                amount = update.amount;
              } else if (!AMOUNTLESS_KINDS.has(update.kind)) {
                leg = update.legBytes ? decrypt(update.legBytes) : undefined;
                if (!leg) {
                  stoppedAt = { index, code: 'NotAParty' };
                  break;
                }
                amount = leg.amount;
              }
              state.applyObservedTransition({
                kind: update.kind,
                ...(amount !== undefined ? { amount } : {}),
                newCommitment: update.newCommitment,
                leafIndex: update.leafIndex,
              });
              if (AMOUNTLESS_KINDS.has(update.kind) && update.legBytes) {
                // For display only: a failure leaves `leg` out and does not stop the replay.
                try {
                  leg = decrypt(update.legBytes);
                } catch {
                  leg = undefined;
                }
              }
              applied.push({
                ...(amount !== undefined ? { amount } : {}),
                ...(leg ? { leg } : {}),
                balanceAfter: state.balance(),
                counterAfter: state.counter(),
              });
            } catch (e) {
              const code = dartErrorCode(e);
              if (code === undefined) throw e;
              stoppedAt = { index, code };
              break;
            }
          }
          return {
            stateBytes: state.toBytes(),
            applied,
            ...(stoppedAt ? { stoppedAt } : {}),
            balance: state.balance(),
            counter: state.counter(),
            commitment: state.commitment(),
            nullifiers: state.upcomingNullifiers(lookahead),
          };
        },
      );
    },

    readLegsAsKeyHolder: (args) => {
      const accountKeys = keysOf(args);
      if (!Array.isArray(args.legs) || args.legs.length > MAX_KEY_HOLDER_LEGS) {
        throw handlerError(
          'BadRequest',
          `readLegsAsKeyHolder takes an array of at most ${MAX_KEY_HOLDER_LEGS} legs.`,
        );
      }
      const options = {
        maxAmount: args.maxAmount ?? null,
        maxAssetId: args.maxAssetId ?? null,
      };
      return withKeyObjects(accountKeys, (k) => ({
        results: args.legs.map((bytes): KeyHolderLegResult => {
          // Each leg on its own: one malformed leg must not stop the scan.
          try {
            return using(lib.SettlementLegEncrypted.fromBytes(bytes), (leg) => {
              const partyRole = leg.identifyRole(accountKeys);
              const party = partyRole !== undefined ? { partyRole } : {};
              let read: SettlementLeg | undefined;
              try {
                read = leg.tryDecryptAsMediatorOrAuditor(k.encryptionKeyPair, {
                  affirmationKey: k.accountPublicKey,
                  ...options,
                });
              } catch (e) {
                if (dartErrorCode(e) !== 'AmountMismatch') throw e;
                const mediatorIndex = leg.mediatorIndex(
                  k.encryptionKeyPair,
                  k.accountPublicKey,
                );
                return {
                  ok: true,
                  read: 'over-limit',
                  ...(mediatorIndex !== undefined ? { mediatorIndex } : {}),
                  ...party,
                };
              }
              if (!read) return { ok: true, read: 'no', ...party };
              return {
                ok: true,
                read: 'yes',
                leg: readAndFreeLeg(read),
                ...party,
              };
            });
          } catch (e) {
            const wire = toWireError(e);
            if (wire.fatal) throw e;
            return { ok: false, code: wire.code };
          }
        }),
      }));
    },

    decryptLegAsKeyHolder: (args) => {
      const accountKeys = keysOf(args);
      return using(lib.SettlementLegEncrypted.fromBytes(args.legBytes), (leg) =>
        withKeyObjects(accountKeys, (k) => {
          const asKeyHolder = leg.tryDecryptAsMediatorOrAuditor(
            k.encryptionKeyPair,
            {
              affirmationKey: k.accountPublicKey,
              maxAmount: args.maxAmount,
              maxAssetId: args.maxAssetId ?? null,
            },
          );
          return asKeyHolder ? readAndFreeLeg(asKeyHolder) : null;
        }),
      );
    },
  };

  return {
    handle(request: DartRequest): DartResponse {
      const id = request?.id;
      try {
        if (
          !request ||
          typeof request.op !== 'string' ||
          !Object.hasOwn(ops, request.op) ||
          request.args === null ||
          typeof request.args !== 'object'
        ) {
          throw handlerError(
            'BadRequest',
            `Unknown or malformed request: ${String(request?.op)}`,
          );
        }
        const run = ops[request.op] as (args: unknown) => unknown;
        return { id, ok: true, result: run(request.args) };
      } catch (e) {
        return { id, ok: false, error: toWireError(e) };
      }
    },

    adoptKeys(adopted: AccountKeys): number {
      dropKeys();
      keys = adopted;
      owned = false;
      session += 1;
      return session;
    },
  };
}
