# Confidential Asset Workflows

This document provides detailed flowcharts and sequence diagrams for all confidential asset operations in the Polymesh Confidential Assets UI.

The diagrams use the `@polymesh/dart-wasm` v1 API (DART v1, Polymesh chain v8.2.1). Method names are the library's; "WASM" is the library running in the browser. Proofs go to the chain as `0x` hex (`proof.toHex()`), every 64-bit value (balance, leaf index) is a `bigint`, and the library throws `DartWasmError` with a stable `code`.

**Where the keys live.** Every call that uses the secret keys runs in a Web Worker (`src/workers/dart.worker.ts`), not on the page. The page reaches it through `DartApi` (`src/services/confidential/dartApi.ts`): one method per library call, sent as a message. In the diagrams, a call on `accountKeys`, `MasterSeed`, `decryptKeyFile` or `encryptKeyFile`, and every proof, runs in the worker. The worker gets state bytes and returns the bytes of the state after the proof, and it builds the curve tree paths. The page keeps the library for keyless work: decoding and settling states, reading the chain. The worker returns no secret except a newly generated mnemonic, which the user has to see. Lock zeroes the keys and ends the worker.

## Table of Contents

- [Onboarding Flow](#onboarding-flow)
- [Confidential Account Management](#confidential-account-management)
- [Account State: Commit, Discard or Keep](#account-state-commit-discard-or-keep)
- [Asset Management](#asset-management)
- [Settlement Workflows](#settlement-workflows)
- [Indexer Features](#indexer-features)
- [Observer View](#observer-view)
- [Auditor and Mediator Console](#auditor-and-mediator-console)
- [Guided Demo (Development Only)](#guided-demo-development-only)

---

## Onboarding Flow

New users must complete wallet connection and identity setup before using the application.

```mermaid
flowchart TD
    A[User Opens App] --> B{Wallet Connected?}
    B -->|No| C[Click 'Connect wallet']
    C --> D[Select Wallet Provider]
    D --> E[Approve Connection in Wallet]
    E --> F{Connection Successful?}
    F -->|No| G[Show Error / Retry]
    G --> C
    F -->|Yes| H{Signing Key Selected?}
    B -->|Yes| H

    H -->|No| I[Click 'Select key']
    I --> J[Choose Account from Wallet]
    J --> K[Key Selected]
    K --> L{Has DID?}
    H -->|Yes| L

    L -->|No| M[Click 'Get test POLYX & DID']
    M --> N[Onboarding Service Request]
    N --> O{Onboarding Success?}
    O -->|No| P[Show Error]
    O -->|Yes| Q[DID Created + Test POLYX]
    Q --> R[Ready to Use App]
    L -->|Yes| R
```

---

## Confidential Account Management

Confidential accounts consist of two cryptographic keys:

- **Account Key** - Used for sender/receiver operations in settlements, and as a mediator's affirmation key
- **Encryption Key** - Used for encrypting/decrypting settlement legs (also identifies mediators and auditors)

Keys are derived from a 24-word BIP-39 recovery phrase and an **account index** (one phrase, many accounts: path `m/44'/595'/<index>'/0/0`, from `MasterSeed.DART_KEY_PATH_TEMPLATE`). The browser stores a password-encrypted **DART key file** per account, never the phrase. Key records from before v1 (encrypted seed hex) are listed as unsupported: they can only be renamed or deleted.

### Available Actions

From the Confidential Account Management page, users can perform the following actions:

```mermaid
flowchart LR
    A[View Accounts] --> B{Account Actions}
    B --> C[Select as Active]
    B --> D[Unlock / Lock]
    B --> E[Register On-Chain]
    B --> F[Rename]
    B --> G[Export]
    B --> H[Delete]
    B --> I[Change Password]

    J[Add Accounts] --> K[Generate New Keys]
    J --> L[Import: Recovery Phrase]
    J --> M[Import: Key File]
    J --> N[Import: Secret Key]
```

### Generate Confidential Account Flow

> 📋 See [Account Generation Sequence](#account-generation-sequence) for detailed steps.

```mermaid
flowchart TD
    A[Click Generate new keys] --> B[WASM Generates 24-Word Phrase]
    B --> C[User Writes Down Phrase]
    C --> D[Confirm 3 Random Words]
    D --> E[Enter Name + Password<br/>Optional: Account Index]
    E --> F[Derive AccountKeys from Phrase + Index]
    F --> G[Encrypt Keys into DART Key File]
    G --> H[Store Key File in Browser<br/>Phrase Dropped from Memory]
    H --> I[Account Available in List]
```

### Unlock Account Flow

Confidential accounts are stored encrypted in the browser. They must be unlocked before performing cryptographic operations.

```mermaid
flowchart TD
    A[Select Action Requiring Unlock] --> B{Account Unlocked?}
    B -->|Yes| C[Proceed with Operation]
    B -->|No| D[Prompt for Password]
    D --> E["decryptKeyFile(json, password)"]
    E --> F["file.accountKeys() held in the DART worker"]
    F --> C
```

### Account Registration Flow

Registering a confidential account links your public keys to your DID on-chain. This is required before you can register for assets or participate in settlements.

> 📋 See [Account Registration Sequence](#account-registration-sequence) for detailed steps.

```mermaid
flowchart TD
    A[Click Register Account] --> B{Account Unlocked?}
    B -->|No| C[Unlock Account First]
    C --> B
    B -->|Yes| D[Generate ZK Registration Proof to prove ownership of the account]
    D --> E[Submit Transaction]
    E --> F{Success?}
    F -->|Yes| G[Account Registered to your DID on-chain]
    F -->|No| H[Show Error]
```

### Import Account Flow

```mermaid
flowchart TD
    A[Click Import key] --> B{Source}
    B -->|Recovery phrase| C[Enter 24 Words<br/>Optional: Passphrase, Account Index]
    C --> C2[Set New Password]
    C2 --> F[Derive AccountKeys]
    B -->|Key file| D[Upload or Paste .dart.json]
    D --> D2{Valid DART Key File?}
    D2 -->|No| D3[Show Format Error]
    D2 -->|Yes| D4[Enter Key File Password]
    D4 --> F2["decryptKeyFile(json, password)"]
    B -->|Secret key| E[Enter Secret Key Hex]
    E --> E2[Set New Password]
    E2 --> F3["AccountKeys.fromSecretKeyHex(hex)"]
    F & F2 & F3 --> G{Duplicate Account?}
    G -->|Yes| H[Show Duplicate Error]
    G -->|No| I[Store DART Key File in Browser]
```

### Accounts of One Recovery Phrase

One recovery phrase holds many accounts. `MasterSeed.fromMnemonic(phrase, passphrase)` gives the seed, and `deriveAccountKeys(n)` the keys of account `n` at `m/44'/595'/{n}'/0/0`. The path is a label: each account's keys are computed from the seed and the path. On chain, each account is a separate pair of public keys. The chain records no phrase and no account number, and the keys of two accounts cannot be linked from the keys alone. Accounts can still be linked by how they are used, for example when they are registered to the same identity.

"Add account" on a key card (a key with an account number) makes another account of that key's phrase:

```mermaid
flowchart TD
    A[Add account on a key card] --> B[Type the phrase again<br/>and its passphrase, if any]
    B --> C["publicKeysFromMnemonic([n]) in the worker"]
    C --> D{Same public keys as the key<br/>at its account n?}
    D -->|No| E[These words do not give this key]
    D -->|Yes| F{Account 0 a guided-demo key?}
    F -->|Yes| G[Refused: the demo phrases are public]
    F -->|No| H[List accounts from 0<br/>against the keys stored here]
    H --> I[Next account: lowest number<br/>neither stored nor known registered]
    H -.->|on request| J["accountDid.multi(listed keys not stored here)<br/>at the finalized head"]
    J --> H
    I --> K[Names, password: the source key's or a new one]
    K --> L["keyFileFromMnemonic per account<br/>(scrypt, one at a time, at most 5)"]
    L --> M[Recovery prompt for each added account<br/>that the chain lists assets for]
```

- **The proof that the phrase matches.** The phrase must give both public keys of the key the dialog was opened from, at the key's recorded account number. The recorded number is a clear-text field of the key file and not authenticated until this check passes. Stored keys are matched to the phrase's accounts by public key, never by their recorded number.
- **The gap rule.** The list runs from account 0 to the end of the 20 accounts that start at the last one in use (stored here, or known to be registered), so it ends after 19 unused accounts, 200 at most per listing ("Show more accounts" extends it). The next account is the lowest number not in use, so the accounts of a phrase stay within reach of a device that counts up from 0. A key made by hand at a far number gets its own window of 20.
- **The chain lookup is opt-in.** Listing the accounts reads nothing from the chain. "Look for accounts already registered on chain" asks the node, in one `confidentialAssets.accountDid.multi` call per click, about every listed key that is not stored here and was not asked about before. The node operator can see that these keys were asked about together, and can link them to earlier lookups made on the same connection, such as the check of the keys stored here. A failed read shows as a failed lookup, never as "not registered".
- **Nothing derived from the phrase is stored** except the key files of the accounts chosen. The phrase and passphrase stay in the dialog's state and in worker call arguments, and the worker that held them is ended when no keys are held.
- **Guided-demo phrases.** Their phrases are public. Any account of them other than the demo's five keys is refused, here and in Import Key.

### Export Account Flow

```mermaid
flowchart TD
    A[Click Export] --> B[Enter Password]
    B --> C{Password Correct?}
    C -->|No| D[Show Error]
    C -->|Yes| E[Read Stored DART Key File]
    E --> F["Download name.dart.json<br/>(byte for byte, still encrypted)"]
```

### Account Generation Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Confidential Account UI
    participant WASM as DART worker (keys)
    participant Storage as Browser Storage

    User->>UI: Click "Generate new keys"
    UI->>WASM: generateMnemonic(24)
    WASM-->>UI: 24-word phrase
    UI-->>User: Show phrase (once, never stored)
    User->>UI: Confirm 3 words, enter name + password (+ account index)
    UI->>WASM: keyFileFromMnemonic(phrase, passphrase?, accountIndex, password, name)
    WASM->>WASM: MasterSeed.fromMnemonic, seed.deriveAccountKeys, seed.clear()
    WASM->>WASM: encryptKeyFile(keys, ...): scrypt + authenticated encryption
    WASM-->>UI: DART key file (JSON) + { accountPublicKey, encryptionPublicKey }
    UI->>Storage: Store { version: 2, name, public, keyFile, account }
    Storage-->>UI: Success
    UI-->>User: Key created successfully
```

### Account Registration Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Confidential Account UI
    participant WASM as DART worker (keys)
    participant Chain as Polymesh Chain

    User->>UI: Click "Register on-chain"
    UI->>UI: Check key is unlocked
    UI->>WASM: accountRegistrationProof(did)
    WASM->>WASM: accountKeys.accountRegistrationProof(did).toHex()
    WASM-->>UI: Proof hex
    UI->>Chain: tx.confidentialAssets.registerAccounts(proofHex)
    Chain->>Chain: Verify proof
    Chain->>Chain: Link keys to DID
    Chain-->>UI: Transaction finalized
    UI-->>User: Account registered on-chain
```

---

## Account State: Commit, Discard or Keep

Each registered account holds one **account asset state** per asset, kept in the browser (`AccountAssetState.toBytes()`, base64). Every proof that spends a state (mint, sender/receiver affirmation, claim, counter update, revert) leaves a **pending state** in it. What happens next depends only on the transaction's outcome:

| Outcome                                                                            | Action                                                                                    |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Success**: included, with `ConfidentialAssets.AccountStateUpdated`               | `commitPendingState(leafIndex, commitment)` from the event                                |
| **Refused**: dispatch error at finality, refused by the node, or never signed/sent | `discardPendingState()`                                                                   |
| **Refused before finality**: dispatch error in a block not finalized yet           | `discardPendingState()`, and keep the old bytes on the shelf (the block can be retracted) |
| **Unknown**: dropped, connection lost, or success without the event                | Keep the pending state; flag the record `pendingUnknown`                                  |

The state is saved flagged `pendingUnknown` and `awaitingSignature` **before** the wallet is asked to sign, with `pendingTx: { kind, rootBlock }` from the proof (`updateKind()`, `rootBlock()`). Once the wallet has signed (before the extrinsic is sent, from `signAndWatch`'s `onSigned`) it is saved again without `awaitingSignature` and with the era's end, `pendingTx.mortalUntilBlock` (`ExtrinsicEra.death` of the signed payload, `mortalityOfPayload`). It is saved a last time once the outcome is known. A flagged record, or a state with a pending update, is not spendable: `assertSpendable` refuses to build another proof from it (`StateNotSpendableError`), and the UI disables the actions that would spend it. A signature that arrives after the submission has already failed is refused, so nothing is sent.

### State Check and the Unknown-Outcome Resolver

Two checks run against the node, at the **finalized** head, with no indexer (`services/confidential/stateHealth.ts`):

- **Stale-state check** (`assertStateCurrent`): before every proof (mint, the five leg proofs), after `assertSpendable`. It asks whether the state's `nullifier()` is in `confidentialAssets.accountStateCommitmentNullifiers`. A spent nullifier means another device or a restored backup moved the state on: the record is saved `stale`, the proof is refused (`StateStaleError`), and the asset shows **Resync needed**. Rebuilding such a state comes with recovery, in a later release.
- **Resolver** (`resolveAccountStates`): on load of the registered assets, every 30 s while an outcome is pending (every 5 min while waiting for a proof to expire), after an action ends with an unknown outcome, and on **Check now**.

The nullifier lookup never names one nullifier. `queryNullifiersSpent` asks `state_getKeysPaged` for the whole bucket of keys that share the nullifier's first two bytes (`nullifierPrefix`), and matches the full key locally, so the node sees only a 2-byte prefix. The new leaf is found by scanning `confidentialAssets.accountLeaves` back from `nextAccountLeafIndex` for the pending commitment (`findAccountLeaves`, at most 65,536 leaves per check). The tree only grows, so a leaf below that window can't be found by checking again: the state is left as it is, it is not polled, and the row says that finding the leaf comes with recovery, in a later release.

The resolver's rules for a registered state, at finalized block `F`:

| Chain at `F`                                                                    | Rule                                           | Action                                                       |
| ------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| Nullifier spent, pending commitment is a leaf                                   | Landed                                         | `commitPendingState(leafIndex, pendingCommitment())`         |
| Nullifier spent, a shelved commitment is a leaf                                 | A dropped update landed after all              | Restore the shelved bytes, then `commitPendingState`         |
| Nullifier spent, no matching leaf                                               | Spent by an update this device doesn't hold    | Mark `stale`                                                 |
| Unspent, `awaitingSignature`                                                    | Never signed, so never sent                    | `discardPendingState()`                                      |
| Unspent, the proof's root expired, or was pruned (its block is at or below `F`) | No extrinsic with this proof can succeed       | `discardPendingState()`                                      |
| Unspent, `F ≥ mortalUntilBlock`                                                 | The signed extrinsic can no longer be included | `discardPendingState()`, and keep the old bytes on the shelf |
| Unspent, otherwise                                                              | Can still land                                 | Wait, and show the block until which it can land             |

The proof's root block is read at the best head when the proof is built, so it can be above `F`. Its root is then missing at `F` only because that block isn't finalized yet, and the proof is not treated as expired.

A leg proof isn't bound to its submitter, so anyone who saw the extrinsic could send the same proof until its root expires (2 days). That is why an update dropped at its era's end is shelved (so is one refused in a block that wasn't finalized yet: if that block is retracted, the extrinsic can still succeed on another fork) (at most 16 per record; expired entries are pruned first) until its proof expires: if it lands later, the resolver heals the state. A record flagged before `pendingTx` existed is dropped once its age (device clock) passes the root age plus one hour. A registration state is rebuilt from the keys: if the chain has the registration, its leaf is found and `setLeafIndex` is called; if it was never signed, or its era ended, the record is removed. A check that can't reach the node changes nothing.

Only one state-spending action runs at a time per account and asset: mint, the leg proofs and registration take a lock on `(account public key, asset id)` before their first `await` (`withStateLock`, `stateLock.ts`), and a second action on the same pair is refused (`StateInUseError`).

`commitPendingState` throws `CommitmentMismatch` if the event's commitment isn't this state's; the record then stays flagged. Asset registration is the exception to the pending flow: its state has no leaf yet, so on success the UI checks `outcome.commitment === state.commitment()` and calls `setLeafIndex(leafIndex)`.

Stored state from before v1 fails to decode with `UnsupportedStateVersion`; the asset row says so and offers **Remove**.

```mermaid
flowchart TD
    A[Restore State from Storage] --> B{assertSpendable}
    B -->|stale| Y[Refuse: Resync needed]
    B -->|pendingUnknown or hasPendingState| X[Refuse: Not Available Yet]
    B -->|OK| N{assertStateCurrent:<br/>nullifier spent at finalized head?}
    N -->|Spent| Y2[Save record stale<br/>Refuse: Resync needed]
    N -->|Not spent| C[Build Proof<br/>leaves a pending state]
    C --> D[Save State, flagged pendingUnknown<br/>and awaitingSignature, with pendingTx]
    D --> E[Submit Transaction]
    E --> S[Wallet signed: save state<br/>without awaitingSignature, with era end]
    S --> F{Outcome}
    F -->|Success| G["commitPendingState(leafIndex, commitment)"]
    F -->|Refused| H["discardPendingState()"]
    F -->|Unknown| I[Keep Pending State<br/>stays flagged pendingUnknown]
    G --> J[Save State]
    H --> J
    I --> J
    I --> R{Resolver, at the finalized head}
    R -->|Nullifier spent, pending commitment is a leaf| G
    R -->|Never signed, era ended or proof expired| H
    R -->|Can still land| W[Wait and check again]
    W --> R
```

### A Proof Handed Over to Another Submitter

When a party builds a proof for someone else's bundle (Instant settlement across browsers, below), this browser never sees the outcome. Its state is saved like an unknown outcome, `pendingUnknown` with `pendingTx: { kind, rootBlock, handedOver: { settlementRef, submitter } }`, but with no `awaitingSignature` and no `mortalUntilBlock`: a bundle can be signed again, so the end of one era proves nothing. The resolver needs no new rule:

| Chain at `F`                                               | Rule                     | Result                                                         |
| ---------------------------------------------------------- | ------------------------ | -------------------------------------------------------------- |
| Nullifier spent, pending commitment is a leaf              | Landed                   | Committed at that leaf: the transfer settled                   |
| Nullifier unspent, the proof's account root still valid    | Can still land           | Wait until the proof expires; the row says "Proof handed over" |
| Nullifier unspent, the proof's account root expired (48 h) | No extrinsic can succeed | Discarded: the balance is free again                           |
| Nullifier spent by something else                          | Spent by another update  | Mark `stale` (Recover)                                         |

**Withdraw proof** (`withdrawHandedOverProof`, under the state lock, no key) shelves the pending update and discards it, so the balance can be spent again here. The proof is not revoked: if the bundle lands anyway, the shelved commitment is a leaf and the resolver restores and commits it. If the party first spends the state with any other transaction, the chain refuses the old proof (`NullifierAlreadyUsed`); that is how a party really cancels. Otherwise the shelf entry is pruned when its proof expires.

### State Recovery

A state lost from this device (storage cleared, a new browser, a state from an older
version) is rebuilt from the account key and the chain. Nothing is sent to the chain and no
transaction fee is paid. Recover is offered on an asset row and in its details drawer, for
all such assets at once on the Assets page, and after a key import. Verify state, on a
selected account's card, runs the same check on states that look fine.

Recovery can't rebuild every state: not updates made before the chain published
account-update events (on the testnet, account leaves 0 to 289), not history the node has
pruned when no indexer serves it, not a registration made with a counter other than 0, and
not one more than 65,536 account leaves back.

```mermaid
flowchart TD
    A[Start: key unlocked, one finalized block F] --> B{Saved state usable?}
    B -->|Yes, its commitment is a leaf at F| L[Start from it: replay only the changes after its leaf]
    B -->|No| R[Find the registration leaf on the chain<br/>derive the initial state from the key]
    L --> W
    R --> W[Replay the updates in nullifier order]
    W --> S{Next nullifier spent?}
    S -->|No| C
    S -->|Yes| U[Look up the update by nullifier prefix:<br/>indexer if reachable, then the chain's events]
    U -->|Found and checked| W
    U -->|Not found| I[Incomplete: nothing written]
    C{Final check at F:<br/>nullifier unspent and<br/>commitment at its leaf}
    C -->|Pass| D{Compare with the saved state}
    C -->|Fail| I
    D -->|Same| V[Verified: nothing written]
    D -->|Missing, unusable or behind| Save[Save the recovered state]
    D -->|Ahead or held| Q[Ask before replacing]
    D -->|In use or changed meanwhile| K[Keep the saved state:<br/>nothing written]
```

Rules that hold on every path:

1. **Saved only when checked.** A recovered state is saved only after every step was
   checked against chain storage at one finalized block. The indexer can slow recovery down
   or stop it, never change its result.
2. **The indexer is optional.** Without one, the updates come from the chain's own events.
   A node that keeps only recent blocks' state (the local dev node keeps about 256) can't
   reach an older history; the dialog says so and writes nothing.
3. **The indexer is not told whose updates it serves.** The key and full nullifiers are never
   sent to the indexer; lookups use short nullifier prefixes shared by many accounts. The
   node is not shielded the same way: it sees the account key, when the app lists the
   account's registrations, and is asked for the leaf of each of the account's updates, so
   its operator can link the key to those updates.
4. **Nothing is written until the end.** The run computes every asset's result first. A
   state in use by an action, or changed during the run, is left as it is.
5. **The key is used only inside the DART worker**, for deriving and replaying states.

After the states, the run looks for open transfer legs that need this account's
affirmation: with the indexer through the leg scan, without it by decrypting the open legs
in chain storage.

---

## Asset Management

### Available Asset Actions

```mermaid
flowchart LR
    A[Asset Page] --> B{Asset Actions}
    B --> C[Create Asset]
    B --> D[Register for Asset]
    B --> E[Mint Tokens]
    B --> F[View Details & Balance]
    B --> G[Freeze / Unfreeze]
    B --> H[Change Auditors and Mediators]
```

### Create Asset Flow

If the network requires role claims (`confidentialAssets.requiredClaims`, set per network; the public testnet sets none today), the chain checks them from a trusted issuer: the asset creator claim on the creator's DID, the auditor claim on the DID behind each auditor key, and the mediator claim on the DID behind each mediator account (the auditor requirement applies to mediators when the network sets no mediator one). The claim is whatever the network set (on the dev chain `KnowYourCustomer` with the scope `DART:<role>`); the app reads it from the chain, shows each check in the Review step, and does not submit a creation the chain would refuse. The asset needs at least one auditor or mediator.

> 📋 See [Asset Creation Sequence](#asset-creation-sequence) for detailed steps.

```mermaid
flowchart TD
    A[Click Create asset] --> B[Step 1: Asset Details]
    B --> C[Select Template]
    C --> D[Enter Name, Symbol, Decimals]
    D --> E[Configure Metadata Fields]
    E --> F[Step 2: Access Control]
    F --> G[Add Mediators/Auditors]
    G --> H[Step 3: Review]
    H --> I[Submit]
    I --> J{Success?}
    J -->|Yes| K[Asset Created with ID]
    J -->|No| L[Show Error]
```

### Register for Asset Flow

You must register your confidential account for an asset before you can hold or transfer it. This step initializes your confidential account balance to zero for this asset.

> 📋 See [Register for Asset Sequence](#register-for-asset-sequence) for detailed steps.

```mermaid
flowchart TD
    A[Click Register for asset] --> B{Account Registered On-Chain?}
    B -->|No| C[Register Account First]
    B -->|Yes| D{Account Unlocked?}
    D -->|No| E[Unlock Account First]
    D -->|Yes| F[Enter Asset ID]
    F --> G[Generate ZK Proof]
    G --> H[Submit Transaction]
    H --> I{Success?}
    I -->|Yes| J[Account Registered for Asset]
    I -->|No| K[Show Error]
```

### Mint Tokens Flow

Only the asset issuer can mint tokens to their registered confidential account.

> 📋 See [Mint Tokens Sequence](#mint-tokens-sequence) for detailed steps.

```mermaid
flowchart TD
    A[Click Mint] --> B{Registered for Asset?}
    B -->|No| C[Register for Asset First]
    B -->|Yes| D{Account Unlocked?}
    D -->|No| E[Unlock Account First]
    D -->|Yes| F[Enter Amount]
    F --> G[Generate Minting Proof]
    G --> H[Submit Transaction]
    H --> I{Success?}
    I -->|Yes| J[Tokens Minted]
    I -->|No| K[Show Error]
```

### Asset Creation Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Asset Modal
    participant Chain as Polymesh Chain
    participant Events as Chain Events

    User->>UI: Click "Create asset"

    Note over User,UI: Step 1 - Asset Details
    User->>UI: Select Template (Token/Security/etc.)
    User->>UI: Enter Name, Symbol, Decimals
    User->>UI: Configure optional metadata fields

    Note over User,UI: Step 2 - Access Control
    User->>UI: Add Auditors (encryption keys, up to the chain limit)
    User->>UI: Add Mediators (encryption keys, up to the chain limit)
    Note over User,UI: At least 1 auditor OR mediator required

    Note over User,UI: Step 3 - Review
    User->>UI: Review details and click "Create asset"

    UI->>UI: validateAssetKeys: EncryptionPublicKey.fromHex(each key)
    UI->>UI: Encode metadata to JSON
    opt The network requires role claims
        UI->>Chain: query.confidentialAssets.requiredClaims, identity.claims (at the best block)
        Chain-->>UI: Each check: held, expired or not held
        alt A check fails
            UI-->>User: Create Asset disabled, with the reason
        end
    end
    UI->>Chain: query.confidentialAssets.encryptionKeyAccount(mediatorEncKey)
    Chain-->>UI: Mediator account public key
    UI->>Chain: tx.confidentialAssets.createAsset(name, symbol, decimals, mediators, auditors, metadata)
    Chain->>Chain: Check the role claims the network requires, if any
    alt A role claim is missing or expired
        Chain-->>UI: MissingRequiredClaim
        UI-->>User: Missing Role Claim
    else Claims present
        Chain->>Chain: Create asset entry
        Chain->>Events: Emit AssetCreated event
        Events-->>UI: Extract asset ID from event
        UI-->>User: Asset created with ID: {assetId}
    end
```

### Register for Asset Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Asset Modal
    participant WASM as DART worker (keys)
    participant Chain as Polymesh Chain

    User->>UI: Click "Register for asset"
    User->>UI: Enter Asset ID
    UI->>UI: Check account is registered on-chain
    UI->>UI: Check account is unlocked
    UI->>WASM: accountKeys.accountAssetRegistration(assetId, did)
    WASM-->>UI: AccountAssetRegistration
    UI->>WASM: registration.accountAssetState()
    WASM-->>UI: AccountAssetState (no leaf index yet)
    UI->>WASM: registration.batchedProof().toHex()
    WASM-->>UI: Proof hex
    UI->>Chain: tx.confidentialAssets.registerAccountAssets(proofHex)
    Chain->>Chain: Verify proof
    Chain->>Chain: Add account state to account curve tree
    alt Success
        Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
        UI->>WASM: check commitment == state.commitment()
        UI->>WASM: state.setLeafIndex(leafIndex)
        UI->>WASM: state.toBytes()
        UI->>UI: Store state bytes in browser localStorage
        UI-->>User: Registered for asset successfully
    else Refused
        UI-->>User: Show error (nothing stored)
    else Outcome unknown
        UI->>UI: Store state with leafIndex null, pendingUnknown
        UI-->>User: Outcome unknown
        UI->>Chain: Resolver: accountAssetRegistrations, then find the leaf by commitment
        UI->>WASM: state.setLeafIndex(leafIndex) once found
    end
```

Before submitting, the service re-reads the saved record inside the state lock (`StateAlreadySavedError` if a usable state exists) and asks the chain whether the account is already registered. If it is, nothing is sent: the state rebuilt from the keys is saved flagged, `AlreadyRegisteredOnChainError` is thrown, and the resolver sets its leaf index. The Assets page offers this as **Restore state** for an asset registered on chain with no saved state.

### Mint Tokens Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Mint Modal
    participant Storage as Browser Storage
    participant WASM as WASM
    participant Chain as Polymesh Chain

    User->>UI: Click "Mint"
    UI->>UI: Enter amount, parseAmount(input, decimals) → bigint
    User->>UI: Confirm mint
    UI->>Storage: Get stored Account Asset state
    Storage-->>UI: State bytes (base64)
    UI->>WASM: AccountAssetState.fromBytes(stateBytes)
    WASM-->>UI: AccountAssetState object
    UI->>UI: assertSpendable(record, state)
    UI->>Chain: Query account curve tree (leaves, nodes, root)
    Chain-->>UI: Curve tree data
    UI->>WASM: Build account leaf path with root
    WASM-->>UI: AccountLeafPathWithRoot
    UI->>WASM: accountAssetState.assetMintingProof(accountKeys, leafPath, accountDid, amount)
    WASM->>WASM: Generate minting ZK proof (leaves a pending state)
    WASM-->>UI: AssetMintingProof object
    UI->>WASM: mintingProof.toHex()
    WASM-->>UI: Proof hex
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.mintAsset(proofHex)
    Chain->>Chain: Verify proof, update balance
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>WASM: commitPendingState(leafIndex, commitment) / discardPendingState() / keep
    UI->>Storage: Store settled state bytes
    UI-->>User: Minted {amount} tokens
```

### Freezing an Asset

The owner (the identity in `details(assetId).ownerDid`) or the network's Root can freeze an asset: `confidentialAssets.setAssetFrozen(assetId, frozen)`. Storage `assetFrozen(assetId)` holds who froze it (`Issuer` or `Root`); a signed caller can neither freeze nor unfreeze an asset Root froze (`AssetFrozenByRoot`). The freeze flag is committed in the asset's leaf of the asset curve tree, and that is how it reaches transfers: every transfer this app builds hides its asset, so the chain's `AssetIsFrozen` check, which reads only the asset IDs a proof reveals, never applies to them. Freezing an asset in the state it already has is accepted with no event, and the fee is paid.

What a freeze stops, and what it does not. The Source column says where each statement comes from: "chain test" is `src/services/confidential/__tests__/assetAdmin.chain.test.ts` (or the file named) on the dev chain; "pallet source" is the Polymesh v8.2.1 pallet and its upstream integration tests, not tested by this repo.

| Operation on a frozen asset                                                                                       | Result                                                                                                               | Source                                                              |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| New transfer (`createSettlement`), proof on a tree root at or after the freeze                                    | The library refuses to build the proof (`DartWasmError` `ProofFailed`); nothing is sent                              | chain test                                                          |
| New instant transfer (`executeInstantSettlement`), same case                                                      | The app reads the freeze first and stops before building; the chain applies the same check as for `createSettlement` | app code (`SettlementProvider`); pallet source; not tested on chain |
| New transfer, proof built on a root from before the freeze                                                        | Accepted (the settlement is created, `Pending`)                                                                      | chain test                                                          |
| … for how long                                                                                                    | Until that root is older than `maxAssetCurveTreeRootAge`                                                             | pallet source (upstream test)                                       |
| `maxAssetCurveTreeRootAge`                                                                                        | 86 400 000 ms (24 hours) on the dev chain; also on the testnet                                                       | chain test (dev chain); testnet read once on 2026-12-11, not tested |
| New transfer, proof on a root after the freeze that claims the leaf is not frozen                                 | Refused in the block with `InvalidProof`                                                                             | chain test                                                          |
| Sender and receiver affirmation, receiver claim and sender counter update of a transfer created before the freeze | Unaffected; it reaches `Finalized`                                                                                   | chain test                                                          |
| Mediator affirmation and reverts of a transfer created before the freeze                                          | Unaffected                                                                                                           | pallet source; not tested                                           |
| `mintAsset`                                                                                                       | Works                                                                                                                | chain test (`mint.chain.test.ts`)                                   |
| `registerAccountAssets` for the asset, `updateAssetKeys`                                                          | Work; a key update keeps the freeze                                                                                  | chain test                                                          |
| Unfreeze                                                                                                          | Restores the asset's leaf from before the freeze                                                                     | chain test                                                          |

A freeze is per asset. Nothing is frozen per account, per identity or per settlement.

```mermaid
sequenceDiagram
    participant User
    participant UI as Asset Drawer / Freeze Modal
    participant Chain as Polymesh Chain

    User->>UI: Open the asset (owner)
    UI->>Chain: Query assetFrozen(assetId), assetLeaves(assetId)
    Chain-->>UI: frozenBy (Issuer, Root or none), current leaf
    UI-->>User: Status block, Administration block ("Freeze transfers" / "Unfreeze transfers", or why not)
    User->>UI: Click "Freeze transfers"
    UI->>Chain: Query assetFrozen(assetId) again
    Chain-->>UI: frozenBy
    UI-->>User: Confirm: what it stops, what it does not, what the chain will record
    User->>UI: Confirm
    UI->>UI: Bind the submission to the account selected now
    UI->>Chain: tx.confidentialAssets.setAssetFrozen(assetId, true)
    Chain->>Chain: Check owner, AssetFrozenByRoot; write assetFrozen and the asset leaf
    Chain-->>UI: AssetFrozen(assetId, Issuer), AssetStateLeafUpdated(assetId, leaf)
    UI->>Chain: Read the asset again
    UI-->>User: Block, event, who froze it, new leaf
    Note over UI,Chain: Every open app that lists the asset sees assetFrozen change (storage subscription) and marks it Frozen
```

### Changing Auditors and Mediators

`confidentialAssets.updateAssetKeys(assetId, mediators, auditors)` replaces the asset's whole key set with the lists given; there is no add or remove call. Only the owner can call it (Root cannot). The chain checks every key in the new list, kept keys included: each mediator's account and encryption key (`AccountMissing`, `EncryptionKeyMissing`, `EncryptionKeyNotShared`), each auditor's encryption key, each identity's role claim where the network requires one (`MissingRequiredClaim`), and that the lists are not both empty (`NoAuditorsOrMediators`). It does not check the owner's asset creator claim again, and it does not compare the new lists with the old: an identical update succeeds and costs the fee, so the app disables submit when nothing changed.

What a key update does. Source as in the freeze table; the chain test is test 13, which replaces a mediator with an auditor.

| Party                                                                             | Transfers created before the update                                      | Transfers created after it                                          | Source                                |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------- |
| Mediator removed by the update                                                    | Still decrypts them; its affirmation is still needed, and still accepted | Cannot decrypt them; has no part in them (no mediator status entry) | chain test                            |
| Auditor removed by the update                                                     | Still decrypts them (the legs are not re-encrypted)                      | Cannot decrypt them                                                 | pallet and library source; not tested |
| Removed auditor or mediator, transfer built on a tree root from before the update |                                                                          | Still uses the old keys, for up to `maxAssetCurveTreeRootAge`       | pallet source (upstream test)         |
| Auditor added by the update                                                       | Cannot decrypt them                                                      | Decrypts them                                                       | chain test                            |
| Mediator added by the update                                                      | Has no part in them                                                      | Must affirm them                                                    | pallet source; not tested             |
| Holders                                                                           | Balances, account states and nullifiers are untouched                    |                                                                     | pallet source                         |

The freeze flag is unchanged by a key update (chain test 5 updates the keys of a frozen asset).

```mermaid
sequenceDiagram
    participant User
    participant UI as Change Keys Modal
    participant Chain as Polymesh Chain

    User->>UI: Click "Change auditors and mediators"
    UI->>Chain: Query keys(assetId) and each mediator's encryption key, at one block
    Chain-->>UI: Current key set (the form's starting point)
    User->>UI: Add and remove keys
    UI->>Chain: Query required claims and the claims of every key's identity
    Chain-->>UI: Held / Not held per key
    UI-->>User: Review: added, removed, kept; consequences; role checks; what the chain will record
    User->>UI: Click "Change keys" (disabled when nothing changed or a check fails)
    UI->>Chain: Check the role claims again
    UI->>Chain: Query the key set again
    alt Key set changed since the form opened
        UI-->>User: Nothing sent; offer "Reload"
    else Unchanged
        UI->>UI: Bind the submission to the account selected now
        UI->>Chain: tx.confidentialAssets.updateAssetKeys(assetId, mediators, auditors)
        Chain->>Chain: Check owner and every key; write keys and the asset leaf
        Chain-->>UI: AssetUpdated(assetId, mediators, auditors), AssetStateLeafUpdated(assetId, leaf)
        UI->>Chain: Read the asset again
        UI-->>User: Block, event, the new lists, new leaf
    end
```

If either transaction's outcome is unknown (sent, then lost), the app reads `assetFrozen` or `keys` again and says what the chain now shows, without assuming the transaction failed: it may still be included. Nothing is kept locally for these actions.

---

## Settlement Workflows

Confidential transfers use multi-party settlement instructions that require affirmations from all parties.

> [!IMPORTANT]
> **Key Settlement Mechanics:**
>
> - When the **sender affirms**, their balance is **immediately deducted** (funds are locked)
> - A **mediator can reject** a leg, and a **sender or receiver who affirmed can revert** the affirmation; on a pending settlement either one rejects the whole settlement (every leg). The UI offers the revert while the settlement is pending ("Cancel transfer" / "Reject transfer", with a confirmation) and after a rejection ("Revert affirmation" / "Release affirmation"). The chain refuses it after execution (`SettlementAlreadyExecuted`)
> - When one affirmation is left and it is a sender's or receiver's, that party can **affirm and settle now** (`instantSenderAffirmation` / `instantReceiverAffirmation`): the settlement executes in the same transaction, and that party has no claim or counter update afterwards
> - Leg amounts are `bigint` in the asset's smallest unit; **zero-amount legs** are allowed
> - A party's **role comes from decryption**, not from a local guess: auditors view only, mediators affirm or reject

### Settlement Lifecycle

```mermaid
flowchart TD
    A[Create Settlement] --> B[Status: Pending]
    B --> C{All Parties Affirm}
    C -->|Sender Affirms| D["Sender: Affirmed<br/>(Balance Deducted)"]
    C -->|Receiver Affirms| E[Receiver: Affirmed]
    C -->|Mediator Affirms| F[Mediator: Affirmed]

    D & E & F --> G{All Affirmed?}
    G -->|No| C
    G -->|Yes| H["Settlement Executed<br/>(on the last affirmation)"]

    H --> I[Receiver Claims Assets]
    H --> J[Sender Updates Counter]

    I & J --> K[Settlement Finalized]

    C -->|"Last affirmation:<br/>Affirm and settle now"| H

    C -->|Mediator Rejects| L[Settlement Rejected]
    C -->|"Sender or Receiver Reverts<br/>(while pending)"| L
    L --> M{Anyone else affirmed?}
    M -->|No| K
    M -->|Yes| N["Senders revert (reclaim)<br/>Receivers release"]
    N --> K
```

### Create Settlement Flow

> 📋 See [Create Settlement Sequence](#create-settlement-sequence) for detailed steps.

```mermaid
flowchart TD
    A[Click Create Settlement] --> B[Add Leg]
    B --> C[Set Sender Key]
    C --> D[Set Receiver Key]
    D --> E[Set Asset ID]
    E --> F[Set Amount]
    F --> G{Add More Legs?}
    G -->|Yes| B
    G -->|No| H[Review Settlement]
    H --> I[Generate Proof]
    I --> J[Submit Transaction]
    J --> K{Success?}
    K -->|Yes| L[Transfer created]
    K -->|No| M[Show Error]
```

### Settlement Actions by Role

| Role         | Available Actions              | Balance Change | Counter Change |
| ------------ | ------------------------------ | -------------- | -------------- |
| **Sender**   | Affirm                         | −Amount        | +1             |
| **Sender**   | Affirm and settle now (last)   | −Amount        | —              |
| **Sender**   | Revert (pending or rejected)   | +Amount        | −1             |
| **Sender**   | Settle instantly (bundle)      | −Amount        | —              |
| **Sender**   | Update Counter (after execute) | —              | −1             |
| **Receiver** | Affirm                         | —              | +1             |
| **Receiver** | Affirm and settle now (last)   | +Amount        | —              |
| **Receiver** | Revert (pending or rejected)   | —              | −1             |
| **Receiver** | Settle instantly (bundle)      | +Amount        | —              |
| **Receiver** | Claim Assets (after execute)   | +Amount        | −1             |
| **Mediator** | Affirm or Reject               | —              | —              |
| **Mediator** | Accept inside the bundle       | —              | —              |
| **Auditor**  | View only                      | —              | —              |

> [!NOTE]
> **Counter Mechanics for Proof of Balance**
>
> The counter tracks pending settlements and is essential for generating Proof of Balance (proving you haven't hidden funds). Unlike pure private UTXOs where users can "forget" coins, this counter ensures full balance accountability.
>
> - **Affirming** increases counter (+1) — settlement is pending
> - **Claim/Revert/Counter Update** decreases counter (−1) — settlement resolved
> - Lower counters make Proof of Balance cheaper (fewer legs in ZK proof)
> - Once all parties finalize (receiver claims, sender updates counter), the chain can prune settlement details

### Create Settlement Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Settlement Modal
    participant WASM as WASM
    participant Chain as Polymesh Chain

    User->>UI: Open Create Settlement
    UI->>UI: Add leg(s): sender, receiver, asset, amount
    User->>UI: Click Create

    UI->>Chain: Query asset curve tree state
    Chain-->>UI: Root, block hash, block number

    loop For each distinct asset
        UI->>Chain: Query asset curve tree at that block (leaves, nodes)
        Chain-->>UI: Asset tree data
        UI->>WASM: Build asset leaf path (assetState.leafIndex())
        WASM-->>UI: AssetLeafPath
    end

    UI->>WASM: new SettlementBuilder(memo, blockNumber, AssetTreeRoot.fromBytes(root))
    UI->>WASM: settlementBuilder.addAssetPath(assetId, leafPath) per asset

    loop For each leg
        UI->>WASM: new LegBuilder(senderPublicKeys, receiverPublicKeys, assetState, amount)
        UI->>WASM: settlementBuilder.addLeg(legBuilder)
    end

    UI->>WASM: settlementBuilder.build()
    WASM-->>UI: SettlementProof object
    UI->>WASM: proof.toHex(), proof.settlementRef()
    WASM-->>UI: Proof hex, settlement reference
    UI->>Chain: tx.confidentialAssets.createSettlement(proofHex)
    alt Success
        Chain-->>UI: SettlementCreated event with settlementRef
        UI-->>User: Settlement {id} created
    else Outcome unknown
        UI->>UI: Save record from proof.settlementRef(), outcomeUnknown
        UI-->>User: Outcome unknown
    end
```

### View/Decrypt Settlement Flow

After a settlement is created, other parties must look up and decrypt it to view the transfer details and take action.

```mermaid
flowchart TD
    A[Enter transfer ID] --> B[Query Settlement from Chain]
    B --> C{Settlement Found?}
    C -->|No| D[Show Error]
    C -->|Yes| E[Fetch Encrypted Leg Data]
    E --> F[Attempt Decryption with Keys]
    F --> G{Decryption Successful?}
    G -->|No| H["Not involved in this leg"]
    G -->|Yes| I[View Leg Details<br/>Hidden counterparty shown as 'Hidden']
    I --> J[Roles from Decryption]
    J --> K[Save to localStorage]
    K --> L[Settlement in My List]
```

### Decrypt Settlement Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Settlement Page
    participant Storage as Browser Storage
    participant WASM as WASM
    participant Chain as Polymesh Chain

    User->>UI: Enter transfer ID
    User->>UI: Click "Decrypt & view"
    UI->>Chain: Query settlement details
    Chain-->>UI: Settlement metadata (legs count, status)

    loop For each leg
        UI->>Chain: Query encrypted leg data
        Chain-->>UI: SettlementLegEncrypted
        UI->>WASM: encryptedLeg.tryDecrypt(accountKeys)
        alt Sender/Receiver decryption succeeds
            WASM-->>UI: SettlementLeg (role, sender?, receiver?, assetId, amount)
            UI->>WASM: encryptedLeg.mediatorIndex(encryptionKeyPair, accountPublicKey)
            Note over UI,WASM: A party may also mediate the leg
        else Try as Mediator/Auditor
            UI->>WASM: accountKeys.encryptionKeyPair()
            WASM-->>UI: EncryptionKeyPair
            UI->>WASM: encryptedLeg.tryDecryptAsMediatorOrAuditor(encryptionKeyPair, { affirmationKey, maxAmount, maxAssetId })
            WASM-->>UI: SettlementLeg (role Mediator with roleIndex, or Auditor) or undefined
        end
    end
    Note over UI,WASM: sender/receiver is undefined when the leg hides it from this party: shown as "Hidden"

    alt User is a party to the settlement
        UI->>UI: Roles from decryption (sender/receiver/mediator/auditor)
        UI->>Storage: Save settlement record with roles
        UI-->>User: Show decrypted settlement details
        Note over User,Storage: Settlement now saved for quick access
    else User is not involved
        UI-->>User: Error - Not a party to this settlement
    end
```

Each leg in the details modal also has a collapsed **What the chain sees** section: the leg's public data (encrypted bytes and their size, mediator count, affirmation statuses), what is not in the public data, and the public record of every transaction this browser made on the leg in this session.

### What the Chain Sees

Every transaction the app submits returns a **chain record** (`src/services/confidential/chainRecord.ts`): plain public data, read from the extrinsic and its events, with no `bigint` and nothing secret. The completion step of each flow, the leg's details, the asset's drawer (this session's records of the asset: its creation, mints, registrations and administration), the key's card on Confidential Accounts (its registration) and the Activity rows show it in one panel (`src/components/chain/`).

| Part                  | Contents                                                                                                                                                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Envelope              | The call, the block and extrinsic, the signing account and its identity when known, the fee paid (`transactionPayment.TransactionFeePaid`)                                                                                       |
| Proof                 | The proof's size in bytes, and the number of proofs in the call                                                                                                                                                                  |
| Account-state updates | Per proof: the nullifier and new commitment the proof names, the `AccountStateUpdated` event's leaf index, commitment and nullifier, and whether they match. The commit path checks the event itself; the record is display data |
| Details               | Per call: the asset and amount of a mint, the memo and leg sizes of a new settlement, the mediator's key index and decision, the frozen flag, the new key lists                                                                  |

Records are kept in memory only (at most 100, cleared when the chain changes), keyed by leg, settlement, account and asset.

| Call                                                                      | Public                                                                                                  | Not in the transaction                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `registerAccounts`                                                        | The signer's identity, the account key and its encryption key                                           | The private keys                                                          |
| `registerAccountAssets`                                                   | The account, the asset ID, the counter, the starting state commitment                                   | Any balance                                                               |
| `mintAsset`                                                               | The issuer's account, the asset, the amount, the new total supply, the new commitment and the nullifier | The balance after the mint                                                |
| `createAsset`, `updateAssetKeys`, `setAssetFrozen`                        | The owner identity, name, symbol, decimals, the auditor and mediator keys, the freeze state             | –                                                                         |
| `createSettlement`                                                        | The signer, the memo, the asset tree root block, each leg's encrypted bytes and size                    | Each leg's amount, asset ID, sender and receiver                          |
| Leg proofs (sender/receiver affirmations, claim, counter update, reverts) | The signer, the leg and side, the root block, the nullifier and new commitment                          | The amount, the asset ID, the account, which leaf is spent, both balances |
| `mediatorAffirmation`                                                     | The signer, the leg, the mediator's key index, accept or reject                                         | The amount, the asset ID, the mediator's account key                      |
| `executeInstantSettlement`                                                | All of the above for every leg and party, in one extrinsic                                              | As above                                                                  |

The signing account is not part of a proof: the chain checks only that the extrinsic is signed (`ensure_signed`), and a local chain test confirmed that an account of an unrelated identity can submit a party's receiver affirmation or a mediator's affirmation. The app signs with the user's own account, so an observer can reasonably assume a party is one of that identity's confidential accounts. A leg's encrypted size depends on its asset's number of auditor and mediator keys, not on the amount.

The navigation shows the version the running DART library reports, once the worker has loaded it.

> [!NOTE]
> Once decrypted, settlement details are saved to localStorage for convenience. Users can then access their settlements from the "My transfers" list without re-entering the ID.

### Leg Proof Arguments

The five state-spending leg proofs this app uses share one signature, `state.<kind>Proof(keys, path, legRef, legEnc, check)`, run by `runLegStateProof` in `settlementHelpers.ts`:

- `LegRef` = `{ settlementRef, legId }`: the 32-byte settlement reference (hex) and the leg's index.
- `LegCheck` = `{ assetId, amount? }`: what the decrypted leg must hold. `amount` `0n` is a real check; leaving it out skips the amount check. A mismatch throws `AssetMismatch` / `AmountMismatch` before anything is sent.

Each one follows [commit, discard or keep](#account-state-commit-discard-or-keep).

### Sender Affirmation Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant Storage as Browser Storage
    participant WASM as WASM
    participant Chain as Polymesh Chain

    User->>UI: Click "Affirm as sender"
    UI->>Storage: Get stored Account Asset state
    Storage-->>UI: State bytes (base64)
    UI->>WASM: AccountAssetState.fromBytes(stateBytes)
    WASM-->>UI: AccountAssetState object
    UI->>UI: assertSpendable(record, state)
    UI->>Chain: Query encrypted leg data
    Chain-->>UI: SettlementLegEncrypted
    UI->>Chain: Query account curve tree (leaves, nodes, root)
    Chain-->>UI: Curve tree data
    UI->>WASM: Build account leaf path with root
    WASM-->>UI: AccountLeafPathWithRoot
    UI->>WASM: accountAssetState.senderAffirmationProof(accountKeys, leafPath, LegRef, encryptedLeg, LegCheck)
    WASM->>WASM: Generate sender affirmation proof
    WASM-->>UI: SenderAffirmationProof object
    UI->>WASM: proof.toHex()
    WASM-->>UI: Proof hex
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.senderAffirmation(proofHex)
    Chain->>Chain: Verify proof, update affirmation status
    Chain->>Chain: Deduct balance, increment counter
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>WASM: commitPendingState(leafIndex, commitment) / discardPendingState() / keep
    UI->>Storage: Store settled state bytes
    UI-->>User: Affirmed as sender
```

### Receiver Affirmation Sequence

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant Storage as Browser Storage
    participant WASM as WASM
    participant Chain as Polymesh Chain

    User->>UI: Click "Affirm as receiver"
    UI->>Storage: Get stored Account Asset state
    Storage-->>UI: State bytes (base64)
    UI->>WASM: AccountAssetState.fromBytes(stateBytes)
    WASM-->>UI: AccountAssetState object
    UI->>UI: assertSpendable(record, state)
    UI->>Chain: Query encrypted leg data
    Chain-->>UI: SettlementLegEncrypted
    UI->>Chain: Query account curve tree (leaves, nodes, root)
    Chain-->>UI: Curve tree data
    UI->>WASM: Build account leaf path with root
    WASM-->>UI: AccountLeafPathWithRoot
    UI->>WASM: accountAssetState.receiverAffirmationProof(accountKeys, leafPath, LegRef, encryptedLeg, LegCheck)
    WASM->>WASM: Generate receiver affirmation proof
    WASM-->>UI: ReceiverAffirmationProof object
    UI->>WASM: proof.toHex()
    WASM-->>UI: Proof hex
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.receiverAffirmation(proofHex)
    Chain->>Chain: Verify proof, update affirmation status
    Chain->>Chain: Increment counter (no balance change)
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>WASM: commitPendingState(leafIndex, commitment) / discardPendingState() / keep
    UI->>Storage: Store settled state bytes
    UI-->>User: Affirmed as receiver
```

### Mediator Affirmation Sequence

Mediators use `AccountKeys` directly and don't spend an account asset state, so there is no pending state to commit or discard. The UI treats an included transaction without a dispatch error as success.

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant WASM as WASM
    participant Chain as Polymesh Chain

    User->>UI: Click "Affirm as mediator" or "Reject"
    UI->>Chain: Query encrypted leg data
    Chain-->>UI: SettlementLegEncrypted
    UI->>WASM: accountKeys.mediatorAffirmationProof(LegRef, encryptedLeg, accept, LegCheck)
    Note over UI,WASM: accept=true for affirm, accept=false for reject
    WASM->>WASM: Generate mediator affirmation proof
    WASM-->>UI: MediatorAffirmationProof object
    UI->>WASM: proof.toHex()
    WASM-->>UI: Proof hex
    UI->>Chain: tx.confidentialAssets.mediatorAffirmation(proofHex)
    alt Affirm (accept=true)
        Chain->>Chain: Verify proof, mark mediator as affirmed
    else Reject (accept=false)
        Chain->>Chain: Verify proof, reject settlement
    end
    Chain-->>UI: Transaction finalized
    UI-->>User: Mediator action complete
```

### Receiver Claim Sequence

After settlement execution, the receiver must claim to credit assets to their balance.

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant Storage as Browser Storage
    participant WASM as WASM
    participant Chain as Polymesh Chain

    Note over User,Chain: After settlement is executed
    User->>UI: Click "Claim assets"
    UI->>Storage: Get stored Account Asset state
    Storage-->>UI: State bytes (base64)
    UI->>WASM: AccountAssetState.fromBytes(stateBytes)
    WASM-->>UI: AccountAssetState object
    UI->>UI: assertSpendable(record, state)
    UI->>Chain: Query encrypted leg data
    Chain-->>UI: SettlementLegEncrypted
    UI->>Chain: Query account curve tree (leaves, nodes, root)
    Chain-->>UI: Curve tree data
    UI->>WASM: Build account leaf path with root
    WASM-->>UI: AccountLeafPathWithRoot
    UI->>WASM: accountAssetState.receiverClaimProof(accountKeys, leafPath, LegRef, encryptedLeg, LegCheck)
    WASM->>WASM: Generate claim proof
    WASM-->>UI: ReceiverClaimProof object
    UI->>WASM: proof.toHex()
    WASM-->>UI: Proof hex
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.receiverClaim(proofHex)
    Chain->>Chain: Verify proof
    Chain->>Chain: Credit balance, decrement counter
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>WASM: commitPendingState(leafIndex, commitment) / discardPendingState() / keep
    UI->>Storage: Store settled state bytes
    UI-->>User: Assets claimed
```

### Sender Counter Update Sequence

After settlement execution, the sender can update their counter. This doesn't change their balance but decreases the counter, making future Proof of Balance operations cheaper.

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant Storage as Browser Storage
    participant WASM as WASM
    participant Chain as Polymesh Chain

    Note over User,Chain: After settlement is executed
    User->>UI: Click "Update transaction counter"
    UI->>Storage: Get stored Account Asset state
    Storage-->>UI: State bytes (base64)
    UI->>WASM: AccountAssetState.fromBytes(stateBytes)
    WASM-->>UI: AccountAssetState object
    UI->>UI: assertSpendable(record, state)
    UI->>Chain: Query encrypted leg data
    Chain-->>UI: SettlementLegEncrypted
    UI->>Chain: Query account curve tree (leaves, nodes, root)
    Chain-->>UI: Curve tree data
    UI->>WASM: Build account leaf path with root
    WASM-->>UI: AccountLeafPathWithRoot
    UI->>WASM: accountAssetState.senderCounterUpdateProof(accountKeys, leafPath, LegRef, encryptedLeg, LegCheck)
    WASM->>WASM: Generate counter update proof
    WASM-->>UI: SenderCounterUpdateProof object
    UI->>WASM: proof.toHex()
    WASM-->>UI: Proof hex
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.senderUpdateCounter(proofHex)
    Chain->>Chain: Verify proof
    Chain->>Chain: Decrement counter (no balance change)
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>WASM: commitPendingState(leafIndex, commitment) / discardPendingState() / keep
    UI->>Storage: Store settled state bytes
    UI-->>User: Counter updated
```

### Sender Revert Sequence

A sender who affirmed can revert the affirmation to reclaim the locked amount: on a pending settlement this rejects it ("Cancel transfer", confirmed first), on a rejected one it unlocks the amount ("Revert affirmation"). Before building the proof the app checks on chain that the settlement is pending or rejected and that this account affirmed the leg (`assertRevertable`); the chain refuses the revert after execution.

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant Storage as Browser Storage
    participant WASM as WASM
    participant Chain as Polymesh Chain

    Note over User,Chain: Sender can revert to reclaim locked assets
    User->>UI: Click "Revert affirmation"
    UI->>Storage: Get stored Account Asset state
    Storage-->>UI: State bytes (base64)
    UI->>WASM: AccountAssetState.fromBytes(stateBytes)
    WASM-->>UI: AccountAssetState object
    UI->>UI: assertSpendable(record, state)
    UI->>Chain: Query encrypted leg data
    Chain-->>UI: SettlementLegEncrypted
    UI->>Chain: Query account curve tree (leaves, nodes, root)
    Chain-->>UI: Curve tree data
    UI->>WASM: Build account leaf path with root
    WASM-->>UI: AccountLeafPathWithRoot
    UI->>WASM: accountAssetState.senderRevertAffirmationProof(accountKeys, leafPath, LegRef, encryptedLeg, LegCheck)
    WASM->>WASM: Generate revert proof
    WASM-->>UI: SenderRevertAffirmationProof object
    UI->>WASM: proof.toHex()
    WASM-->>UI: Proof hex
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.senderRevertAffirmation(proofHex)
    Chain->>Chain: Verify proof (pending settlement: reject it)
    Chain->>Chain: Restore balance, decrement counter
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>WASM: commitPendingState(leafIndex, commitment) / discardPendingState() / keep
    UI->>Storage: Store settled state bytes
    UI-->>User: Affirmation reverted - amount reclaimed
```

### Receiver Revert Sequence

A receiver who affirmed can take the affirmation back the same way: on a pending settlement this rejects it ("Reject transfer", confirmed first), on a rejected one it releases the affirmation ("Release affirmation"). The balance doesn't change; the counter goes down by 1.

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant Storage as Browser Storage
    participant Worker as DART Worker
    participant Chain as Polymesh Chain

    User->>UI: Click "Reject transfer", then confirm
    UI->>Storage: Get stored Account Asset state
    UI->>UI: assertSpendable, assertStateCurrent
    UI->>Chain: settlementState, legAffirmationStatus(Receiver) at the best head
    Chain-->>UI: Pending or Rejected, Affirmed (else: refused, nothing built)
    UI->>Chain: Query encrypted leg and account curve tree
    UI->>Worker: receiverRevertAffirmationProof(keys, path, legRef, leg, check)
    Worker-->>UI: Proof hex, state with pending update
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.receiverRevertAffirmation(proofHex)
    Chain->>Chain: Verify proof (pending settlement: reject it), decrement counter
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>Storage: commitPendingState / discardPendingState / keep, then store
    UI-->>User: Affirmation taken back
```

### Instant Affirmation Sequence

When the settlement waits for one affirmation only, and it is this party's, "Affirm and settle now" affirms and executes in one transaction. The proof takes no submitter: a proof submitted on its own takes none.

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer details
    participant Storage as Browser Storage
    participant Worker as DART Worker
    participant Chain as Polymesh Chain

    User->>UI: Click "Affirm and settle now"
    UI->>Storage: Get stored Account Asset state
    UI->>UI: assertSpendable, assertStateCurrent
    UI->>Chain: settlementState, settlementPendingAffirmations, legAffirmationStatus at the best head
    Chain-->>UI: Pending, 1, Pending (else: refused, nothing built)
    UI->>Chain: Query encrypted leg and account curve tree
    UI->>Worker: instantReceiverAffirmationProof(keys, path, legRef, leg, check)
    Worker-->>UI: Proof hex, state with pending update
    UI->>Storage: Store state, flagged pendingUnknown
    UI->>Chain: tx.confidentialAssets.instantReceiverAffirmation(proofHex)
    Chain->>Chain: Verify proof, check it is the last pending affirmation
    Chain->>Chain: Execute the settlement; credit the receiver (counter unchanged)
    Chain-->>UI: AccountStateUpdated(leafIndex, accountCommitment)
    UI->>Storage: commitPendingState / discardPendingState / keep, then store
    UI-->>User: Transfer settled, no claim needed
```

The sender's variant is the same with `instantSenderAffirmationProof` and `instantSenderAffirmation`: the amount leaves the balance and no counter update follows. The parties that affirmed the ordinary way still claim or update their counter. If the transfer changed before inclusion, the chain refuses it (`NotLastPendingAffirmation`): the pending state is discarded and the fee is paid.

### Instant Settlement Sequence

When every key of a new transfer is stored in this browser, "Settle instantly" creates, affirms and executes it in one transaction, `confidentialAssets.executeInstantSettlement`. Every proof in the bundle is built for the signing account (the submitter): the chain refuses the bundle (`InvalidProof`) if another account submits it. The signer need not be a party.

Eligibility (all must hold; the form shows a reason only when every sender and receiver key is local and something else blocks):

| Rule | Condition                                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| E1   | A wallet account is selected to sign.                                                                                                            |
| E2   | Every leg's sender and receiver account key, and every mediator account key of the leg's asset, is a usable key stored here. Auditors need none. |
| E3   | Each sender and receiver has a saved state for the leg's asset with status `ok`, a leaf index, and no action holding it.                         |
| E4   | No `(account, asset)` state fills more than one sender/receiver slot (no self-transfer, no A→B and A→C of one asset).                            |
| E5   | Each sender's balance covers its leg's amount (`0` is valid).                                                                                    |
| E6   | No asset is frozen, and the legs do not exceed `maxSettlementLegs`.                                                                              |

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfer Form
    participant Keys as Key Store
    participant Storage as Browser Storage
    participant Worker as DART Worker
    participant Chain as Polymesh Chain

    User->>UI: Click "Settle instantly"
    UI->>Storage: Lock every party's Account Asset state (all or none)
    UI->>Chain: Asset details (mediators, frozen), state health
    UI->>Worker: settlementProof(legs, submitter = signer)
    Worker-->>UI: Settlement proof, each leg's encrypted bytes
    loop For each distinct key (one password each)
        User->>Keys: Password
        Keys->>Worker: instantSender/ReceiverAffirmationProof(submitter), mediatorAffirmationProof(accept, submitter)
        Worker-->>UI: Proofs, states with pending updates
        Keys->>Keys: Lock the key again
    end
    UI->>Worker: instantSettlementProof(settlement proof, affirmations)
    Worker-->>UI: Bundle hex
    UI->>Storage: Store every party's state, flagged pendingUnknown
    UI->>UI: Check the wallet's selected account is still the submitter (else discard all, nothing is sent)
    UI->>Chain: tx.confidentialAssets.executeInstantSettlement(bundle)
    Chain->>Chain: Verify, create, affirm every leg, execute (counters unchanged)
    Chain-->>UI: AccountStateUpdated per sender and receiver (InstantSender/ReceiverAffirmation, legRef)
    UI->>Storage: Commit each party's update at its leaf / discard all / keep all
    UI-->>User: Settled in one transaction, nothing more to do
```

The sender's balance falls by the amount and the receiver's rises by it; no counter changes, so no claim or counter update follows. After execution the chain prunes the legs: a later claim or counter update fails with "Settlement leg not found". If the chain refuses the bundle, every party's pending state is discarded; if the outcome is unknown, every party's state is kept until the chain shows whether it landed.

### Instant Settlement Across Browsers

When the keys of a transfer are in different browsers, the same one-transaction settlement is built from three files, passed by any channel (copy and paste, or download and open). None of them holds a key, an amount, an asset or a party; they are parsed as untrusted input (2 MiB at most, known fields only).

| File   | From → to                 | Holds                                                                                                   |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------------------- |
| Draft  | Coordinator → every party | The settlement proof (encrypted legs, memo), built for the submitter; the submitter's address           |
| Proofs | Party → coordinator       | The party's instant sender/receiver affirmations and mediator acceptances, built for the same submitter |
| Bundle | Coordinator → submitter   | The bundled `InstantSettlementProof`, when another account submits                                      |

The submitter needs no key of the transfer: it signs, pays the fee and is public as the signer. Every proof is bound to it, so any other signer gets `InvalidProof`. The bundler build of the library cannot verify a proof before submitting: one wrong proof makes the chain refuse the whole bundle, and the refusal does not say which.

```mermaid
sequenceDiagram
    participant C as Coordinator browser
    participant P as Party browser (sender, receiver or mediator)
    participant S as Submitter wallet
    participant Chain as Polymesh Chain

    C->>Chain: Asset details (mediators, frozen)
    C->>C: settlementProof(legs, submitter), keyless
    C-->>P: Draft file
    P->>Chain: settlementState(ref) absent, the proof's asset root still valid
    P->>P: Check my part: scanLegs, decrypt only the key's legs
    P->>P: Lock the state, assertSpendable, assertStateCurrent
    P->>P: instantSender/ReceiverAffirmationProof(submitter), mediatorAffirmationProof(accept, submitter)
    P->>P: Save the state handed over (pendingUnknown, handedOver)
    P-->>C: Proofs file
    C->>C: Place each proof by its leg and role (readInstantProof)
    C->>Chain: Nullifiers unspent, roots valid, ref absent (finalized head)
    C->>C: instantSettlementProof(settlement proof, proofs), keyless
    alt Coordinator is the submitter
        C->>S: Sign executeInstantSettlement(bundle), expectedSigner = submitter
    else Another account submits
        C-->>S: Bundle file, opened and signed in the submitter's browser
    end
    S->>Chain: tx.confidentialAssets.executeInstantSettlement(bundle)
    Chain-->>S: AccountStateUpdated per sender and receiver
    P->>Chain: State check: nullifier spent, pending commitment is a leaf
    P->>P: Commit at the leaf (nothing more to do)
```

Nothing is written before or at signing in the submitting browser. On success each party stored there is committed from its own event. On a refusal, a wallet cancel or an unknown outcome every party stays handed over, so the same proofs can go into another bundle once the wrong one is replaced. A party's handed-over state ends only when the chain shows the transfer, its proof expires, or the party withdraws it (see [A proof handed over to another submitter](#a-proof-handed-over-to-another-submitter)).

---

## Indexer Features

Six features need a polymesh-subquery indexer, version 20.0.0-alpha.5 or later (`VITE_SUBQUERY_URL`): browsing the network's assets, finding the transfers an account is a party to, an asset's activity list, the legs of a finished transfer, the observer view's transfer list and counts, and the console's finished transfers. Two more use it when it is there and fall back to the chain without it: the console's scan of open legs and state recovery. The indexer is sent:

- requests that name no account: the assets, with the Browse network search text; every open or finished leg after the last one read; the transfer list and counts;
- nullifier prefix groups, for the activity list and recovery;
- a finished transfer's ID, when its legs are no longer on chain: automatically in the observer view, and on request in the transfer's details.

Everything else reads the chain only.

The app checks the indexer every 30 seconds (every 5 minutes when it is not usable, and not while the page is hidden): its genesis hash against the node's, its version, the fields these features need, and its last indexed block against the chain's finalized block. The navigation badge shows the result. With no indexer, another network's, an older one or one missing a field, each feature shows why in its place.

> [!IMPORTANT]
> **Truth rule:** the indexer finds things, the chain and the key decide. Nothing read from the indexer is used in a proof, or shown as a balance, until it is checked against the chain or against a commitment the chain stored.

### Finding My Transfers (Leg Scan)

Truth rule: the scan says which legs the key opens; the leg, its affirmations and the action it needs are read again from the chain before any proof.

```mermaid
sequenceDiagram
    participant User
    participant UI as Transfers Page
    participant Storage as Browser Storage
    participant Idx as Indexer
    participant Worker as DART Worker
    participant Chain as Polymesh Chain

    User->>UI: Find my transfers (selected account, unlocked)
    UI->>Storage: Last scan position for (network, account)
    UI->>Chain: Finalized block
    loop Pages of 100, in creation order, after the position
        UI->>Idx: Open legs (pending, executed or rejected settlements), encrypted bytes
        UI->>Worker: scanLegs(key, up to 50 legs)
        Worker-->>UI: Roles the key opens (sender, receiver, mediator index), no amounts
    end
    UI->>Storage: Position (only up to the finalized block), matched legs and roles
    UI-->>User: Found transfers in My Transfers, "Needs my action" hints
    User->>UI: Open a found transfer
    UI->>Chain: Leg, affirmations, settlement state
```

The indexer is asked for every open leg, not for the account's, so it does not learn which legs match. Auditor keys are not tested; a transfer the account only audits is opened by its ID. The scan binds to the account selected when it starts: a result for an account that is no longer selected is dropped.

### Activity for an Asset (History Walk)

Truth rule: a row is shown only after the commitment the indexer reports for it is the one the chain stored at that leaf (`confidentialAssets.accountLeaves`, read from the node), and the update, applied to the account state with its amount, produces exactly that commitment.

```mermaid
sequenceDiagram
    participant User
    participant UI as Asset Details
    participant Idx as Indexer
    participant Worker as DART Worker
    participant Chain as Polymesh Chain

    User->>UI: Show activity (account unlocked)
    UI->>Chain: accountAssetRegistrations(account, asset), accountDid(account)
    UI->>Worker: historyStart(asset, DID, counter 0): state at registration
    UI->>Chain: accountLeaves(saved leaf index), if this device saved one
    UI->>Chain: Otherwise find its commitment among the account leaves (from the tip down)
    loop Batches of 32 upcoming nullifiers
        Worker-->>UI: Next nullifiers of the current state
        UI->>Idx: Updates whose nullifier starts with these 2-byte prefixes
        UI->>Chain: accountLeaves at those updates' leaf indices (one multi-query)
        UI->>UI: Keep the updates whose commitment is the chain's leaf
        UI->>Worker: historyApply(update kind, amount or encrypted leg, new commitment, leaf)
        Worker-->>UI: Row (kind, amount, balance after), or CommitmentMismatch
    end
    UI-->>User: Rows, and how the end compares with the saved state
```

The indexer is never sent the account's key: the registration comes from the chain. Only the 2-byte prefixes of the account's nullifiers are sent; the indexer returns every update in each group, and the browser keeps the one whose nullifier matches. Taken in sequence, these lookups can let the indexer's operator link the account's updates, including future ones, to each other. A mint carries its amount publicly; a transfer's amount is decrypted with the account's key from the indexer's copy of the leg. If an update's commitment is not the chain's leaf, or the update does not produce it, the walk stops there and says so. The dates, the blocks and a leg's other party come from the indexer and are not checked.

The rows are held in memory, and dropped the moment the account is locked, even with the drawer closed or a load running. A load's rows are shown only if the account was still unlocked when its last step returned (`activityScreen.ts`). With a one-operation unlock (no "keep unlocked") the key locks right after that step, so the rows of that load are shown, but not kept: they stay on screen until another key is unlocked or the section closes, and the next load asks for the password again. A walk is kept only up to its last row at or below the finalized block: the next load replays the rows above it, so a row from a block that is later dropped disappears. The walk never changes the saved state: the comparison only points to State health.

The registration's leaf index is public, and is saved on this device once found, and at registration (`registrationLeafStorage.ts`, per network, account and asset). The next load reads that one leaf and uses it only if it holds the derived commitment, so the chain's leaves are searched at most once per account and asset. The saved index goes with the key when the key is deleted. A registration further back than the leaves the search reads (65,536) can't be found, and the list says so.

### A Finalized Transfer's Legs

After a settlement is finalized the chain prunes its legs. The transfer details then offer to decrypt the legs from the indexer's copy, for a party, an auditor or a mediator whose key opens them, and mark them "From the indexer". A leg an auditor or mediator can read but whose amount is over the key's amount limit says so, with "Read without a limit". The request names this one settlement, so the indexer's operator learns that this browser is interested in it. What is shown can't be checked against the chain, which no longer holds the legs.

---

## Observer View

The observer page (`/observer`) shows what anyone can read without a key. It needs the chain connection; the transfer list also needs the indexer. It offers no action and builds no proof.

| Block                    | Read from                     | Reads                                                                                                                                                                                                      |
| ------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account tree             | Chain, at the finalized block | `nextAccountLeafIndex` (the leaf count), `lastCommittedAccountLeafIndex`, `accountCurveTreeHeight`, `accountCurveTreeLastUpdate`                                                                           |
| Asset tree               | Chain, at the finalized block | `nextAssetId` (the asset count), `assetCurveTreeHeight`, `assetCurveTreeLastUpdate`                                                                                                                        |
| Transfer counts and list | Indexer                       | `confidentialSettlements`: one request with a count per status; a page of 25, newest first, filtered by status or not                                                                                      |
| One transfer             | Chain, then the indexer       | `querySettlementDetails` (state, memo, legs, affirmations). A finished transfer's legs are pruned on chain: they come from the indexer's copy, marked so, or are shown as removed when there is no indexer |
| Assets                   | Indexer                       | B10's asset browser, read-only                                                                                                                                                                             |

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Chain
    participant Idx as Indexer
    participant Worker

    User->>UI: Open a transfer
    UI->>Chain: settlementState, memo, legs, affirmations
    alt Legs pruned (finalized)
        UI->>Idx: The transfer's legs (encrypted bytes)
    end
    UI-->>User: Public record: status, memo, legs and their sizes, affirmations; contents "Encrypted"
    opt Viewing as the selected key
        UI->>Worker: scanLegs (the page's legs, in chunks of 50) and decrypt the open transfer's legs
        Worker-->>UI: Amount, asset, sender, receiver for the legs the key opens
        UI-->>User: The same rows, contents filled in, public column unchanged
    end
```

Decrypted values are kept in memory only, and dropped when the view mode, the key or the network changes, or when a kept-unlocked key locks.

## Auditor and Mediator Console

The console (`/oversight`, "Auditing and mediation") lists every open transfer leg the selected key reads as an auditor or mediator, next to what the chain holds for the same leg. A mediator also accepts or rejects its pending legs there. Decryption runs in the worker (`readLegsAsKeyHolder`: `tryDecryptAsMediatorOrAuditor` per leg, with the account public key as `affirmationKey`).

```
bounds        maxAssetId = nextAssetId − 1, read at the finalized hash
              maxAmount  = the key's amount limit (default: the largest supply of its assets)
discover      a leg source, the same request for every user
                indexer:  every leg of Pending, Executed, Rejected settlements, pages of 100
                chain:    settlementLegs.entriesPaged at the finalized hash, pages of 500, bounded
              each chunk of 25 → worker readLegsAsKeyHolder        values stay in memory
confirm       matched open legs (and the ones stored from earlier scans), one batched read at one block:
                settlementLegs(ref, legId)      bytes equal the scanned bytes?
                settlementState(ref)
                legAffirmationStatus(ref, legId, Mediator(index))
show          rows grouped by asset; "Waiting for your decision" on top
act           Accept / Reject → affirmAsMediator (bindSigner) → re-read every shown leg of that transfer
```

Rules:

1. The indexer is asked for every leg of the chosen statuses, never for a key's legs. What matches is decided in the worker.
2. For an open leg, the indexer only says where to look. The row is shown from bytes the chain holds: if the chain's bytes differ from the indexer's, the chain's bytes are decrypted instead and the row says so. Each matched leg is read from the node by its ID, so the node's operator can see which legs were asked for.
3. A leg the chain no longer holds is finalized. It is shown only under "Finished transfers", from the indexer's copy, labelled as not checkable against the chain.
4. Decrypted values (asset ID, amount, party keys) live in memory only (`oversightMemory.ts`) and are dropped the moment the account is no longer the unlocked one, whether or not the page is mounted. A scan's result is shown only if the account was still unlocked at its last step. The device keeps the scan cursor and which open legs matched, with role and index (`polymesh_oversight_scan_<genesis>_<account>`), and the amount limit (`polymesh_oversight_max_amount_<genesis>_<account>`); both go with the key.
5. Every action re-reads the chain first. `affirmSettlementMediator` reads the leg from the chain and passes the asset ID and amount shown as the proof's check, so a leg that differs from what was shown fails with `AssetMismatch` or `AmountMismatch` before anything is sent. A decision is offered only while the chain says the transfer and this mediator are both `Pending`. After a decision every shown leg of that transfer is re-read from the chain, and after a rejection the transfer's other legs leave the decision list at once. The decisions shown keep only the transfer, the leg and accept or reject, and go on a lock or a key change (`mediatorDecisionLog.ts`).
6. The parties' accounts and identities are looked up only when the user asks, per leg ("Look up their accounts"). The lookup sends the leg's two party keys to the node (`queryPartyAccount`), so the node's operator learns which keys were asked about; the row says so beside the button.

| Source            | When                                    | Covers                            | Bound                                                                                        |
| ----------------- | --------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------- |
| Indexer, open     | indexer status `ready`                  | `Pending`, `Executed`, `Rejected` | cursor per network and account; legs above the finalized block are tested but do not move it |
| Indexer, finished | on request ("Scan finished transfers")  | `Finalized`                       | 5,000 legs per run; "Scan more" continues after the last; no stored cursor                   |
| Chain only        | indexer off, unreachable or unsupported | legs the chain still holds (open) | 5,000 legs at one finalized hash, pages of 500; past it the result says it is incomplete     |

Chain-only mode shows no dates and no finished transfers, and says so. A finished transfer can still be opened by its ID in the transfer details.

The amount limit: reading an amount is a search whose time grows with the largest amount searched for, and anyone can create a leg. A leg can even name more than its asset's total supply (`oversight.chain.test.ts` test 5): a balance is proven only at the sender's affirmation, so such a settlement is created but can never execute. A leg over the limit is not hidden: it shows as "Your key can read this leg, but its amount is over the limit", with "Read without a limit". A leg from another client that reveals its asset ID and is over the limit can't be told from a leg the key can't read (library behaviour).

## Guided Demo (Development Only)

The demo lives in `src/dev/demo/` and is loaded only in a development build with an open gate (`decideDemoGate` in `src/services/chainKind.ts`). `plan.ts` turns chain facts and the demo record into the actions still needed; `runner.ts` takes the first, reads the chain again, and repeats. Each walk step reads the settlement first (`walk.ts`) and sends only what the chain does not already show done. Before that it checks the record's anchor block, since a chain restarted with `--tmp` keeps its genesis hash: on a reset chain the demo drops its local data and starts over, as setup does, and the same check runs when the app loads (`syncWithChain`). After it, a step counts as done only when the chain shows it done; a recorded transfer the chain does not have, or one it rejected, keeps the walk on that step with a note. A Web Lock (`ca-demo-run`) keeps two tabs from running it at once.

| Step | Sends                                                                                                            | Signer                 | Skipped when                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------ |
| S1   | `utility.batchAll` of `identity.cddRegisterDidWithCdd` and `balances.transferKeepAlive` (10,000 POLYX) per actor | Alice                  | every actor has an identity                                              |
| S2   | `utility.batchAll` of `identity.addClaim`, the claim the chain requires                                          | Alice                  | each claim is held, or the role needs none                               |
| S3   | – (keys stored in this browser)                                                                                  | –                      | the key is stored                                                        |
| S4   | `confidentialAssets.registerAccounts`, one per actor                                                             | each actor             | the account is registered to that actor's identity (stops if to another) |
| S5   | `confidentialAssets.createAsset` (Demo Bond)                                                                     | Issuer                 | the record's asset exists, is the issuer's, and no holder lost its state |
| S6   | `confidentialAssets.registerAccountAssets` for Issuer, Investor A, Investor B                                    | each                   | a state is saved for the account and asset                               |
| S7   | `confidentialAssets.mintAsset` (10,000.00)                                                                       | Issuer                 | the record marks it done                                                 |
| S8   | `confidentialAssets.executeInstantSettlement` (500.00 to Investor A)                                             | Issuer                 | the record marks it done                                                 |
| W1   | `createSettlement` (125.00, Investor A to Investor B)                                                            | Issuer, no party       | the record has a transfer                                                |
| W4   | `senderAffirmation`                                                                                              | Investor A             | the sender has affirmed                                                  |
| W5   | `receiverAffirmation`                                                                                            | Investor B             | the receiver has affirmed                                                |
| W6   | `mediatorAffirmation` (accept)                                                                                   | Mediator               | the mediator has affirmed                                                |
| W7   | `receiverClaim`, then `senderUpdateCounter`                                                                      | Investor B, Investor A | each side is finalized                                                   |

W2, W3 and W8 only look: the observer page with no key, then with the auditor's key (`selectAndUnlock`), and a side-by-side summary. Keyed steps open one actor's key at a time in the worker (`executeWithStoredKey` with the demo's public password).
