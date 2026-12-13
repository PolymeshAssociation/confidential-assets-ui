import { newKeys } from '@/test/keys';
import type { AccountAssetState, AccountKeys } from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stateAfterProof } from '../stateAfterProof';

const DID = '0x' + '42'.repeat(32);

describe('stateAfterProof', () => {
  let keys: AccountKeys;
  let state: AccountAssetState;

  beforeAll(() => {
    keys = newKeys();
    const registration = keys.accountAssetRegistration(7, DID);
    try {
      state = registration.accountAssetState();
    } finally {
      registration.free();
    }
  });

  afterAll(() => {
    state.free();
    keys.clear();
  });

  it('refuses bytes without a pending update, and leaves the sent state usable', () => {
    expect(() => stateAfterProof(state, state.toBytes())).toThrow(
      'The proof worker returned a state that does not match the one sent.',
    );
    // Not freed: the caller still owns it.
    expect(state.assetId()).toBe(7);
  });
});
