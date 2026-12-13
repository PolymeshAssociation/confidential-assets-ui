import { SCAN_CHUNK } from './legChunks';
/**
 * The role scan of a list page in key mode, sent to the worker in chunks. Pure and tested.
 *
 * A public page can hold any number of legs, and the worker takes at most `MAX_SCAN_LEGS` per
 * `scanLegs` call. Each chunk is sent on its own; a chunk that fails marks its legs as unread
 * (`ScanFailed`) and the rest go on, so a page the scan can't read never stops the open
 * transfer's decryption, which runs in the same keyed operation.
 */

/** One `scanLegs` result, as the worker gives it. */
export type ScanOutcome =
  | { ok: true; role?: 'Sender' | 'Receiver'; mediatorIndex?: number }
  | { ok: false; code: string };

/** One `scanLegs` call: the results come back in the order the legs were sent. */
export type ScanChunk = (
  legs: Uint8Array[],
) => Promise<{ results: readonly ScanOutcome[] }>;

/** The code of a leg whose chunk the worker refused or failed. */
export const SCAN_FAILED = 'ScanFailed';

/** One result per leg, in order, whatever happened to its chunk. */
export async function scanPageLegs(
  legs: readonly Uint8Array[],
  scan: ScanChunk,
  chunkSize: number = SCAN_CHUNK,
): Promise<ScanOutcome[]> {
  const out: ScanOutcome[] = [];
  for (let start = 0; start < legs.length; start += chunkSize) {
    const chunk = legs.slice(start, start + chunkSize);
    let results: readonly ScanOutcome[] | null = null;
    try {
      results = (await scan(chunk)).results;
    } catch {
      results = null;
    }
    for (let i = 0; i < chunk.length; i++) {
      out.push(results?.[i] ?? { ok: false, code: SCAN_FAILED });
    }
  }
  return out;
}
