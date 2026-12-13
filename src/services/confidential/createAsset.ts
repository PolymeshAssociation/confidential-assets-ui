/**
 * Confidential Asset Creation Service
 *
 * Handles creation of confidential assets on-chain
 */

import { refusedDispatchError } from '@/services/transaction/outcome';
import type {
  SubmitTransaction,
  TransactionResult,
} from '@/services/transaction/types';
import type { AssetMetadata } from '@/types/asset';
import { encodeMetadata } from '@/utils/metadata';
import type { ApiPromise } from '@polkadot/api';
import { EncryptionPublicKey } from '@polymesh/dart-wasm';
import { buildAssetKeyArgs } from './assetKeys';
import type { ChainRecord } from './chainRecord';
import { envelopeOf, recordOf } from './chainRecord';

export interface CreateAssetParams {
  /**
   * Full name of the asset
   */
  name: string;

  /**
   * Short identifier (e.g., BTC, AAPL, GOLD, USDC)
   */
  symbol: string;

  /**
   * Number of decimal places for divisibility - 0 to 8 (max)
   * Note: This should be set as low as possible to keep
   * decryption time low and prevent low, decimal adjusted, maximum total supply.
   */
  decimals: number;

  /**
   * Array of mediator encryption public keys (hex strings)
   */
  mediators: string[];

  /**
   * Array of auditor encryption public keys (hex strings)
   */
  auditors: string[];

  /**
   * Asset metadata
   */
  metadata: AssetMetadata;

  /**
   * Polkadot API instance from SDK
   */
  polkadotApi: ApiPromise;

  /**
   * Transaction submission function from useTransaction hook
   */
  submitTransaction: SubmitTransaction;
}

export interface CreateAssetResult extends TransactionResult {
  /**
   * On-chain asset ID (from the `ConfidentialAssets.AssetCreated` event)
   */
  assetId: string;
  /** The public record: every detail of the asset is public. */
  chainRecord: ChainRecord;
}

/** User copy for a `createAsset` that the chain refused with `MissingRequiredClaim`. */
const MISSING_ROLE_CLAIM_MESSAGE =
  "The chain refused this for a missing role claim: your identity needs this network's " +
  "asset creator claim, and each auditor's and mediator's identity needs its role's claim, " +
  'each from a trusted issuer and not expired. The Create asset form shows which.';

/**
 * Thrown by `createConfidentialAsset` (and `updateConfidentialAssetKeys`, with its own message)
 * when the chain refused it with `MissingRequiredClaim`.
 */
export class MissingRoleClaimError extends Error {
  readonly cause: unknown;

  constructor(cause: unknown, message: string = MISSING_ROLE_CLAIM_MESSAGE) {
    super(message);
    this.name = 'MissingRoleClaimError';
    this.cause = cause;
  }
}

/**
 * Checks the auditor and mediator encryption keys before submitting: at least one key in
 * total, and each a valid encryption public key (on the curve and not the identity), which the
 * chain otherwise refuses only when it decodes the call.
 * @throws Error naming the first invalid key
 */
export function validateAssetKeys(auditors: string[], mediators: string[]) {
  if (auditors.length + mediators.length === 0) {
    throw new Error(
      'A confidential asset needs at least one auditor or mediator.',
    );
  }
  const check = (role: 'Auditor' | 'Mediator', hex: string) => {
    try {
      EncryptionPublicKey.fromHex(hex.trim()).free();
    } catch {
      throw new Error(
        `${role} key ${hex} is not a valid encryption public key (0x + 64 hex characters, a point on the curve, not the identity).`,
      );
    }
  };
  auditors.forEach((hex) => check('Auditor', hex));
  mediators.forEach((hex) => check('Mediator', hex));
}

/**
 * Create a new confidential asset on-chain
 *
 * The chain requires at least one auditor or mediator. When the network sets role
 * requirements (`confidentialAssets.requiredClaims`, see `roleClaims.ts`), it also requires
 * the AssetCreator claim on the caller's identity, the Auditor claim on each auditor key's
 * identity and the Mediator claim on each mediator account's identity (the Auditor
 * requirement when no Mediator one is set), each from a trusted issuer and not expired. The
 * claims are read from the chain; their shape is whatever the network set.
 *
 * @param params - Asset creation parameters
 * @returns Transaction result with asset ID
 * @throws MissingRoleClaimError if the chain refused it for a missing role claim
 */
export async function createConfidentialAsset(
  params: CreateAssetParams,
): Promise<CreateAssetResult> {
  const { name, symbol, decimals, metadata, polkadotApi, submitTransaction } =
    params;
  const auditors = params.auditors.map((hex) => hex.trim());
  const mediators = params.mediators.map((hex) => hex.trim());

  validateAssetKeys(auditors, mediators);

  // Encode metadata to compact JSON
  const encodedMetadata = encodeMetadata(metadata);

  const { mediatorKeys, auditorKeys } = await buildAssetKeyArgs(
    polkadotApi,
    auditors,
    mediators,
  );

  const tx = polkadotApi.tx.confidentialAssets.createAsset(
    name,
    symbol,
    decimals,
    mediatorKeys,
    auditorKeys,
    encodedMetadata,
  );

  let result: TransactionResult;
  try {
    result = await submitTransaction({
      tx,
      tag: 'confidentialAssets.createAsset',
    });
  } catch (err) {
    const refusal = refusedDispatchError(err, polkadotApi);
    if (
      refusal?.section === 'confidentialAssets' &&
      refusal.name === 'MissingRequiredClaim'
    ) {
      throw new MissingRoleClaimError(err);
    }
    throw err;
  }

  for (const { event } of result.events) {
    if (polkadotApi.events.confidentialAssets.AssetCreated.is(event)) {
      const assetId = event.data.assetId.toString();
      const chainRecord = recordOf(
        envelopeOf('createAsset', result, polkadotApi),
        null,
        [],
        {
          call: 'createAsset',
          assetId,
          name,
          symbol,
          decimals,
          auditors,
          mediators,
          dataBytes: new TextEncoder().encode(encodedMetadata).length,
        },
      );
      return { ...result, assetId, chainRecord };
    }
  }
  throw new Error('Asset created but asset ID not found in events');
}
