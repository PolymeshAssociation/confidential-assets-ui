import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import { confirmOpenLegs } from '../keyHolderConfirm';

const REF = (n: number) => '0x' + String(n).padStart(64, '0');
const some = <T>(v: T) => ({ isSome: true, unwrap: () => v });
const none = {
  isSome: false,
  unwrap: () => {
    throw new Error('none');
  },
};

function fakeApi(opts: {
  legs: Record<string, Uint8Array>;
  states: Record<string, string>;
  mediator: Record<string, string>;
}) {
  const ats: string[] = [];
  const multi = {
    legs: vi.fn(),
    mediator: vi.fn(),
  };
  const api = {
    rpc: {
      chain: { getFinalizedHead: async () => ({ toHex: () => '0xfin' }) },
    },
    at: async (at: string) => {
      ats.push(at);
      return {
        query: {
          confidentialAssets: {
            settlementLegs: {
              multi: async (keys: [string, number][]) => {
                multi.legs(keys);
                return keys.map(([r, l]) => {
                  const b = opts.legs[`${r}/${l}`];
                  return b ? some({ toU8a: () => b }) : none;
                });
              },
            },
            settlementState: {
              multi: async (refs: string[]) =>
                refs.map((r) =>
                  opts.states[r] ? some({ type: opts.states[r] }) : none,
                ),
            },
            legAffirmationStatus: {
              multi: async (keys: [string, number, { Mediator: number }][]) => {
                multi.mediator(keys);
                return keys.map(([r, l, p]) => {
                  const s = opts.mediator[`${r}/${l}/${p.Mediator}`];
                  return s ? some({ type: s }) : none;
                });
              },
            },
          },
        },
      };
    },
  } as unknown as ApiPromise;
  return { api, ats, multi };
}

describe('confirmOpenLegs', () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const { api, ats, multi } = fakeApi({
    legs: { [`${REF(1)}/0`]: bytes, [`${REF(2)}/0`]: new Uint8Array([9]) },
    states: { [REF(1)]: 'Pending', [REF(2)]: 'Rejected' },
    mediator: { [`${REF(2)}/0/1`]: 'Rejected' },
  });

  it('reads every leg at one block: equal bytes, differing bytes, absent, None as Pending', async () => {
    const { at, confirmations } = await confirmOpenLegs(api, [
      { settlementId: REF(1), legId: 0, bytes, mediatorIndex: 0 },
      { settlementId: REF(2), legId: 0, bytes, mediatorIndex: 1 },
      { settlementId: REF(3), legId: 0, bytes },
    ]);
    expect(at).toBe('0xfin');
    expect(ats).toEqual(['0xfin']);
    expect(confirmations).toEqual([
      {
        onChain: true,
        bytesEqual: true,
        chainBytes: bytes,
        settlementStatus: 'Pending',
        mediatorStatus: 'Pending',
      },
      {
        onChain: true,
        bytesEqual: false,
        chainBytes: new Uint8Array([9]),
        settlementStatus: 'Rejected',
        mediatorStatus: 'Rejected',
      },
      { onChain: false, bytesEqual: false },
    ]);
    // Only the mediated legs are asked for a mediator status.
    expect(multi.mediator).toHaveBeenCalledWith([
      [REF(1), 0, { Mediator: 0 }],
      [REF(2), 0, { Mediator: 1 }],
    ]);
  });

  it('asks nothing for no legs', async () => {
    multi.legs.mockClear();
    expect(await confirmOpenLegs(api, [], '0xabc')).toEqual({
      at: '0xabc',
      confirmations: [],
    });
    expect(multi.legs).not.toHaveBeenCalled();
  });
});
