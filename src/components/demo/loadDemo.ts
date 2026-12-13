/**
 * The one way into the dev-only code (src/dev). In a production build `import.meta.env.DEV` is
 * replaced by `false`, the branch is removed and no chunk is emitted for src/dev; the build
 * check (`pnpm check:no-dev-signer`) confirms it on the output.
 */
export const loadDemo = import.meta.env.DEV ? () => import('@/dev') : null;
