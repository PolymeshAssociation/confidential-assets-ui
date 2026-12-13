/**
 * The guided demo's signer. DEV ONLY: this folder is loaded through `loadDemo`
 * (src/components/demo/loadDemo.ts), which a production build replaces with `null`, and
 * `pnpm check:no-dev-signer` fails a build whose output holds `DEV_SIGNER_MARKER`.
 *
 * It signs with keyring pairs derived in memory, on each page load, from public URIs under the
 * Substrate development phrase. Nothing derived is stored or logged. It never touches the
 * user's wallet: no signing manager, no selected account, no `TransactionProvider`.
 *
 * It refuses to exist without an open demo gate, and before every signature it re-reads the
 * gate from the `api` it signs on (cached per `api` object: a connection can't change chains).
 */

import type { DemoGate } from '@/services/chainKind';
import { readDemoGate } from '@/services/chainKind';
import { isTransactionError } from '@/services/transaction/outcome';
import type {
  SignedInfo,
  TransactionResult,
} from '@/services/transaction/types';
import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { ISubmittableResult } from '@polkadot/types/types';
import type { KeyringPair } from './chain/accounts';
import { devKeyring } from './chain/accounts';
import type { WaitFor } from './chain/tx';
import { sendAs } from './chain/tx';

/** Searched for in the build output by `scripts/check-no-dev-signer.mjs`. */
export const DEV_SIGNER_MARKER = 'ca-demo-dev-signer';

/** The demo's five actors. */
export type DemoRole =
  | 'issuer'
  | 'auditor'
  | 'mediator'
  | 'investorA'
  | 'investorB';

export const DEMO_ROLES: readonly DemoRole[] = [
  'issuer',
  'auditor',
  'mediator',
  'investorA',
  'investorB',
];

/** Each actor's signing URI: a namespace no chain test and no harness uses. */
const DEMO_SIGNING_URIS: Readonly<Record<DemoRole, string>> = {
  issuer: '//ca-demo//issuer',
  auditor: '//ca-demo//auditor',
  mediator: '//ca-demo//mediator',
  investorA: '//ca-demo//investor-a',
  investorB: '//ca-demo//investor-b',
};

type Tx = SubmittableExtrinsic<'promise', ISubmittableResult>;

/** The services' `submitTransaction` shape. */
export type DemoSubmitter = (params: {
  tx: Tx;
  tag: string;
  onSigned?: (info?: SignedInfo) => void;
}) => Promise<TransactionResult>;

/** Thrown when the gate is not open: nothing was signed. */
export class DevSignerRefused extends Error {
  readonly code = 'DevSignerRefused';
  constructor(reason: string) {
    super(`The demo signer refuses to sign here (${reason}).`);
    this.name = 'DevSignerRefused';
  }
}

export interface DevSigner {
  address(role: DemoRole): string;
  submitter(role: DemoRole): DemoSubmitter;
  /** Alice: the demo's onboarding and claim batches only. Resolves at inclusion. */
  aliceSubmitter(): DemoSubmitter;
}

const gateCache = new WeakMap<ApiPromise, Promise<DemoGate>>();

/** The gate of `api`'s chain, read once per `api` object. */
function gateOf(api: ApiPromise, nodeUrl: string): Promise<DemoGate> {
  let gate = gateCache.get(api);
  if (!gate) {
    gate = readDemoGate(api, { devBuild: true, nodeUrl });
    gateCache.set(api, gate);
    // A failed read is not kept: the next signature reads again.
    void gate.then((g) => {
      if (!g.ok) gateCache.delete(api);
    });
  }
  return gate;
}

/** How often a pool refusal (`notSent`, e.g. a nonce clash) is retried for Alice. */
export const ALICE_RETRIES = 3;

/** True for a refusal that sent nothing (a nonce clash with another sender of Alice). */
function isNotSent(e: unknown): boolean {
  return isTransactionError(e) && e.submission.stage === 'notSent';
}

/**
 * Runs `send`, retrying up to `ALICE_RETRIES` times after a random 0.5–2 s pause when the
 * transaction was refused before it was sent. Anything else rejects at once.
 */
export async function withNotSentRetry<T>(
  send: () => Promise<T>,
  pause: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (e) {
      if (attempt >= ALICE_RETRIES || !isNotSent(e)) throw e;
      await pause(500 + Math.random() * 1500);
    }
  }
}

/**
 * The demo signer for `api`. Throws `DevSignerRefused` unless `gate.ok`; each submitter
 * re-checks the gate of `api` before it signs.
 */
export async function createDevSigner(
  api: ApiPromise,
  gate: DemoGate,
  { nodeUrl }: { nodeUrl: string },
): Promise<DevSigner> {
  if (!gate.ok) throw new DevSignerRefused(gate.reason);
  const keyring = await devKeyring();
  const pairs = new Map<DemoRole, KeyringPair>(
    DEMO_ROLES.map((r) => [r, keyring.addFromUri(DEMO_SIGNING_URIS[r])]),
  );
  const alice = keyring.addFromUri('//Alice');

  const guarded =
    (pair: KeyringPair, waitFor: WaitFor): DemoSubmitter =>
    async ({ tx, onSigned }) => {
      const now = await gateOf(api, nodeUrl);
      if (!now.ok) throw new DevSignerRefused(now.reason);
      return sendAs(api, pair, tx, onSigned, waitFor);
    };

  return {
    address: (role) => pairs.get(role)!.address,
    submitter: (role) => guarded(pairs.get(role)!, 'finalized'),
    aliceSubmitter: () => {
      const send = guarded(alice, 'inBlock');
      return (params) => withNotSentRetry(() => send(params));
    },
  };
}
