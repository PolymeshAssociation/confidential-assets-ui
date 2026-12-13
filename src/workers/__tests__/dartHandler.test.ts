import { DEMO_ACTORS, PHRASE_INVESTORS } from '@/dev/demo/actors';
import { derivationPath } from '@/services/confidential/keyManager';
import settlementFixture from '@/services/indexer/__tests__/fixtures/settlement-legs-finalized.json';
import * as lib from '@polymesh/dart-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DartHandler, DartLib } from '../dartHandler';
import { createDartHandler } from '../dartHandler';
import type {
  DartOp,
  DartOps,
  DartResponse,
  PublicKeysHex,
} from '../dartProtocol';
import {
  MAX_DERIVED_ACCOUNTS,
  MAX_KEY_HOLDER_LEGS,
  MAX_SCAN_LEGS,
} from '../dartProtocol';

const PASSWORD = 'correct horse battery staple';
const DID = '0x' + '42'.repeat(32);

/** Every response of these tests, to search them for secrets at the end. */
const responses: { op: string; response: DartResponse }[] = [];

let nextId = 1;

/** A session number for an unlock: the client picks it, from a counter that never repeats. */
let lastSession = 0;
const newSession = (): number => ++lastSession;

/** Sends one request as a transport would: cloned in, cloned out. */
function send<K extends DartOp>(
  handler: DartHandler,
  op: K,
  args: DartOps[K]['args'],
): DartResponse {
  const request = structuredClone({ id: nextId++, op, args });
  const response = structuredClone(handler.handle(request));
  expect(response.id).toBe(request.id);
  responses.push({ op, response });
  return response;
}

/** `send`, expecting success. */
function ok<K extends DartOp>(
  handler: DartHandler,
  op: K,
  args: DartOps[K]['args'],
): DartOps[K]['result'] {
  const response = send(handler, op, args);
  if (!response.ok) {
    throw new Error(
      `${op} failed: ${response.error.code} ${response.error.message}`,
    );
  }
  return response.result as DartOps[K]['result'];
}

function bigintSafe(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
}

describe('dartHandler', () => {
  let mnemonic: string;
  let keyFile: string;
  let publicKeys: PublicKeysHex;
  let secretHex: string;

  beforeAll(() => {
    const handler = createDartHandler(lib);
    mnemonic = ok(handler, 'generateMnemonic', {}).mnemonic;
    const made = ok(handler, 'keyFileFromMnemonic', {
      mnemonic,
      account: 0,
      password: PASSWORD,
      name: 'Test',
    });
    keyFile = made.keyFile;
    publicKeys = made.publicKeys;
    // The same keys, made with the library directly, for comparisons and the leak search.
    const seed = lib.MasterSeed.fromMnemonic(mnemonic);
    const keys = seed.deriveAccountKeys(0);
    seed.clear();
    secretHex = keys.toSecretKeyHex();
    keys.clear();
  });

  afterAll(() => {
    // No response holds a secret, except the mnemonic `generateMnemonic` returns.
    const bareSecret = secretHex.replace(/^0x/, '');
    for (const { op, response } of responses) {
      const text = bigintSafe(response);
      expect(text, op).not.toContain(bareSecret);
      if (op !== 'generateMnemonic') expect(text, op).not.toContain(mnemonic);
    }
  });

  it('makes a 24-word mnemonic, a key file from it, and unlocks it to the same keys', () => {
    const handler = createDartHandler(lib);
    expect(mnemonic.split(' ')).toHaveLength(24);
    const unlocked = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    expect(unlocked.publicKeys).toEqual(publicKeys);
    expect(ok(handler, 'publicKeys', { session: unlocked.session })).toEqual(
      publicKeys,
    );
    const file = JSON.parse(keyFile) as { meta: { derivationPath: string } };
    expect(file.meta.derivationPath).toBe("m/44'/595'/0'/0/0");
    expect(
      ok(handler, 'checkKeyFile', { keyFile, password: PASSWORD }),
    ).toEqual({ publicKeys });
  });

  it('accepts the mnemonic in upper case', () => {
    const handler = createDartHandler(lib);
    const made = ok(handler, 'keyFileFromMnemonic', {
      mnemonic: mnemonic.toUpperCase(),
      account: 0,
      password: PASSWORD,
      name: 'Upper',
    });
    expect(made.publicKeys).toEqual(publicKeys);
  });

  it('derives other keys for another account or a passphrase, and refuses a bad mnemonic', () => {
    const handler = createDartHandler(lib);
    const other = ok(handler, 'keyFileFromMnemonic', {
      mnemonic,
      account: 1,
      password: PASSWORD,
      name: 'Account 1',
    });
    expect(other.publicKeys.accountPublicKey).not.toBe(
      publicKeys.accountPublicKey,
    );
    expect(JSON.parse(other.keyFile).meta.derivationPath).toBe(
      "m/44'/595'/1'/0/0",
    );
    const withPassphrase = ok(handler, 'keyFileFromMnemonic', {
      mnemonic,
      passphrase: 'extra',
      account: 0,
      password: PASSWORD,
      name: 'Passphrase',
    });
    expect(withPassphrase.publicKeys).not.toEqual(publicKeys);
    expect(
      send(handler, 'keyFileFromMnemonic', {
        mnemonic: 'not a mnemonic',
        account: 0,
        password: PASSWORD,
        name: 'Bad',
      }),
    ).toMatchObject({
      ok: false,
      error: { name: 'DartWasmError', code: 'InvalidInput' },
    });
  });

  it("keeps the page's derivation path in step with the library's template", () => {
    expect(derivationPath(0)).toBe(
      lib.MasterSeed.DART_KEY_PATH_TEMPLATE.replace('{account}', '0'),
    );
  });

  it('makes a key file from a secret key, without a derivation path', () => {
    const handler = createDartHandler(lib);
    const made = ok(handler, 'keyFileFromSecretKey', {
      secretKeyHex: ` ${secretHex} `,
      password: PASSWORD,
      name: 'Secret',
    });
    expect(made.publicKeys).toEqual(publicKeys);
    const file = JSON.parse(made.keyFile) as { meta: Record<string, unknown> };
    expect(file.meta.derivationPath).toBeUndefined();
  });

  it('changes the password: the new one opens the file, the old one does not', () => {
    const handler = createDartHandler(lib);
    const { keyFile: changed } = ok(handler, 'changeKeyFilePassword', {
      keyFile,
      oldPassword: PASSWORD,
      newPassword: 'another password',
      name: 'Test',
      derivationPath: "m/44'/595'/0'/0/0",
    });
    expect(
      ok(handler, 'checkKeyFile', {
        keyFile: changed,
        password: 'another password',
      }).publicKeys,
    ).toEqual(publicKeys);
    const wrong = send(handler, 'checkKeyFile', {
      keyFile: changed,
      password: PASSWORD,
    });
    expect(wrong).toMatchObject({
      ok: false,
      error: { name: 'DartWasmError', code: 'InvalidPassword' },
    });
  });

  it('refuses a wrong password and keeps the keys unlocked before', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const wrong = send(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: 'wrong',
    });
    expect(wrong).toMatchObject({
      ok: false,
      error: { name: 'DartWasmError', code: 'InvalidPassword' },
    });
    expect(ok(handler, 'publicKeys', { session })).toEqual(publicKeys);
  });

  it('refuses a keyed op before unlock, after lock, and with a stale session', () => {
    const handler = createDartHandler(lib);
    const locked = {
      ok: false,
      error: { name: 'DartWorkerError', code: 'Locked' },
    };
    expect(send(handler, 'publicKeys', { session: 0 })).toMatchObject(locked);

    const first = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    }).session;
    const second = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    }).session;
    expect(second).not.toBe(first);
    expect(send(handler, 'publicKeys', { session: first })).toMatchObject(
      locked,
    );
    expect(ok(handler, 'publicKeys', { session: second })).toEqual(publicKeys);

    ok(handler, 'lock', {});
    expect(send(handler, 'publicKeys', { session: second })).toMatchObject(
      locked,
    );
    expect(
      send(handler, 'accountRegistrationProof', { session: second, did: DID }),
    ).toMatchObject(locked);
  });

  it('refuses an unlock whose session is not greater than the last one', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    for (const reused of [session, session - 1, 0, 1.5]) {
      expect(
        send(handler, 'unlock', {
          session: reused,
          keyFile,
          password: PASSWORD,
        }),
      ).toMatchObject({
        ok: false,
        error: { name: 'DartWorkerError', code: 'BadRequest' },
      });
    }
    expect(ok(handler, 'publicKeys', { session })).toEqual(publicKeys);
  });

  it('keeps the session the client chose, on a new handler too', () => {
    // A new worker after a lock: its first unlock takes the client's number, not 1.
    const first = createDartHandler(lib);
    const a = ok(first, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    }).session;
    const second = createDartHandler(lib);
    const b = ok(second, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    }).session;
    expect(b).toBeGreaterThan(a);
    expect(send(second, 'publicKeys', { session: a })).toMatchObject({
      ok: false,
      error: { code: 'Locked' },
    });
  });

  it('builds the registration state the library builds for the same keys', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const built = ok(handler, 'accountAssetRegistration', {
      session,
      assetId: 9,
      did: DID,
    });
    expect(built.proofHex).toMatch(/^0x[0-9a-f]+$/);
    expect(built.stateBytes).toBeInstanceOf(Uint8Array);

    const keys = lib.AccountKeys.fromSecretKeyHex(secretHex);
    const registration = keys.accountAssetRegistration(9, DID);
    const direct = registration.accountAssetState();
    const fromWorker = lib.AccountAssetState.fromBytes(built.stateBytes);
    try {
      expect(fromWorker.commitment()).toBe(direct.commitment());
      expect(fromWorker.assetId()).toBe(9);
    } finally {
      fromWorker.free();
      direct.free();
      registration.free();
      keys.clear();
    }
  });

  it('builds an account registration proof', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    expect(
      ok(handler, 'accountRegistrationProof', { session, did: DID }).proofHex,
    ).toMatch(/^0x[0-9a-f]+$/);
  });

  it("passes the library's error code for bad state bytes", () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const { stateBytes } = ok(handler, 'accountAssetRegistration', {
      session,
      assetId: 3,
      did: DID,
    });
    // A real state's bytes, cut short.
    const truncated = stateBytes.slice(0, 40);
    const garbage = new Uint8Array([1, 2, 3]);
    expect(
      send(handler, 'assetMintingProof', {
        session,
        stateBytes: truncated,
        pathBytes: garbage,
        did: DID,
        amount: 2n ** 63n,
      }),
    ).toMatchObject({
      ok: false,
      error: { name: 'DartWasmError', code: 'DecodeFailed' },
    });
    expect(
      send(handler, 'legStateProof', {
        session,
        kind: 'senderAffirmation',
        stateBytes: truncated,
        pathBytes: garbage,
        legRef: { settlementRef: '0x' + '00'.repeat(32), legId: 0 },
        legBytes: garbage,
        check: { assetId: 1 },
      }),
    ).toMatchObject({
      ok: false,
      error: { name: 'DartWasmError', code: 'DecodeFailed' },
    });
  });

  it('takes the three new leg proof kinds to the library', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const { stateBytes } = ok(handler, 'accountAssetRegistration', {
      session,
      assetId: 3,
      did: DID,
    });
    const truncated = stateBytes.slice(0, 40);
    const garbage = new Uint8Array([1, 2, 3]);
    for (const kind of [
      'instantSenderAffirmation',
      'instantReceiverAffirmation',
      'receiverRevertAffirmation',
    ] as const) {
      expect(
        send(handler, 'legStateProof', {
          session,
          kind,
          stateBytes: truncated,
          pathBytes: garbage,
          legRef: { settlementRef: '0x' + '00'.repeat(32), legId: 0 },
          legBytes: garbage,
          check: { assetId: 1 },
        }),
        kind,
      ).toMatchObject({
        ok: false,
        error: { name: 'DartWasmError', code: 'DecodeFailed' },
      });
    }
  });

  it("returns the proof's own nullifier and new commitment with a state proof", () => {
    // The library's state and path are stood in for: the handler must pass the proof's
    // `nullifier()` and `updatedCommitment()` through as `publicValues`, beside `transition`.
    const freed: string[] = [];
    const proof = {
      toHex: () => '0xabcd',
      updateKind: () => 'AssetMinting' as const,
      rootBlock: () => 12,
      nullifier: () => '0x' + 'aa'.repeat(32),
      updatedCommitment: () => '0x' + 'bb'.repeat(32),
      free: () => freed.push('proof'),
    };
    const state = {
      assetMintingProof: () => proof,
      senderAffirmationProof: () => proof,
      toBytes: () => new Uint8Array([9]),
      free: () => freed.push('state'),
    };
    const fakeLib = {
      ...lib,
      AccountAssetState: { fromBytes: () => state },
      AccountLeafPathAndRoot: { fromBytes: () => ({ free: () => {} }) },
      SettlementLegEncrypted: { fromBytes: () => ({ free: () => {} }) },
    } as unknown as DartLib;
    const handler = createDartHandler(fakeLib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const expected = {
      proofHex: '0xabcd',
      transition: { kind: 'AssetMinting', rootBlock: 12 },
      publicValues: {
        nullifier: '0x' + 'aa'.repeat(32),
        updatedCommitment: '0x' + 'bb'.repeat(32),
      },
      stateBytes: new Uint8Array([9]),
    };
    expect(
      ok(handler, 'assetMintingProof', {
        session,
        stateBytes: new Uint8Array([1]),
        pathBytes: new Uint8Array([1]),
        did: DID,
        amount: 5n,
      }),
    ).toEqual(expected);
    expect(
      ok(handler, 'legStateProof', {
        session,
        kind: 'senderAffirmation',
        stateBytes: new Uint8Array([1]),
        pathBytes: new Uint8Array([1]),
        legRef: { settlementRef: '0x' + '00'.repeat(32), legId: 0 },
        legBytes: new Uint8Array([1]),
        check: { assetId: 1 },
      }),
    ).toEqual(expected);
    expect(freed).toEqual(['proof', 'state', 'proof', 'state']);
  });

  it('still answers an unknown leg proof kind with BadRequest', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    expect(
      send(handler, 'legStateProof', {
        session,
        kind: 'mintEverything' as never,
        stateBytes: new Uint8Array([1]),
        pathBytes: new Uint8Array([1]),
        legRef: { settlementRef: '0x' + '00'.repeat(32), legId: 0 },
        legBytes: new Uint8Array([1]),
        check: { assetId: 1 },
      }),
    ).toMatchObject({
      ok: false,
      error: { name: 'DartWorkerError', code: 'BadRequest' },
    });
  });

  it('takes a submitter only for the two instant kinds', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const { stateBytes } = ok(handler, 'accountAssetRegistration', {
      session,
      assetId: 3,
      did: DID,
    });
    const garbage = new Uint8Array([1, 2, 3]);
    const base = {
      session,
      pathBytes: garbage,
      legRef: { settlementRef: '0x' + '00'.repeat(32), legId: 0 },
      legBytes: garbage,
      check: { assetId: 1 },
      submitter: '0x' + '11'.repeat(32),
    };
    for (const kind of [
      'senderAffirmation',
      'receiverAffirmation',
      'senderRevertAffirmation',
      'senderCounterUpdate',
      'receiverClaim',
      'receiverRevertAffirmation',
    ] as const) {
      expect(
        send(handler, 'legStateProof', { ...base, kind, stateBytes }),
        kind,
      ).toMatchObject({
        ok: false,
        error: { name: 'DartWorkerError', code: 'BadRequest' },
      });
    }
    // With an instant kind the request reaches the library, which decodes the state first.
    for (const kind of [
      'instantSenderAffirmation',
      'instantReceiverAffirmation',
    ] as const) {
      expect(
        send(handler, 'legStateProof', {
          ...base,
          kind,
          stateBytes: stateBytes.slice(0, 40),
        }),
        kind,
      ).toMatchObject({
        ok: false,
        error: { name: 'DartWasmError', code: 'DecodeFailed' },
      });
    }
  });

  it('refuses a rejecting mediator proof for a bundle', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const args = {
      session,
      legRef: { settlementRef: '0x' + '00'.repeat(32), legId: 0 },
      legBytes: new Uint8Array([1, 2, 3]),
      check: { assetId: 1 },
      submitter: '0x' + '11'.repeat(32),
    };
    expect(
      send(handler, 'mediatorAffirmationProof', { ...args, accept: false }),
    ).toMatchObject({
      ok: false,
      error: { name: 'DartWorkerError', code: 'BadRequest' },
    });
    // Accepting, it reaches the library (the junk leg fails to decode).
    expect(
      send(handler, 'mediatorAffirmationProof', { ...args, accept: true }),
    ).toMatchObject({ ok: false, error: { name: 'DartWasmError' } });
  });

  it('instantSettlementProof reaches the library', () => {
    const handler = createDartHandler(lib);
    const response = send(handler, 'instantSettlementProof', {
      settlementProofHex: '0x0102',
      senderProofs: [],
      receiverProofs: [],
      mediatorProofs: [],
    });
    expect(response.ok).toBe(false);
    if (response.ok) return;
    expect(response.error.name).toBe('DartWasmError');
    expect(['InvalidInput', 'DecodeFailed', 'TrailingBytes']).toContain(
      response.error.code,
    );
  });

  it.each([
    ['readSettlementProof', { proofHex: '0x0102' }],
    ['readInstantProof', { role: 'sender', proofHex: '0x0102' }],
    ['readInstantProof', { role: 'receiver', proofHex: '0x0102' }],
    ['readInstantProof', { role: 'mediator', proofHex: '0x0102' }],
    ['readInstantSettlementProof', { proofHex: '0x0102' }],
  ] as const)('%s with junk hex reaches the library', (op, args) => {
    const handler = createDartHandler(lib);
    const response = send(handler, op, args as never);
    expect(response.ok).toBe(false);
    if (response.ok) return;
    expect(response.error.name).toBe('DartWasmError');
    expect(['InvalidInput', 'DecodeFailed', 'TrailingBytes']).toContain(
      response.error.code,
    );
  });

  it('readInstantProof refuses an unknown role', () => {
    const handler = createDartHandler(lib);
    expect(
      send(handler, 'readInstantProof', {
        role: 'auditor' as never,
        proofHex: '0x0102',
      }),
    ).toMatchObject({
      ok: false,
      error: { name: 'DartWorkerError', code: 'BadRequest' },
    });
  });

  it('refuses an account leaf path without its root', () => {
    const handler = createDartHandler(lib);
    expect(
      send(handler, 'accountLeafPath', {
        leafIndex: 0n,
        treeHeight: 4,
        blockNumber: 1,
        leaves: [],
        nodes: [],
      }),
    ).toMatchObject({
      ok: false,
      error: { name: 'DartWorkerError', code: 'BadRequest' },
    });
  });

  it('answers an unknown op with BadRequest', () => {
    const handler = createDartHandler(lib);
    const response = structuredClone(
      handler.handle({ id: 77, op: 'stealKeys' as DartOp, args: {} } as never),
    );
    responses.push({ op: 'stealKeys', response });
    expect(response).toMatchObject({
      id: 77,
      ok: false,
      error: { name: 'DartWorkerError', code: 'BadRequest' },
    });
  });

  it('marks a thrown non-library error Internal and fatal', () => {
    const broken = {
      ...lib,
      generateMnemonic: () => {
        throw new TypeError('memory access out of bounds');
      },
    } as DartLib;
    const handler = createDartHandler(broken);
    expect(send(handler, 'generateMnemonic', {})).toMatchObject({
      ok: false,
      error: {
        name: 'DartWorkerError',
        code: 'Internal',
        message: 'memory access out of bounds',
        fatal: true,
      },
    });
  });

  it("scans legs: a stranger's leg is neither party nor mediator, garbage fails alone", () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    // A leg recorded from the local indexer: these new keys are not in it.
    const strangerLeg = lib.SettlementLegEncrypted.fromBareHex(
      settlementFixture.data.confidentialSettlement.legs.nodes[0].encryptedData,
    );
    const strangerBytes = strangerLeg.toBytes();
    strangerLeg.free();
    const { results } = ok(handler, 'scanLegs', {
      session,
      legs: [strangerBytes, new Uint8Array([1, 2, 3]), strangerBytes],
    });
    expect(results).toEqual([
      { ok: true },
      { ok: false, code: 'DecodeFailed' },
      { ok: true },
    ]);
    // Sender, receiver and mediator legs need a chain: indexerDiscovery.chain.test.ts.
  });

  it('refuses more than MAX_SCAN_LEGS legs, and a scan without the keys', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const legs = Array.from(
      { length: MAX_SCAN_LEGS + 1 },
      () => new Uint8Array([0]),
    );
    expect(send(handler, 'scanLegs', { session, legs })).toMatchObject({
      ok: false,
      error: { code: 'BadRequest' },
    });
    expect(
      send(handler, 'scanLegs', { session: session + 1000, legs: [] }),
    ).toMatchObject({ ok: false, error: { code: 'Locked' } });
  });

  it("reads legs as a key holder: a stranger's leg is 'no', garbage fails alone", () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const strangerLeg = lib.SettlementLegEncrypted.fromBareHex(
      settlementFixture.data.confidentialSettlement.legs.nodes[0].encryptedData,
    );
    const strangerBytes = strangerLeg.toBytes();
    strangerLeg.free();
    for (const bounds of [
      { maxAmount: null, maxAssetId: null },
      { maxAmount: 1_000n, maxAssetId: 20 },
    ]) {
      const { results } = ok(handler, 'readLegsAsKeyHolder', {
        session,
        legs: [strangerBytes, new Uint8Array([1, 2, 3]), strangerBytes],
        ...bounds,
      });
      expect(results).toEqual([
        { ok: true, read: 'no' },
        { ok: false, code: 'DecodeFailed' },
        { ok: true, read: 'no' },
      ]);
    }
    // A mediator's and an auditor's legs, and a leg over the amount bound, need a chain:
    // oversight.chain.test.ts.
  });

  it('refuses more than MAX_KEY_HOLDER_LEGS legs, and a read without the keys', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const legs = Array.from(
      { length: MAX_KEY_HOLDER_LEGS + 1 },
      () => new Uint8Array([0]),
    );
    expect(
      send(handler, 'readLegsAsKeyHolder', {
        session,
        legs,
        maxAmount: null,
        maxAssetId: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'BadRequest' } });
    expect(
      send(handler, 'readLegsAsKeyHolder', {
        session: session + 1000,
        legs: [],
        maxAmount: null,
        maxAssetId: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'Locked' } });
  });

  it('re-derives the registration state: the same bytes and nullifiers twice, restorable', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const first = ok(handler, 'historyStart', {
      session,
      assetId: 7,
      did: DID,
      lookahead: 4,
    });
    const second = ok(handler, 'historyStart', {
      session,
      assetId: 7,
      did: DID,
      counter: 0,
      lookahead: 4,
    });
    expect(second).toEqual(first);
    expect(first.nullifiers).toHaveLength(4);
    // The state the registration made: same commitment as accountAssetRegistration's.
    const registered = ok(handler, 'accountAssetRegistration', {
      session,
      assetId: 7,
      did: DID,
    });
    const regState = lib.AccountAssetState.fromBytes(registered.stateBytes);
    const restored = lib.AccountAssetState.fromBytes(first.stateBytes);
    try {
      expect(restored.commitment()).toBe(first.commitment);
      expect(regState.commitment()).toBe(first.commitment);
      expect(restored.nullifier()).toBe(first.nullifiers[0]);
      expect(restored.leafIndex()).toBeUndefined();
      expect(lib.nullifierPrefix(first.nullifiers[0])).toBe(
        parseInt(first.nullifiers[0].slice(2, 6), 16),
      );
    } finally {
      regState.free();
      restored.free();
    }
    // Another counter is another registration.
    const other = ok(handler, 'historyStart', {
      session,
      assetId: 7,
      did: DID,
      counter: 1,
      lookahead: 1,
    });
    expect(other.commitment).not.toBe(first.commitment);
  });

  it('stops a replay at an update whose commitment the state does not reproduce', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    const start = ok(handler, 'historyStart', {
      session,
      assetId: 7,
      did: DID,
      lookahead: 2,
    });
    const result = ok(handler, 'historyApply', {
      session,
      stateBytes: start.stateBytes,
      lookahead: 2,
      updates: [
        {
          kind: 'AssetMinting',
          amount: 100n,
          newCommitment: '0x' + '00'.repeat(32),
          leafIndex: 5n,
        },
      ],
    });
    expect(result.applied).toEqual([]);
    expect(result.stoppedAt).toEqual({ index: 0, code: 'CommitmentMismatch' });
    expect(result.stateBytes).toEqual(start.stateBytes);
    expect(result.balance).toBe(0n);
    expect(result.commitment).toBe(start.commitment);
    expect(result.nullifiers).toEqual(start.nullifiers);

    // A kind the library does not know, and a leg kind without its leg.
    const unknown = ok(handler, 'historyApply', {
      session,
      stateBytes: start.stateBytes,
      lookahead: 1,
      updates: [
        {
          kind: 'Unknown' as never,
          newCommitment: '0x' + '00'.repeat(32),
          leafIndex: 5n,
        },
      ],
    });
    expect(unknown.stoppedAt).toEqual({
      index: 0,
      code: 'UnknownTransitionKind',
    });
    const noLeg = ok(handler, 'historyApply', {
      session,
      stateBytes: start.stateBytes,
      lookahead: 1,
      updates: [
        {
          kind: 'SenderAffirmation',
          newCommitment: '0x' + '00'.repeat(32),
          leafIndex: 5n,
        },
      ],
    });
    expect(noLeg.stoppedAt).toEqual({ index: 0, code: 'NotAParty' });
  });

  it('refuses a lookahead out of 1 to 256, a pending state, and a locked session', () => {
    const handler = createDartHandler(lib);
    const { session } = ok(handler, 'unlock', {
      session: newSession(),
      keyFile,
      password: PASSWORD,
    });
    for (const lookahead of [0, 257]) {
      expect(
        send(handler, 'historyStart', {
          session,
          assetId: 7,
          did: DID,
          lookahead,
        }),
      ).toMatchObject({ ok: false, error: { code: 'BadRequest' } });
    }
    const start = ok(handler, 'historyStart', {
      session,
      assetId: 7,
      did: DID,
      lookahead: 1,
    });
    expect(
      send(handler, 'historyApply', {
        session,
        stateBytes: start.stateBytes,
        updates: [],
        lookahead: 257,
      }),
    ).toMatchObject({ ok: false, error: { code: 'BadRequest' } });
    expect(
      send(handler, 'historyStart', {
        session: session + 1000,
        assetId: 7,
        did: DID,
        lookahead: 1,
      }),
    ).toMatchObject({ ok: false, error: { code: 'Locked' } });
  });

  it('uses adopted keys without clearing them on lock', () => {
    const handler = createDartHandler(lib);
    const keys = lib.AccountKeys.fromSecretKeyHex(secretHex);
    try {
      const session = handler.adoptKeys(keys);
      expect(ok(handler, 'publicKeys', { session })).toEqual(publicKeys);
      ok(handler, 'lock', {});
      // Still usable: the caller owns them.
      const p = keys.publicKeys();
      expect(p.toJs()).toEqual(publicKeys);
      p.free();
    } finally {
      keys.clear();
    }
  });
  describe('publicKeysFromMnemonic', () => {
    it('derives the public keys of several accounts of one phrase, in the order asked', () => {
      const handler = createDartHandler(lib);
      const { publicKeys: keys } = ok(handler, 'publicKeysFromMnemonic', {
        mnemonic: PHRASE_INVESTORS,
        accounts: [1, 0],
      });
      expect(keys).toEqual([
        DEMO_ACTORS.investorB.publicKeys,
        DEMO_ACTORS.investorA.publicKeys,
      ]);
    });

    it('gives the keys keyFileFromMnemonic writes', () => {
      const handler = createDartHandler(lib);
      expect(
        ok(handler, 'publicKeysFromMnemonic', { mnemonic, accounts: [0] }),
      ).toEqual({ publicKeys: [publicKeys] });
    });

    it('a passphrase changes every key', () => {
      const handler = createDartHandler(lib);
      const plain = ok(handler, 'publicKeysFromMnemonic', {
        mnemonic: PHRASE_INVESTORS,
        accounts: [0, 1],
      }).publicKeys;
      const withPassphrase = ok(handler, 'publicKeysFromMnemonic', {
        mnemonic: PHRASE_INVESTORS,
        passphrase: 'x',
        accounts: [0, 1],
      }).publicKeys;
      for (const i of [0, 1]) {
        expect(withPassphrase[i].accountPublicKey).not.toBe(
          plain[i].accountPublicKey,
        );
        expect(withPassphrase[i].encryptionPublicKey).not.toBe(
          plain[i].encryptionPublicKey,
        );
      }
      // An empty passphrase is no passphrase, as in keyFileFromMnemonic.
      expect(
        ok(handler, 'publicKeysFromMnemonic', {
          mnemonic: PHRASE_INVESTORS,
          passphrase: '',
          accounts: [0, 1],
        }).publicKeys,
      ).toEqual(plain);
    });

    it('refuses an empty list, more than 64 indices, a repeated index, and an index outside 0 to 2^31 - 1', () => {
      const handler = createDartHandler(lib);
      const tooMany = Array.from(
        { length: MAX_DERIVED_ACCOUNTS + 1 },
        (_, i) => i,
      );
      for (const accounts of [
        [],
        tooMany,
        [0, 1, 0],
        [-1],
        [0x80000000],
        [1.5],
        [Number.NaN],
        ['1' as unknown as number],
      ]) {
        expect(
          send(handler, 'publicKeysFromMnemonic', {
            mnemonic: PHRASE_INVESTORS,
            accounts,
          }),
          JSON.stringify(accounts.slice(0, 3)),
        ).toMatchObject({
          ok: false,
          error: { name: 'DartWorkerError', code: 'BadRequest' },
        });
      }
      expect(
        ok(handler, 'publicKeysFromMnemonic', {
          mnemonic: PHRASE_INVESTORS,
          accounts: [0x7fffffff],
        }).publicKeys,
      ).toHaveLength(1);
      expect(
        ok(handler, 'publicKeysFromMnemonic', {
          mnemonic: PHRASE_INVESTORS,
          accounts: tooMany.slice(1),
        }).publicKeys,
      ).toHaveLength(MAX_DERIVED_ACCOUNTS);
    });

    it("an invalid phrase is the library's InvalidInput", () => {
      const handler = createDartHandler(lib);
      expect(
        send(handler, 'publicKeysFromMnemonic', {
          mnemonic: 'not a recovery phrase',
          accounts: [0],
        }),
      ).toMatchObject({
        ok: false,
        error: { name: 'DartWasmError', code: 'InvalidInput' },
      });
    });

    it('20 accounts derive in one call', () => {
      const handler = createDartHandler(lib);
      const accounts = Array.from({ length: 20 }, (_, i) => i);
      const { publicKeys: keys } = ok(handler, 'publicKeysFromMnemonic', {
        mnemonic,
        accounts,
      });
      expect(keys).toHaveLength(20);
      expect(keys[0]).toEqual(publicKeys);
      expect(new Set(keys.map((k) => k.accountPublicKey)).size).toBe(20);
    });
  });
});
