import { describe, expect, it } from 'vitest';
import type { IndexerClient } from '../indexerClient';
import {
  MIN_INDEXER_VERSION,
  compareIndexerVersions,
  decideIndexerSupport,
  indexerLag,
  readIndexerInfo,
} from '../indexerStatus';
import infoLocal from './fixtures/info-local-v20.json';
import infoTestnetV19 from './fixtures/info-testnet-v19.json';
import infoTestnetV20 from './fixtures/info-testnet-v20.json';

/** The dev chain's genesis hash (`api.genesisHash`), as the local indexer reports it. */
const DEV_GENESIS =
  '0x3872ed20f3982ab7100fb56f4ead178852545a1520723d9a0381686a7e0618a5';
const TESTNET_GENESIS =
  '0x2ace05e703aa50b48c0ccccfc8b424f7aab9a1e2c424ed12e45d20b1e8ffd0d6';

/** A client that answers every query with `fixture.data`. */
function fixtureClient(fixture: { data: unknown }): IndexerClient {
  return {
    query: async <T>() => structuredClone(fixture.data) as T,
  };
}

describe('compareIndexerVersions', () => {
  it.each([
    ['20.0.0-alpha.5', MIN_INDEXER_VERSION, 0],
    ['20.0.0-alpha.4', MIN_INDEXER_VERSION, -1],
    ['20.0.0-alpha.10', MIN_INDEXER_VERSION, 1],
    ['20.0.0', MIN_INDEXER_VERSION, 1],
    ['19.7.1', MIN_INDEXER_VERSION, -1],
    ['20.0.0-beta.1', MIN_INDEXER_VERSION, 1],
    ['nonsense', MIN_INDEXER_VERSION, -1],
    [MIN_INDEXER_VERSION, 'nonsense', 1],
  ] as const)('%s vs %s is %d', (a, b, expected) => {
    expect(compareIndexerVersions(a, b)).toBe(expected);
  });
});

describe('readIndexerInfo and decideIndexerSupport', () => {
  it('supports the local v20 indexer on the dev chain', async () => {
    const info = await readIndexerInfo(fixtureClient(infoLocal));
    expect(info.versions).toEqual(['20.0.0-alpha.5']);
    expect(info.genesisHash).toBe(DEV_GENESIS);
    expect(typeof info.lastProcessedHeight).toBe('number');
    expect(typeof info.lastProcessedTimestamp).toBe('number');
    expect(decideIndexerSupport(info, DEV_GENESIS)).toEqual({
      supported: true,
      version: '20.0.0-alpha.5',
    });
  });

  it('refuses the v19 testnet endpoint as older, with its highest version', async () => {
    const info = await readIndexerInfo(fixtureClient(infoTestnetV19));
    expect(info.fields.ConfidentialAccountStateUpdate).toBeNull();
    expect(decideIndexerSupport(info, TESTNET_GENESIS)).toEqual({
      supported: false,
      reason: 'older',
      version: '19.7.1',
    });
  });

  it('refuses an indexer of another network, before its version', async () => {
    const tn20 = await readIndexerInfo(fixtureClient(infoTestnetV20));
    expect(decideIndexerSupport(tn20, DEV_GENESIS)).toMatchObject({
      supported: false,
      reason: 'wrong-network',
    });
    const tn19 = await readIndexerInfo(fixtureClient(infoTestnetV19));
    expect(decideIndexerSupport(tn19, DEV_GENESIS)).toMatchObject({
      supported: false,
      reason: 'wrong-network',
      version: '19.7.1',
    });
  });

  it('compares the genesis hash case-insensitively', async () => {
    const info = await readIndexerInfo(fixtureClient(infoLocal));
    expect(
      decideIndexerSupport(info, DEV_GENESIS.toUpperCase().replace('0X', '0x'))
        .supported,
    ).toBe(true);
  });

  it('refuses an indexer whose state update lacks nullifierPrefix', async () => {
    const info = await readIndexerInfo(fixtureClient(infoLocal));
    info.fields.ConfidentialAccountStateUpdate =
      info.fields.ConfidentialAccountStateUpdate!.filter(
        (f) => f !== 'nullifierPrefix',
      );
    expect(decideIndexerSupport(info, DEV_GENESIS)).toEqual({
      supported: false,
      reason: 'missing-fields',
      version: '20.0.0-alpha.5',
    });
  });

  it('refuses an indexer with no version row as older', () => {
    expect(
      decideIndexerSupport(
        { genesisHash: DEV_GENESIS, versions: [], fields: {} },
        DEV_GENESIS,
      ),
    ).toEqual({ supported: false, reason: 'older' });
  });
});

describe('indexerLag', () => {
  const lag = (lastProcessedHeight: number, finalizedNumber: number) =>
    indexerLag({ lastProcessedHeight, finalizedNumber, blockTimeMs: 6000 });

  it('grades the blocks behind the finalized head', () => {
    expect(lag(100, 100)).toEqual({
      blocksBehind: 0,
      approxMs: 0,
      level: 'synced',
      aheadOfFinalized: false,
    });
    expect(lag(98, 100).level).toBe('synced');
    expect(lag(97, 100).level).toBe('behind');
    expect(lag(0, 100).level).toBe('behind');
    expect(lag(0, 101).level).toBe('far-behind');
    expect(lag(90, 100).approxMs).toBe(60_000);
  });

  it('counts an indexer ahead of the finalized head as 0 behind', () => {
    expect(lag(103, 100)).toEqual({
      blocksBehind: 0,
      approxMs: 0,
      level: 'synced',
      aheadOfFinalized: true,
    });
  });
});
