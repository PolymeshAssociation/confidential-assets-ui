/**
 * The guided demo's actors. DEV ONLY (see src/dev/devSigner.ts).
 *
 * Their confidential keys come from fixed recovery phrases, generated once with the library's
 * own generator (`generateMnemonic(24)`) and committed here: they are public, like the
 * development phrase their signing accounts derive from. They are good for a local development
 * chain and nothing else: the app refuses these keys on any other network
 * (src/config/demoKeys.ts). The two investors are accounts 0 and 1 of one phrase.
 */

import type { DemoRole } from '../devSigner';

/** Phrase I: the issuer (account 0). */
export const PHRASE_ISSUER =
  'evidence try smile simple race win dice phone demise onion enjoy idle become original talk disagree once wall project glare simple science parrot cart';
/** Phrase U: the auditor (account 0). */
export const PHRASE_AUDITOR =
  'violin all believe wide law rib erupt mechanic orbit pear argue lend huge inflict pole project garlic warrior copper bench exhibit feel edge little';
/** Phrase M: the mediator (account 0). */
export const PHRASE_MEDIATOR =
  'cry step coin close glove riot onion gadget donate situate razor seminar swear small other lab record also cost fee refuse exhaust horn sting';
/** Phrase V: the investors (A: account 0, B: account 1). */
export const PHRASE_INVESTORS =
  'obvious retire naive helmet salt elephant noise replace wisdom exclude deal accuse brick adult ordinary later question detail borrow van snap zoo salute produce';

/** The password of the demo's stored key files. Public, as the phrases are. */
export const DEMO_KEY_PASSWORD = 'guided-demo-public-password';

export interface DemoActor {
  role: DemoRole;
  /** The name shown in the app ("Demo: Issuer"). */
  alias: string;
  /** Short name in the walkthrough. */
  name: string;
  mnemonic: string;
  account: number;
  /** The key's public half (checked against the phrase by a test). */
  publicKeys: { accountPublicKey: string; encryptionPublicKey: string };
}

export const DEMO_ACTORS: Readonly<Record<DemoRole, DemoActor>> = {
  issuer: {
    role: 'issuer',
    alias: 'Demo: Issuer',
    name: 'the issuer',
    mnemonic: PHRASE_ISSUER,
    account: 0,
    publicKeys: {
      accountPublicKey:
        '0x6f5dcf62c1b35a206e9bead47aa515b95ed2c62c94fc4e0852d445f6327e5d05',
      encryptionPublicKey:
        '0xd6cfd64297b181c4db14b80a301f07195aa30238c7121d54add1ec8eaaca0e31',
    },
  },
  auditor: {
    role: 'auditor',
    alias: 'Demo: Auditor',
    name: 'the auditor',
    mnemonic: PHRASE_AUDITOR,
    account: 0,
    publicKeys: {
      accountPublicKey:
        '0xf427be524b289c2d72d6649ae93616510b140fda8ad7686be5f4a7e2d8adc401',
      encryptionPublicKey:
        '0x08be0b38126164067e34d2c83ccb934b60419d3feed18678c4549f73b8ed07a3',
    },
  },
  mediator: {
    role: 'mediator',
    alias: 'Demo: Mediator',
    name: 'the mediator',
    mnemonic: PHRASE_MEDIATOR,
    account: 0,
    publicKeys: {
      accountPublicKey:
        '0xb40c60690adabb1807173a669e9274a748edfc16c0f6caa76048a405c104d1b4',
      encryptionPublicKey:
        '0x464b0b13fa6372d01bd1ae2c1fccd92757a6bf019e737510eb435b4a35fd111b',
    },
  },
  investorA: {
    role: 'investorA',
    alias: 'Demo: Investor A',
    name: 'Investor A',
    mnemonic: PHRASE_INVESTORS,
    account: 0,
    publicKeys: {
      accountPublicKey:
        '0xed546a753f9909d05467f488c35d0c75796b6cddbd05c4bf1aac1321827c45ba',
      encryptionPublicKey:
        '0x1cbdcbe2b4a79bc96e3c4a89871ef60797a9f491001fd764a8e921a5036b8bad',
    },
  },
  investorB: {
    role: 'investorB',
    alias: 'Demo: Investor B',
    name: 'Investor B',
    mnemonic: PHRASE_INVESTORS,
    account: 1,
    publicKeys: {
      accountPublicKey:
        '0x7e08782ccc5fdecea1a7479f1ad01bba2566c2db7379b2c566262e665220951d',
      encryptionPublicKey:
        '0x3fb539ad9dd52fcc5f9f45512d3f980091038b6eb3395470f3aedaa093ed2b29',
    },
  },
};
