import { hex32 } from '@/test/hex';
import { polymeshRegistry } from '@/test/polymeshRegistry';
import type { ApiPromise } from '@polkadot/api';
import { describe, expect, it, vi } from 'vitest';
import type { ChainQuery } from '../chainBlock';
import { apiAtBest, apiAtOrLatest } from '../chainBlock';
import {
  readAccountDid,
  readAccountEncryptionKey,
  readIsRegisteredForAsset,
  readLegBytes,
  readSettlementStatus,
} from '../chainReads';

const registry = polymeshRegistry();
const ACC = hex32('11');
const DID = hex32('42');
const ENC = hex32('e1');
const REF = hex32('77');
const BLOCK = hex32('0f');

/** An API whose `confidentialAssets` storage is `storage`, at every block. */
function queryWith(storage: Record<string, (...args: unknown[]) => unknown>) {
  return {
    query: { confidentialAssets: storage },
  } as unknown as ChainQuery;
}

describe('apiAtBest', () => {
  it('reads one header and the API at its hash', async () => {
    const at = { query: {} };
    const getHeader = vi.fn(async () => ({
      hash: registry.createType('Hash', BLOCK),
      number: registry.createType('BlockNumber', 120),
    }));
    const atFn = vi.fn(async () => at);
    const api = {
      rpc: { chain: { getHeader } },
      at: atFn,
    } as unknown as ApiPromise;
    const best = await apiAtBest(api);
    expect(best.at).toBe(at);
    expect(best.hash).toBe(BLOCK);
    expect(best.number).toBe(120);
    expect(getHeader).toHaveBeenCalledTimes(1);
    expect(atFn).toHaveBeenCalledTimes(1);
    expect((atFn.mock.calls[0] as unknown[])[0]).toEqual(
      registry.createType('Hash', BLOCK),
    );
  });
});

describe('apiAtOrLatest', () => {
  it('the API at the block when given, else the API itself', async () => {
    const at = { query: {} };
    const atFn = vi.fn(async () => at);
    const api = { at: atFn } as unknown as ApiPromise;
    expect(await apiAtOrLatest(api, BLOCK)).toBe(at);
    expect(atFn).toHaveBeenCalledWith(BLOCK);
    expect(await apiAtOrLatest(api)).toBe(api);
    expect(atFn).toHaveBeenCalledTimes(1);
  });
});

describe('readSettlementStatus', () => {
  const status = (value: string | null) =>
    registry.createType(
      'Option<PalletConfidentialAssetsSettlementSettlementStatus>',
      value,
    );

  it('the variant name, or absent', async () => {
    const settlementState = vi.fn(async () => status('Finalized'));
    const polkadotApi = {
      query: { confidentialAssets: { settlementState } },
      at: vi.fn(),
    } as unknown as ApiPromise;
    await expect(
      readSettlementStatus({ polkadotApi, settlementRef: REF }),
    ).resolves.toBe('Finalized');
    expect(settlementState).toHaveBeenCalledWith(REF);
    settlementState.mockResolvedValueOnce(status(null));
    await expect(
      readSettlementStatus({ polkadotApi, settlementRef: REF }),
    ).resolves.toBe('absent');
  });

  it('reads at the block when given', async () => {
    const at = vi.fn(async () =>
      queryWith({ settlementState: async () => status('Pending') }),
    );
    const polkadotApi = { at } as unknown as ApiPromise;
    await expect(
      readSettlementStatus({ polkadotApi, settlementRef: REF, at: BLOCK }),
    ).resolves.toBe('Pending');
    expect(at).toHaveBeenCalledWith(BLOCK);
  });
});

describe('readLegBytes', () => {
  it("the value's SCALE encoding (length prefix + payload), a copy; null when absent", async () => {
    const leg = registry.createType('Option<Bytes>', '0x010203');
    const settlementLegs = vi.fn(async () => leg);
    const q = queryWith({ settlementLegs });
    const bytes = await readLegBytes(q, REF, 2);
    expect(settlementLegs).toHaveBeenCalledWith(REF, 2);
    expect(Array.from(bytes!)).toEqual([0x0c, 1, 2, 3]);
    bytes![0] = 0xff;
    expect(leg.unwrap().toU8a()[0]).toBe(0x0c);
    settlementLegs.mockResolvedValueOnce(
      registry.createType('Option<Bytes>', null),
    );
    await expect(readLegBytes(q, REF, 2)).resolves.toBeNull();
  });
});

describe('readAccountDid', () => {
  const did = (value: string | null) =>
    registry.createType('Option<PolymeshPrimitivesIdentityId>', value);

  it('the DID as 0x hex, or null', async () => {
    const accountDid = vi.fn(async () => did(DID));
    const q = queryWith({ accountDid });
    await expect(readAccountDid(q, ACC)).resolves.toBe(DID);
    expect(accountDid).toHaveBeenCalledWith(ACC);
    accountDid.mockResolvedValueOnce(did(null));
    await expect(readAccountDid(q, ACC)).resolves.toBeNull();
  });

  it("is the string checkAccountRegistration's toString() gives for a 32-byte DID", () => {
    expect(did(DID).toString()).toBe(did(DID).unwrap().toHex());
  });
});

describe('readIsRegisteredForAsset', () => {
  it('the bool, for the account and asset', async () => {
    const accountAssetRegistrations = vi.fn(async () =>
      registry.createType('bool', true),
    );
    const q = queryWith({ accountAssetRegistrations });
    await expect(readIsRegisteredForAsset(q, ACC, 7)).resolves.toBe(true);
    expect(accountAssetRegistrations).toHaveBeenCalledWith(ACC, 7);
    accountAssetRegistrations.mockResolvedValueOnce(
      registry.createType('bool', false),
    );
    await expect(readIsRegisteredForAsset(q, ACC, 7)).resolves.toBe(false);
  });
});

describe('readAccountEncryptionKey', () => {
  it('the key as 0x hex, or null', async () => {
    const key = (value: string | null) =>
      registry.createType(
        'Option<PolymeshDartBpKeysEncryptionPublicKey>',
        value,
      );
    const accountEncryptionKey = vi.fn(async () => key(ENC));
    const q = queryWith({ accountEncryptionKey });
    await expect(readAccountEncryptionKey(q, ACC)).resolves.toBe(ENC);
    expect(accountEncryptionKey).toHaveBeenCalledWith(ACC);
    accountEncryptionKey.mockResolvedValueOnce(key(null));
    await expect(readAccountEncryptionKey(q, ACC)).resolves.toBeNull();
  });
});
