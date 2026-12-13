import { fakeApi } from '@/test/fakeEvents';
import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  SignerChangedError,
  assertExpectedSigner,
  bindToSigner,
} from '../expectedSigner';
import { outcomeFromError } from '../outcome';

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

describe('assertExpectedSigner', () => {
  it('throws before signing when the selected account is not the expected signer', () => {
    expect(() => assertExpectedSigner(ALICE, BOB)).toThrow(SignerChangedError);
  });

  it('signs when it is, under any address prefix', () => {
    expect(() =>
      assertExpectedSigner(ALICE, encodeAddress(ALICE, 12)),
    ).not.toThrow();
  });

  it('signs anything when no signer is expected', () => {
    expect(() => assertExpectedSigner(undefined, BOB)).not.toThrow();
  });

  it('is a "never sent" error: every pending update is discarded', () => {
    let error: unknown;
    try {
      assertExpectedSigner(ALICE, BOB);
    } catch (e) {
      error = e;
    }
    expect(outcomeFromError(error, fakeApi())).toMatchObject({
      kind: 'refused',
    });
  });
});

describe('bindToSigner', () => {
  /** A submit that, as TransactionProvider does, checks the account selected when it is called. */
  function fakeProvider(initial: string) {
    const wallet = { selected: initial };
    const signed: string[] = [];
    const submit = vi.fn(
      async (params: { tag: string; expectedSigner?: string }) => {
        assertExpectedSigner(params.expectedSigner, wallet.selected);
        signed.push(wallet.selected);
        return params.tag;
      },
    );
    return { wallet, signed, submit };
  }

  it('passes the account selected at the start as the expected signer', async () => {
    const { submit } = fakeProvider(ALICE);
    await bindToSigner(submit, ALICE)({ tag: 'mint' });
    expect(submit).toHaveBeenCalledWith({ tag: 'mint', expectedSigner: ALICE });
  });

  it('refuses before signing when the account changed after the start: nothing is sent', async () => {
    const { wallet, signed, submit } = fakeProvider(ALICE);
    const bound = bindToSigner(submit, ALICE);
    // The wallet's account changes while the proof is built.
    wallet.selected = BOB;
    await expect(bound({ tag: 'registerAccount' })).rejects.toBeInstanceOf(
      SignerChangedError,
    );
    expect(signed).toEqual([]);
  });

  it('signs when the account is unchanged, under any address prefix', async () => {
    const { wallet, signed, submit } = fakeProvider(ALICE);
    const bound = bindToSigner(submit, ALICE);
    wallet.selected = encodeAddress(ALICE, 12);
    await expect(bound({ tag: 'registerAsset' })).resolves.toBe(
      'registerAsset',
    );
    expect(signed).toHaveLength(1);
  });

  it("keeps a call's own expected signer", async () => {
    const { submit } = fakeProvider(BOB);
    await expect(
      bindToSigner(submit, BOB)({ tag: 'instant', expectedSigner: ALICE }),
    ).rejects.toBeInstanceOf(SignerChangedError);
  });

  it('without an account at the start, is the plain submit', () => {
    const { submit } = fakeProvider(ALICE);
    expect(bindToSigner(submit, undefined)).toBe(submit);
  });
});
