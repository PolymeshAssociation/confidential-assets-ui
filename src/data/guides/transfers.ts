/**
 * Transfer Guides
 *
 * Guides for confidential asset transfers (settlements)
 */

import type { Guide } from './types';

export const transferGuides: Guide[] = [
  {
    id: 'how-transfers-work',
    title: 'How private transfers work',
    description:
      'One settlement can hold several legs that execute together or not at all. A confidential transfer is a settlement: one or more legs, each moving an amount of one asset from a sender to a receiver. The amounts stay hidden, every step is proven with a zero-knowledge proof, and mediators can stop a settlement before it executes.',
    sections: [
      {
        title: '1. Create',
        description:
          "Anyone with a DID and POLYX can create a settlement. Each leg names a sender, a receiver, an asset and an amount. The legs are encrypted for the sender, the receiver and the asset's auditors and mediators before they go on chain.",
        tip: 'Use several legs to swap assets between parties in one step, such as delivery versus payment. Either every leg executes or none does.',
      },
      {
        title: '2. Affirm',
        description:
          'Every party of every leg affirms: the sender (the amount leaves their balance at once and is locked), the receiver, and each mediator of the asset. Auditors only view and never affirm.',
      },
      {
        title: '3. Execute',
        description:
          'When the last affirmation arrives, the settlement executes automatically on chain.',
      },
      {
        title: '4. Finalize',
        description:
          'Each receiver claims the amount into their balance. Each sender updates their transaction counter. These steps keep future proofs small.',
      },
      {
        title: 'Or: Reject and revert',
        description:
          'Before execution, a mediator can reject a leg, and a sender or receiver who already affirmed can take the affirmation back, which rejects the settlement too. A rejected settlement never executes. A sender who already affirmed reverts the affirmation to get the locked amount back; a receiver who affirmed releases the affirmation.',
      },
    ],
    behindTheScenes:
      'Each affirmation, claim, counter update and revert is a zero-knowledge proof built in your browser from your account state and the encrypted leg. The proof shows the action is correct, for example that the sender has enough funds and the new balance is the old one minus the amount, without revealing either. The chain verifies it and records your new account state.',
    learnMoreUrl: 'https://assets.polymesh.network/P-DART-v1.pdf',
    learnMoreLabel: 'P-DART Technical Paper',
    relatedGuides: [
      'settlement-roles',
      'creating-transfer',
      'what-the-chain-sees',
    ],
  },
  {
    id: 'settlement-roles',
    title: 'Roles: Who sees what',
    description:
      'The issuer names auditors and mediators for each asset. Your role in a leg decides what you can read and what you can do. The app works out your role by decrypting the leg with your keys.',
    sections: [
      {
        title: 'Sender',
        description:
          'Sees the asset, the amount and the receiver. Affirms (the amount leaves their balance), and after execution updates their counter. When theirs is the last affirmation, can affirm and settle in one step, with no counter update. Can take the affirmation back while the transfer is pending (this rejects it) or after a rejection.',
      },
      {
        title: 'Receiver',
        description:
          'Sees the asset, the amount and the sender. Affirms, and after execution claims the amount into their balance. When theirs is the last affirmation, can affirm and settle in one step, with no claim. Can take the affirmation back while the transfer is pending (this rejects it) or after a rejection.',
      },
      {
        title: 'Mediator',
        description:
          'Named by the issuer on the asset. Sees the asset, the amount and both parties of every leg of that asset. Affirms or rejects each leg.',
      },
      {
        title: 'Auditor',
        description:
          'Named by the issuer on the asset. Sees the asset, the amount and both parties of every leg of that asset. Only views: an auditor takes no action.',
      },
      {
        title: 'Everyone else',
        description:
          'Sees only that the settlement exists, how many legs it has, the encrypted leg data, and whether the sender, the receiver and each mediator have affirmed. The app shows "Not involved" for legs your keys cannot decrypt.',
      },
      {
        title: 'Hidden counterparty',
        description:
          'A leg can hide the sender from the receiver, or the receiver from the sender. The app then shows that party as "Hidden". Mediators and auditors still see both parties. This app does not create such legs, but it shows them correctly.',
      },
      {
        title: 'More than one role',
        description:
          'You can hold two roles in one leg, for example sender and mediator. The app shows the actions of both.',
      },
    ],
    behindTheScenes:
      'The app first tries to decrypt a leg as its sender or receiver, then as a mediator or auditor of the asset. Whichever succeeds gives your role. Your role is never stored on chain.',
    relatedGuides: ['how-transfers-work', 'what-the-chain-sees'],
  },
  {
    id: 'what-the-chain-sees',
    title: 'What the chain sees',
    description:
      'In a transfer, the amount, the asset, the sender and the receiver are encrypted. Settlements are private: each leg\'s amount, asset and parties are encrypted. Some facts around them are public. Open a transfer and expand "What the chain sees" on any leg, or read the panel shown after each transaction, to compare the public record with what you can read.',
    sections: [
      {
        title: 'Public',
        description:
          "That the settlement exists, its memo, if any (do not put private details in it), and its number of legs. Each leg's encrypted bytes and their size, how many mediators it has, and each party's affirmation status. Every transaction made on it: who signed it and paid the fee, and the new account-state commitment and nullifier it publishes. Asset creation and minting are public operations: the issuer, the asset's auditor and mediator keys, minted amounts and the total supply. Which accounts are registered for which assets is public too.",
      },
      {
        title: 'Not in the transaction',
        description:
          'The amount, the asset ID, and the sender and receiver keys of each leg. Which confidential account a proof spends from, and which earlier state: the proof shows only that it is one of the leaves in the account tree. Every balance, before and after. Only the parties, auditors and mediators of the leg can decrypt it.',
      },
      {
        title: 'What can be worked out',
        description:
          "Which leg and which side each transaction is for, and when it was made. A leg's size depends on how many auditor and mediator keys its asset has, so the size can narrow down which assets it may be of. If the signer is a party, the asset can often be narrowed down to the assets its identity's accounts are registered for.",
      },
      {
        title: 'Who signs',
        description:
          "A proof does not name its account, and the chain does not require the signer to own it. The account that signs and pays the fee is public, and so is its identity. It need not be a party: a relayer or a fresh account can submit the proof instead. When you sign with an account of your own identity, as this app does, an observer can reasonably assume the leg's party is one of that identity's confidential accounts. The chain has a relayer path that hides who submitted a proof; this app does not use it yet.",
      },
      {
        title: 'Proven',
        description:
          'Each action carries a zero-knowledge proof. The chain checks it without decrypting the leg: it accepts that the action is valid without the amount or balance being in the transaction.',
      },
    ],
    relatedGuides: ['settlement-roles', 'what-are-confidential-assets'],
  },
  {
    id: 'observer-view',
    title: 'The observer view',
    description:
      'In a transfer, the amount, the asset, the sender and the receiver are encrypted. The Observer view shows the public record: what anyone can read from the chain without a key.',
    steps: [
      {
        title: 'Open "Observer view"',
        description:
          "No wallet or key is needed. The page shows the account and asset tree sizes, the transfers with their status, memo and legs (from the indexer), and the network's assets with their supply.",
      },
      {
        title: 'Open a transfer',
        description:
          'Press Open on a row, or paste a transfer ID: that works from the chain alone. Each leg shows its public record beside its contents, which read "Encrypted".',
        info: "Public for every transfer: that it exists, its ID, status and memo, how many legs it has, each leg's size in bytes, and which sides have affirmed.",
      },
      {
        title: 'Compare with your key',
        description:
          'With a confidential account selected, switch "Viewing as" to it. The same rows show what that key can decrypt; the public column does not change, and nothing is sent to the chain or the indexer.',
      },
    ],
    relatedGuides: ['what-the-chain-sees', 'guided-demo'],
  },
  {
    id: 'creating-transfer',
    title: 'Creating a transfer',
    description:
      'In a transfer, the amount, the asset, the sender and the receiver are encrypted. Start a new confidential transfer between parties.',
    prerequisites: [
      'Confidential account registered for the asset',
      "The other party's account public key",
    ],
    steps: [
      {
        title: 'Open Transfers',
        description: 'Click "Transfers" in the navigation menu.',
      },
      {
        title: 'Choose the kind of transfer',
        description:
          '"Create transfer" sends from your account. "Request transfer" asks someone to send to your account. "Multi-leg builder" builds a settlement with several legs, assets and parties.',
      },
      {
        title: 'Add the leg details',
        description:
          "For each leg, enter the sender's and receiver's account public keys, the asset and the amount. Amounts are in the asset's units and are converted exactly.",
        info: "A leg can have an amount of zero. Its sender and receiver must be different accounts: the chain doesn't accept a transfer to yourself, and the forms refuse one.",
      },
      {
        title: 'Review & create',
        description:
          'Review the legs and click Create. The settlement starts as "Pending".',
        tip: 'Share the transfer ID with the other parties so they can look it up, decrypt it and affirm it.',
        info: 'Any signing key linked to a DID, with enough POLYX, can submit the settlement. It does not have to belong to a party.',
      },
    ],
    behindTheScenes:
      "Creating a settlement builds one proof for all legs. It encrypts each leg for its parties and the asset's auditors and mediators, and proves each asset is a real asset on chain. The chain gives the settlement a unique ID.",
    relatedGuides: ['approving-sender', 'looking-up-transfer'],
  },
  {
    id: 'settle-instantly',
    title: 'Settle instantly (all keys in this browser)',
    description:
      'One settlement can hold several legs that execute together or not at all. When every key of a transfer is stored in this browser, one transaction creates the transfer, affirms it for every party and moves the amount.',
    sections: [
      {
        title: 'When it is offered',
        description:
          'The Create transfer, Request transfer and Multi-leg builder forms show a "Settle instantly" card above their buttons when: a wallet account is selected to sign; the account key of every sender and receiver, and of every mediator of each asset, is stored here (auditors need no key); each sender and receiver has a usable saved state for the asset; no account sends or receives the same asset twice in the transfer; each sender\'s balance covers its amount; and no asset is frozen. When you hold every sender and receiver key but something else blocks, the form says why in one line.',
        info: "A to B and A to C of the same asset cannot settle instantly: one transaction can update an account's balance of an asset once. Create the transfer and affirm each leg instead.",
      },
      {
        title: 'Built for the signing account',
        description:
          'Every proof is built for the account that signs the transaction. The chain refuses the transaction (InvalidProof) if any other account submits it, so no proof can be taken out and used elsewhere. Do not change the signing account until it is sent: if it changes, nothing is sent and you start again.',
        note: 'The signing account does not have to be a party to the transfer.',
      },
      {
        title: 'One password per key',
        description:
          'You are asked in turn for the password of each key that is not unlocked already. A key unlocked here is unlocked for this operation only, with no "keep unlocked" choice, and locked again when its proofs are built.',
        info: 'A key you already keep unlocked is used without a password, first. The app holds one key at a time, so it is locked as soon as the next key is unlocked.',
      },
      {
        title: 'Nothing follows',
        description:
          "When the transaction lands, the transfer is settled. No party affirms, claims or updates a counter for it, and every party's saved state is updated from the chain's events.",
        tip: 'The ordinary Create button stays beside "Settle instantly", so both paths can be compared.',
      },
    ],
    behindTheScenes:
      "The app builds the settlement proof, then each sender's and receiver's instant affirmation and each mediator's acceptance, every one bound to the signing account, and bundles them into one executeInstantSettlement transaction. The chain creates the settlement, applies every affirmation and executes it in that one block; the counters are never raised, so there is nothing to claim or update afterwards.",
    relatedGuides: [
      'creating-transfer',
      'settlement-roles',
      'settle-with-proofs-from-others',
    ],
  },
  {
    id: 'settle-with-proofs-from-others',
    title: 'Settle with proofs from other people',
    description:
      'One settlement can hold several legs that execute together or not at all. When the keys of a transfer are in different browsers, it can still settle in one transaction: one person builds the transfer, each party adds its proof from its own browser, and one account submits everything.',
    sections: [
      {
        title: 'Three roles',
        description:
          'The coordinator builds the transfer as a draft on the Transfers page (Create transfer, "Settle with proofs from other parties") and names the account that will submit. Each sender, receiver and mediator opens the draft in its own browser and builds its proofs. The submitter signs the one transaction and pays the fee.',
        note: 'The submitter needs no key of this transfer. It signs, pays the fee and is public as the signer. It cannot read the legs.',
      },
      {
        title: 'Three files',
        description:
          'The draft goes from the coordinator to every party. Each party sends a proofs file back. When every proof is in, the coordinator submits, or, if another account submits, gives it the bundle file. Send them by any channel: copy and paste, or download and open the file in the Drafts tab.',
      },
      {
        title: 'What a file holds',
        description:
          'This draft holds what the chain will publish when the transfer is submitted: the settlement proof with its encrypted legs, the memo, and the account that will submit. It holds no amount, no asset, no party and no key. Each party’s key reads its own legs. Nobody else who sees this file can read them.',
        warning:
          'The memo is not encrypted. Anyone with the file, and later anyone on the chain, can read it. Whoever sees a draft learns that a transfer is being prepared, its memo, how many legs it has, and who will submit it.',
      },
      {
        title: 'Bound to the submitter',
        description:
          'Every proof is built for the account that will submit. The chain refuses the transaction (InvalidProof) if any other account submits it. Building your proof agrees to exactly your leg, in this transfer, submitted by that account. If the legs or the submitter are changed, your proof no longer fits and the chain refuses it.',
        info: 'This browser cannot verify a proof. If one of them is wrong, or was built for another submitter, the chain refuses the whole transaction (InvalidProof) and the fee is paid. The refusal does not say which proof.',
      },
      {
        title: 'A party’s part',
        description:
          'Open the draft and choose "Check my part": your key decrypts your legs in this browser. Then build your proofs and send the proofs file back. It holds proofs only: no key, no balance, no amount. A mediator accepts by sending its proof. To refuse, send nothing: without your proof the transfer cannot be submitted.',
        note: 'A sender’s or receiver’s proof includes the nullifier of your current state for this asset. Whoever receives the proof can recognise your next update of that state on the chain, whether or not this transfer is submitted.',
      },
      {
        title: 'Proof handed over, and withdraw',
        description:
          'Once your proof has left, the balance is kept as it is until the chain shows the transfer, or the proof expires. The asset row says "Proof handed over". When the transfer is submitted, your balance changes in that transaction. No claim or counter update follows.',
        warning:
          'Withdraw frees the balance for other transfers in this browser. It cannot take the proof back: the submitter can still submit it until it expires, and if that happens your state is brought up to date. To make sure the transfer can no longer settle, make any other update of that balance: the chain then refuses the old proof.',
      },
      {
        title: 'If this browser loses its state',
        description:
          'Recovery rebuilds the state from your key and the chain, including a transfer that settled after your proof left. If the proof is submitted after you recover, recover again.',
      },
    ],
    behindTheScenes:
      'The draft carries the settlement proof, built for the submitter. Each party builds an instant affirmation (sender or receiver) or an acceptance (mediator) for the same submitter. The coordinator bundles them, with no key, into one executeInstantSettlement transaction that the submitter signs. The chain creates the settlement, applies every affirmation and executes it in that one block.',
    relatedGuides: ['settle-instantly', 'what-the-chain-sees'],
  },
  {
    id: 'looking-up-transfer',
    title: 'Looking up a transfer by ID',
    description:
      'In a transfer, the amount, the asset, the sender and the receiver are encrypted. If you know a transfer ID, look it up to see its details and take action.',
    steps: [
      {
        title: 'Open Transfers',
        description: 'Go to the Transfers page using the navigation menu.',
      },
      {
        title: 'Enter the transfer ID',
        description:
          'Enter the transfer ID (a hexadecimal string). The app fetches the settlement from the chain.',
      },
      {
        title: 'Decrypt the details',
        description:
          'The app decrypts each leg your keys can read and shows your role, the asset, the amount and the parties. Legs you are not part of show "Not involved".',
        tip: 'The transfer is saved to your local history for quick access later.',
      },
    ],
    behindTheScenes:
      'Legs are decrypted in your browser with your keys. Nothing is sent anywhere to decrypt them.',
    relatedGuides: ['settlement-roles', 'approving-sender'],
  },
  {
    id: 'finding-transfers',
    title: 'Finding transfers sent to you',
    description:
      'Your balances are derived from your keys and public chain data. Transfers you are a party to show up in My transfers when you created them on this device. A transfer someone else created for you, as receiver or mediator, can be found with a scan of the open transfers. The scan needs an indexer (polymesh-subquery v20 or later) of the same network.',
    steps: [
      {
        title: 'Select and unlock your account',
        description:
          'The scan uses the selected confidential account. Unlock it with its password: the key stays in this browser.',
      },
      {
        title: 'Press "Find my transfers"',
        description:
          'Above the transfer list on the Transfers page. The app fetches every open transfer leg from the indexer and tests each one with your key. Transfers where you are the sender, receiver or mediator are added to My transfers. A transfer you only audit is not found by the scan: the Auditing and mediation page lists those, or open it by its ID with View transfer.',
        tip: 'Use the "Needs my action" filter to see the transfers waiting for you to affirm, claim or update your counter.',
      },
      {
        title: 'Scan again later',
        description:
          'The app remembers how far it scanned for each account, and the next scan starts from there. If the account was already unlocked when you open the page, it scans once by itself.',
      },
    ],
    sections: [
      {
        title: 'What the indexer learns',
        description:
          "The indexer lists every open leg as encrypted bytes. The leg bytes don't say whose they are, but the signer of each transaction (creating the transfer, each affirmation) is public, and need not be a party. The app asks for all the legs, so the indexer doesn't learn which are yours. Your key tests each leg in this browser, without decrypting amounts.",
        info: 'Without a suitable indexer the scan is off and says why. You can still open a transfer by its ID with View transfer.',
      },
      {
        title: 'Checked against the chain',
        description:
          'The action a transfer needs ("Needs my action") comes from the indexer as a hint. Before any proof, the app reads the leg and its affirmations from the chain, so an outdated or wrong hint cannot lead to a wrong action.',
      },
    ],
    behindTheScenes:
      "Each leg is encrypted for its sender, receiver and the asset's auditors and mediators. Testing whether one of your keys opens a leg needs no amount. The scan remembers, per account and in this browser, the position it reached (never past the chain's finalized block) and which legs matched your key, with your role: no amounts and no leg bytes.",
    relatedGuides: [
      'settlement-roles',
      'looking-up-transfer',
      'claiming-assets',
    ],
  },
  {
    id: 'auditing-and-mediating',
    title: 'Auditing and mediating',
    description:
      'The issuer names auditors and mediators for each asset. Every transfer leg of that asset is also encrypted for their keys. The Auditing and mediation page lists the legs your selected key can read.',
    steps: [
      {
        title: 'Open Auditing and mediation',
        description:
          'An auditor only reads. A mediator reads, and must accept each leg before the transfer can execute; a rejection rejects the whole transfer.',
      },
      {
        title: 'Scan',
        description:
          'The indexer is asked for every open leg, as encrypted bytes. Your key tests each one in this browser. The indexer is not told which legs it can read.',
        tip: 'Your key and the decrypted amounts stay in this browser. They are kept in memory only and go when you lock the account.',
      },
      {
        title: 'Decide as a mediator',
        description:
          'Your decision is a zero-knowledge proof for exactly this asset and amount. If the leg on chain held anything else, the proof could not be built and nothing would be sent.',
      },
    ],
    sections: [
      {
        title: 'Keys added and removed',
        description:
          'A key added to an asset later can’t read transfers created before that. A key removed from an asset can still read the transfers created while it was named.',
      },
      {
        title: 'The amount limit',
        description:
          'Reading an amount is a search, and it takes longer the larger the amount can be. The limit is the largest amount searched for.',
        info: 'A leg made by another app can show its asset ID. If its amount is over the limit, it looks like a leg your key can’t read: scan with no limit to find it.',
      },
      {
        title: 'What a decision makes public',
        description:
          "Public: which leg, your position in its mediator list, whether you accepted or rejected, and the account that signs. The amount and the asset ID are not in the transaction. The signing account is public and need not be the mediator's: the chain accepts the proof from any account.",
      },
    ],
    behindTheScenes:
      "The app calls `tryDecryptAsMediatorOrAuditor` with the key's encryption key pair for each leg. A key the leg was not encrypted for gets nothing back.",
    relatedGuides: [
      'settlement-roles',
      'approving-mediator',
      'finding-transfers',
    ],
  },
  {
    id: 'approving-sender',
    title: 'Affirming as sender',
    description:
      'Each step proves it is valid (the right asset, the agreed amount, enough balance) without revealing the numbers. As the sender, you affirm a leg to authorize it. The amount leaves your balance at once and is locked until the settlement executes or is rejected.',
    prerequisites: ['Enough balance for the leg amount'],
    steps: [
      {
        title: 'Find the transfer',
        description: 'Look up the transfer by ID or open it from your list.',
      },
      {
        title: 'Check the details',
        description: 'Check the receiver, the asset and the amount.',
      },
      {
        title: 'Click "Affirm as sender"',
        description:
          'The app generates a proof, then your wallet asks you to sign.',
        warning:
          'Your balance goes down as soon as the affirmation is confirmed.',
        tip: 'If yours is the last affirmation the transfer is waiting for, "Affirm and settle now" executes it in the same transaction, with no counter update afterwards.',
      },
      {
        title: 'Wait for confirmation',
        description:
          'The chain verifies the proof and records your affirmation. The sender status changes to "Affirmed".',
      },
    ],
    behindTheScenes:
      'The proof shows that you own the sender account, that you have enough funds, and that your new encrypted balance is correct after taking off the amount. Your pending transaction counter goes up by 1.',
    relatedGuides: [
      'approving-receiver',
      'pending-count',
      'reclaiming-rejected',
    ],
  },
  {
    id: 'approving-receiver',
    title: 'Affirming as receiver',
    description:
      'Each step proves it is valid (the right asset, the agreed amount, enough balance) without revealing the numbers. As the receiver, you affirm a leg to accept the incoming amount.',
    prerequisites: ['Registered for the asset being transferred'],
    steps: [
      {
        title: 'Find the transfer',
        description: 'Look up the transfer by ID or open it from your list.',
      },
      {
        title: 'Check the details',
        description:
          'Check the sender, the asset and the amount. Make sure you expect this transfer.',
      },
      {
        title: 'Click "Affirm as receiver"',
        description:
          'The app generates a proof, then your wallet asks you to sign.',
        tip: 'If yours is the last affirmation the transfer is waiting for, "Affirm and settle now" executes it in the same transaction and adds the amount to your balance, with no claim step.',
      },
      {
        title: 'Wait for execution',
        description:
          'Once every sender, receiver and mediator has affirmed, the settlement executes and you can claim the amount.',
      },
    ],
    behindTheScenes:
      "The proof shows you own the receiver account. Your balance doesn't change yet: you claim the amount after execution. Your pending transaction counter goes up by 1.",
    relatedGuides: ['claiming-assets', 'approving-sender'],
  },
  {
    id: 'approving-mediator',
    title: 'Participating as a mediator',
    description:
      'The issuer names auditors and mediators for each asset. Mediators are named by the asset issuer and must approve every transfer of the asset, for example for compliance.',
    prerequisites: ['You are a mediator of the asset', 'The transfer ID'],
    steps: [
      {
        title: 'Look up the transfer',
        description: 'Look up the transfer by its ID.',
      },
      {
        title: 'Review the details',
        description:
          'You can read the asset, the amount and both parties of each leg of your asset.',
      },
      {
        title: 'Affirm or reject',
        description:
          'Click "Affirm as mediator" to approve the leg, or "Reject" to block it.',
        warning:
          'Rejecting is final. The settlement becomes "Rejected" and never executes. A sender who already affirmed can then revert to get the amount back.',
      },
    ],
    behindTheScenes:
      'A mediator affirmation is a proof built with your account keys. It does not change any balance, so it needs no account state for the asset.',
    relatedGuides: ['looking-up-transfer', 'reclaiming-rejected'],
  },
  {
    id: 'claiming-assets',
    title: 'Claiming your assets',
    description:
      'Each step proves it is valid (the right asset, the agreed amount, enough balance) without revealing the numbers. After a settlement executes, each receiver claims the amount to add it to their balance.',
    prerequisites: ['The settlement has executed'],
    steps: [
      {
        title: 'Find the executed transfer',
        description:
          'Open the transfer with "Executed" status where you are the receiver.',
      },
      {
        title: 'Click "Claim assets"',
        description:
          'The app generates a proof, then your wallet asks you to sign.',
      },
      {
        title: 'Check your balance',
        description: 'Once confirmed, your balance goes up by the leg amount.',
        tip: 'Claim promptly: an unclaimed amount is not in your balance and cannot be spent.',
      },
    ],
    behindTheScenes:
      'The claim proof shows your new balance equals your old balance plus the leg amount. Your pending transaction counter goes down by 1.',
    relatedGuides: ['viewing-balances', 'pending-count'],
  },
  {
    id: 'reclaiming-rejected',
    title: 'Reclaiming after a rejection',
    description:
      'One settlement can hold several legs that execute together or not at all. If a settlement is rejected after you affirmed as sender, the amount stays locked until you revert your affirmation.',
    prerequisites: [
      'The settlement status is "Rejected"',
      'You affirmed as sender',
    ],
    steps: [
      {
        title: 'Find the rejected transfer',
        description:
          'Open the transfer with "Rejected" status from your list or by ID.',
      },
      {
        title: 'Click "Revert affirmation"',
        description:
          'The app generates a proof that returns the amount to your balance, then your wallet asks you to sign.',
      },
      {
        title: 'Wait for confirmation',
        description:
          'Once confirmed, your balance goes up by the amount that was locked.',
      },
    ],
    behindTheScenes:
      'The revert proof adds the leg amount back to your balance and takes 1 off your pending transaction counter. The chain refuses a revert once the settlement has executed. It also accepts a revert while the settlement is pending, which rejects the whole settlement: the app offers that as "Cancel transfer".',
    relatedGuides: ['approving-sender', 'pending-count'],
  },
  {
    id: 'pending-count',
    title: 'Understanding the pending count',
    description:
      'Each step proves it is valid (the right asset, the agreed amount, enough balance) without revealing the numbers. The pending count tracks how many unfinished transfers involve your account for an asset. Keeping it low keeps your proofs fast.',
    sections: [
      {
        title: 'What is the pending count?',
        description:
          'Each affirmation as sender or receiver adds 1. Claiming, updating the counter and reverting each take 1 off. An "Affirm and settle now" affirmation leaves it unchanged.',
      },
      {
        title: 'Why it matters',
        description:
          'A higher count means larger proofs when you need to prove your balance. After a settlement executes, claim (as receiver) or update your counter (as sender).',
      },
      {
        title: 'Sender counter update',
        description:
          'After execution, senders click "Update transaction counter". It takes 1 off the count and does not change the balance.',
      },
    ],
    behindTheScenes:
      'The counter is part of the proof of balance. It stops anyone from hiding funds by "forgetting" a pending transfer: every pending transfer counts.',
    relatedGuides: ['claiming-assets', 'approving-sender'],
  },
  {
    id: 'outcome-unknown',
    title: "When a Transaction's Outcome Is Unknown",
    description:
      'Your balances are derived from your keys and public chain data. Sometimes the app sends a transaction but cannot tell whether the chain accepted it, for example when the connection drops. The app then keeps your balance safe instead of guessing.',
    sections: [
      {
        title: 'What you see',
        description:
          'A yellow notification such as "Transaction outcome unknown", "Mint outcome unknown" or "Outcome unknown", and the asset shows an "Outcome unknown" badge with its balance as "Pending". A settlement you created shows an orange "Outcome unknown" badge in My transfers until it is found on chain.',
      },
      {
        title: 'What the app does',
        description:
          "It keeps the update waiting next to your saved state, instead of applying or dropping it, because the transaction may have landed. Actions that spend that asset's state, such as affirming, claiming or minting, are blocked on this device. Then it checks the chain: when the asset list loads, every 30 seconds while it waits, and when you press Check now. If the transaction landed, the app commits the update at the leaf the chain added and shows the new balance. If it can no longer land (its signed transaction expired, or its proof is too old), the app drops the update and the balance stays as it was. If the page closed while your wallet was still asking you to sign, nothing was sent, and the update is dropped at the next check.",
      },
      {
        title: 'Why',
        description:
          'Applying an update the chain refused, or dropping one it accepted, would put your saved state out of step with the chain. Building another proof from it could then fail or be refused.',
        info: 'The asset says until when the transaction can still land, usually a few minutes. An update dropped because its own transaction expired is kept aside until its proof expires: if someone sends the same proof after all, the next check finds it and applies it. For an interrupted asset registration, use Register again; if the chain already has the registration, nothing is sent and the state is rebuilt from your keys. You can still remove the saved state with the Remove action.',
      },
      {
        title: '"Resync needed"',
        description:
          "The chain shows that this asset's saved state was already spent by a transaction this device doesn't hold: another device, or a restored backup, moved it on. Proofs from it are blocked so nothing is built from an old balance, and its balance shows as \"Unknown\". Recover, on the asset's row, rebuilds the state from your key and the chain's public history.",
      },
    ],
    behindTheScenes:
      "Every proof that changes your balance leaves a pending update in your account state. If the chain confirms the transaction, the app commits the update with the leaf index and commitment from the chain's event. If the chain refuses it, or it was never sent, the app discards it. If the outcome is unknown, the app keeps it and asks the node whether the state's nullifier is recorded. It never asks about the nullifier itself: it downloads every recorded nullifier that shares its first two bytes, so the node sees only that 2-byte prefix. A recorded nullifier means the transaction landed, and the app finds the new leaf by its commitment. Everything is read at the latest finalized block, without an indexer.",
    relatedGuides: ['viewing-balances', 'how-transfers-work'],
  },
];
