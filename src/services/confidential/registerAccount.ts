/**
 * Confidential Account Registration Service
 *
 * Handles registration of confidential DART account keys on-chain,
 * linking them to the user's Polymesh identity.
 */

import type { SubmitTransaction } from '@/services/transaction/types';
import type { ConfidentialAccountPublicKeys } from '@/types/confidential';
import { hexByteLength } from '@/utils/hex';
import type { ApiPromise } from '@polkadot/api';
import type { ChainRecord } from './chainRecord';
import { envelopeOf, recordOf, registeredDidOf } from './chainRecord';
import type { DartApi } from './dartApi';

export interface RegisterAccountParams {
  /**
   * User's on-chain Polymesh identity (DID) as 0x-prefixed hex string
   */
  did: string | Uint8Array;

  /**
   * Polkadot API instance from SDK
   */
  polkadotApi: ApiPromise;

  /**
   * The holder of the confidential account's keys (the DART worker in the browser).
   */
  dart: DartApi;

  /**
   * Transaction submission function from useTransaction hook
   */
  submitTransaction: SubmitTransaction;

  /**
   * Optional callback for status updates during proof generation
   */
  onProofGenerating?: () => void;
  onProofGenerated?: () => void;
}

export interface RegisterAccountResult {
  txHash: string;
  blockHash: string;
  blockNumber: number;
  txIndex: number;
  publicKeys: ConfidentialAccountPublicKeys;
  /** The public record: the keys, bound to the signer's identity. */
  chainRecord: ChainRecord;
}

/**
 * Register confidential account on-chain
 *
 * Generates a SCALE-encoded account registration proof (which includes the public keys
 * and zero-knowledge proof) with `keys.accountRegistrationProof(did)`, in the worker
 * (`dartHandler.ts`), and submits it with `confidentialAssets.registerAccounts` to link DART
 * keys with a DID.
 *
 * @param params - Registration parameters
 * @returns Transaction result with public keys
 */
export async function registerConfidentialAccount(
  params: RegisterAccountParams,
): Promise<RegisterAccountResult> {
  const {
    did,
    polkadotApi,
    dart,
    submitTransaction,
    onProofGenerating,
    onProofGenerated,
  } = params;

  const publicKeys = await dart.publicKeys();

  // Generate the SCALE-encoded proof (public keys and ZK proof). The library checks the DID
  // (32 bytes, hex or bytes) and throws InvalidInput otherwise.
  onProofGenerating?.();
  const { proofHex } = await dart.accountRegistrationProof({ did });

  onProofGenerated?.();

  // Submit transaction
  const tx = polkadotApi.tx.confidentialAssets.registerAccounts(proofHex);

  const result = await submitTransaction({
    tx,
    tag: 'confidentialAssets.registerAccounts',
  });

  const chainRecord = recordOf(
    envelopeOf('registerAccounts', result, polkadotApi),
    { bytes: hexByteLength(proofHex), count: 1 },
    [],
    {
      call: 'registerAccounts',
      accountPublicKey: publicKeys.accountPublicKey,
      encryptionPublicKey: publicKeys.encryptionPublicKey,
      did: registeredDidOf(result.events, polkadotApi),
    },
  );

  return {
    ...result,
    publicKeys,
    chainRecord,
  };
}
