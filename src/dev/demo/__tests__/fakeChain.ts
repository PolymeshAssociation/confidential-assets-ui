/**
 * A fake chain and demo environment for the walk's unit tests. Only paths that send nothing can
 * run against it: the signer and the keys record their use and throw; a local reset is counted.
 */

import type { ApiPromise } from '@polkadot/api';
import type { DemoRecord } from '../demoRecord';
import { emptyRecord } from '../demoRecord';
import type { DemoEnv } from '../runner';
import type { WalkFacts } from '../walk';

export const ANCHOR = { block: 7, hash: '0xaa' };
export const SETTLEMENT = '0x' + '11'.repeat(32);

const some = <T>(v: T) => ({ isSome: true, unwrap: () => v });
const none = { isSome: false, unwrap: () => undefined };

/** A chain with `best` blocks, `hashAt7` at block 7, and the walked transfer in `state`. */
export function fakeApi(opts: {
  best?: number;
  hashAt7?: string;
  state?: WalkFacts;
}): ApiPromise {
  const { best = 100, hashAt7 = ANCHOR.hash, state } = opts;
  const status = (v: string | undefined) => (v ? some({ type: v }) : none);
  return {
    rpc: {
      chain: {
        getHeader: () => Promise.resolve({ number: { toNumber: () => best } }),
        getBlockHash: (n: number) =>
          Promise.resolve({ toHex: () => (n === 7 ? hashAt7 : '0xff') }),
      },
    },
    query: {
      confidentialAssets: {
        settlementState: () => Promise.resolve(status(state?.settlement)),
        legAffirmationStatus: (_id: string, _leg: number, side: unknown) =>
          Promise.resolve(
            status(
              side === 'Sender'
                ? state?.sender
                : side === 'Receiver'
                  ? state?.receiver
                  : state?.mediator,
            ),
          ),
      },
    },
  } as unknown as ApiPromise;
}

/** An environment whose signer and keys fail the test if used; a local reset is counted. */
export function fakeEnv(api: ApiPromise, record: DemoRecord) {
  let saved: DemoRecord | null = record;
  const sends: string[] = [];
  const resets: number[] = [];
  const fail = (what: string) => () => {
    sends.push(what);
    throw new Error(`${what} must not be used`);
  };
  const env = {
    api,
    address: fail('address'),
    submitter: fail('submitter'),
    alice: null,
    keys: {
      publicKeys: fail('publicKeys'),
      isStored: () => true,
      add: fail('add'),
      withKeys: fail('withKeys'),
      keyless: fail('keyless'),
    },
    states: { read: () => null, persist: fail('persist') },
    loadRecord: () => saved,
    saveRecord: (r: DemoRecord) => {
      saved = r;
    },
    resetLocal: () => {
      resets.push(1);
      saved = null;
    },
  } as unknown as DemoEnv;
  return { env, sends, resets, record: () => saved };
}

export const walked = (over: Partial<DemoRecord> = {}): DemoRecord => ({
  ...emptyRecord(),
  anchor: ANCHOR,
  assetId: 290,
  settlementId: SETTLEMENT,
  ...over,
});
