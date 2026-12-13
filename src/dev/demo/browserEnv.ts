/**
 * The demo's environment in the browser: the dev signer, the app's key store (one actor's keys
 * in the worker at a time, opened with the demo's public password), the app's saved states in
 * `localStorage`, and the demo record under the chain's genesis hash.
 */

import type { ChainRecordScope } from '@/context/chain-record';
import type { ConfidentialKeyContextValue } from '@/context/confidential-key';
import type { ChainRecord } from '@/services/confidential/chainRecord';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { deleteAccountData } from '@/services/storage/accountData';
import {
  getAccountAssetState,
  saveAccountAssetState,
} from '@/services/storage/assetStorage';
import {
  deleteSettlement,
  listSettlementsByAccount,
} from '@/services/storage/settlementStorage';
import type { ApiPromise } from '@polkadot/api';
import type { DemoRole, DevSigner } from '../devSigner';
import { DEMO_ROLES } from '../devSigner';
import { DEMO_ACTORS, DEMO_KEY_PASSWORD } from './actors';
import type { DemoRecord } from './demoRecord';
import {
  demoRecordKey,
  parseDemoRecord,
  serializeDemoRecord,
} from './demoRecord';
import type { DemoEnv, RunnerEvent } from './runner';

export interface BrowserEnvParams {
  api: ApiPromise;
  genesisHash: string;
  signer: DevSigner;
  /** The key context as it is now (read on every call: the list changes as keys are added). */
  keyContext: () => ConfidentialKeyContextValue;
  remember: (record: ChainRecord, scopes: ChainRecordScope[]) => void;
  onEvent?: (event: RunnerEvent) => void;
}

const accountOf = (role: DemoRole) =>
  DEMO_ACTORS[role].publicKeys.accountPublicKey;

/**
 * Deletes the demo's local data: transfer records, what goes with a deleted key (saved states,
 * scan cursors, registration leaves, amount limits, oversight scans), the record.
 */
export function deleteDemoLocalData(genesisHash: string): void {
  for (const role of DEMO_ROLES) {
    const account = accountOf(role);
    for (const r of listSettlementsByAccount(account, genesisHash)) {
      deleteSettlement(r.settlementId, account, genesisHash);
    }
    deleteAccountData(account);
  }
  localStorage.removeItem(demoRecordKey(genesisHash));
}

export function loadDemoRecord(genesisHash: string): DemoRecord | null {
  return parseDemoRecord(localStorage.getItem(demoRecordKey(genesisHash)));
}

export function createBrowserEnv(params: BrowserEnvParams): DemoEnv {
  const { api, genesisHash, signer, keyContext } = params;
  // Keys added in this run, before the context's list has re-rendered.
  const added = new Set<string>();
  const isStored = (role: DemoRole) => {
    const account = accountOf(role);
    return (
      added.has(account) ||
      keyContext().keys.some((k) => k.publicKey.toLowerCase() === account)
    );
  };
  return {
    api,
    address: (role) => signer.address(role),
    submitter: (role) => signer.submitter(role),
    alice: signer.aliceSubmitter(),
    keys: {
      publicKeys: (role) => DEMO_ACTORS[role].publicKeys,
      isStored,
      add: async (role) => {
        if (isStored(role)) return;
        const actor = DEMO_ACTORS[role];
        await keyContext().addKeyFromMnemonic({
          alias: actor.alias,
          mnemonic: actor.mnemonic,
          account: actor.account,
          password: DEMO_KEY_PASSWORD,
        });
        added.add(accountOf(role));
      },
      withKeys: (role, operation) =>
        keyContext().executeWithStoredKey({
          publicKey: accountOf(role),
          password: DEMO_KEY_PASSWORD,
          operation,
        }),
      keyless: () => dartWorker.api(),
    },
    states: {
      read: getAccountAssetState,
      persist: saveAccountAssetState,
    },
    loadRecord: () => loadDemoRecord(genesisHash),
    saveRecord: (record) =>
      localStorage.setItem(
        demoRecordKey(genesisHash),
        serializeDemoRecord(record),
      ),
    resetLocal: () => deleteDemoLocalData(genesisHash),
    remember: params.remember,
    onEvent: params.onEvent,
  };
}

/** "Reset the demo": the local data and the five stored keys. Sends nothing. */
export async function resetDemo(
  genesisHash: string,
  keyContext: ConfidentialKeyContextValue,
): Promise<void> {
  deleteDemoLocalData(genesisHash);
  for (const role of DEMO_ROLES) {
    const account = accountOf(role);
    if (keyContext.keys.some((k) => k.publicKey.toLowerCase() === account)) {
      await keyContext.deleteKey({ publicKey: account });
    }
  }
}
