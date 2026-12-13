/**
 * The role unions, named once.
 *
 * The worker cannot import from `@/`, so the unions it needs are defined in
 * `src/workers/dartProtocol.ts` and re-exported here. Code outside the worker imports them from
 * this module.
 */

export type { AffirmRole, LegParty, PartyRole } from '@/workers/dartProtocol';

/** A key holder's role in an asset or a leg: it reads legs without being a party. */
export type KeyHolderRole = 'auditor' | 'mediator';
