import type { PartyAccount } from '@/services/confidential/settlement/queryPartyAccount';

/** A chain lookup as a hook holds it. */
export type RoleLookup<T> =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; value: T };

/** A party's account lookup, as `usePartyAccounts` reports it. */
export type PartyLookupState =
  | { status: 'loading' | 'failed' }
  | { status: 'done'; account: PartyAccount };
