import { describe, expect, it } from 'vitest';
import {
  chainErrorMessage,
  dartErrorMessage,
  errorText,
  getErrorMessage,
  isDartError,
} from '../error';

function dartError(code: string, message = 'raw message', extra = {}) {
  const e = new Error(message) as Error & { code: string };
  e.name = 'DartWasmError';
  e.code = code;
  return Object.assign(e, extra);
}

const CODES = [
  'InvalidInput',
  'DecodeFailed',
  'TrailingBytes',
  'UnsupportedStateVersion',
  'DecryptFailed',
  'AssetMismatch',
  'AmountMismatch',
  'NotMediator',
  'NoPendingState',
  'CommitmentMismatch',
  'ProofFailed',
  'UnknownTransitionKind',
  'Chain',
  'TransactionRefused',
  'InvalidPassword',
  'UnsupportedFormat',
  'KeyMismatch',
  'Internal',
];

describe('isDartError', () => {
  it('recognises DartWasmError-shaped values', () => {
    expect(isDartError(dartError('InvalidPassword'))).toBe(true);
  });
  it('rejects everything else', () => {
    expect(isDartError(new Error('x'))).toBe(false);
    expect(isDartError('x')).toBe(false);
    expect(isDartError(null)).toBe(false);
    expect(isDartError({ name: 'DartWasmError' })).toBe(false);
    expect(isDartError({ name: 'DartWasmError', code: 5 })).toBe(false);
  });
});

describe('dartErrorMessage', () => {
  it('has specific copy for the key codes', () => {
    expect(dartErrorMessage(dartError('InvalidPassword') as never)).toMatch(
      /password/i,
    );
    expect(dartErrorMessage(dartError('ProofFailed') as never)).toMatch(
      /proof/i,
    );
    expect(
      dartErrorMessage(dartError('UnsupportedStateVersion') as never),
    ).toMatch(/older|recover|supported/i);
    expect(dartErrorMessage(dartError('DecryptFailed') as never)).toMatch(
      /decrypt/i,
    );
    expect(dartErrorMessage(dartError('AssetMismatch') as never)).toMatch(
      /asset/i,
    );
    expect(dartErrorMessage(dartError('AmountMismatch') as never)).toMatch(
      /amount/i,
    );
    expect(dartErrorMessage(dartError('NotMediator') as never)).toMatch(
      /mediator/i,
    );
  });
  it('never returns the raw message for a known code', () => {
    for (const code of CODES) {
      const msg = dartErrorMessage(dartError(code, 'RAW') as never);
      expect(msg).not.toContain('RAW');
      expect(msg.length).toBeGreaterThan(10);
    }
  });
  it('falls back to the error message for an unknown code', () => {
    expect(
      dartErrorMessage(dartError('Brand New', 'fallback me') as never),
    ).toBe('fallback me');
  });
  it('maps a refused transaction through its dispatch error', () => {
    const e = dartError('TransactionRefused', 'raw', {
      dispatchError: 'ConfidentialAssets.NullifierAlreadyUsed',
    });
    expect(dartErrorMessage(e as never)).toMatch(/out of date|resync/i);
  });
});

describe('chainErrorMessage', () => {
  it('maps the resync case with or without the pallet prefix', () => {
    expect(chainErrorMessage('NullifierAlreadyUsed')).toMatch(/resync/i);
    expect(chainErrorMessage('ConfidentialAssets.NullifierAlreadyUsed')).toBe(
      chainErrorMessage('NullifierAlreadyUsed'),
    );
  });
  it('maps the other known names', () => {
    expect(chainErrorMessage('CurveTreeRootNotFound')).toMatch(/retry/i);
    for (const n of [
      'SettlementAlreadyExecuted',
      'AlreadyFinalized',
      'InvalidAffirmationStatusTransition',
      'MissingRequiredClaim',
      'InvalidProof',
    ]) {
      expect(chainErrorMessage(n)).toBeTruthy();
    }
  });
  it('maps the asset administration refusals', () => {
    expect(chainErrorMessage('AssetFrozenByRoot')).toBe(
      'The network (Root) froze this asset, and only Root can change that.',
    );
    expect(chainErrorMessage('NotAssetOwner')).toBe(
      "The signing account's identity does not own this asset.",
    );
    expect(chainErrorMessage('NoAuditorsOrMediators')).toBe(
      'An asset needs at least one auditor or mediator.',
    );
    expect(chainErrorMessage('EncryptionKeyNotShared')).toMatch(
      /neither its account's own key nor a key shared/,
    );
    expect(chainErrorMessage('ConfidentialAssets.AssetMissing')).toBe(
      'The chain has no asset with this ID.',
    );
  });
  it('maps NotLastPendingAffirmation', () => {
    expect(chainErrorMessage('NotLastPendingAffirmation')).toBe(
      'This is not the last affirmation the transfer is waiting for.',
    );
  });

  it('returns undefined for unknown names', () => {
    expect(chainErrorMessage('Nope')).toBeUndefined();
  });
});

describe('getErrorMessage', () => {
  it('uses the mapped copy for DART errors', () => {
    expect(getErrorMessage(dartError('InvalidPassword', 'RAW'))).not.toContain(
      'RAW',
    );
  });
  it('still handles plain values', () => {
    expect(getErrorMessage(new Error('boom'))).toBe('boom');
    expect(getErrorMessage('str')).toBe('str');
    expect(getErrorMessage({})).toBe('Unknown error');
  });
  it('uses the fallback only for a value with no message', () => {
    expect(getErrorMessage({}, 'Failed to delete key')).toBe(
      'Failed to delete key',
    );
    expect(getErrorMessage(undefined, 'Failed to delete key')).toBe(
      'Failed to delete key',
    );
    expect(getErrorMessage(new Error('boom'), 'Failed')).toBe('boom');
    expect(getErrorMessage('str', 'Failed')).toBe('str');
    expect(getErrorMessage({ message: 'obj' }, 'Failed')).toBe('obj');
    expect(getErrorMessage(dartError('InvalidPassword', 'RAW'), 'Failed')).toBe(
      getErrorMessage(dartError('InvalidPassword', 'RAW')),
    );
  });
  it('treats an empty or non-text message as no message', () => {
    expect(getErrorMessage({ message: undefined }, 'Failed')).toBe('Failed');
    expect(getErrorMessage({ message: 42 }, 'Failed')).toBe('Failed');
    expect(getErrorMessage({ message: '' }, 'Failed')).toBe('Failed');
    expect(getErrorMessage(new Error(), 'Failed')).toBe('Failed');
    expect(getErrorMessage(new Error())).toBe('Error');
    expect(getErrorMessage({ message: undefined })).toBe('Unknown error');
  });
});

describe('errorText', () => {
  it('is the raw message, without mapping library codes', () => {
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText(dartError('InvalidPassword', 'raw message'))).toBe(
      'raw message',
    );
    expect(errorText('plain')).toBe('plain');
    expect(errorText(42)).toBe('42');
    expect(errorText({ message: 'x' })).toBe('[object Object]');
  });
});
