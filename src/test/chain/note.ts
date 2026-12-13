// Kept apart from `indexer.ts`, so that a chain-only test can use it without loading the indexer.

/**
 * A line writer to stderr, which the chain run's log keeps, each line tagged `[tag]`: for
 * measurements a chain test reports.
 */
export function reportNote(tag: string): (line: string) => void {
  return (line) => void process.stderr.write(`[${tag}] ${line}\n`);
}
