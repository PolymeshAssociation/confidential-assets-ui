import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import type { DartApi } from '../../dartApi';
import { dartWorkerError } from '../../dartApi';
import { decryptSettlementLegs } from '../decryptSettlement';

/** A chain with legs 1 to 4, counting the leg reads. */
function fakeApi() {
  const reads: number[] = [];
  const settlementLegs = (_settlementId: string, legId: number) => {
    reads.push(legId);
    return Promise.resolve({
      isNone: false,
      unwrap: () => ({ toU8a: () => new Uint8Array([legId]) }),
    });
  };
  const api = {
    query: { confidentialAssets: { settlementLegs } },
  } as unknown as ApiPromise;
  return { api, reads };
}

describe('decryptSettlementLegs', () => {
  it('stops at the first Locked error, without reading the remaining legs', async () => {
    const { api, reads } = fakeApi();
    const dart = {
      decryptLegAsParty: vi.fn(
        async ({ legBytes }: { legBytes: Uint8Array }) => {
          if (legBytes[0] === 2) throw dartWorkerError('Locked');
          return null;
        },
      ),
      decryptLegAsKeyHolder: vi.fn(async () => null),
    } as unknown as DartApi;
    const seen: number[] = [];

    const results = await decryptSettlementLegs({
      settlementId: '0x01',
      legIds: [1, 2, 3, 4],
      polkadotApi: api,
      dart,
      maxAmount: 1000n,
      onLegDecrypted: (r) => seen.push(r.legId),
    });

    expect(results).toEqual([
      { status: 'not-involved', legId: 1 },
      {
        status: 'failed',
        legId: 2,
        error: 'The confidential keys were locked. Unlock and try again.',
      },
    ]);
    expect(reads).toEqual([1, 2]);
    expect(seen).toEqual([1, 2]);
  });

  it('goes on after a failure that is not a lock', async () => {
    const { api, reads } = fakeApi();
    const dart = {
      decryptLegAsParty: vi.fn(
        async ({ legBytes }: { legBytes: Uint8Array }) => {
          if (legBytes[0] === 2) {
            throw Object.assign(new Error('bad leg'), {
              name: 'DartWasmError',
              code: 'DecodeFailed',
            });
          }
          return null;
        },
      ),
      decryptLegAsKeyHolder: vi.fn(async () => null),
    } as unknown as DartApi;

    const results = await decryptSettlementLegs({
      settlementId: '0x01',
      legIds: [1, 2, 3],
      polkadotApi: api,
      dart,
      maxAmount: 1000n,
    });
    expect(results.map((r) => r.status)).toEqual([
      'not-involved',
      'failed',
      'not-involved',
    ]);
    expect(reads).toEqual([1, 2, 3]);
  });
});
