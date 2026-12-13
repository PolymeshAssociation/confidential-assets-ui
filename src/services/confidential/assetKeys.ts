/**
 * An asset's auditor and mediator keys: the arguments `createAsset` and `updateAssetKeys` take,
 * and the key set the chain holds now.
 *
 * The chain stores an asset's keys as one `Keys` value (`confidentialAssets.keys(assetId)`):
 * `encKeys`, every encryption key legs are encrypted to (auditors and mediators together), and
 * `mediators`, the mediator account keys. A mediator's encryption key is its account's own
 * (`accountEncryptionKey`) or a key shared with it (`distributeEncryptionKey`). This app splits
 * `encKeys` into auditors and own-key mediators; a set it can't split that way is marked
 * `usesSharedKey`.
 *
 * Reads only. No library call and no extrinsic.
 */

import { normalizeHexKey } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import type { BTreeMap, BTreeSet, Option } from '@polkadot/types';
import type {
  PolymeshDartBpAssetAssetKeys,
  PolymeshDartBpKeysAccountPublicKey,
  PolymeshDartBpKeysEncryptionPublicKey,
} from '@polkadot/types/lookup';
import { apiAtBest } from './chainBlock';
import { readAccountEncryptionKey } from './chainReads';

/** A mediator as the chain takes it. */
export interface MediatorKeyPair {
  /** The mediator's account public key, 0x hex. */
  accountKey: string;
  /** The encryption key legs are encrypted to for it, 0x hex. */
  encryptionKey: string;
}

/** The asset's keys as plain hex values, read at one block. */
export interface AssetKeySet {
  assetId: string;
  blockHash: string;
  /** Auditor encryption keys. */
  auditors: string[];
  /** Mediators whose encryption key is their account's own. */
  mediators: MediatorKeyPair[];
  /**
   * True when the keys can't be split into auditors and own-key mediators: a mediator account
   * whose own encryption key is not in `encKeys` (it uses a shared key), or an account with no
   * `accountEncryptionKey`. The edit form is read-only then.
   */
  usesSharedKey: boolean;
  /** `0x` hex of the SCALE-encoded `Keys` value: what `sameKeySet` compares. */
  encoded: string;
}

/** An asset's `keys` value as hex. */
export interface DecodedAssetKeys {
  /** Mediator account public keys. */
  mediators: string[];
  /** Every encryption key legs are encrypted to: the auditors' and the mediators'. */
  encKeys: string[];
}

/** `confidentialAssets.keys(assetId)` as hex; `null` when the asset has no keys. Pure. */
export function decodeAssetKeys(
  option: Option<PolymeshDartBpAssetAssetKeys>,
): DecodedAssetKeys | null {
  if (option.isNone) return null;
  const keys = option.unwrap();
  return {
    mediators: [...keys.mediators].map((k) => k.toHex()),
    encKeys: [...keys.encKeys].map((k) => k.toHex()),
  };
}

/**
 * The auditor keys among an asset's `encKeys`: an `encKey` that is a mediator's own encryption
 * key belongs to that mediator, every other one is an auditor key. Keys compared and returned
 * after `normalizeHexKey`, in `encKeys` order. Pure.
 * @param mediatorOwnKeys - the mediators' own encryption keys the caller knows (`null`: none)
 */
export function auditorKeysOf(
  encKeys: readonly string[],
  mediatorOwnKeys: Iterable<string | null>,
): string[] {
  const own = new Set<string>();
  for (const key of mediatorOwnKeys) {
    if (key !== null) own.add(normalizeHexKey(key));
  }
  return encKeys.map(normalizeHexKey).filter((key) => !own.has(key));
}

/**
 * Splits an asset's `encKeys` into auditors and own-key mediators: `encKeys` minus the
 * mediators' own keys are the auditors (`auditorKeysOf`). Pure.
 * @param ownEncryptionKey - a mediator account's `accountEncryptionKey`, null when it has none
 */
export function splitAssetKeys(
  encKeys: readonly string[],
  mediatorAccounts: readonly string[],
  ownEncryptionKey: (account: string) => string | null,
): Pick<AssetKeySet, 'auditors' | 'mediators' | 'usesSharedKey'> {
  const enc = encKeys.map(normalizeHexKey);
  const encSet = new Set(enc);
  const mediators: MediatorKeyPair[] = [];
  let usesSharedKey = false;
  for (const account of mediatorAccounts) {
    const own = ownEncryptionKey(account);
    const encryptionKey = own === null ? null : normalizeHexKey(own);
    if (encryptionKey === null || !encSet.has(encryptionKey)) {
      usesSharedKey = true;
      continue;
    }
    mediators.push({ accountKey: normalizeHexKey(account), encryptionKey });
  }
  return {
    auditors: auditorKeysOf(
      enc,
      mediators.map((m) => m.encryptionKey),
    ),
    mediators,
    usesSharedKey,
  };
}

/** Same asset and same encoded keys. Pure. */
export function sameKeySet(a: AssetKeySet, b: AssetKeySet): boolean {
  return a.assetId === b.assetId && a.encoded === b.encoded;
}

export interface KeySetDiff {
  auditors: { added: string[]; removed: string[]; kept: string[] };
  /** By encryption key. */
  mediators: { added: string[]; removed: string[]; kept: string[] };
  changed: boolean;
}

function diffKeys(current: readonly string[], next: readonly string[]) {
  const before = new Set(current.map(normalizeHexKey));
  const after = new Set(next.map(normalizeHexKey));
  return {
    added: [...after].filter((k) => !before.has(k)),
    removed: [...before].filter((k) => !after.has(k)),
    kept: [...after].filter((k) => before.has(k)),
  };
}

/** What a key update changes, per role. Keys compared after `normalizeHexKey`. Pure. */
export function diffKeySets(
  current: Pick<AssetKeySet, 'auditors' | 'mediators'>,
  next: { auditors: readonly string[]; mediators: readonly string[] },
): KeySetDiff {
  const auditors = diffKeys(current.auditors, next.auditors);
  const mediators = diffKeys(
    current.mediators.map((m) => m.encryptionKey),
    next.mediators,
  );
  const changed = [auditors, mediators].some(
    (d) => d.added.length > 0 || d.removed.length > 0,
  );
  return { auditors, mediators, changed };
}

/**
 * The asset's `keys` and each mediator's `accountEncryptionKey`, read at one block (the best
 * head).
 * @throws the chain error; Error if the asset has no keys (no such asset)
 */
export async function queryAssetKeySet(
  polkadotApi: ApiPromise,
  assetId: string,
): Promise<AssetKeySet> {
  const best = await apiAtBest(polkadotApi);
  const { at } = best;
  const keysOption = await at.query.confidentialAssets.keys(assetId);
  const keys = decodeAssetKeys(keysOption);
  if (!keys) {
    throw new Error(`The chain has no keys for asset ${assetId}.`);
  }
  const mediatorAccounts = keys.mediators;
  const ownKeys = await Promise.all(
    mediatorAccounts.map((account) => readAccountEncryptionKey(at, account)),
  );
  const own = new Map<string, string | null>(
    mediatorAccounts.map((account, i) => [account, ownKeys[i]]),
  );
  return {
    assetId,
    blockHash: best.hash,
    ...splitAssetKeys(
      keys.encKeys,
      mediatorAccounts,
      (account) => own.get(account) ?? null,
    ),
    encoded: keysOption.unwrap().toHex(),
  };
}

/**
 * The `mediators` and `auditors` arguments of `createAsset` and `updateAssetKeys`. Each
 * mediator encryption key is resolved to its account with `encryptionKeyAccount`.
 * @throws Error naming a mediator key that is not registered
 */
export async function buildAssetKeyArgs(
  polkadotApi: ApiPromise,
  auditors: readonly string[],
  mediators: readonly string[],
): Promise<{
  mediatorKeys: BTreeMap<
    PolymeshDartBpKeysAccountPublicKey,
    PolymeshDartBpKeysEncryptionPublicKey
  >;
  auditorKeys: BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>;
}> {
  // The chain takes each mediator as its account public key → encryption public key.
  const mediatorMap = new Map<
    PolymeshDartBpKeysAccountPublicKey,
    PolymeshDartBpKeysEncryptionPublicKey
  >();
  for (const encKeyHex of mediators) {
    const accountKeyOption =
      await polkadotApi.query.confidentialAssets.encryptionKeyAccount(
        encKeyHex,
      );
    if (accountKeyOption.isNone) {
      throw new Error(
        `Mediator encryption key ${encKeyHex} is not registered on-chain`,
      );
    }
    const mediatorEncKey = polkadotApi.createType(
      'PolymeshDartBpKeysEncryptionPublicKey',
      encKeyHex,
    ) as PolymeshDartBpKeysEncryptionPublicKey;

    mediatorMap.set(accountKeyOption.unwrap(), mediatorEncKey);
  }
  const mediatorKeys = polkadotApi.createType(
    'BTreeMap<PolymeshDartBpKeysAccountPublicKey, PolymeshDartBpKeysEncryptionPublicKey>',
    mediatorMap,
  ) as BTreeMap<
    PolymeshDartBpKeysAccountPublicKey,
    PolymeshDartBpKeysEncryptionPublicKey
  >;
  const auditorKeys = polkadotApi.createType(
    'BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>',
    auditors.map((hex) =>
      polkadotApi.createType('PolymeshDartBpKeysEncryptionPublicKey', hex),
    ),
  ) as BTreeSet<PolymeshDartBpKeysEncryptionPublicKey>;
  return { mediatorKeys, auditorKeys };
}

/** One of an asset's mediators, as the chain holds them now. */
export interface AssetMediator {
  /** The mediator's account public key, 0x hex. */
  accountKey: string;
  /** Its account's own encryption key (`accountEncryptionKey`), 0x hex; `null` when none. */
  encryptionKey: string | null;
}

/**
 * An asset's mediators and each one's own encryption key, read at one block (the best head).
 * The mediators a settlement leg names are fixed when it is built; these are the asset's now.
 * @returns `[]` for an asset with no keys
 * @throws the chain error
 */
export async function queryAssetMediators(
  polkadotApi: ApiPromise,
  assetId: string,
): Promise<AssetMediator[]> {
  const { at } = await apiAtBest(polkadotApi);
  const keys = decodeAssetKeys(await at.query.confidentialAssets.keys(assetId));
  if (!keys) return [];
  return Promise.all(
    keys.mediators.map(async (account) => {
      const own = await readAccountEncryptionKey(at, account);
      return {
        accountKey: normalizeHexKey(account),
        encryptionKey: own === null ? null : normalizeHexKey(own),
      };
    }),
  );
}
