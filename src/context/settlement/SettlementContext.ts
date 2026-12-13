/**
 * Settlement Context
 */

import { createContext } from 'react';
import type { SettlementContextValue } from './types';

export const SettlementContext = createContext<
  SettlementContextValue | undefined
>(undefined);
