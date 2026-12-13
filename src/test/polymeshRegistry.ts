/**
 * A Polkadot.js type registry with every Polymesh runtime type (polymesh-types' lookup), for
 * unit tests that need real codecs without a node.
 */

import { TypeRegistry } from '@polkadot/types';
import type { RegistryTypes } from '@polkadot/types/types';
import lookup from '@polymeshassociation/polymesh-types/polkadot/lookup';

export function polymeshRegistry(): TypeRegistry {
  const registry = new TypeRegistry();
  registry.register(lookup as unknown as RegistryTypes);
  return registry;
}
