// Integration test against the local dev chain (CHAIN_TEST_NODE_URL, default
// ws://localhost:9944) and the local SubQuery that indexes it (CHAIN_TEST_INDEXER_URL, default
// http://localhost:3001/graphql). Run with `pnpm test:chain`; excluded from `pnpm test`.
// Skipped, with the reason logged, when that indexer is unreachable, older than v20 or of
// another chain.
//
// An issuer (the sender) creates an asset with a mediator, registers itself and a receiver and
// mints (fixtures/oneAssetSettlement.ts). The indexer's rows are compared with the chain.
import type { IndexerClient } from '@/services/indexer';
import {
  decideIndexerSupport,
  fetchAssets,
  fetchSettlementLegs,
  readIndexerInfo,
} from '@/services/indexer';
import { newDartKeys, submitterFor } from '@/test/chain';
import { publicKeysOf } from '@/test/keys';
import type { AffirmRole } from '@/types/roles';
// Not re-exported from '@/test/chain': the state health tests import that and refuse to load
// any indexer code.
import { probeIndexer, waitForIndexerAtHead } from '@/test/chain/indexer';
import { reportNote } from '@/test/chain/note';
import { readAccountLeafPathInputs } from '@/utils/curveTreeQueries';
import type { ApiPromise } from '@polkadot/api';
import { u8aToHex } from '@polkadot/util';
import { AccountAssetState } from '@polymesh/dart-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ActivityRow, HistoryCheckpoint } from '../accountHistory';
import { walkAccountHistory } from '../accountHistory';
import { chainLeavesReader, findChainRegistration } from '../chainRegistration';
import { createDirectDart } from '../dartDirect';
import { readFinalizedBlock, waitForFinalizedBlock } from '../finalizedBlock';
import { restoreAccountAssetState } from '../helpers';
import type { PartyStatus } from '../inboxAction';
import {
  INBOX_ACTION_LABELS,
  inboxAction,
  partyStatusFromIndexer,
} from '../inboxAction';
import { legBytesFromIndexerHex } from '../indexerLegBytes';
import type { ScanResult } from '../legScan';
import { scanOpenLegs } from '../legScan';
import { mintConfidentialAsset } from '../mintAsset';
import {
  affirmSettlementInstantReceiver,
  affirmSettlementInstantSender,
  affirmSettlementReceiver,
  affirmSettlementSender,
  claimAssets,
  decryptLegAsParty,
  updateSenderCounter,
} from '../settlement';
import { indexerUpdateSource } from '../updateSource';
import {
  MINTED,
  oneAssetSettlementFixture,
} from './fixtures/oneAssetSettlement';

/** Measurements: written to stderr, which the run's log keeps. */
const note = reportNote('indexer discovery');

const indexer: IndexerClient | null = await probeIndexer();

describe.skipIf(!indexer)('indexer discovery on the dev chain', () => {
  const client = indexer as IndexerClient;
  const f = oneAssetSettlementFixture({
    name: 'indexer test',
    symbol: 'BTEN',
  });
  const { sender, receiver, mediator, stored, persistFor, legParams } = f;
  /** The settlement of the leg-bytes test, then scanned and settled step by step. */
  let legRef: string;
  const LEG_AMOUNT = 5n;

  const scanAs = async (
    keys: Parameters<typeof createDirectDart>[0],
    afterEventId?: string,
  ): Promise<ScanResult & { ms: number }> => {
    const started = Date.now();
    const result = await scanOpenLegs({
      client,
      dart: createDirectDart(keys),
      afterEventId,
      finalizedNumber: (await readFinalizedBlock(api)).number,
    });
    return { ...result, ms: Date.now() - started };
  };
  const foundOurs = (result: ScanResult) =>
    result.found.filter((l) => l.settlementId === legRef);
  let api: ApiPromise;
  let assetId: number;
  beforeAll(() => {
    ({ api, assetId } = f.ctx);
  });

  it('detects the indexer as supported and close to the finalized head', async () => {
    const info = await readIndexerInfo(client);
    expect(decideIndexerSupport(info, api.genesisHash.toHex())).toEqual({
      supported: true,
      version: expect.any(String),
    });
    const head = await api.rpc.chain.getFinalizedHead();
    const finalized = (await api.rpc.chain.getHeader(head)).number.toNumber();
    expect(Math.abs(info.lastProcessedHeight - finalized)).toBeLessThan(20);
  });

  it("lists the asset with the chain's details and its public total supply", async () => {
    await mintConfidentialAsset({
      did: sender.did,
      amount: 23n,
      record: stored(sender),
      polkadotApi: api,
      dart: createDirectDart(sender.keys),
      submitTransaction: submitterFor(api, sender.pair),
      persistState: persistFor(sender),
    });
    await waitForIndexerAtHead(client, api);
    const details = (
      await api.query.confidentialAssets.details(assetId)
    ).unwrap();
    const { rows } = await fetchAssets(client, { search: String(assetId) });
    const row = rows.find((r) => r.assetId === assetId);
    expect(row).toBeDefined();
    expect(row).toMatchObject({
      assetId,
      totalSupply: String(MINTED + 23n),
      // The sender and the receiver registered.
      holderCount: 2,
      mediatorCount: 1,
    });
    expect(row!.totalSupply).toBe(details.totalSupply.toString());
    const byName = await fetchAssets(client, { search: row!.name ?? '' });
    expect(byName.rows.map((r) => r.assetId)).toEqual([assetId]);
    expect(row!.symbol).toBe('BTEN');
  }, 180_000);

  it("gives the chain's leg bytes once the length prefix is added", async () => {
    const { settlementId } = await f.settle(LEG_AMOUNT, 'leg bytes');
    legRef = settlementId;
    await waitForIndexerAtHead(client, api);
    const indexed = await fetchSettlementLegs(client, settlementId);
    expect(indexed?.status).toBe('Pending');
    const onChain = (
      await api.query.confidentialAssets.settlementLegs(settlementId, 0)
    ).unwrap();
    expect(
      u8aToHex(legBytesFromIndexerHex(indexed!.legs[0].encryptedData)),
    ).toBe(u8aToHex(onChain.toU8a()));
  }, 180_000);

  it('finds the leg with each party key, and not with a stranger key', async () => {
    const asReceiver = await scanAs(receiver.keys);
    note(
      `scan of ${asReceiver.scanned} open legs took ${asReceiver.ms} ms (${asReceiver.undecodable} could not be read)`,
    );
    expect(foundOurs(asReceiver).map((l) => l.roles)).toEqual([['receiver']]);
    const asSender = await scanAs(sender.keys);
    expect(foundOurs(asSender).map((l) => l.roles)).toEqual([['sender']]);
    const asMediator = await scanAs(mediator.keys);
    const [mediated] = foundOurs(asMediator);
    expect(mediated.roles).toEqual(['mediator']);
    // The index the chain records the mediator's affirmation under.
    expect(mediated.mediatorIndex).toBe(0);
    const stranger = newDartKeys();
    try {
      expect(foundOurs(await scanAs(stranger))).toEqual([]);
    } finally {
      stranger.clear();
    }
  }, 300_000);

  it('scans only newer legs from a cursor', async () => {
    const indexed = await fetchSettlementLegs(client, legRef);
    await waitForFinalizedBlock(api, indexed!.legs[0].createdBlock);
    const first = await scanAs(receiver.keys);
    expect(foundOurs(first)).toHaveLength(1);
    expect(first.cursor).toBeDefined();
    const second = await scanAs(receiver.keys, first.cursor);
    expect(foundOurs(second)).toEqual([]);
    expect(second.scanned).toBeLessThan(first.scanned);
  }, 300_000);

  it("gives the chain's action hints at every step of the leg", async () => {
    const chainStatus = async (role: AffirmRole): Promise<PartyStatus> => {
      const party =
        role === 'sender'
          ? 'Sender'
          : role === 'receiver'
            ? 'Receiver'
            : { Mediator: 0 };
      const status = (
        await api.query.confidentialAssets.legAffirmationStatus(
          legRef,
          0,
          party,
        )
      ).unwrapOr(undefined);
      return (status?.type.toString() ?? 'Pending') as PartyStatus;
    };
    const chainSettlement = async () =>
      (await f.settlementStatus(legRef)) ?? 'Finalized';
    const seen: string[] = [];
    const compare = async (step: string) => {
      await waitForIndexerAtHead(client, api);
      const indexed = (await fetchSettlementLegs(client, legRef))!;
      const settlementOnChain = await chainSettlement();
      const line: string[] = [
        `${step}: chain ${settlementOnChain}, indexer ${indexed.status}`,
      ];
      for (const role of ['sender', 'receiver', 'mediator'] as AffirmRole[]) {
        const fromChain = inboxAction({
          settlementStatus: settlementOnChain,
          role,
          partyStatus: await chainStatus(role),
        });
        const fromIndexer = inboxAction({
          settlementStatus: indexed.status,
          role,
          partyStatus: partyStatusFromIndexer(
            indexed.legs[0].affirmations,
            role,
            0,
          ),
        });
        line.push(`${role} ${fromChain}/${fromIndexer}`);
        expect(fromIndexer, `${step}, ${role}`).toBe(fromChain);
      }
      seen.push(line.join(', '));
      return indexed;
    };
    const actionOf = async (role: AffirmRole) => {
      const indexed = (await fetchSettlementLegs(client, legRef))!;
      return inboxAction({
        settlementStatus: indexed.status,
        role,
        partyStatus: partyStatusFromIndexer(
          indexed.legs[0].affirmations,
          role,
          0,
        ),
      });
    };

    await compare('created');
    expect(await actionOf('sender')).toBe('affirm-sender');
    expect(INBOX_ACTION_LABELS['affirm-sender']).toBe('Affirm as sender');
    await affirmSettlementSender(legParams(sender, legRef, LEG_AMOUNT));
    await compare('sender affirmed');
    expect(await actionOf('sender')).toBe('none');
    expect(await actionOf('receiver')).toBe('affirm-receiver');
    await affirmSettlementReceiver(legParams(receiver, legRef, LEG_AMOUNT));
    await compare('receiver affirmed');
    await f.mediate(legRef, LEG_AMOUNT);
    expect(await f.settlementStatus(legRef)).toBe('Executed');
    await compare('mediator affirmed');
    expect(await actionOf('receiver')).toBe('claim');
    expect(await actionOf('sender')).toBe('update-counter');
    await claimAssets(legParams(receiver, legRef, LEG_AMOUNT));
    await compare('claimed');
    expect(await actionOf('receiver')).toBe('none');
    await updateSenderCounter(legParams(sender, legRef, LEG_AMOUNT));
    await compare('counter updated');
    expect(await actionOf('sender')).toBe('none');
    note(`hints:\n${seen.join('\n')}`);
  }, 600_000);

  /** `p`'s registration for the asset, from the chain alone (no indexer). */
  const registrationOf = async (p: typeof sender) => {
    const found = await findChainRegistration({
      polkadotApi: api,
      dart: createDirectDart(p.keys),
      assetId,
      accountPublicKey: publicKeysOf(p.keys).accountPublicKey,
    });
    if (found.kind !== 'found') throw new Error(`registration: ${found.kind}`);
    // A saved leaf index (registrationLeafStorage): used when the chain confirms it, else
    // searched again.
    const leaf = BigInt(found.registration.leafIndex);
    for (const knownLeafIndex of [leaf, leaf + 1n]) {
      const again = await findChainRegistration({
        polkadotApi: api,
        dart: createDirectDart(p.keys),
        assetId,
        accountPublicKey: publicKeysOf(p.keys).accountPublicKey,
        knownLeafIndex,
      });
      expect(again).toEqual(found);
    }
    return found.registration;
  };

  /** The walk of `p`'s activity for the asset, from its registration on the chain. */
  const walk = async (
    p: typeof sender,
    options: {
      client?: IndexerClient;
      resume?: HistoryCheckpoint;
      maxRounds?: number;
    } = {},
  ) => {
    await waitForIndexerAtHead(client, api);
    const registration = await registrationOf(p);
    const started = Date.now();
    const result = await walkAccountHistory({
      source: indexerUpdateSource(options.client ?? client),
      dart: createDirectDart(p.keys),
      chainLeaves: chainLeavesReader(api),
      assetId,
      registration,
      resume: options.resume,
      maxRounds: options.maxRounds,
      finalizedNumber: (await readFinalizedBlock(api)).number,
    });
    return { ...result, ms: Date.now() - started };
  };
  const savedState = (p: typeof sender) => {
    const record = stored(p);
    const state = restoreAccountAssetState(record.stateBytes);
    try {
      return {
        balance: state.balance().toString(),
        commitment: state.commitment(),
        leafIndex: record.leafIndex,
      };
    } finally {
      state.free();
    }
  };
  const kindsAndAmounts = (rows: ActivityRow[]) =>
    rows.map((r) => [r.kind, r.amount]);

  it("rebuilds the sender's activity, ending at its saved state", async () => {
    const result = await walk(sender);
    note(`sender walk: ${result.rows.length} rows in ${result.ms} ms`);
    expect(kindsAndAmounts(result.rows)).toEqual([
      ['AccountAssetRegistration', null],
      ['AssetMinting', String(MINTED)],
      ['AssetMinting', '23'],
      ['SenderAffirmation', String(LEG_AMOUNT)],
      ['SenderUpdateCounter', null],
    ]);
    expect(result.end).toBe('latest');
    const saved = savedState(sender);
    expect(result.rows.at(-1)!.balanceAfter).toBe(saved.balance);
    expect(result.checkpoint.commitment).toBe(saved.commitment);
    // The chain's leaf at the saved index is the walk's final commitment.
    const leaf = await api.query.confidentialAssets.accountLeaves(
      BigInt(saved.leafIndex!),
    );
    expect(leaf.unwrap().toHex()).toBe(result.checkpoint.commitment);
    expect(result.rows[3].leg?.settlementId).toBe(legRef);
  }, 300_000);

  it("rebuilds the receiver's activity, with the affirmed leg's amount", async () => {
    const result = await walk(receiver);
    expect(kindsAndAmounts(result.rows)).toEqual([
      ['AccountAssetRegistration', null],
      ['ReceiverAffirmation', null],
      ['ReceiverClaim', String(LEG_AMOUNT)],
    ]);
    // The affirmation moved nothing, but its leg is decrypted for display.
    expect(result.rows[1].leg?.amount).toBe(String(LEG_AMOUNT));
    expect(result.rows[1].leg?.counterpartyEncryptionKey).toBe(
      publicKeysOf(sender.keys).encryptionPublicKey,
    );
    expect(result.rows.at(-1)!.balanceAfter).toBe(String(LEG_AMOUNT));
    expect(result.checkpoint.commitment).toBe(savedState(receiver).commitment);
    expect(result.end).toBe('latest');
  }, 300_000);

  it('adds the instant kinds, and keeps a finalized leg the chain removed', async () => {
    // A: the receiver affirms instantly, the last affirmation. The sender then finishes.
    const a = (await f.settle(2n, 'instant receiver')).settlementId;
    await affirmSettlementSender(legParams(sender, a, 2n));
    await f.mediate(a, 2n);
    await affirmSettlementInstantReceiver(legParams(receiver, a, 2n));
    await updateSenderCounter(legParams(sender, a, 2n));
    // B: the sender affirms instantly, the last affirmation. The receiver then claims.
    const b = (await f.settle(1n, 'instant sender')).settlementId;
    await affirmSettlementReceiver(legParams(receiver, b, 1n));
    await f.mediate(b, 1n);
    await affirmSettlementInstantSender(legParams(sender, b, 1n));
    await claimAssets(legParams(receiver, b, 1n));

    const senderWalk = await walk(sender);
    expect(kindsAndAmounts(senderWalk.rows).slice(5)).toEqual([
      ['SenderAffirmation', '2'],
      ['SenderUpdateCounter', null],
      ['InstantSenderAffirmation', '1'],
    ]);
    expect(senderWalk.checkpoint.commitment).toBe(
      savedState(sender).commitment,
    );
    const receiverWalk = await walk(receiver);
    expect(kindsAndAmounts(receiverWalk.rows).slice(3)).toEqual([
      ['InstantReceiverAffirmation', '2'],
      ['ReceiverAffirmation', null],
      ['ReceiverClaim', '1'],
    ]);
    expect(receiverWalk.rows.at(-1)!.balanceAfter).toBe(
      savedState(receiver).balance,
    );

    // B is finished: the chain removed its legs, the indexer kept them.
    const onChain = await api.query.confidentialAssets.settlementLegs(b, 0);
    expect(onChain.isNone).toBe(true);
    const indexed = await fetchSettlementLegs(client, b);
    expect(indexed?.status).toBe('Finalized');
    const decrypted = await decryptLegAsParty(
      0,
      legBytesFromIndexerHex(indexed!.legs[0].encryptedData),
      createDirectDart(receiver.keys),
    );
    expect(decrypted?.leg.amount).toBe('1');
  }, 600_000);

  /** A client that rewrites the second mint (23) as `amount`, and its leaf value if given. */
  const lyingClient = (amount: string, leafValue?: string): IndexerClient => ({
    query: async <T>(
      document: string,
      variables?: Record<string, unknown>,
      opts?: { signal?: AbortSignal },
    ): Promise<T> => {
      const data = await client.query<Record<string, unknown>>(
        document,
        variables,
        opts,
      );
      const updates = data.confidentialAccountStateUpdates as
        | {
            nodes: {
              kind: string;
              amount: string | null;
              leaf: { value: string } | null;
            }[];
          }
        | undefined;
      for (const node of updates?.nodes ?? []) {
        if (node.kind === 'AssetMinting' && node.amount === '23') {
          node.amount = amount;
          if (leafValue && node.leaf) node.leaf.value = leafValue;
        }
      }
      return data as T;
    },
  });

  it('stops at a row whose amount the indexer changed', async () => {
    const result = await walk(sender, { client: lyingClient('24') });
    expect(kindsAndAmounts(result.rows)).toEqual([
      ['AccountAssetRegistration', null],
      ['AssetMinting', String(MINTED)],
    ]);
    expect(result.end).toMatchObject({ stopped: 'CommitmentMismatch' });
  }, 300_000);

  it("rejects a forged amount with a matching forged commitment, by the chain's leaf", async () => {
    const honest = await walk(sender);
    const mint = honest.rows[1];
    expect(mint.kind).toBe('AssetMinting');
    const dart = createDirectDart(sender.keys);
    const registration = await registrationOf(sender);

    // The state after the first mint, then a real minting proof of 24 from it: its new
    // commitment is exactly what a state holding MINTED + 24 commits to.
    const start = await dart.historyStart({
      assetId,
      did: registration.did,
      counter: 0,
      lookahead: 1,
    });
    const afterMint = await dart.historyApply({
      stateBytes: start.stateBytes,
      updates: [
        {
          kind: 'AssetMinting',
          amount: BigInt(MINTED),
          newCommitment: mint.public.commitment,
          leafIndex: BigInt(mint.public.leafIndex),
        },
      ],
      lookahead: 1,
    });
    expect(afterMint.applied).toHaveLength(1);
    const { pathBytes } = await dart.accountLeafPath(
      await readAccountLeafPathInputs({
        currentLeafIndex: BigInt(mint.public.leafIndex),
        polkadotApi: api,
      }),
    );
    const forgedProof = await dart.assetMintingProof({
      stateBytes: afterMint.stateBytes,
      pathBytes,
      did: registration.did,
      amount: 24n,
    });
    const forgedState = AccountAssetState.fromBytes(forgedProof.stateBytes);
    const forged = forgedState.pendingCommitment()!;
    forgedState.free();

    // Without the chain's leaf, the forged row would pass: the state accepts it.
    const second = honest.rows[2];
    const accepted = await dart.historyApply({
      stateBytes: afterMint.stateBytes,
      updates: [
        {
          kind: 'AssetMinting',
          amount: 24n,
          newCommitment: forged,
          leafIndex: BigInt(second.public.leafIndex),
        },
      ],
      lookahead: 1,
    });
    expect(accepted.applied).toHaveLength(1);
    expect(accepted.stoppedAt).toBeUndefined();

    // The walk reads the chain's leaf first and stops there.
    const result = await walk(sender, { client: lyingClient('24', forged) });
    expect(kindsAndAmounts(result.rows)).toEqual([
      ['AccountAssetRegistration', null],
      ['AssetMinting', String(MINTED)],
    ]);
    expect(result.end).toMatchObject({ stopped: 'NotTheChainsCommitment' });
  }, 300_000);

  it('resumes from a checkpoint without repeating a row', async () => {
    const first = await walk(receiver, { maxRounds: 1 });
    expect(first.end).toBe('latest');
    const again = await walk(receiver, { resume: first.checkpoint });
    expect(again.rows).toEqual([]);
    expect(again.end).toBe('latest');
    expect(again.checkpoint.commitment).toBe(first.checkpoint.commitment);
  }, 300_000);
});
