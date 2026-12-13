/**
 * Confidential Accounts Guides
 *
 * Guides for creating and managing confidential accounts
 */

import type { Guide } from './types';

export const accountGuides: Guide[] = [
  {
    id: 'what-is-confidential-account',
    title: 'What is a confidential account?',
    description:
      'Balances are stored as commitments that only the key holder can open. A confidential account holds your hidden balances and generates the proofs that move them. It is separate from your wallet.',
    sections: [
      {
        title: 'Account vs signing key',
        description:
          'Your wallet signing key pays fees and signs transactions. Your confidential account holds your encrypted balances, generates zero-knowledge proofs and decrypts the transfers you are part of.',
      },
      {
        title: 'Two key pairs',
        description:
          'Each confidential account has an account key, which proves you own the account and its balances, and an encryption key, which lets you read transfers encrypted for you. Auditors and mediators are identified by their encryption key.',
      },
      {
        title: 'One recovery phrase, many accounts',
        description:
          'Your keys come from a 24-word recovery phrase. One phrase can create many accounts: each account has a number, its account index, starting at 0. The same phrase and index always give the same keys.',
      },
      {
        title: 'Stored as an encrypted key file',
        description:
          'The app stores each account as a DART key file in your browser, encrypted with your password. The recovery phrase itself is never stored. Your keys stay on your device because proofs and decryption happen there.',
      },
    ],
    behindTheScenes:
      'The recovery phrase is a standard BIP-39 mnemonic. The app derives a master seed from it and then the account keys for the chosen account index. The key file records the derivation path, so you can see which index it holds. Balances are encrypted on chain, and each change is proven with a zero-knowledge proof that the chain verifies.',
    learnMoreUrl: 'https://assets.polymesh.network/P-DART-v1.pdf',
    learnMoreLabel: 'P-DART Technical Paper',
    relatedGuides: [
      'creating-account',
      'accounts-from-phrase',
      'exporting-account',
      'registering-account',
    ],
  },
  {
    id: 'creating-account',
    title: 'Creating your first confidential account',
    description:
      'Your keys come back from your recovery phrase. Generate a recovery phrase, write it down, and protect the new account with a password.',
    prerequisites: ['Wallet connected', 'DID created'],
    steps: [
      {
        title: 'Open Confidential accounts',
        description:
          'Click "Confidential accounts" in the navigation menu, then click "Generate new keys".',
      },
      {
        title: 'Write down the 24 words',
        description:
          'The app shows a 24-word recovery phrase. Write the words down, in order, and keep them somewhere safe and offline. Tick "I have written down all 24 words in order" to continue.',
        warning:
          'The words are shown only once and the app never stores them. Anyone with these words controls the account. Never share them, and never type them into a site you do not trust.',
      },
      {
        title: 'Confirm three words',
        description:
          'Enter the words the app asks for, by position. This checks that you wrote the phrase down correctly.',
      },
      {
        title: 'Name the account and set a password',
        description:
          'Give the account a name (stored only in this browser) and choose a strong password. The password encrypts the key file stored in your browser.',
        tip: "For another account of a phrase you already use, open that account's card and choose Add account.",
        info: 'If you forget the password, you can import the recovery phrase in another browser or browser profile and set a new password there. Your balance state for each asset stays in the old browser and does not come along.',
      },
      {
        title: 'Create the account',
        description:
          'The app encrypts the keys into a DART key file and saves it in your browser. The account appears in your list.',
      },
    ],
    behindTheScenes:
      'The phrase is generated in your browser. The app derives the account keys from the phrase and the account index, encrypts them into a DART key file with your password, and then drops the phrase from memory. Encrypting takes a few seconds on purpose: it makes guessing the password slow.',
    relatedGuides: ['registering-account', 'exporting-account'],
  },
  {
    id: 'registering-account',
    title: 'Registering your account on-chain',
    description:
      'Balances are stored as commitments that only the key holder can open. Before you can hold an asset, register your confidential account on chain. This links it to your on-chain identity (DID).',
    prerequisites: [
      'Confidential account created',
      'POLYX for transaction fees',
    ],
    steps: [
      {
        title: 'Click "Register on-chain"',
        description:
          'On the Confidential accounts page, select your account. If it is not registered, click "Register on-chain".',
      },
      {
        title: 'Unlock your account',
        description:
          'If the account is locked, enter its password. The app needs the keys to generate the proof.',
      },
      {
        title: 'Approve in wallet',
        description:
          'Once the proof is ready, your wallet asks you to sign the transaction. It registers the account public keys on chain.',
        info: 'Registration is done once per account. After that, the account is linked to your DID.',
      },
      {
        title: 'Wait for confirmation',
        description:
          'Once confirmed, the account shows its DID and a Registered status.',
      },
    ],
    behindTheScenes:
      'Registration sends a zero-knowledge proof that you own the account keys, without revealing them. The chain checks the proof and records the account public keys against your DID.',
    relatedGuides: ['creating-account', 'what-is-confidential-account'],
  },
  {
    id: 'exporting-account',
    title: 'Importing & exporting accounts',
    description:
      'Your keys come back from your recovery phrase. Back up an account and restore it in another browser, from its recovery phrase or from a DART key file.',
    sections: [
      {
        title: 'Import from the recovery phrase',
        description:
          'Click "Import key" and choose "Recovery phrase". Enter the 24 words, then a name and a new password. The phrase recovers the account keys on any device.',
        tip: 'If you used another account index, set it under "Advanced options". Set a BIP-39 passphrase there only if you used one when creating the phrase elsewhere.',
      },
      {
        title: 'Export a key file',
        description:
          'Click the "Export key file" icon next to an account and enter its password. The app downloads the stored DART key file (name.dart.json), exactly as stored.',
        info: 'The key file is encrypted with your password, so it is protected by your password; use a strong one. Anyone who has the file still needs the password.',
      },
      {
        title: 'Import a key file',
        description:
          'Click "Import key" and choose "Key file". Upload or paste the file and enter its password. The account is added with the same password.',
      },
      {
        title: 'Import a secret key (advanced)',
        description:
          'The "Secret key (advanced)" tab accepts a hex secret key exported by other DART tools. Treat that key like the recovery phrase.',
      },
      {
        title: 'After importing',
        description:
          'Keys are not the whole story. Your balances on each asset are tracked in this browser. If the imported account is registered for assets this browser holds no state for, the app offers to recover them: it rebuilds each state from your key and the chain, after you unlock the account. Nothing starts until you choose Recover now.',
        info: 'See "Recovering your balances" for what recovery reads and who sees it.',
      },
    ],
    behindTheScenes:
      'A DART key file is JSON. Its name, derivation path and public keys are in clear text so the app can show them before you unlock it. The secret keys are encrypted with a key derived from your password (scrypt). A wrong password, or a file that was changed, fails to open.',
    relatedGuides: [
      'account-security',
      'creating-account',
      'recovering-balances',
    ],
  },
  {
    id: 'accounts-from-phrase',
    title: 'More accounts from one recovery phrase',
    description:
      'Your keys come back from your recovery phrase. One recovery phrase holds many accounts. Each has a number, starting at 0, and its own keys, so you can keep separate balances or roles under one backup.',
    prerequisites: ['A key made from a recovery phrase'],
    steps: [
      {
        title: 'Open Add account',
        description:
          'On the Confidential accounts page, open the card of an account made from the phrase and choose "Add account".',
        info: 'A key with "No derivation path" (imported from a secret key, or from a key file that records no path) has no account number on record, so the action is off. Use Import key with the recovery phrase and an account index instead.',
      },
      {
        title: 'Type the recovery phrase',
        description:
          "Type the phrase of that account, and its BIP-39 passphrase if it has one. The app checks that the words give that account's keys at its number. The phrase is used in this browser only and is not stored.",
      },
      {
        title: 'Choose the account',
        description:
          'The app lists the accounts of the phrase and marks those already on this device. The next one not in use is selected. Using the lowest free number means another device can find all your accounts again by counting up from 0.',
      },
      {
        title: 'Find accounts registered on chain',
        description:
          'On a new device, choose "Look for accounts already registered on chain" to find the accounts of the phrase that are registered but not stored here, and add them.',
        info: 'This asks the node whether each of the listed account keys of this phrase is registered. The node operator can see that these keys were asked about together, and can link them to earlier lookups made on the same connection, such as the check of the keys stored here.',
      },
      {
        title: 'Name and password',
        description:
          'Name each account and choose its password: the password of the account you started from, or a new one.',
        info: 'Each account is stored as its own encrypted key file. The password protects the file on this device; the recovery phrase restores the account anywhere.',
      },
      {
        title: 'Recover balances',
        description:
          'If an added account is registered for assets this device holds no state for, the app offers to recover them once the dialog closes. See "Recovering your balances".',
      },
    ],
    behindTheScenes:
      "Each account's keys are computed from the seed of the phrase and the account's path, m/44'/595'/{n}'/0/0. On chain, each account is a separate pair of public keys. The chain records no phrase and no account number, and the keys of two accounts cannot be linked from the keys alone. Accounts can still be linked by how they are used, for example when they are registered to the same identity.",
    relatedGuides: [
      'what-is-confidential-account',
      'exporting-account',
      'recovering-balances',
    ],
  },
  {
    id: 'account-security',
    title: 'Account security best practices',
    description:
      'Your keys come back from your recovery phrase. What to protect, what is safe to keep, and what to do with keys from earlier versions.',
    sections: [
      {
        title: 'Back up the recovery phrase',
        description:
          'The 24-word phrase is the master backup: it recovers every account created from it. Write it down on paper and keep it offline. The app never stores it.',
        warning:
          'Anyone with your phrase controls your accounts. Never share it, photograph it or paste it into a chat.',
      },
      {
        title: 'Key files are protected by your password',
        description:
          'An exported key file is encrypted with its password, so it is protected by your password; use a strong one. You can keep copies of it as a backup. Keep the password separate from the file.',
      },
      {
        title: 'Use strong passwords',
        description:
          'Choose a unique, strong password for each account. A password manager helps.',
      },
      {
        title: 'Auto-lock',
        description:
          'The app unlocks your keys only for the operation that needs them and clears them from memory as soon as it ends. If you tick "Keep unlocked for 10 minutes", the keys are cleared 10 minutes after the last operation instead. Reloading the page, switching accounts or locking the account also clears them.',
      },
      {
        title: 'Keys from before DART v1',
        description:
          'Keys created by earlier versions of this app are marked "Unsupported (pre-v1 key)". DART v1 cannot use them. Create a new account or import one, then register it. You can still rename or delete the old key.',
      },
      {
        title: 'Local data',
        description:
          'Your balances on each asset are tracked in this browser. Clearing browser storage deletes them. Recover rebuilds them from your key and the chain in most cases, but not all (see "Recovering your balances"). Your recovery phrase (or a key file) can\'t be rebuilt: back it up.',
        warning:
          "Don't clear this browser's storage while you hold balances, unless Verify state on the Keys page has just verified each of them. If an update whose outcome is unknown lands after storage is cleared, recovery finds it on the chain.",
      },
    ],
    relatedGuides: ['exporting-account', 'viewing-balances'],
  },
];
