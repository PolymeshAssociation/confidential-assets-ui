#!/usr/bin/env node
/**
 * Fails when a build output holds any trace of the dev-only signer (src/dev): its marker, the
 * demo's signing URI prefix, or the first four words of a demo recovery phrase. This is what
 * catches a build made with NODE_ENV=development, where `import.meta.env.DEV` is true.
 *
 * Usage: node scripts/check-no-dev-signer.mjs [dir]   (default: dist)
 *
 * The Substrate development phrase itself is not searched for: @polkadot/keyring may ship it
 * in any build.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(process.argv[2] ?? path.join(ROOT, 'dist'));

/** The demo phrases, read from their one source file (`src/dev/demo/actors.ts`). */
function demoPhraseStarts() {
  const file = path.join(ROOT, 'src/dev/demo/actors.ts');
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const starts = [];
  for (const m of text.matchAll(/PHRASE_[A-Z_]+\s*=\s*\n?\s*'([a-z ]+)'/g)) {
    const words = m[1].trim().split(/\s+/);
    if (words.length >= 12) starts.push(words.slice(0, 4).join(' '));
  }
  if (starts.length === 0) {
    throw new Error(
      `No demo phrase found in ${file}: the check would miss them.`,
    );
  }
  return starts;
}

const NEEDLES = ['ca-demo-dev-signer', '//ca-demo', ...demoPhraseStarts()];

function* files(d) {
  for (const name of readdirSync(d)) {
    const p = path.join(d, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else yield p;
  }
}

let stat;
try {
  stat = statSync(dir);
} catch {
  console.error(`check-no-dev-signer: ${dir} does not exist. Build first.`);
  process.exit(2);
}
if (!stat.isDirectory()) {
  console.error(`check-no-dev-signer: ${dir} is not a folder.`);
  process.exit(2);
}

const found = [];
let count = 0;
for (const file of files(dir)) {
  count += 1;
  const text = readFileSync(file).toString('latin1');
  for (const needle of NEEDLES) {
    if (text.includes(needle)) {
      found.push(`${path.relative(dir, file)}: "${needle.slice(0, 24)}"`);
    }
  }
}

if (found.length > 0) {
  console.error(
    'check-no-dev-signer: the dev-only signer is in the build output:',
  );
  for (const f of found) console.error(`  ${f}`);
  process.exit(1);
}
console.log(
  `check-no-dev-signer: ${count} files in ${path.relative(ROOT, dir) || dir}, no trace of the dev-only signer (${NEEDLES.length} patterns).`,
);
