// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944). Run with `pnpm test:chain`; excluded from `pnpm test`.
//
// The accounts of one recovery phrase on chain: a fresh phrase per run (so its keys are new on
// a chain that is not reset), accounts 0 and 1 registered to two pool identities, then account 2
// to the identity of account 0. The phrase's accounts are found again from the phrase, the
// keys stored "here", and the chain's `accountDid`.
import type { KeyringPair } from '@/test/chain';
import { connectDevChain, submitterFor, takeSlot } from '@/test/chain';
import { keysFromMnemonic, newMnemonic, publicKeysOf } from '@/test/keys';
import { createDartHandler } from '@/workers/dartHandler';
import type { DartOp, DartOps, PublicKeysHex } from '@/workers/dartProtocol';
import type { ApiPromise } from '@polkadot/api';
import * as lib from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkAccountRegistration } from '../checkAccountRegistration';
import { createDirectDart } from '../dartDirect';
import { findRegisteredAccounts, listPhraseAccounts } from '../phraseAccounts';
import { registerConfidentialAccount } from '../registerAccount';

const PASSWORD = 'phrase accounts chain test';

describe('accounts of one recovery phrase on the dev chain', () => {
  let api: ApiPromise;
  let mnemonic: string;
  let first: { pair: KeyringPair; did: string };
  let second: { pair: KeyringPair; did: string };
  const publicKeys: PublicKeysHex[] = [];
  const handler = createDartHandler(lib);
  let nextId = 1;

  /** One request to the worker's handler, as the worker runs it. */
  function call<K extends DartOp>(
    op: K,
    args: DartOps[K]['args'],
  ): DartOps[K]['result'] {
    const response = handler.handle({ id: nextId++, op, args });
    if (!response.ok) {
      throw new Error(`${op}: ${response.error.code}`);
    }
    return response.result as DartOps[K]['result'];
  }

  const derive = async (accounts: number[]) =>
    call('publicKeysFromMnemonic', { mnemonic, accounts }).publicKeys;

  async function register(account: number, to: typeof first): Promise<void> {
    const keys = keysFromMnemonic(mnemonic, account);
    try {
      await registerConfidentialAccount({
        did: to.did,
        polkadotApi: api,
        dart: createDirectDart(keys),
        submitTransaction: submitterFor(api, to.pair),
      });
    } finally {
      keys.clear();
    }
  }

  beforeAll(async () => {
    api = await connectDevChain();
    const slot = await takeSlot();
    // Two onboarded identities of this file's slot. They may hold other accounts already.
    first = slot.receiver;
    second = slot.mediator;
    mnemonic = newMnemonic();
    for (const account of [0, 1, 2]) {
      const keys = keysFromMnemonic(mnemonic, account);
      try {
        publicKeys.push(publicKeysOf(keys));
      } finally {
        keys.clear();
      }
    }
  }, 120_000);

  afterAll(async () => {
    await api?.disconnect();
  });

  it('two accounts of one phrase register as unrelated keys', async () => {
    await register(0, first);
    await register(1, second);
    const [did0, did1] = await Promise.all(
      [0, 1].map((a) =>
        checkAccountRegistration({
          accountPublicKey: publicKeys[a].accountPublicKey,
          polkadotApi: api,
        }),
      ),
    );
    expect(did0).toBe(first.did);
    expect(did1).toBe(second.did);
    expect(first.did).not.toBe(second.did);
    expect(publicKeys[0].accountPublicKey).not.toBe(
      publicKeys[1].accountPublicKey,
    );
    expect(publicKeys[0].encryptionPublicKey).not.toBe(
      publicKeys[1].encryptionPublicKey,
    );
  }, 180_000);

  it('the accounts of a phrase are found by their registrations', async () => {
    const source = { ...publicKeys[0], account: 0 };
    const storedKeys = [
      {
        name: 'Account 0',
        accountPublicKey: publicKeys[0].accountPublicKey,
        account: 0,
      },
    ];
    // From the phrase and the stored keys alone: account 1 looks free.
    const listed = await listPhraseAccounts({ derive, source, storedKeys });
    expect(listed.next).toBe(1);
    expect(listed.rows[1].registeredDid).toBeUndefined();

    // Account 1 is registered: the finalized head must include it.
    const found = await findRegisteredAccounts({
      rows: listed.rows,
      polkadotApi: api,
    });
    expect(found[0].registeredDid).toBeUndefined(); // stored here: not asked
    expect(found[1].registeredDid).toBe(second.did);
    expect(found[2].registeredDid).toBeNull();

    const known = new Map(
      found
        .filter((r) => r.registeredDid !== undefined)
        .map((r) => [r.publicKeys.accountPublicKey, r.registeredDid ?? null]),
    );
    const again = await listPhraseAccounts({
      derive,
      source,
      storedKeys,
      knownRegistrations: known,
    });
    expect(again.next).toBe(2);
  }, 120_000);

  it('an account added from the phrase is the one the chain knows', () => {
    const { keyFile, publicKeys: written } = call('keyFileFromMnemonic', {
      mnemonic,
      account: 1,
      password: PASSWORD,
      name: 'Account 1',
    });
    expect(written).toEqual(publicKeys[1]);
    expect(call('checkKeyFile', { keyFile, password: PASSWORD })).toEqual({
      publicKeys: publicKeys[1],
    });
    expect(JSON.parse(keyFile).meta.derivationPath).toBe("m/44'/595'/1'/0/0");
  });

  it('two accounts of one phrase can register to one identity', async () => {
    await register(2, first);
    expect(
      await checkAccountRegistration({
        accountPublicKey: publicKeys[2].accountPublicKey,
        polkadotApi: api,
      }),
    ).toBe(first.did);
    const [held0, held2] = await Promise.all(
      [0, 2].map((a) =>
        api.query.confidentialAssets.didAccounts(
          first.did,
          publicKeys[a].accountPublicKey,
        ),
      ),
    );
    expect(held0.isSome).toBe(true);
    expect(held2.isSome).toBe(true);
  }, 180_000);
});
