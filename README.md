# Polymesh Confidential Assets UI

A frontend application for managing **confidential assets** on the Polymesh blockchain, and a reference implementation of [`@polymesh/dart-wasm`](#dart-wasm-package) v1 (DART v1). Balances and transfer amounts stay hidden on a public chain; auditors and mediators see what they are entitled to; every state change is proven with a zero-knowledge proof generated in the browser.

## Features

- **Wallet Integration**: Connect via Polymesh Wallet or other Polkadot-compatible wallet extensions
- **Identity Management**: DID creation and testnet onboarding
- **Confidential Account Keys**: 24-word BIP-39 recovery phrase, account index (one phrase, many accounts), password-encrypted DART key files; import from phrase, key file or secret key
- **Accounts from One Phrase**: "Add account" on a key makes the next account of its recovery phrase (typed again, never stored), proves the phrase matches the key, and can look up which of the phrase's accounts are already registered on chain
- **On-Chain Registration**: Register confidential accounts and register for assets on the blockchain
- **Asset Operations**: Create confidential assets with metadata, mediators and auditors (and the role claims the network requires, if any)
- **Minting**: Mint exact `bigint` amounts to registered confidential accounts
- **Privacy-Preserving Transfers**: Multi-leg settlements with sender, receiver and mediator affirmations, claims, counter updates and reverts; zero-amount legs; hidden counterparties labelled "Hidden"; a "What the chain sees" panel on every transaction and leg, showing its public record and what is not in it
- **Safe Account State**: Every proof's pending state is committed, discarded or kept according to the transaction's outcome
- **State Recovery**: A lost or outdated account asset state is rebuilt from the key and the chain, within named limits, and checked against chain storage at one finalized block before it is saved; the indexer only speeds it up
- **Zero-Knowledge Proofs**: All sensitive operations generate ZK proofs via WASM cryptography in the browser; the navigation shows the running DART library version
- **Observer View**: The public record, read without a wallet or a key: the account and asset tree sizes, every transfer with its status, memo, legs and their sizes (from the indexer, or from the chain by transfer ID), and the assets with their supply. With a key selected, the same rows show what that key can decrypt, side by side with the public record
- **Auditor and Mediator Console**: Every leg a key can read, and a mediator's pending decisions
- **Guided Demo** (`pnpm dev` and a local `--dev` chain only): five scripted actors set up an asset and walk one transfer through the observer, auditor and party views (Guides → Guided demo)

> 📖 For detailed workflow diagrams and sequence charts, see [Workflow Documentation](docs/WORKFLOWS.md)

---

## Tech Stack

| Category             | Technology                                                                              |
| -------------------- | --------------------------------------------------------------------------------------- |
| **Framework**        | React 19 + TypeScript + Vite 7                                                          |
| **UI Library**       | Mantine v8 with light/dark theme support                                                |
| **Blockchain**       | Polymesh chain v8.2.1, Polymesh SDK v32 (beta) + Polkadot.js API                        |
| **Wallet**           | Polymesh Browser Extension Signing Manager                                              |
| **GraphQL**          | Plain `fetch` to a polymesh-subquery v20.0.0-alpha.5+ indexer (`src/services/indexer/`) |
| **Routing**          | React Router v7                                                                         |
| **Cryptography**     | Rust/WASM DART v1 prover (`@polymesh/dart-wasm` 1.0.0-beta.1)                           |
| **State Management** | React Context API                                                                       |

---

## DART WASM Package

The cryptography comes from [`@polymesh/dart-wasm`](https://www.npmjs.com/package/@polymesh/dart-wasm) on npm, on a `~1.0.0-beta.1` range (later 1.0.0 betas are expected; the lockfile pins the exact build). `pnpm install` picks it up; there is nothing else to set up. The bundler build loads itself on import (no `init()` call). Things to know when reading the code:

- Every 64-bit value (balances, amounts, leaf indices) is a `bigint`. Records in localStorage store them as decimal strings.
- Errors are `DartWasmError` with a stable `code`; the code matches on `code`, never on the message.
- Proofs are sent to the chain as `0x` hex (`proof.toHex()`).
- Keys, saved states, proofs and encrypted legs from the pre-v1 build don't work in v1. Pre-v1 key records are shown as unsupported; pre-v1 states as "Saved state from an older version" with a Remove action.
- After a state-changing transaction the UI reads the `ConfidentialAssets.AccountStateUpdated` event and follows the commit/discard/keep rule in [WORKFLOWS.md](docs/WORKFLOWS.md#account-state-commit-discard-or-keep).

---

## Project Structure

```
src/
├── App.tsx                    # Routes, navigation (NAV_ITEMS) and the app shell
├── components/                # React components, by feature
│   ├── activity/              # An asset's activity list
│   ├── asset-admin/           # Freeze and unfreeze; change auditors and mediators
│   ├── chain/                 # "What the chain sees" panels and chain records
│   ├── common/                # Shared pieces: confirmations, steppers, section labels
│   ├── CreateAssetModal/      # Multi-step asset creation wizard
│   ├── demo/                  # The guarded entry to the guided demo (loadDemo.ts)
│   ├── indexer/               # Indexer status, notes and the asset browser
│   ├── key/                   # Key cards and table, add account, public key export
│   ├── observer/              # The observer view
│   ├── oversight/             # The auditor and mediator console
│   ├── recovery/              # Account state recovery
│   ├── roles/                 # Role requirements and role claims
│   ├── settlement/            # Transfer dialogs, list, details, drafts and the scan
│   ├── status/                # Status and role badges
│   └── ...                    # Key, asset and wallet dialogs
├── config/                    # Environment, explorer, password rules, UI style choices
├── constants/                 # Asset field limits and the fields of each template
├── context/                   # React context providers
│   ├── asset/                 # Assets: create, register, mint, administration
│   ├── chain-record/          # This session's chain records
│   ├── confidential-key/      # Confidential keys: unlock, lock, select
│   ├── indexer/               # Indexer client and status
│   ├── modal/                 # Wallet, signing key and account dialogs
│   ├── notification/          # Notifications
│   ├── polymesh/              # SDK connection, wallet accounts
│   ├── settlement/            # Transfers: create, affirm, claim, decrypt
│   ├── theme/                 # Light/dark theme
│   └── transaction/           # Transaction submission
├── data/guides/               # In-app guides
├── dev/                       # Dev-only signer and guided demo (never in a build)
│   ├── chain/                 # Dev chain helpers (accounts, identities, assets, roles)
│   └── demo/                  # The guided demo
├── hooks/                     # React hooks
├── pages/                     # Home, keys, assets, transfers, observer, oversight, guides
├── services/                  # Logic without React
│   ├── confidential/          # Keys, proofs, account state, scans, recovery
│   │   └── settlement/        # Transfer creation, instant settlement, drafts
│   ├── indexer/               # polymesh-subquery client and queries
│   ├── session/               # In-memory state bound to the unlocked key
│   ├── storage/               # localStorage stores
│   ├── transaction/           # Submit, events and outcomes
│   └── onboarding.ts          # DID and test token provisioning
├── test/                      # Shared test fakes and the chain test pool
├── theme/                     # Mantine theme
├── types/                     # TypeScript type definitions
├── utils/                     # Pure helpers
└── workers/                   # The DART worker: secret keys live here
```

---

## Getting Started

### Prerequisites

- Node.js 22 or later (`@polymesh/dart-wasm` declares `engines.node >= 22`, and the unit tests load it in Node)
- pnpm (the version in `package.json` `packageManager`)
- A Polymesh-compatible wallet (Polymesh Wallet or Polkadot.js extension)
- A Polymesh **v8.2.1** node (spec 8002010).
- Optional: a **polymesh-subquery v20.0.0-alpha.5 or later** indexer (`VITE_SUBQUERY_URL`). Some features need it: browsing the network's assets, finding the transfers you are a party to, an asset's activity list, the legs of a finished transfer (the chain removes them), the Observer view's transfer list and counts, and the console's finished transfers. Two more read it when it is there and work without it: the console's scan of open legs (without it, the legs chain storage holds, up to a limit) and state recovery (without it, the chain's own events, more slowly). What the app sends the indexer:
  - requests that name no account: the assets, with the text typed in the Browse network search; every open or finished leg after the last one this browser read; the list of transfers and their counts;
  - groups of account updates, by the first two bytes of their nullifier (activity list and recovery). These do not name the account, but whoever runs the indexer can see which groups one browser asks for;
  - a transfer's ID, for a finished transfer whose legs the chain has removed: automatically when the Observer view opens it, and when you choose to decrypt its legs in the transfer's details.

  It never sends a key, a balance or an amount. The app checks the indexer's network (genesis hash), version and schema, and how far it is behind the chain's finalized block; the status badge in the navigation shows the result. With no indexer, an older one (v19 misses confidential data), or one of another network, the features that need it show a note in their place and everything else works: balances, transfers the chain still holds (opened by ID) and every proof read the chain, never the indexer.

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd confidential-assets-ui

# Install dependencies
pnpm install

# Copy environment configuration
cp .env.example .env
```

### Development

```bash
# Start development server
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

### Local Dev Chain

To run everything locally, start a Polymesh v8.2.1 dev chain in Docker:

```bash
docker run -d --name polymesh-dev-8.2.1 -p 9944:9944 \
  polymeshassociation/polymesh:8.2.1-testnet-debian \
  --dev --tmp --rpc-external --rpc-cors all --rpc-methods unsafe
```

The `--dev` chain has the usual dev accounts (Alice, Bob, ...); Alice is the trusted claim issuer, so she can add the `DART:AssetCreator`, `DART:Auditor` and `DART:Mediator` role claims the dev chain requires to create assets. `--tmp` means the chain starts empty on every restart.

Point the UI at the dev chain, and at a polymesh-subquery v20 indexer that indexes it if you want the indexer features (see the polymesh-subquery project for its setup):

```bash
VITE_POLYMESH_NODE_URL=ws://localhost:9944 \
VITE_SUBQUERY_URL=http://localhost:3001/graphql \
pnpm dev
```

### Guided Demo

The guided demo (Guides → "Guided demo") runs only under `pnpm dev`, against a local `--dev` chain at `localhost`. It signs with its own development accounts (`//ca-demo//issuer`, `//ca-demo//auditor`, `//ca-demo//mediator`, `//ca-demo//investor-a`, `//ca-demo//investor-b`, derived from the public development phrase), never with your wallet. Its confidential keys come from recovery phrases committed in `src/dev/demo/actors.ts`: they are public, and the app refuses them on any other chain.

- **Set the stage** reads the chain first and sends only what is missing: identities and POLYX for the five actors, the role claims the chain requires, the five keys in this browser, their account registrations, the asset "Demo Bond" (DBOND), its registrations, a mint and an issue to Investor A. A second run sends nothing. Its record (public values only) is kept under `polymesh_demo_<genesis hash>` in `localStorage`; on a restarted `--tmp` chain the demo notices and starts over.
- **Follow one transfer** sends 125.00 DBOND from Investor A to Investor B, created by the issuer's account (no party to it), and shows it on the observer page with no key, as the auditor, and as each party.
- **Alice** signs at most two transactions per chain lifetime: one batch of identities and funding, one batch of the role claims the chain requires (built from the claim it stores). The demo never uses `sudo`, never changes role requirements, and adds claims only to its own identities. Alice's nonce is shared with the chain tests' global setup: don't start the demo's setup while a `pnpm test:chain` run is starting.

The dev-only signer never ships. It lives in `src/dev/`, reached only through one guarded dynamic import (`src/components/demo/loadDemo.ts`, behind `import.meta.env.DEV`); a lint rule forbids importing `src/dev` anywhere else; and `pnpm check:no-dev-signer` (run in CI after the build, and in the Pages deploy on the output it publishes) fails if the built `dist/` contains the signer's marker, a `//ca-demo` URI or a demo phrase. At run time the signer re-checks, before every signature, that the chain is a development chain with the dev runtime, not a known public network, at a local node, with Alice holding an identity.

### Tests

```bash
# Unit tests (Vitest); the real WASM library runs under Node
pnpm test

# Integration tests against a dev chain (files matching *.chain.test.ts)
pnpm test:chain

# Against another node
CHAIN_TEST_NODE_URL=ws://my-node:9944 pnpm test:chain

# Only the chain test files affected by changes since a git ref (and uncommitted changes)
pnpm test:chain:changed develop
pnpm test:chain:changed HEAD~1
```

`pnpm test:chain` is not part of `pnpm test`. It needs a `--dev` chain (default `ws://localhost:9944`), and reads only `CHAIN_TEST_NODE_URL`, never `VITE_POLYMESH_NODE_URL` from `.env`. The indexer tests (`indexerDiscovery.chain.test.ts`) also need a polymesh-subquery v20 indexer of that chain at `CHAIN_TEST_INDEXER_URL` (default `http://localhost:3001/graphql`, never `VITE_SUBQUERY_URL`); without one they skip themselves and log why.

How the chain tests run:

- A global setup (`src/test/chain/globalSetup.ts`) runs once before any file. As Alice, the dev chain's CDD provider and claim issuer, it creates a pool of funded accounts with identities and role claims, in two `utility.batchAll` transactions, then gives each slot's `fee` member an AssetCreator claim that has already expired, in a third (if the chain refuses it, the pool is still made and the test that needs it skips itself). The accounts are derived from a seed made for the run, so runs share no nonces or identities. Each gets `CHAIN_TEST_FUNDING` POLYX (default 10,000), and after the last file the global teardown sends what is left back to Alice. A run killed before its teardown (Ctrl-C, SIGTERM) skips it; the pool is recorded in `node_modules/.cache/chain-tests/pools.json`, and the next run's global setup returns its POLYX first. So a run costs Alice only its fees.
- The pool has one slot per worker: `CHAIN_TEST_SLOTS` (default 6) sets both. Files run in parallel, and each signs only with its worker's slot (`takeSlot()` in `src/test/chain/slot.ts`). No file signs as Alice.
- Setup transactions wait until they are in a block. Transactions through the app's own submit path (`signAndWatch`) still wait for finality, as the app does.
- `pnpm test:chain:changed <ref>` passes the ref to Vitest's `--changed`. It runs the chain test files that import, directly or not, a file changed since `<ref>` (`git diff <ref>...HEAD`), staged or unstaged. With no ref, only uncommitted changes count.

Also: `pnpm typecheck`, `pnpm lint`, `pnpm format`.

### Production Build

```bash
# Build for production
pnpm build

# Preview production build
pnpm preview

# Check that the build holds no dev-only signer
pnpm check:no-dev-signer
```

---

## User Journeys

### 1. Onboarding

1. **Connect wallet**: Select and authorize a wallet (Polymesh Wallet, Subwallet, Polkadot.js etc.)
2. **Select Signing Key**: Choose an account/key from the connected wallet
3. **Create Identity** (if needed): Request a DID and test POLYX

### 2. Confidential Account Management

Confidential accounts consist of an **account key** (for sender/receiver operations and mediator affirmations) and an **encryption key** (for encrypting legs, also identifies mediators/auditors).

- **Generate**: Create a 24-word recovery phrase, confirm it, and derive the keys for an account index. The phrase is never stored.
- **Import**: From the recovery phrase (with optional BIP-39 passphrase and account index), a DART key file, or a secret key hex
- **Add account**: Another account of a key's recovery phrase: the next free account number, or accounts found registered on chain
- **Export**: Download the stored DART key file (`<name>.dart.json`), still encrypted with its password
- **Unlock/Lock**: Open the key file with its password and hold the keys in WASM memory for operations
- **Register Account**: Link confidential account to your DID on-chain

### 3. Asset Management

- **Create asset**: Multi-step wizard for asset creation with metadata, auditors and mediators (at least one). If the network requires role claims, the creator needs its asset creator claim and each auditor and mediator its role's claim, from a trusted issuer; the wizard reads the requirements and claims from the chain, shows each check, and does not submit a creation the chain would refuse
- **Register for asset**: Register your confidential account to hold a specific asset
- **Mint tokens**: Mint tokens to your registered confidential account (issuer only)
- **Freeze / Unfreeze**: The owner freezes an asset so that no new transfer of it can be built; transfers created before the freeze still complete, and minting, registration and key changes still work. Proofs built on a tree root from before the freeze are accepted for up to the network's maximum root age (`maxAssetCurveTreeRootAge`; 24 hours on the dev chain and the public testnet). An asset frozen by the network (Root) is shown as such and only Root can unfreeze it. Everyone sees the frozen state and who froze it
- **Change Auditors and Mediators**: The owner replaces the asset's whole list of auditor and mediator keys; Review shows what is added, removed and kept, and the role checks the chain will make on every key in the new list. Existing transfers keep the auditors and mediators they were created with

### 4. Settlements (Transfers)

- **Create Settlement**: Define multi-leg transfers with sender, receiver, asset, and amount (zero allowed)
- **Decrypt**: Roles (sender, receiver, mediator, auditor) come from decrypting each leg; a hidden counterparty shows as "Hidden"
- **Affirm Settlement**: All parties (sender, receiver, mediators) must affirm; a mediator can reject
- **Claim/Finalize**: Receiver claims assets, sender updates counter after execution; after a rejection, a sender who affirmed reverts
- **Settle Instantly**: When every party's key is stored in the browser, one transaction creates, affirms and executes the transfer, bound to the signing account; nothing follows
- **Settle with Proofs from Other People**: A shared draft collects each party's proofs from its own browser, then one account, which needs no key of the transfer, submits them in one transaction

### 5. Observer View, Console, Recovery and Demo

The observer view, the auditor and mediator console, state recovery and the guided demo are described under [Features](#features), in the in-app guides, and in [WORKFLOWS.md](docs/WORKFLOWS.md).

---

## Security Considerations

> ⚠️ This application is intended for **development and testing** on devnet/testnet environments.

### Key Security Features

| Feature                | Implementation                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| **Encrypted Storage**  | Keys stored as DART key files, encrypted with a password-derived key (scrypt)             |
| **No Phrase Storage**  | The recovery phrase is shown once and never stored                                        |
| **Memory Protection**  | Private keys exist only in WASM memory when unlocked; key objects are cleared after use   |
| **Auto-Lock**          | Keys automatically cleared on page refresh/close and when switching confidential accounts |
| **Password Protected** | Unlock, export, change password and delete require the key file password                  |

### ⚠️ Important Warnings

> [!CAUTION]
> **Unencrypted Asset State Storage**
>
> Account asset state (including your confidential asset balances) is stored **unencrypted** in browser localStorage. Anyone with access to your browser's developer tools can view this data.

> [!CAUTION]
> **Data Loss Risk - Do Not Clear Browser Storage**
>
> Clearing your browser's localStorage will **delete**:
>
> - All confidential account key files (recoverable from the 24-word recovery phrase for accounts created from a phrase, or from an exported key file)
> - All account asset states (balances and counters)
>
> **Back up the 24-word recovery phrase.** It restores the keys. From a key, the UI can rebuild a lost asset state from the chain (Assets → Recover), with or without an indexer, but not in every case: not updates made before the chain published account-update events (on the testnet, account leaves 0 to 289), not history the node has pruned when no indexer serves it, not a registration made with a counter other than 0, and not one more than 65,536 account leaves back. Do not clear storage while you hold balances unless Verify state (Keys page) has just verified them.

---

## Environment Variables

Copy `.env.example` to `.env` and configure:

```bash
# Polymesh Node RPC URL
# Testnet: wss://testnet-rpc.polymesh.live
# Mainnet: wss://mainnet-rpc.polymesh.network
VITE_POLYMESH_NODE_URL=wss://testnet-rpc.polymesh.live

# SubQuery GraphQL Endpoint
# Optional. Browsing assets, finding your transfers and activity lists need a
# polymesh-subquery v20.0.0-alpha.5 or later indexer of the same network; they switch
# themselves off with an older one (v19 misses confidential data) or none.
# Local v20 indexer: http://localhost:3001/graphql
# Testnet/Mainnet: use an endpoint that runs polymesh-subquery v20 or later
# (check that the URLs below run v20; older indexers will not work with this UI).
# Testnet: https://testnet-graphql.polymesh.live
# Mainnet: https://mainnet-graphql.polymesh.network
VITE_SUBQUERY_URL=https://testnet-graphql.polymesh.live

# Onboarding Service URL (for requesting test DIDs and tokens)
VITE_ONBOARDING_URL=

# Blockchain Explorer URL Template
# Supports variables: {blockNumber}, {blockHash}, {extrinsicHash}, {extrinsicId}
# Examples:
# - https://staging-app.polymesh.dev/#/explorer/query/{blockNumber}
# - https://polymesh.subscan.io/block/{blockNumber}
VITE_EXPLORER_URL=

# Password Validation Configuration
# Minimum password length (default: 12)
VITE_MIN_PASSWORD_LENGTH=12

# Enable breach checking via Have I Been Pwned API (default: true)
VITE_ENABLE_BREACH_CHECK=true
```

---

## Wallet Support

**Supported wallets:**

- Polymesh Wallet (recommended)
- Subwallet
- Polkadot.js extension
- Other Polkadot-compatible wallets

> [!NOTE]
> **Custom Network Configuration**
>
> When connecting to testnet or custom networks, you may need to:
>
> 1. Add a custom network in your wallet using the target chain's RPC endpoint
> 2. Upload chain metadata to your wallet to enable clear signing of transactions
>
> Refer to your wallet's documentation for specific instructions.

---

## Documentation

- [Workflow Documentation](docs/WORKFLOWS.md) - Detailed flowcharts and sequence diagrams for all user journeys

---

## License

See [LICENSE](LICENSE) for details.
