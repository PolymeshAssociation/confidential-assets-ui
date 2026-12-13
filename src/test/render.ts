/**
 * Renders a component to a string inside the app's contexts, each replaced by a minimal value:
 * chain connected, no wallet, no confidential key, no indexer configured. Calls that a render
 * must not make throw.
 */

import { AssetContext } from '@/context/asset/AssetContext';
import type { AssetContextValue } from '@/context/asset/types';
import {
  ChainRecordContext,
  createChainRecordStore,
} from '@/context/chain-record';
import type { ConfidentialKeyContextValue } from '@/context/confidential-key';
import { ConfidentialKeyContext } from '@/context/confidential-key';
import { IndexerContext } from '@/context/indexer/IndexerContext';
import { ModalContext } from '@/context/modal/ModalContext';
import { PolymeshContext } from '@/context/polymesh/PolymeshContext';
import type { PolymeshContextValue } from '@/context/polymesh/types';
import { SettlementContext } from '@/context/settlement/SettlementContext';
import type { SettlementContextValue } from '@/context/settlement/types';
import { MantineProvider } from '@mantine/core';
import type { ReactNode } from 'react';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

/** A spy that throws when called: the render must not call it. */
const unexpected = (name: string) =>
  vi.fn(() => {
    throw new Error(`${name} called`);
  });

export interface RenderOverrides {
  /** The router's location. Default `/`. */
  url?: string;
  /** Replaces fields of the confidential key context (e.g. `selectedKey`). */
  keys?: Partial<ConfidentialKeyContextValue>;
}

/** `node` rendered to a string inside the stub contexts, at `overrides.url`. */
export function renderWithApp(
  node: ReactNode,
  overrides: RenderOverrides = {},
): string {
  const polymesh = {
    polkadotApi: null,
    genesisHash: null,
    isConnected: true,
    isWalletConnected: false,
    selectedAccount: null,
    accounts: [],
  } as unknown as PolymeshContextValue;
  const keys = {
    keys: [],
    legacyKeys: [],
    selectedKey: null,
    executeWithKey: unexpected('executeWithKey'),
    executeWithStoredKey: unexpected('executeWithStoredKey'),
    ...overrides.keys,
  } as unknown as ConfidentialKeyContextValue;
  const settlement = {
    querySettlementDetails: vi.fn(() => new Promise(() => {})),
  } as unknown as SettlementContextValue;
  const modal = {
    openWalletModal: unexpected('openWalletModal'),
    closeWalletModal: vi.fn(),
    openKeySelectionModal: unexpected('openKeySelectionModal'),
    closeKeySelectionModal: vi.fn(),
    openConfidentialAccountModal: vi.fn(),
    closeConfidentialAccountModal: vi.fn(),
  };
  return renderToString(
    h(
      MantineProvider,
      null,
      h(
        MemoryRouter,
        { initialEntries: [overrides.url ?? '/'] },
        h(
          PolymeshContext.Provider,
          { value: polymesh },
          h(
            IndexerContext.Provider,
            {
              value: {
                client: null,
                status: { state: 'not-configured' },
                lastProcessedHeight: null,
                refresh: async () => {},
              },
            },
            h(
              ConfidentialKeyContext.Provider,
              { value: keys },
              h(
                ModalContext.Provider,
                { value: modal },
                h(
                  ChainRecordContext.Provider,
                  { value: createChainRecordStore() },
                  h(
                    SettlementContext.Provider,
                    { value: settlement },
                    h(
                      AssetContext.Provider,
                      {
                        value: {
                          getAssetDetails: unexpected('getAssetDetails'),
                        } as unknown as AssetContextValue,
                      },
                      node,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
