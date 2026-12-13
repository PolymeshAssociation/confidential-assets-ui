/**
 * The key boundary in `eslint.config.js`: page code can't reach the key classes, directly or
 * through a module that makes keys on the calling thread. Each probe is linted as if it were a
 * file at `filePath`, with the repo's real config.
 */

import { ESLint } from 'eslint';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const eslint = new ESLint({ cwd: ROOT });

const PAGE = 'src/pages/Probe.tsx';
const WORKER = 'src/workers/probe.ts';
const SERVICE = 'src/services/probe.ts';

/** The rule ids reported for `code` as the file `file`. */
async function rulesFor(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, {
    filePath: path.join(ROOT, file),
  });
  return result.messages.map((m) => m.ruleId ?? m.message);
}

/** The `no-restricted-imports` messages reported for `code` as the file `file`. */
async function restrictedImports(
  code: string,
  file: string,
): Promise<string[]> {
  const [result] = await eslint.lintText(code, {
    filePath: path.join(ROOT, file),
  });
  return result.messages
    .filter((m) => m.ruleId === 'no-restricted-imports')
    .map((m) => m.message);
}

describe('lint key boundary', () => {
  it.each([
    ["import { AccountKeys } from '@polymesh/dart-wasm';", 'a key class'],
    ["import * as lib from '@polymesh/dart-wasm';", 'the namespace'],
    ["import init from '@polymesh/dart-wasm/web';", 'the web build'],
    ["import { newKeys } from '@/test/keys';", 'the test helpers'],
    ["import { newKeys } from '../test/keys';", 'the test helpers, relative'],
    [
      "import { createDartHandler } from '@/workers/dartHandler';",
      'the handler',
    ],
    [
      "import { createDartHandler } from '../workers/dartHandler';",
      'the handler, relative',
    ],
    [
      "import { createDirectDart } from '@/services/confidential/dartDirect';",
      'the direct transport',
    ],
    [
      "export { createDirectDart } from '@/services/confidential/dartDirect';",
      'a re-export of the direct transport',
    ],
    [
      "import { createDartHandler } from '@/workers/dartHandler.ts';",
      'the handler, with .ts',
    ],
    [
      "import { createDartHandler } from '../workers/dartHandler.js';",
      'the handler, with .js',
    ],
    [
      "import { createDirectDart } from '@/services/confidential/dartDirect.ts';",
      'the direct transport, with .ts',
    ],
    [
      "import { createDirectDart } from '../services/confidential/dartDirect.js';",
      'the direct transport, with .js',
    ],
    ["import '@/workers/dart.worker';", 'the worker entry'],
    ["import '../workers/dart.worker.ts';", 'the worker entry, with .ts'],
    [
      "import W from '@/workers/dart.worker?worker';",
      'the worker entry as a Vite worker',
    ],
    [
      "import W from '../workers/dart.worker.ts?worker';",
      'the worker entry with .ts as a Vite worker',
    ],
    [
      "import H from '@/workers/dartHandler?raw';",
      'the handler with a query suffix',
    ],
    [
      "import D from '@/services/confidential/dartDirect.ts?url';",
      'the direct transport with a query suffix',
    ],
    ["import W from '@polymesh/dart-wasm/web?url';", 'the web build with ?url'],
    ["import L from '@polymesh/dart-wasm?worker';", 'the library with ?worker'],
  ])('refuses %s in page code (%s)', async (code) => {
    expect(await rulesFor(`${code}\n`, PAGE)).toContain(
      'no-restricted-imports',
    );
  });

  it.each([
    "void import('@polymesh/dart-wasm').then((m) => m.decryptKeyFile);",
    "void import('@/workers/dartHandler');",
    "void import('../services/confidential/dartDirect');",
    "void import('@/test/keys');",
    "void import('@/workers/dart.worker.ts');",
    "void import('@/workers/dartHandler.js');",
    "const name = 'x'; void import(name);",
  ])('refuses %s in page code', async (code) => {
    expect(await rulesFor(`${code}\n`, PAGE)).toContain('no-restricted-syntax');
  });

  it('allows the keyless library imports and import() of other modules in page code', async () => {
    const code = [
      "import { AccountAssetState } from '@polymesh/dart-wasm';",
      "import { dartWorker } from '@/services/confidential/dartWorkerClient';",
      'export const used = [AccountAssetState, dartWorker];',
      "export const later = () => import('./Other');",
      '',
    ].join('\n');
    const reported = (await rulesFor(code, PAGE)).filter(
      (r) => r === 'no-restricted-imports' || r === 'no-restricted-syntax',
    );
    expect(reported).toEqual([]);
  });

  it.each([
    "import { x } from '../services/confidential/dartApi';",
    "import { x } from '@/services/confidential/dartApi';",
    "import { ApiPromise } from '@polkadot/api';",
  ])('refuses %s in a worker module', async (code) => {
    expect(await rulesFor(`${code}\nexport { x };\n`, WORKER)).toContain(
      'no-restricted-imports',
    );
  });

  it('refuses a services file both a React-layer import and a key class', async () => {
    const code = [
      "import { useTransaction } from '@/hooks/useTransaction';",
      "import { TransactionContext } from '@/context/transaction';",
      "import { AccountKeys } from '@polymesh/dart-wasm';",
      'export const used = [useTransaction, TransactionContext, AccountKeys];',
      '',
    ].join('\n');
    const messages = await restrictedImports(code, SERVICE);
    expect(messages).toHaveLength(3);
    expect(
      messages.filter((m) => m.includes('below the React layers')),
    ).toHaveLength(2);
    expect(
      messages.filter((m) => m.includes('live in the worker')),
    ).toHaveLength(1);
  });
});

describe('lint layering and the dev-signer boundary', () => {
  const LOWER = [
    'src/services/probe.ts',
    'src/utils/probe.ts',
    'src/types/probe.ts',
    'src/config/probe.ts',
  ];

  it.each(LOWER)(
    'refuses the React layers, a key class, the handler and the dev signer in %s',
    async (file) => {
      const code = [
        "import { useX } from '@/hooks/useX';",
        "import { X } from '../components';",
        "import { Y } from '../../pages';",
        "import { AccountKeys } from '@polymesh/dart-wasm';",
        "import { createDartHandler } from '@/workers/dartHandler';",
        "import { demo } from '@/dev/demo';",
        'export const used = [useX, X, Y, AccountKeys, createDartHandler, demo];',
        '',
      ].join('\n');
      const messages = await restrictedImports(code, file);
      expect(messages).toHaveLength(6);
      expect(
        messages.filter((m) => m.includes('below the React layers')),
      ).toHaveLength(3);
      expect(
        messages.filter((m) => m.includes('live in the worker')),
      ).toHaveLength(1);
      expect(
        messages.filter((m) => m.includes('started only by its client')),
      ).toHaveLength(1);
      expect(
        messages.filter((m) => m.includes('dev-only signer')),
      ).toHaveLength(1);
    },
  );

  it.each([
    "import { demo } from '@/dev/demo';",
    "import { demo } from '../dev/demo';",
  ])('refuses %s in page code', async (code) => {
    const messages = await restrictedImports(
      `${code}\nexport const used = demo;\n`,
      PAGE,
    );
    expect(messages).toEqual([expect.stringContaining('dev-only signer')]);
  });
});

describe('lint page imports of the worker protocol', () => {
  /** The `@typescript-eslint/no-restricted-imports` rule ids reported for `code` in page code. */
  async function protocolRefusals(code: string, file = PAGE) {
    return (await rulesFor(code, file)).filter(
      (r) => r === '@typescript-eslint/no-restricted-imports',
    );
  }

  it.each([
    "import type { DartOps } from '@/workers/dartProtocol';\nexport type Used = DartOps;\n",
    "import { MAX_ACCOUNT_INDEX, isValidAccountIndex } from '@/workers/dartProtocol';\nexport const used = [MAX_ACCOUNT_INDEX, isValidAccountIndex];\n",
    "import { MAX_ACCOUNT_INDEX } from '../workers/dartProtocol';\nexport const used = MAX_ACCOUNT_INDEX;\n",
  ])('allows types and the account-index rule: %s', async (code) => {
    expect(await protocolRefusals(code)).toEqual([]);
  });

  it.each([
    "import { toWireError } from '@/workers/dartProtocol';\nexport const used = toWireError;\n",
    "import { isNamedCodeError } from '../../workers/dartProtocol';\nexport const used = isNamedCodeError;\n",
    "import * as protocol from '@/workers/dartProtocol';\nexport const used = protocol;\n",
    "import { toWireError } from '@/workers/dartProtocol.ts';\nexport const used = toWireError;\n",
  ])('refuses other values: %s', async (code) => {
    expect(await protocolRefusals(code)).toEqual([
      '@typescript-eslint/no-restricted-imports',
    ]);
    expect(
      await protocolRefusals(code, 'src/components/key/Probe.tsx'),
    ).toEqual(['@typescript-eslint/no-restricted-imports']);
  });
});
