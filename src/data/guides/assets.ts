/**
 * Asset Management Guides
 *
 * Guides for creating and managing confidential assets
 */

import type { Guide } from './types';

export const assetGuides: Guide[] = [
  {
    id: 'creating-asset',
    title: 'Creating a confidential asset',
    description:
      'The issuer names auditors and mediators for each asset. Asset issuers create confidential assets and choose who can see and approve their transfers: auditors and mediators.',
    prerequisites: [
      'Wallet connected',
      'DID created',
      'POLYX for transaction fees',
      "If this network requires it: the asset creator role claim on your DID (Create asset shows the network's requirement)",
      'At least one auditor or mediator: the encryption key of a registered confidential account',
      'If this network requires it: the auditor or mediator role claim on each auditor and mediator DID',
    ],
    steps: [
      {
        title: 'Navigate to Assets',
        description:
          'Click on "Assets" in the navigation menu to go to the asset management page.',
      },
      {
        title: 'Click "Create asset"',
        description:
          'Click the Create asset button to open the creation modal.',
      },
      {
        title: 'Step 1: Asset details',
        description:
          'Select a template (Optional), then enter your asset name, symbol, and configure the number of decimal places. You can also standard metadata or custom metadata fields as required.',
        tip: 'Templates provide pre-configured settings for common asset types like tokens or securities.',
      },
      {
        title: 'Step 2: Access control',
        description:
          "Add the encryption keys of the asset's auditors and mediators. Every transfer of the asset is encrypted for them. Auditors can view every transfer. Mediators can view every transfer and must approve each one before it executes.",
        warning:
          'You must add at least one auditor or mediator. The chain sets a maximum number of each, shown in this step.',
      },
      {
        title: 'Step 3: Review & create',
        description:
          'Review all your settings and click Create to submit the transaction. Approve the transaction in your wallet.',
        info: 'On a network that requires role claims, the Review step lists the role checks the chain will make, and "Create asset" stays disabled while one would fail. If a claim lapses before the transaction is included, the chain refuses it with "Missing role claim". See "Role claims for confidential assets".',
      },
    ],
    behindTheScenes:
      'Creating an asset registers it on the Polymesh blockchain with your DID as the owner. The auditor and mediator keys are stored with the asset, and every leg of every transfer of the asset is encrypted for them. Before submitting, the app checks that each key is a valid encryption public key and, where the network requires role claims, reads them from the chain again. The chain then checks the role claims itself.',
    relatedGuides: ['role-claims', 'registering-for-asset', 'minting-tokens'],
  },
  {
    id: 'role-claims',
    title: 'Role claims for confidential assets',
    description:
      'The issuer names auditors and mediators for each asset. A network can require an identity claim for each confidential-asset role: creating assets, auditing and mediating. The requirements are set per network by its governance, and may be absent: the public testnet sets none today, so anyone can take every role there. Where a role is required, the app shows the claim it needs and whether an identity holds it: on the Home page ("Network roles"), on the Keys page and in Create asset.',
    sections: [
      {
        title: 'Asset creator',
        description:
          "Needed on the DID that creates a confidential asset. It is not checked again for minting, freezing or changing the asset's keys.",
      },
      {
        title: 'Auditor',
        description:
          'Needed on the DID that registered an encryption key, for that key to be named as an auditor when an asset is created or its keys are changed. It also gates sharing an auditor key (confidentialAssets.distributeEncryptionKey): the caller and the identity behind each recipient key need it. This app does not build that call.',
      },
      {
        title: 'Mediator',
        description:
          'Needed on the DID that registered an account, for its key to be named as a mediator when an asset is created or its keys are changed. If a network sets no mediator requirement, the auditor requirement applies to mediators.',
      },
      {
        title: 'What needs no role',
        description:
          "Registering a key or an account needs no role, and neither does affirming a transfer. The claims are checked when an asset's auditors and mediators are written, never when a transfer settles: a key already named on an asset keeps working after its claim lapses, until the asset's keys are changed.",
      },
      {
        title: 'The claim itself',
        description:
          'Each network chooses the claim it requires for a role and the issuers it trusts for it (on the local dev chain, a KnowYourCustomer claim with the scope "DART:<role>", issued by Alice). The app reads the claim from the chain and shows it as the chain names it. A claim must come from a trusted issuer and must not have expired. A network can also set a requirement with no issuer, which closes the role to everyone.',
      },
      {
        title: 'Getting a claim',
        description:
          'This app does not add claims. Ask one of the network\'s trusted issuers to add the claim to your DID with identity.addClaim. Create asset will not submit a creation the chain would refuse; if a claim lapses in between, the chain refuses it with "Missing role claim", and nothing is created.',
        info: "The chain's error does not say which identity or role is missing. The Review step of Create asset shows each check.",
      },
    ],
    behindTheScenes:
      'Role requirements and role claims are public chain data: anyone can check which identities may issue, audit or mediate. What auditors and mediators then see stays encrypted for them alone. An auditor or mediator is named by the encryption key of a registered confidential account, and the chain checks the claim on the identity (DID) behind each key.',
    relatedGuides: ['creating-asset'],
  },
  {
    id: 'asset-templates',
    title: 'Understanding asset templates & types',
    description:
      'The issuer names auditors and mediators for each asset. Asset templates provide pre-configured settings for common asset types, making it easier to create assets with standard configurations.',
    steps: [
      {
        title: 'Why use templates?',
        description:
          'Templates automatically configure relevant metadata fields for specific asset classes. For example, the "Debt" template adds fields for coupon rate, maturity date, and payment frequency, while "Real Estate" includes property address and valuation details.',
      },
      {
        title: 'Available templates',
        description:
          'Choose from specialized templates including Currency, Equity (shares), Debt (bonds), Funds, Commodities, Real Estate, Derivatives, Structured Products, and Carbon Credits. You can also use the "Basic" template for simple tokens.',
      },
      {
        title: 'Metadata fields',
        description:
          'Each template allows you to define specific properties. For example, a commodity asset can define purity and grade, while a fund asset can specify management fees and investment objectives. You can also add custom fields to any template.',
      },
    ],
    relatedGuides: ['creating-asset'],
  },
  {
    id: 'registering-for-asset',
    title: 'Registering for an asset',
    description:
      'Balances are stored as commitments that only the key holder can open. Before you can receive a confidential asset, your account must be registered for that specific asset.',
    prerequisites: [
      'Confidential account created and registered on-chain',
      'Signing key linked to your DID (for this transaction)',
    ],
    steps: [
      {
        title: 'Find the asset',
        description:
          "If you created the asset, it will appear in your 'Created assets' list. For other assets, you must know their Asset ID.",
      },
      {
        title: 'Click "Register"',
        description:
          'Click the Register action for the asset you created. For assets you didn\'t create, click the "Register for asset" button under the Held assets tab and manually enter the Asset ID. Confirm the asset details and click Register for asset.',
      },
      {
        title: 'Approve the transaction',
        description:
          'If your confidential account is locked, you will be prompted to enter your password to unlock it. Once the asset registration proof has been generated, your wallet will prompt you to sign a transaction. This registers your account for this specific asset on chain.',
        tip: 'For this transaction, the selected signing key MUST be linked to the same DID as your confidential account.',
      },
      {
        title: 'Start receiving assets',
        description:
          'Once registered, others can transfer this asset to your confidential account.',
        warning:
          'Your balance state for this asset is stored in this browser. Do not clear browser storage while you hold a balance: Recover rebuilds a lost state from your key and the chain in most cases, but not all (see "Recovering your balances"). Back up your 24-word recovery phrase: it restores your keys, and it can\'t be recovered.',
      },
    ],
    behindTheScenes:
      'Asset registration adds your account state for this asset, with a balance of zero, to the chain\'s account "curve tree": a data structure that lets a zero-knowledge proof show your state is in the tree without revealing which one it is. The chain reports the new leaf and its commitment; the app checks the commitment matches its own state before saving it.',
    relatedGuides: ['viewing-balances', 'creating-transfer'],
  },
  {
    id: 'minting-tokens',
    title: 'Minting tokens (asset issuers)',
    description:
      'Balances are stored as commitments that only the key holder can open. As an asset issuer, you can mint new tokens of your asset. Minting increases the total supply and adds the tokens to your confidential account balance.',
    prerequisites: [
      'A signing key linked to the asset owners DID',
      'Confidential account linked to the asset owners DID',
      'Confidential account registered for the asset',
    ],
    steps: [
      {
        title: 'Select your asset',
        description:
          'Navigate to the Assets page and select the Created assets tab to find the asset you own and want to mint tokens for. Click on it to view details.',
      },
      {
        title: 'Click "Mint"',
        description: 'Click the Mint action to open the minting modal.',
      },
      {
        title: 'Enter amount',
        description:
          'Enter the amount in the asset\'s units, for example 12.5 for an asset with 2 decimals, and click "Mint tokens". The app converts it exactly to the asset\'s smallest unit. It refuses zero, more decimals than the asset has, and amounts above the maximum.',
      },
      {
        title: 'Generate proof & submit',
        description:
          'If prompted unlock your confidential account. The system generates a zero-knowledge proof and then prompts you to sign the transaction in your wallet before submitting the minting transaction to the blockchain.',
        info: 'Only the asset owner can mint. The total supply is public; your balance stays hidden.',
      },
    ],
    behindTheScenes:
      'Minting generates a proof that the new encrypted balance equals the old balance plus the minted amount, without revealing the balance. The chain verifies the proof and records your new account state. The app saves the new state only once the chain confirms it.',
    relatedGuides: ['viewing-balances', 'creating-transfer'],
  },
  {
    id: 'freezing-asset',
    title: 'Freezing an asset',
    description:
      'The issuer names auditors and mediators for each asset. The owner of an asset can freeze it: no new transfer of the asset can then be built until it is unfrozen, except from a proof built before the freeze, for a limited time. A freeze is per asset; no account, identity or existing transfer is frozen.',
    prerequisites: [
      "A wallet account of the asset owner's DID, selected to sign",
      'POLYX for transaction fees',
    ],
    steps: [
      {
        title: 'Open the asset',
        description:
          'On the Assets page, open the asset from the Created assets tab. The details show a Status block when the asset is frozen, and an "Administration" block for the owner.',
      },
      {
        title: 'Click "Freeze transfers"',
        description:
          "The confirmation says what a freeze stops and what it does not, and what the chain will record: the call, that the asset ID and who froze it are public, and that the asset's leaf in the asset tree changes.",
        info: "Transfers hide which asset they move, so the chain enforces a freeze through the asset tree. A transfer proof built on a tree root from before the freeze is still accepted until that root reaches the network's maximum asset tree root age. The app reads that age from the chain and shows it in the confirmation.",
      },
      {
        title: 'Confirm and sign',
        description:
          'Confirm, then sign in your wallet. The result shows the block and the AssetFrozen event. Any open copy of the app that lists the asset marks it "Frozen" on its cards, table rows and asset pickers, without a reload.',
      },
      {
        title: 'Unfreeze',
        description:
          'Click "Unfreeze transfers" in the same block. New transfers of the asset can be created again as soon as the transaction is in a block. Nothing else changes.',
      },
    ],
    sections: [
      {
        title: 'What a freeze stops',
        description:
          "A new transfer of the asset, including an instant one: this app refuses to build its proof, so nothing is sent. Proofs built before the freeze, on an older tree root, are still accepted while that root is younger than the network's maximum root age.",
      },
      {
        title: 'What a freeze does not stop',
        description:
          "Transfers created before the freeze: they can still be affirmed, settled and claimed, and the sender's counter updated. Minting, registering for the asset and changing its auditors and mediators still work. Balances are not changed and no account is frozen.",
      },
      {
        title: 'Frozen by the network',
        description:
          'The network\'s Root (governance) can also freeze an asset. The asset then shows "Frozen by the network (Root)". Only Root can unfreeze it; the issuer cannot, and the app shows no button for it.',
      },
      {
        title: 'What is public',
        description:
          'Freezing and key changes are public: anyone can see that this asset is frozen, whether its issuer or the network froze it, and the full list of its auditor and mediator keys. Amounts, balances and which transfers move this asset stay hidden.',
      },
    ],
    behindTheScenes:
      "The transaction is confidentialAssets.setAssetFrozen(assetId, true) (false to unfreeze). The chain records who froze the asset (Issuer or Root) and updates the asset's leaf in the asset tree, which includes the frozen flag. A transfer proof has to show the asset's leaf, so a proof on the new tree root can only be built for an unfrozen leaf; the library refuses to build one for a frozen asset, and the chain refuses a proof that claims the asset is not frozen. Freezing an asset that is already frozen is accepted and changes nothing, but the fee is paid, so the confirmation reads the state when it opens and offers only the action that changes it.",
    relatedGuides: [
      'changing-asset-keys',
      'minting-tokens',
      'creating-transfer',
    ],
  },
  {
    id: 'changing-asset-keys',
    title: 'Changing auditors and mediators',
    description:
      'The issuer names auditors and mediators for each asset. The owner of an asset can replace its auditors and mediators. The change applies to transfers created after it; transfers that already exist keep the auditors and mediators they were created with.',
    prerequisites: [
      "A wallet account of the asset owner's DID, selected to sign",
      'POLYX for transaction fees',
      'The encryption key of each new auditor and mediator, registered on chain',
      'If this network requires it: the auditor or mediator role claim on the DID behind every key in the new list',
    ],
    steps: [
      {
        title: 'Open the asset',
        description:
          'Open the asset from the Created assets tab and click "Change auditors and mediators" in the Administration block.',
      },
      {
        title: 'Step 1: Keys',
        description:
          "The form opens with the asset's current auditors and mediators. Add and remove keys as in Create asset. The chain sets the maximum number of each.",
        warning:
          'This replaces the whole list. The chain checks every key in the new list, including the ones you keep. It does not check your own asset creator role again.',
      },
      {
        title: 'Step 2: Review',
        description:
          'Review lists the keys added, removed and kept for each role, what the change means for existing and future transfers, and the role checks the chain will make. "Change keys" stays disabled when nothing changed, or when a role check would fail.',
      },
      {
        title: 'Sign',
        description:
          'Click "Change keys" and sign in your wallet. Just before sending, the app reads the keys again: if they changed since the form opened, nothing is sent and it offers to reload. The result shows the block, the AssetUpdated event and the new lists.',
      },
    ],
    sections: [
      {
        title: 'Removed auditors and mediators',
        description:
          "A removed auditor keeps access to transfers created while it was named. It can't read transfers created after the change. A removed mediator is still needed for transfers created while it was named: they wait for its decision, and it can still give it.",
      },
      {
        title: 'New auditors and mediators',
        description:
          'A new auditor or mediator can read only transfers created after the change. A new mediator must accept each of them.',
      },
      {
        title: 'Proofs built before the change',
        description:
          "A transfer proof built on a tree root from before the change still uses the old keys. The chain accepts such a proof until that root reaches the network's maximum asset tree root age, which the Review step shows.",
      },
      {
        title: 'What is not changed',
        description:
          'Balances and account states are not changed. If the asset is frozen, it stays frozen.',
      },
      {
        title: 'What is public',
        description:
          'Freezing and key changes are public: anyone can see that this asset is frozen, whether its issuer or the network froze it, and the full list of its auditor and mediator keys. Amounts, balances and which transfers move this asset stay hidden.',
      },
    ],
    behindTheScenes:
      "The transaction is confidentialAssets.updateAssetKeys(assetId, mediators, auditors), with the whole new lists. The chain checks each key's registration and role claim, stores the lists and updates the asset's leaf in the asset tree. Each transfer leg is encrypted, when it is built, to the keys in the asset's leaf it uses, so existing legs are not re-encrypted.",
    relatedGuides: ['creating-asset', 'role-claims', 'freezing-asset'],
  },
  {
    id: 'browsing-assets',
    title: "Browsing the Network's Assets",
    description:
      'Balances are stored as commitments that only the key holder can open. The Browse network tab on the Assets page lists every confidential asset on the network, from an indexer (polymesh-subquery v20 or later) of the same network. Search by name, symbol or asset ID, and register for an asset from its row.',
    sections: [
      {
        title: 'What you see',
        description:
          "Each asset's ID, name, symbol, decimals, total supply, number of registered accounts, mediators and creation date. All of it is public: anyone can read it from the chain. Total supply is public because minting is. Balances are not.",
        warning:
          'Names and symbols are not unique. Check the asset ID before you register or send.',
      },
      {
        title: 'Without an indexer',
        description:
          'With no indexer, an older one or one of another network, the tab says why and the rest of the Assets page works as before.',
      },
    ],
    relatedGuides: ['registering-for-asset', 'viewing-balances'],
  },
  {
    id: 'asset-activity',
    title: 'Your activity for an asset',
    description:
      "Your balances are derived from your keys and public chain data. The details of a held asset can show its activity: registration, mints, transfers, claims and counter updates, each with its amount and the balance after it. The list is rebuilt in this browser from your key and the chain's public updates, which an indexer helps find.",
    steps: [
      {
        title: 'Open the asset and press "Show activity"',
        description:
          "On the Held assets tab, open the asset's details. Unlock the account if asked.",
      },
      {
        title: 'Read the comparison',
        description:
          'Below the list the app compares where the activity ends with the state saved on this device: they match, the indexer is behind, an update is still pending here, or they differ. If they differ, check the saved state.',
      },
    ],
    sections: [
      {
        title: 'Verified, not trusted',
        description:
          "Before a row is shown, the commitment the indexer reports for it is checked against the one the chain stored at that leaf, and the update, with its amount, must turn your account state into exactly that commitment. A wrong amount from the indexer would not match, and the list stops there with a note. Not checked against the chain: the dates and blocks, and the other party's key, which come from the indexer.",
      },
      {
        title: 'What the indexer learns',
        description:
          "Your registration is read from the chain, so the indexer is not told this account's key. To find your updates the app asks the indexer for groups of updates by the first two bytes of their nullifier. Whoever runs the indexer can see which groups were asked for, and on a small network a group can hold a single update. Taken in sequence, these lookups can let the operator link this account's updates, including its future ones, to each other. The signer of each transaction is public, and need not be a party.",
      },
    ],
    behindTheScenes:
      "Every change to an account state spends a nullifier that only the key holder can work out in advance. The app derives your registration state from your key and finds its leaf on the chain, derives your next nullifiers from it, finds the updates that spent them, and replays each one. The activity list is kept in memory only. With the account kept unlocked, it goes when you lock the account. When you unlock for one operation only, the list from that load stays on screen until you close it or unlock another key, but it is not kept: the next load asks for your password again. Your registration's leaf index is public, and this device saves it so the chain is searched for it only once. Rows from blocks that are not final yet are replayed again at the next load.",
    relatedGuides: ['viewing-balances', 'finding-transfers'],
  },
  {
    id: 'viewing-balances',
    title: 'Viewing your balances',
    description:
      'Balances are stored as commitments that only the key holder can open. Learn how to view your confidential asset balances and understand the balance display.',
    sections: [
      {
        title: 'View on the Assets page',
        description:
          'Open the Assets page and select the Held assets tab. You see your real balance. Only you can see it: on chain it is encrypted. The app tracks it in this browser as your "account asset state".',
        warning:
          'Do not clear this browser\'s storage while you hold balances. Recover rebuilds a lost state from your key and the chain in most cases, but not all (see "Recovering your balances"). Back up your 24-word recovery phrase: it restores your keys, and it is the one thing that can\'t be recovered.',
      },
      {
        title: 'Status messages',
        description:
          '"Outcome unknown" means a transaction for this asset was sent but its result is not known yet, so the saved state is kept and its balance shows as "Pending" while the app checks the chain (see "When a Transaction\'s Outcome Is Unknown"). "Resync needed" means the chain shows the saved state was already spent by a transaction this device doesn\'t hold (another device, or a restored backup): proofs from it are blocked, and Recover brings the state up to date. "No saved state for this asset on this device." means the account is registered for the asset, but this browser holds no state for it: Recover rebuilds it from your key and the chain, without sending a transaction (see "Recovering your balances"). The asset details show the state\'s health and what the chain sees: its commitment and nullifier, never its balance.',
      },
      {
        title: 'Saved state from an older version',
        description:
          'State saved by a version of this app before DART v1 cannot be read and shows "Saved state from an older version". It shows no balance. Use Recover to rebuild it from your key and the chain; it replaces the old bytes.',
      },
    ],
    behindTheScenes:
      "Because balances are encrypted on chain, the app keeps your account asset state locally and updates it with every transaction. Amounts are exact whole numbers in the asset's smallest unit; the app shows them with the asset's decimals.",
    relatedGuides: [
      'recovering-balances',
      'minting-tokens',
      'claiming-assets',
      'outcome-unknown',
    ],
  },
  {
    id: 'recovering-balances',
    title: 'Recovering your balances',
    description:
      "Your balances are derived from your keys and public chain data. A lost or outdated balance can usually be rebuilt from them, within the limits this guide names. The recovery phrase (or a key file) can't be rebuilt: back it up.",
    steps: [
      {
        title: 'Open recovery',
        description:
          'Use Recover on an asset row that shows no saved state, a state from an older version, an unreadable state or "Resync needed", or Recover all above the list. After importing a key that is registered for assets, the app offers it. Verify state on the selected account\'s card on the Keys page compares every saved state with the chain without changing anything.',
      },
      {
        title: 'Choose the source and start',
        description:
          "The dialog says which source finds your updates: the indexer (fast) or the chain's own events (slower, no indexer needed). Unlock the account when asked: the key is needed to recompute your commitments.",
      },
      {
        title: 'Read the result',
        description:
          'Each asset shows where recovery started, how many updates it replayed, the final check at a finalized block, and the result. Open "What the chain sees" for the commitment, leaf and nullifier it checked. A recovered state is saved only after every step was checked against the chain.',
      },
    ],
    sections: [
      {
        title: 'What is read, and who sees it',
        description:
          "Your balance is not stored on the chain: a commitment to it is, with a public record of each change. With the indexer, the app asks for groups of updates by the first two bytes of their nullifier, never for a nullifier itself, and never sends the indexer this account's key; whoever runs the indexer can see which groups were asked for, and taken in sequence they can link this account's updates to each other. Without it, the app reads the public events of every block where any account's state changed and picks out yours itself. The node you are connected to sees this account's key (to list its registrations), is asked for the leaf of each of this account's updates (to check it), and, with the chain only, sees which encrypted legs are read: its operator can link the key to those updates, with or without the indexer.",
      },
      {
        title: 'When it asks first',
        description:
          'Recovery never silently replaces a saved state that holds an update whose outcome is unknown, or one that is not on the path it found (it may be newer than the finalized chain, or from another network). It shows why and asks before replacing.',
      },
      {
        title: 'What it cannot rebuild',
        description:
          "Recovery can't rebuild every state: not updates made before the chain published account-update events (on the testnet, account leaves 0 to 289), not history the node has pruned when no indexer serves it, not a registration made with a counter other than 0, and not one more than 65,536 account leaves back. Verify state, on the Keys page, shows whether each of your states can be rebuilt now: check it before clearing this browser's storage.",
      },
      {
        title: 'When it cannot finish',
        description:
          "A node that keeps only recent history can't give the older changes: connect to an archive node or use an indexer. A very long history needs an indexer. A run that pauses keeps its progress while the dialog is open: press Continue.",
      },
    ],
    behindTheScenes:
      "Recovery follows the library's RECOVERY.md: it re-derives your registration state from your key, finds its leaf on the chain, and replays each later update with applyObservedTransition, which accepts an update only if it leads to exactly the commitment the chain stored at that leaf. At the end, at one finalized block, the state's nullifier must be unspent and its leaf must hold its commitment. The indexer can slow recovery down or stop it, never change its result. Afterwards the app looks for transfers you have not acted on yet with your key, without decrypting amounts.",
    relatedGuides: ['viewing-balances', 'asset-activity', 'finding-transfers'],
  },
];
