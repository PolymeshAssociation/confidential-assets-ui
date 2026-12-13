import { activityDirection } from '@/services/confidential/accountHistory';
import { LEG_PROOF_CALLS } from '@/services/confidential/chainRecord';
import { describe, expect, it } from 'vitest';
import {
  AMOUNTLESS_KINDS,
  KEYED_OPS,
  LEG_PROOF_KINDS,
  SUBMITTER_KINDS,
  TRANSITION_KINDS,
  collectTransferables,
  fillPathBuilder,
  handlerError,
  isNamedCodeError,
  isSignal,
  legProofKindOfTransition,
  toWireError,
} from '../dartProtocol';

describe('toWireError', () => {
  it('keeps the code and dispatchError of a DartWasmError', () => {
    const e = Object.assign(new Error('refused'), {
      name: 'DartWasmError',
      code: 'TransactionRefused',
      dispatchError: 'ConfidentialAssets.SettlementAlreadyExecuted',
    });
    expect(toWireError(e)).toEqual({
      name: 'DartWasmError',
      code: 'TransactionRefused',
      message: 'refused',
      dispatchError: 'ConfidentialAssets.SettlementAlreadyExecuted',
    });
  });

  it('maps a handler error to DartWorkerError with its code, not fatal', () => {
    expect(toWireError(handlerError('Locked', 'The keys are locked.'))).toEqual(
      {
        name: 'DartWorkerError',
        code: 'Locked',
        message: 'The keys are locked.',
      },
    );
  });

  it('maps anything else to a fatal Internal error', () => {
    expect(toWireError(new TypeError('null pointer passed to rust'))).toEqual({
      name: 'DartWorkerError',
      code: 'Internal',
      message: 'null pointer passed to rust',
      fatal: true,
    });
    expect(toWireError('unreachable')).toMatchObject({
      code: 'Internal',
      message: 'unreachable',
      fatal: true,
    });
  });
});

describe('collectTransferables', () => {
  it('returns the buffer of an owning Uint8Array and skips a sub-view', () => {
    const owning = new Uint8Array([1, 2, 3]);
    const big = new Uint8Array(16);
    const view = big.subarray(4, 8);
    expect(collectTransferables(owning)).toEqual([owning.buffer]);
    expect(collectTransferables(view)).toEqual([]);
  });

  it('finds arrays nested in objects and arrays, once each', () => {
    const a = new Uint8Array(4);
    const b = new Uint8Array(8);
    const found = collectTransferables({
      proofHex: '0x00',
      stateBytes: a,
      nested: { list: [b, { again: a }] },
      amount: 5n,
    });
    expect(found).toHaveLength(2);
    expect(found).toContain(a.buffer);
    expect(found).toContain(b.buffer);
  });

  it('returns nothing for values without bytes', () => {
    expect(collectTransferables(undefined)).toEqual([]);
    expect(collectTransferables(null)).toEqual([]);
    expect(collectTransferables({ x: 1, y: 'two' })).toEqual([]);
  });
});

describe('the wire', () => {
  it('keeps a bigint in a request through structuredClone', () => {
    const request = {
      id: 1,
      op: 'assetMintingProof',
      args: { amount: 2n ** 63n, big: 123456789012345678901n },
    };
    const cloned = structuredClone(request);
    expect(cloned.args.amount).toBe(2n ** 63n);
    expect(cloned.args.big).toBe(123456789012345678901n);
  });
});

describe('isSignal', () => {
  it('recognises ready and init-error, and not a response', () => {
    expect(isSignal({ type: 'ready', version: '1.0.0' })).toBe(true);
    expect(isSignal({ type: 'init-error', message: 'no wasm' })).toBe(true);
    expect(isSignal({ id: 1, ok: true, result: {} })).toBe(false);
    expect(isSignal({ type: 'ready' })).toBe(false);
    expect(isSignal(null)).toBe(false);
  });
});

describe('fillPathBuilder', () => {
  it('sets every leaf and node, and the root only when given', () => {
    const calls: unknown[][] = [];
    const builder = {
      setLeaf: (...a: unknown[]) => calls.push(['leaf', ...a]),
      setNodeAtIndex: (...a: unknown[]) => calls.push(['node', ...a]),
      setRoot: (...a: unknown[]) => calls.push(['root', ...a]),
    };
    const leaf = new Uint8Array([1]);
    const node = new Uint8Array([2]);
    const root = new Uint8Array([3]);
    const inputs = {
      leafIndex: 4n,
      treeHeight: 2,
      blockNumber: 9,
      leaves: [{ index: 4n, bytes: leaf }],
      nodes: [{ index: 1, bytes: node }],
    };
    fillPathBuilder(builder, inputs);
    expect(calls).toEqual([
      ['leaf', 4n, leaf],
      ['node', 1, node],
    ]);
    calls.length = 0;
    fillPathBuilder(builder, { ...inputs, root });
    expect(calls.at(-1)).toEqual(['root', root]);
  });
});

describe('LEG_PROOF_KINDS and the sets derived from it', () => {
  // The literal lists each module held before the table: a derived set must equal its list.
  it('derives the kinds that take a submitter', () => {
    expect([...SUBMITTER_KINDS].sort()).toEqual(
      ['instantReceiverAffirmation', 'instantSenderAffirmation'].sort(),
    );
  });

  it('derives the transitions that move no amount', () => {
    expect([...AMOUNTLESS_KINDS].sort()).toEqual(
      [
        'ReceiverAffirmation',
        'SenderUpdateCounter',
        'ReceiverRevertAffirmation',
      ].sort(),
    );
  });

  it('derives every transition the history replay knows', () => {
    expect([...TRANSITION_KINDS].sort()).toEqual(
      [
        'AssetMinting',
        'SenderAffirmation',
        'ReceiverAffirmation',
        'SenderUpdateCounter',
        'ReceiverClaim',
        'SenderRevertAffirmation',
        'ReceiverRevertAffirmation',
        'InstantSenderAffirmation',
        'InstantReceiverAffirmation',
      ].sort(),
    );
  });

  it('derives the leg proof calls and the call of each kind', () => {
    expect([...LEG_PROOF_CALLS].sort()).toEqual(
      [
        'senderAffirmation',
        'receiverAffirmation',
        'senderUpdateCounter',
        'receiverClaim',
        'senderRevertAffirmation',
        'receiverRevertAffirmation',
        'instantSenderAffirmation',
        'instantReceiverAffirmation',
      ].sort(),
    );
    const calls = Object.fromEntries(
      Object.entries(LEG_PROOF_KINDS).map(([kind, k]) => [kind, k.call]),
    );
    expect(calls).toEqual({
      senderAffirmation: 'senderAffirmation',
      receiverAffirmation: 'receiverAffirmation',
      senderRevertAffirmation: 'senderRevertAffirmation',
      senderCounterUpdate: 'senderUpdateCounter',
      receiverClaim: 'receiverClaim',
      instantSenderAffirmation: 'instantSenderAffirmation',
      instantReceiverAffirmation: 'instantReceiverAffirmation',
      receiverRevertAffirmation: 'receiverRevertAffirmation',
    });
  });

  it('derives the direction of every transition', () => {
    const old: Record<string, 'in' | 'out' | 'none'> = {
      AssetMinting: 'in',
      ReceiverClaim: 'in',
      InstantReceiverAffirmation: 'in',
      SenderRevertAffirmation: 'in',
      SenderAffirmation: 'out',
      InstantSenderAffirmation: 'out',
      ReceiverAffirmation: 'none',
      SenderUpdateCounter: 'none',
      ReceiverRevertAffirmation: 'none',
      AccountAssetRegistration: 'none',
      SomethingNew: 'none',
    };
    for (const [kind, direction] of Object.entries(old)) {
      expect([kind, activityDirection(kind)]).toEqual([kind, direction]);
    }
  });

  it('maps a transition back to its kind', () => {
    expect(legProofKindOfTransition('SenderUpdateCounter')).toBe(
      'senderCounterUpdate',
    );
    expect(legProofKindOfTransition('AssetMinting')).toBeUndefined();
  });
});

describe('KEYED_OPS', () => {
  it('lists the ops the client ended the worker for on lock, but unlock', () => {
    expect([...KEYED_OPS].sort()).toEqual(
      [
        'publicKeys',
        'accountRegistrationProof',
        'accountAssetRegistration',
        'assetMintingProof',
        'legStateProof',
        'mediatorAffirmationProof',
        'decryptLegAsParty',
        'decryptLegAsKeyHolder',
        'scanLegs',
        'readLegsAsKeyHolder',
        'historyStart',
        'historyApply',
      ].sort(),
    );
  });
});

describe('isNamedCodeError', () => {
  it('is an object of that name with a string code', () => {
    const e = Object.assign(new Error('x'), {
      name: 'DartWasmError',
      code: 'DecodeFailed',
    });
    expect(isNamedCodeError(e, 'DartWasmError')).toBe(true);
    expect(isNamedCodeError(e, 'DartWorkerError')).toBe(false);
    expect(
      isNamedCodeError({ name: 'DartWasmError', code: 3 }, 'DartWasmError'),
    ).toBe(false);
    expect(isNamedCodeError(null, 'DartWasmError')).toBe(false);
  });
});
