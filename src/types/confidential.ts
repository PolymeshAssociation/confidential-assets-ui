/**
 * Polymesh Confidential Asset Type Definitions
 *
 * Types for Polymesh confidential account keys.
 */

import type { PublicKeysHex } from '@/workers/dartProtocol';

/**
 * An account's public keys, as `0x` hex (`AccountPublicKeys.toJs()`).
 */
export type ConfidentialAccountPublicKeys = PublicKeysHex;

/**
 * Error types that can be thrown by the Confidential key manager
 */
export const ConfidentialErrorType = {
  NOT_INITIALIZED: 'NOT_INITIALIZED',
  INVALID_BYTES: 'INVALID_BYTES',
  INVALID_SEED: 'INVALID_SEED',
  INVALID_DID: 'INVALID_DID',
  KEY_NOT_LOADED: 'KEY_NOT_LOADED',
  OPERATION_IN_PROGRESS: 'OPERATION_IN_PROGRESS',
  INITIALIZATION_FAILED: 'INITIALIZATION_FAILED',
  WASM_ERROR: 'WASM_ERROR',
} as const;

export type ConfidentialErrorType =
  (typeof ConfidentialErrorType)[keyof typeof ConfidentialErrorType];

export class ConfidentialError extends Error {
  type: ConfidentialErrorType;

  constructor(type: ConfidentialErrorType, message: string, cause?: unknown) {
    super(message);
    this.name = 'ConfidentialError';
    this.type = type;
    if (cause) {
      this.cause = cause;
    }
  }
}
