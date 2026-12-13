/**
 * Getting Started Guides
 *
 * Guides for new users to understand confidential assets on Polymesh
 */

import type { Guide } from './types';

export const gettingStartedGuides: Guide[] = [
  {
    id: 'what-are-confidential-assets',
    title: 'What are confidential assets?',
    description:
      'Confidential assets run on a public blockchain, but their balances and transfer amounts are hidden. Anyone can check that every transfer is valid. Only the people involved, and the auditors and mediators the issuer chose, can see the numbers.',
    sections: [
      {
        title: 'Private on a public chain',
        description:
          'In a transfer, the amount, the asset, the sender and the receiver are encrypted. Balances are stored as commitments that only the key holder can open.',
        tip: 'Open any transfer and expand "What the chain sees" to look at the encrypted data the chain stores, or open the Observer view to see the whole public record without a key.',
      },
      {
        title: 'Regulation-friendly visibility',
        description:
          'The issuer names auditors and mediators for each asset. They can read every transfer of the assets that name them. Auditors only view. Mediators also accept or reject.',
      },
      {
        title: 'Zero-knowledge proofs',
        description:
          'Each step proves it is valid (the right asset, the agreed amount, enough balance) without revealing the numbers. The chain rejects a proof that does not verify.',
      },
      {
        title: 'Settlement features',
        description:
          'One settlement can hold several legs that execute together or not at all. It can be mediated, settled in one transaction, and reverted before it executes.',
      },
      {
        title: 'Recoverable from keys',
        description:
          'Your keys come back from your recovery phrase. Your balances are derived from your keys and public chain data. This app rebuilds an asset\'s activity list, with the balance after each update, from your key and the chain\'s public updates, which an indexer helps find; Recover rebuilds a lost or outdated saved state the same way, with or without an indexer, within the limits in "Recovering your balances".',
      },
      {
        title: 'What is public',
        description:
          "Asset details and total supply. Mints: the amount and the issuer's account. Which identity owns which confidential account, and which assets an account is registered for. That a transfer exists, with its memo, statuses and size. The account that signs each transaction and pays its fee. The time of everything.",
        info: "The signing account need not be a party: another account or a fee relayer can submit a transfer's transactions. This app signs with your connected wallet account. The chain has a relayer path that hides who submitted a proof. This app does not use it: the library it is built on has no builder for it yet.",
      },
    ],
    behindTheScenes:
      'Polymesh uses DART, the account-based confidential asset system described in the P-DART technical paper. Each account holds an encrypted balance for each asset, updated with every transaction. This app uses DART v1 through the @polymesh/dart-wasm library, which runs in your browser: proofs are generated on your device, and your secret keys are never sent to the chain.',
    learnMoreUrl: 'https://assets.polymesh.network/P-DART-v1.pdf',
    learnMoreLabel: 'Read the P-DART Technical Paper',
    relatedGuides: ['connecting-wallet', 'getting-did', 'how-transfers-work'],
  },
  {
    id: 'connecting-wallet',
    title: 'Connecting your wallet',
    description:
      'To interact with confidential assets, you need a Polymesh-compatible wallet. This guide walks you through the setup and connection process.',
    steps: [
      {
        title: 'Install the Polymesh Wallet',
        description:
          "Download and install the Polymesh Wallet browser extension (or a compatible alternative) if you haven't already.",
        link: {
          text: 'Get Polymesh Wallet (Chrome Web Store)',
          url: 'https://chromewebstore.google.com/detail/polymesh-wallet/jojhfeoedkpkglbfimdfabpdfjaoolaf',
        },
      },
      {
        title: 'Create an account (signing key)',
        description:
          'Open your wallet extension and create at least one account. This will be your "signing key" used to authorize transactions.',
        warning:
          "Make sure to back up your wallet's recovery phrase in a secure location.",
      },
      {
        title: 'Configure wallet network (optional)',
        description:
          'For some wallets, you may need to manually configure the network connection to view transaction details correctly. For the Polymesh wallet, enable "Display development networks" from the settings menu. Then select "Custom" and set the RPC endpoint to the following:',
        info: `RPC Endpoint: ${import.meta.env.VITE_POLYMESH_NODE_URL}`,
      },
      {
        title: 'Click "Connect wallet"',
        description:
          'Find the Connect wallet button in the top-right corner of the application or on the home page.',
      },
      {
        title: 'Select your wallet',
        description:
          'Choose your wallet from the list of available options. The Polymesh Wallet is recommended.',
      },
      {
        title: 'Approve the connection',
        description:
          'Your wallet will ask you to approve the connection. Review the request and click approve.',
      },
      {
        title: 'Select your signing key',
        description:
          'If you have multiple accounts, select the one you want to use for signing. This account pays for transaction fees (in POLYX).',
        tip: 'Need POLYX? You can get test tokens during the onboarding process. See the "Getting Your DID" guide.',
      },
    ],
    relatedGuides: ['getting-did', 'what-are-confidential-assets'],
  },
  {
    id: 'getting-did',
    title: 'Getting your DID (testnet onboarding)',
    description:
      'On Polymesh, every user needs a Decentralized Identity (DID) to participate in asset transactions. On the testnet, you can get a DID and test tokens automatically.',
    prerequisites: ['Wallet connected', 'Signing key selected'],
    steps: [
      {
        title: 'Navigate to the Home page',
        description:
          "After connecting your wallet and selecting a key, you'll see an onboarding prompt if you don't have a DID.",
      },
      {
        title: 'Click "Get test POLYX & DID"',
        description:
          'This button requests both a DID and test tokens from the testnet faucet.',
        tip: "This only works on the testnet. On mainnet, you'll need to go through the proper identity verification process.",
      },
      {
        title: 'Wait for confirmation',
        description:
          "The request is sent to the blockchain. After a few seconds, you'll receive your DID and some test POLYX tokens.",
      },
      {
        title: 'Start using the app',
        description:
          'With your DID created, you can now create confidential accounts, assets, and participate in transfers.',
      },
    ],
    behindTheScenes:
      'Your DID (Decentralized Identifier) is your on-chain identity on Polymesh. It links your signing keys to a verifiable identity and is required for all regulated asset transactions. The testnet faucet automatically creates an on-chain identity for testing purposes.',
    relatedGuides: ['creating-account', 'what-are-confidential-assets'],
  },
];
