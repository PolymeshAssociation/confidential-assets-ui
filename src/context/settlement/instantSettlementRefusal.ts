/**
 * What to tell the user when the chain refused an instant settlement (`executeInstantSettlement`)
 * in a block, and what to do next. Keyed on the dispatch error's name
 * (`InstantSettlementRefusedError.dispatchError`), never on a message.
 *
 * In every case the fee was paid, nothing changed on chain, and every party's pending update was
 * discarded (shelved when the refusal was seen before finality).
 *
 * - `resync`: a party's state was spent elsewhere; the saved states are checked against the chain.
 * - `rebuild`: settling again (new proofs, passwords, signature and fee) may succeed. A button on
 *   the form, never an automatic retry.
 * - `refresh`: check the transfer list.
 * - `none`: nothing specific to do.
 */

import { chainErrorMessage } from '@/utils/error';

/** Appended to an `InvalidProof` refusal of a draft's bundle. */
const DRAFT_INVALID_PROOF_NOTE =
  'Every party keeps its proof handed over: the same proofs can be bundled again once the wrong one is replaced.';
/** A draft's bundle refused with `NullifierAlreadyUsed`. */
const DRAFT_NULLIFIER_USED =
  'A party’s balance was updated by another transaction after it built its proof. Ask each party to check, and collect a new proof from that one.';

export type InstantRefusalEffect = 'none' | 'resync' | 'rebuild' | 'refresh';

export interface InstantRefusalNotice {
  message: string;
  effect: InstantRefusalEffect;
}

/**
 * The notice for a refused instant settlement.
 * @param name the dispatch error's name, with or without `ConfidentialAssets.`
 * @param fallback the error's own message, used when the name has no copy
 * @param options.draft a bundle of proofs collected from other people (a draft): their states
 *   stay handed over, so the copy says what each party keeps
 */
export function instantSettlementRefusalNotice(
  name: string,
  fallback: string,
  options: { draft?: boolean } = {},
): InstantRefusalNotice {
  const error = name.replace(/^ConfidentialAssets\./i, '');
  if (options.draft) {
    if (error === 'InvalidProof') {
      const base = instantSettlementRefusalNotice(name, fallback);
      return {
        message: `${base.message} ${DRAFT_INVALID_PROOF_NOTE}`,
        effect: 'none',
      };
    }
    if (error === 'NullifierAlreadyUsed') {
      return { message: DRAFT_NULLIFIER_USED, effect: 'resync' };
    }
  }
  switch (error) {
    case 'InvalidProof':
      return {
        message:
          'The chain could not verify a proof of this transfer. Each proof is built for the account that signs the transaction, so this is the refusal when another account submits it. It also happens if an asset’s keys changed, or it was frozen, while the proofs were built. No balance changed; the fee was paid.',
        effect: 'none',
      };
    case 'NullifierAlreadyUsed':
      return {
        message:
          'A party’s saved state was already spent by another transaction (another tab or device, or a restored backup). No balance changed. The saved states are being checked against the chain.',
        effect: 'resync',
      };
    case 'CurveTreeRootNotFound':
      return {
        message:
          'A proof’s tree root expired before the transaction was included. No balance changed. Settle instantly again to build fresh proofs.',
        effect: 'rebuild',
      };
    case 'BatchedSettlementInvalidLegRefs':
      return {
        message:
          'The transaction did not hold an acceptance from every mediator of every leg. An asset’s mediators may have changed while the proofs were built. Start again.',
        effect: 'rebuild',
      };
    // Only for a leg that reveals its asset ID, which this app never builds (other clients
    // may). For this app's hidden-asset legs a freeze reaches the proofs through the asset
    // tree: the library refuses to build on a frozen leaf, and a proof built as if the asset
    // were not frozen, on a root after the freeze, is refused as InvalidProof.
    case 'AssetIsFrozen':
      return {
        message:
          'An asset of this transfer was frozen before the transaction was included.',
        effect: 'none',
      };
    case 'SettlementAlreadyExists':
      return {
        message:
          'A transfer with this reference is already on chain. Check the transfer list before trying again.',
        effect: 'refresh',
      };
  }
  return { message: chainErrorMessage(error) ?? fallback, effect: 'none' };
}
