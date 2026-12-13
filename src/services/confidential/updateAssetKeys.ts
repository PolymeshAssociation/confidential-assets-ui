/**
 * Replacing a confidential asset's auditors and mediators:
 * `confidentialAssets.updateAssetKeys(assetId, mediators, auditors)`.
 *
 * The call replaces the whole key set with exactly the lists given; there is no add or remove
 * call. Who may call: a signed key with call permission whose identity owns the asset (Root
 * cannot). The chain checks, in order: `BadOrigin`, `AssetMissing`, `NotAssetOwner`; per
 * mediator `AccountMissing`, `EncryptionKeyMissing`, `EncryptionKeyNotShared` (its key must be
 * the account's own or one shared with it) and `MissingRequiredClaim` (Mediator role); per
 * auditor `EncryptionKeyMissing` and `MissingRequiredClaim` (Auditor role);
 * `NoAuditorsOrMediators`; then `AssetStateInvalid` while it writes the asset's leaf. Every key
 * in the new lists is checked, kept keys included; the owner's own AssetCreator claim is not.
 * The chain does not compare the new lists with the old: an identical update succeeds and costs
 * the fee.
 *
 * Events: `AssetUpdated { callerDid, assetId, mediators, auditors }` (the complete new lists)
 * and `AssetStateLeafUpdated { leafIndex = assetId, assetLeaf }`.
 *
 * Untouched: the freeze flag, balances, account states, and existing settlements (they keep the
 * encrypted legs and mediators they were created with). A proof built on an asset tree root from
 * before the update still uses the old keys, until that root is older than
 * `maxAssetCurveTreeRootAge`.
 */

import { refusedDispatchError } from '@/services/transaction/outcome';
import type { TransactionResult } from '@/services/transaction/types';
import type { ApiPromise } from '@polkadot/api';
import { asAssetAdminRefusal } from './assetAdminErrors';
import type { AssetKeySet, MediatorKeyPair } from './assetKeys';
import { buildAssetKeyArgs, queryAssetKeySet, sameKeySet } from './assetKeys';
import type { ChainRecord } from './chainRecord';
import { envelopeOf, recordOf } from './chainRecord';
import type { CreateAssetParams } from './createAsset';
import { MissingRoleClaimError, validateAssetKeys } from './createAsset';
import { assertAssetId, assetLeafFromEvents } from './setAssetFrozen';

/** User copy for an `updateAssetKeys` that the chain refused with `MissingRequiredClaim`. */
export const UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE =
  "The chain refused this for a missing role claim: each auditor's and mediator's identity in " +
  "the new list needs its role's claim from a trusted issuer, not expired. That includes the " +
  'keys you kept. The form shows which.';

export interface UpdateAssetKeysParams {
  assetId: string;
  /** Encryption public keys (hex): the complete new lists. */
  auditors: string[];
  mediators: string[];
  /** The key set the caller's form was opened on. */
  expected: AssetKeySet;
  polkadotApi: ApiPromise;
  submitTransaction: CreateAssetParams['submitTransaction'];
}

export interface UpdateAssetKeysResult extends TransactionResult {
  /** From `AssetUpdated`. */
  auditors: string[];
  mediators: MediatorKeyPair[];
  /** From `AssetStateLeafUpdated`. */
  assetLeaf: string;
  /** The public record of the call. */
  chainRecord: ChainRecord;
}

/** The chain's keys differ from `expected`. Nothing was submitted. */
export class AssetKeysChangedError extends Error {
  readonly current: AssetKeySet;

  constructor(current: AssetKeySet) {
    super(
      "This asset's keys changed on chain after the form was opened. Nothing was submitted.",
    );
    this.name = 'AssetKeysChangedError';
    this.current = current;
  }
}

/**
 * Replaces the asset's auditors and mediators with `auditors` and `mediators`, after checking
 * the keys locally and that the chain still holds the key set the form was opened on.
 * @throws Error from `validateAssetKeys` (no key, or a key that is not a curve point)
 * @throws AssetKeysChangedError
 * @throws Error from `buildAssetKeyArgs` (a mediator key that is not registered)
 * @throws MissingRoleClaimError for `MissingRequiredClaim`
 * @throws AssetAdminRefusedError for any other refusal in a block
 * @throws TransactionError when it was never sent or the outcome is unknown
 */
export async function updateConfidentialAssetKeys(
  params: UpdateAssetKeysParams,
): Promise<UpdateAssetKeysResult> {
  const { assetId, expected, polkadotApi, submitTransaction } = params;
  assertAssetId(assetId);
  const auditors = params.auditors.map((hex) => hex.trim());
  const mediators = params.mediators.map((hex) => hex.trim());

  validateAssetKeys(auditors, mediators);

  const current = await queryAssetKeySet(polkadotApi, assetId);
  if (!sameKeySet(expected, current)) {
    throw new AssetKeysChangedError(current);
  }

  const { mediatorKeys, auditorKeys } = await buildAssetKeyArgs(
    polkadotApi,
    auditors,
    mediators,
  );
  const tx = polkadotApi.tx.confidentialAssets.updateAssetKeys(
    assetId,
    mediatorKeys,
    auditorKeys,
  );

  let result: TransactionResult;
  try {
    result = await submitTransaction({
      tx,
      tag: 'confidentialAssets.updateAssetKeys',
    });
  } catch (err) {
    const refused = refusedDispatchError(err, polkadotApi);
    if (
      refused?.section === 'confidentialAssets' &&
      refused.name === 'MissingRequiredClaim'
    ) {
      throw new MissingRoleClaimError(
        err,
        UPDATE_KEYS_MISSING_ROLE_CLAIM_MESSAGE,
      );
    }
    throw asAssetAdminRefusal(err, polkadotApi);
  }

  for (const { event } of result.events) {
    if (
      polkadotApi.events.confidentialAssets.AssetUpdated.is(event) &&
      event.data.assetId.toString() === assetId
    ) {
      const assetLeaf = assetLeafFromEvents(
        result.events,
        polkadotApi,
        assetId,
      );
      if (assetLeaf === undefined) {
        throw new Error(
          'The keys were updated, but the block has no AssetStateLeafUpdated event for the asset.',
        );
      }
      const newAuditors = [...event.data.auditors].map((k) => k.toHex());
      const newMediators = [...event.data.mediators.entries()].map(
        ([account, enc]) => ({
          accountKey: account.toHex(),
          encryptionKey: enc.toHex(),
        }),
      );
      const chainRecord = recordOf(
        envelopeOf('updateAssetKeys', result, polkadotApi),
        null,
        [],
        {
          call: 'updateAssetKeys',
          assetId,
          auditors: newAuditors,
          mediators: newMediators.map((m) => m.accountKey),
          assetLeaf,
        },
      );
      return {
        ...result,
        auditors: newAuditors,
        mediators: newMediators,
        assetLeaf,
        chainRecord,
      };
    }
  }
  throw new Error(
    'The keys were updated, but the block has no AssetUpdated event for the asset.',
  );
}
