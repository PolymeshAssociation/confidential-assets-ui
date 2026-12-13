import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const KEY_RULE_IGNORES = [
  'src/workers/**',
  'src/services/confidential/dartDirect.ts',
  'src/test/**',
  '**/__tests__/**',
];

/** The only files that may import the dev-only signer (src/dev). */
const DEV_SIGNER_ALLOWED = ['src/dev/**', 'src/components/demo/loadDemo.ts'];

const KEY_PATHS = [
  {
    name: '@polymesh/dart-wasm',
    importNames: [
      'AccountKeys',
      'MasterSeed',
      'EncryptionKeyPair',
      'DecryptedKeyFile',
      'decryptKeyFile',
      'encryptKeyFile',
      'generateMnemonic',
    ],
    message:
      'Secret keys live in the worker: use DartApi (src/services/confidential/dartApi.ts).',
  },
];

const KEY_PATTERNS = [
  {
    group: [
      '@polymesh/dart-wasm/web',
      '@polymesh/dart-wasm/web/*',
      '@polymesh/dart-wasm/web?*',
      '@polymesh/dart-wasm?*',
    ],
    message:
      'The web build is loaded only by the worker entry (src/workers/dart.worker.ts), and the library is imported without a query suffix.',
  },
  {
    group: [
      '**/workers/dartHandler',
      '**/dartHandler.*',
      '**/dartDirect',
      '**/dartDirect.*',
      '**/dart.worker',
      '**/dart.worker.*',
      // Vite query suffixes (`?worker`, `?url`, `?raw`): `?` matches any one character.
      '**/dartHandler?*',
      '**/dartDirect?*',
      '**/dart.worker?*',
    ],
    message:
      'The handler and the direct transport hold keys on the calling thread, and the worker entry is started only by its client: the page uses dartWorker (src/services/confidential/dartWorkerClient.ts).',
  },
  {
    group: ['@/test', '@/test/*', '**/test/*', '**/test/**'],
    message: 'Test helpers make keys on the calling thread: tests only.',
  },
];

const DEV_SIGNER_PATTERN = {
  group: ['@/dev', '@/dev/*', '@/dev/**', '**/dev/*', '**/dev/**'],
  message:
    'The dev-only signer is loaded only through loadDemo (src/components/demo/loadDemo.ts), so that a production build leaves it out.',
};

const KEY_SYNTAX = [
  {
    selector:
      // esquery ends a regex at its first slash, so `.` stands for the path separator.
      'ImportExpression[source.type="Literal"][source.value=/dart-wasm|dartHandler|dartDirect|dart[.]worker|[@.].test(.|$)/]',
    message:
      'No import() of the library, the handler, the direct transport or test helpers in page code: keys live in the worker.',
  },
  {
    selector: 'ImportExpression[source.type!="Literal"]',
    message:
      'import() in page code takes a string literal, so that the key boundary can be checked.',
  },
];

const DEV_SIGNER_SYNTAX = {
  selector:
    'ImportExpression[source.type="Literal"][source.value=/[@.].dev(.|$)/]',
  message:
    'The dev-only signer is loaded only by loadDemo (src/components/demo/loadDemo.ts).',
};

/** Layers point one way: utils, types, config ← services ← hooks, context ← components, pages. */
const LAYERED = [
  'src/services/**/*.{ts,tsx}',
  'src/utils/**/*.{ts,tsx}',
  'src/types/**/*.{ts,tsx}',
  'src/config/**/*.{ts,tsx}',
];

const LAYER_PATTERN = {
  group: [
    '@/context',
    '@/context/**',
    '@/hooks',
    '@/hooks/**',
    '@/components',
    '@/components/**',
    '@/pages',
    '@/pages/**',
    // A relative import of the folder itself (`../components`, its index barrel) as well as of a
    // module inside it.
    '**/context',
    '**/hooks',
    '**/components',
    '**/pages',
    '**/context/**',
    '**/hooks/**',
    '**/components/**',
    '**/pages/**',
  ],
  message:
    'Services, utils, types and config sit below the React layers: they import no context, hook, component or page.',
};

/**
 * What page code (components, pages) may take from the worker protocol module: its types and
 * the account-index rule (`MAX_ACCOUNT_INDEX` and `isValidAccountIndex`), so that the worker
 * and the key forms check one rule. Neither holds worker code or keys; a name added here must
 * not either.
 */
const PROTOCOL_IMPORT = {
  allowTypeImports: true,
  allowImportNames: ['MAX_ACCOUNT_INDEX', 'isValidAccountIndex'],
  message:
    'Page code takes only types and constants from the worker protocol (src/workers/dartProtocol.ts); worker calls go through dartWorker (src/services/confidential/dartWorkerClient.ts).',
};

/** The demo signs with its own accounts: never the user's wallet or the app's transaction flow. */
const DEV_NO_WALLET_PATTERN = {
  group: [
    '**/TransactionProvider*',
    '**/TransactionContext*',
    '**/useTransaction',
    '**/useTransaction.*',
  ],
  message:
    "The guided demo signs with its own dev accounts: it never uses the user's wallet or the app's transaction flow.",
};
const DEV_NO_WALLET_SYNTAX = {
  selector:
    'Identifier[name=/^(signingManager|selectedAccount|TransactionContext|TransactionProvider|useTransaction)$/]',
  message:
    "The guided demo signs with its own dev accounts: it never uses the user's wallet or the app's transaction flow.",
};

export default defineConfig([
  globalIgnores(['dist', 'vendor', '.playwright-mcp', '.superpowers']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs['recommended-latest'],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.browser,
    },
  },
  {
    // Secret keys live in the DART worker: the page never imports the key classes, nor a
    // module that can make keys on the main thread (the handler, the direct transport, the
    // test helpers), statically or with import(). The dev-only signer (src/dev) is reached
    // only through src/components/demo/loadDemo.ts.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [...KEY_RULE_IGNORES, ...DEV_SIGNER_ALLOWED],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: KEY_PATHS, patterns: [...KEY_PATTERNS, DEV_SIGNER_PATTERN] },
      ],
      'no-restricted-syntax': ['error', ...KEY_SYNTAX, DEV_SIGNER_SYNTAX],
    },
  },
  {
    // As above, plus the layering rule. This block repeats the key-boundary lists: a later
    // block's options for a rule replace the earlier ones for the files it matches.
    files: LAYERED,
    ignores: [...KEY_RULE_IGNORES, ...DEV_SIGNER_ALLOWED],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: KEY_PATHS,
          patterns: [...KEY_PATTERNS, DEV_SIGNER_PATTERN, LAYER_PATTERN],
        },
      ],
    },
  },
  {
    // Page code and the worker protocol: types and constants only (`PROTOCOL_IMPORT`). A
    // separate rule from the key boundary's `no-restricted-imports`, so that neither replaces
    // the other's options.
    files: ['src/components/**/*.{ts,tsx}', 'src/pages/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          // `**/workers/dartProtocol` matches `@/workers/dartProtocol` and the relative paths;
          // `.*` the same with an extension (`dartProtocol.ts`).
          patterns: [
            {
              group: ['**/workers/dartProtocol', '**/workers/dartProtocol.*'],
              ...PROTOCOL_IMPORT,
            },
          ],
        },
      ],
    },
  },
  {
    // The dev-only signer and its one guarded entry: the key rules, without the dev boundary.
    files: DEV_SIGNER_ALLOWED,
    ignores: KEY_RULE_IGNORES,
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: KEY_PATHS, patterns: KEY_PATTERNS },
      ],
      'no-restricted-syntax': ['error', ...KEY_SYNTAX],
    },
  },
  {
    // src/dev, as above, and away from the user's wallet.
    files: ['src/dev/**/*.{ts,tsx}'],
    ignores: KEY_RULE_IGNORES,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: KEY_PATHS,
          patterns: [...KEY_PATTERNS, DEV_NO_WALLET_PATTERN],
        },
      ],
      'no-restricted-syntax': ['error', ...KEY_SYNTAX, DEV_NO_WALLET_SYNTAX],
    },
  },
  {
    // The worker's modules stay small and independent of the page: relative imports and the
    // library only.
    files: ['src/workers/**/*.ts'],
    ignores: ['src/workers/__tests__/**', 'src/workers/dart.worker.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/*', '@polkadot/*', '../*', '../**'],
              message:
                'Worker modules import only modules in src/workers and @polymesh/dart-wasm.',
            },
            {
              group: ['@polymesh/dart-wasm/web', '@polymesh/dart-wasm/web/*'],
              message:
                'The web build is loaded only by the worker entry (src/workers/dart.worker.ts).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/workers/dart.worker.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/*', '@polkadot/*', '../*', '../**'],
              message:
                'Worker modules import only modules in src/workers and @polymesh/dart-wasm.',
            },
          ],
        },
      ],
    },
  },
]);
