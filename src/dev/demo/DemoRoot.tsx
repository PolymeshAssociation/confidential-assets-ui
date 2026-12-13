/**
 * Mounted once (by `DemoMount`, inside the app's providers) in a development build: registers
 * the demo's host with the controller, and shows the dock while a demo is active.
 */

import { NODE_URL } from '@/config/env';
import { useAsset } from '@/hooks/useAsset';
import { useChainRecordStore } from '@/hooks/useChainRecords';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useDemoGate } from '@/hooks/useDemoGate';
import { usePolymesh } from '@/hooks/usePolymesh';
import { useSettlement } from '@/hooks/useSettlement';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { createDevSigner } from '../devSigner';
import {
  createBrowserEnv,
  deleteDemoLocalData,
  loadDemoRecord,
  resetDemo,
} from './browserEnv';
import { registerDemoHost, syncWithChain } from './demoController';
import { DemoDock } from './DemoDock';

export function DemoRoot() {
  const { polkadotApi, genesisHash } = usePolymesh();
  const gate = useDemoGate();
  const keys = useConfidentialKey();
  const chainRecords = useChainRecordStore();
  const { refreshOwnedAssets, refreshRegisteredAssets } = useAsset();
  const { refreshSettlements } = useSettlement();
  const navigate = useNavigate();

  // The latest values, for the host's callbacks (a run outlives renders).
  const latest = useRef({
    keys,
    refreshOwnedAssets,
    refreshRegisteredAssets,
    refreshSettlements,
    navigate,
  });
  useEffect(() => {
    latest.current = {
      keys,
      refreshOwnedAssets,
      refreshRegisteredAssets,
      refreshSettlements,
      navigate,
    };
  });

  useEffect(() => {
    if (!polkadotApi || !genesisHash || !gate?.ok) {
      registerDemoHost(null);
      return;
    }
    const api = polkadotApi;
    registerDemoHost({
      env: async (onEvent) =>
        createBrowserEnv({
          api,
          genesisHash,
          signer: await createDevSigner(api, gate, { nodeUrl: NODE_URL }),
          keyContext: () => latest.current.keys,
          remember: (record, scopes) => chainRecords?.remember(record, scopes),
          onEvent,
        }),
      selectAndUnlock: (publicKey, password) =>
        latest.current.keys.selectAndUnlock({ publicKey, password }),
      openObserver: (view) => {
        const id = loadDemoRecord(genesisHash)?.settlementId;
        const params = new URLSearchParams({ view });
        if (id) params.set('settlement', id);
        latest.current.navigate(`/observer?${params.toString()}`);
      },
      refresh: () => {
        const l = latest.current;
        l.keys.refreshKeys();
        l.refreshOwnedAssets();
        void l.refreshRegisteredAssets();
        l.refreshSettlements();
      },
      reset: () => resetDemo(genesisHash, latest.current.keys),
      chain: () => ({
        api,
        loadRecord: () => loadDemoRecord(genesisHash),
        resetLocal: () => deleteDemoLocalData(genesisHash),
      }),
    });
    // A page load, or another chain: is the record still this chain's, and where is the walk?
    void syncWithChain();
    return () => registerDemoHost(null);
  }, [polkadotApi, genesisHash, gate, chainRecords]);

  return <DemoDock />;
}
