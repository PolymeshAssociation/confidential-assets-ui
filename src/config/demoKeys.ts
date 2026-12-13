/**
 * The account public keys of the guided demo's five confidential accounts. Production code,
 * public values only: their recovery phrases are public (src/dev/demo/actors.ts), so the app
 * marks these keys and refuses them on any chain where the demo's gate is closed.
 */

export const DEMO_ACCOUNT_PUBLIC_KEYS: readonly string[] = [
  // issuer
  '0x6f5dcf62c1b35a206e9bead47aa515b95ed2c62c94fc4e0852d445f6327e5d05',
  // auditor
  '0xf427be524b289c2d72d6649ae93616510b140fda8ad7686be5f4a7e2d8adc401',
  // mediator
  '0xb40c60690adabb1807173a669e9274a748edfc16c0f6caa76048a405c104d1b4',
  // investorA
  '0xed546a753f9909d05467f488c35d0c75796b6cddbd05c4bf1aac1321827c45ba',
  // investorB
  '0x7e08782ccc5fdecea1a7479f1ad01bba2566c2db7379b2c566262e665220951d',
];

const DEMO_SET: ReadonlySet<string> = new Set(DEMO_ACCOUNT_PUBLIC_KEYS);

/** True for a key of the guided demo (hex, any case). */
export function isDemoKey(publicKey: string): boolean {
  return DEMO_SET.has(publicKey.toLowerCase());
}

/** Shown on a demo key where the demo can't run. */
export const DEMO_KEY_REFUSED =
  "This is a key of the guided demo. Its recovery phrase is public. It can't be used on this network.";

/** Shown when a guided-demo recovery phrase is used to make an account the demo does not have. */
export const DEMO_PHRASE_REFUSED =
  'This is a recovery phrase of the guided demo. It is public, so no other account can be made from it.';

/** A key of a guided-demo phrase that is not one of the demo's five keys. */
export class DemoPhraseRefusedError extends Error {
  constructor() {
    super(DEMO_PHRASE_REFUSED);
    this.name = 'DemoPhraseRefusedError';
  }
}

/**
 * A phrase is a guided-demo phrase when its account 0 is a demo key (the issuer, auditor,
 * mediator and Investor A are each account 0 of their phrase; Investor B is account 1 of
 * Investor A's). Its five demo keys pass; any other account of it is refused, on every chain.
 *
 * @param derivedKey - the account public key about to be stored
 * @param indexZeroKey - the account public key of account 0 of the same phrase and passphrase
 * @throws DemoPhraseRefusedError
 */
export function assertNotDemoPhrase(
  derivedKey: string,
  indexZeroKey: string,
): void {
  if (isDemoKey(derivedKey)) return;
  if (isDemoKey(indexZeroKey)) throw new DemoPhraseRefusedError();
}
