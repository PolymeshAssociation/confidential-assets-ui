import { useMemo } from 'react';
import { usePolymesh } from './usePolymesh';

/** Block time used when the chain doesn't say (Polymesh targets 6 s). */
const FALLBACK_BLOCK_TIME_MS = 6000;

/**
 * The chain's expected block time in ms (`consts.babe.expectedBlockTime`), or 6000 when it isn't
 * available. Used for "about N minutes" estimates only.
 */
export function useBlockTimeMs(): number {
  const { polkadotApi } = usePolymesh();
  return useMemo(() => {
    try {
      const value = polkadotApi?.consts.babe?.expectedBlockTime;
      const ms = value ? Number(value.toString()) : NaN;
      return Number.isFinite(ms) && ms > 0 ? ms : FALLBACK_BLOCK_TIME_MS;
    } catch {
      return FALLBACK_BLOCK_TIME_MS;
    }
  }, [polkadotApi]);
}
