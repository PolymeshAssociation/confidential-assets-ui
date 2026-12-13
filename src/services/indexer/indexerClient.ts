/**
 * A minimal GraphQL client for the polymesh-subquery indexer, over plain `fetch`.
 *
 * It knows GraphQL and nothing about keys. It runs in the browser and in Node (chain tests),
 * and an integrator can copy it as it is. The query functions (`queries.ts`) take the
 * one-method `IndexerClient` interface, so another transport (another GraphQL client, say) can replace this one
 * in one file.
 *
 * The indexer is never the source of truth for an account's state: see `docs/WORKFLOWS.md`.
 */

/** The stable codes of an `IndexerError`. Match on `code`, never on the message. */
export type IndexerErrorCode =
  | 'Unreachable'
  | 'Timeout'
  | 'Http'
  | 'GraphQL'
  | 'Malformed';

/** A failed indexer request, or a response the app can't use. */
export class IndexerError extends Error {
  readonly code: IndexerErrorCode;
  /** The HTTP status, for `Http`. */
  readonly status?: number;
  constructor(code: IndexerErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'IndexerError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/** True for an `IndexerError` (also one made by another copy of this module). */
export function isIndexerError(e: unknown): e is IndexerError {
  return (
    e !== null &&
    typeof e === 'object' &&
    (e as { name?: unknown }).name === 'IndexerError' &&
    typeof (e as { code?: unknown }).code === 'string'
  );
}

/** The codes after which the endpoint itself may be down: the status check is run again. */
export function isTransportFailure(e: unknown): boolean {
  return (
    isIndexerError(e) &&
    (e.code === 'Unreachable' || e.code === 'Timeout' || e.code === 'Http')
  );
}

/** What the query functions need from a transport. */
export interface IndexerClient {
  query<T>(
    document: string,
    variables?: Record<string, unknown>,
    opts?: { signal?: AbortSignal },
  ): Promise<T>;
}

/** Placeholders that a build or a container leaves when no URL was given. */
const PLACEHOLDERS: ReadonlySet<string> = new Set([
  // Dockerfile's default.
  'VITE_SUBQUERY_URL_NOT_SET',
  // replace-env-var-placeholders.sh, before and after its first step.
  '__VITE_SUBQUERY_URL__',
  '${VITE_SUBQUERY_URL}',
]);

/**
 * The indexer URL to use, or `null` when none is set: undefined, blank, a placeholder of the
 * Docker image, or not an `http:`/`https:` URL.
 */
export function resolveIndexerUrl(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const value = raw.trim();
  if (!value || PLACEHOLDERS.has(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return value;
}

export interface CreateIndexerClientOptions {
  url: string;
  fetchImpl?: typeof fetch;
  /** How long a request may take before it fails with `Timeout`. */
  timeoutMs?: number;
}

function isAbort(e: unknown): boolean {
  return (
    e !== null &&
    typeof e === 'object' &&
    (e as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * A client that POSTs `{query, variables}` as JSON to `url`, with no credentials and no other
 * headers. A response with an `errors` array is an error even when it also has `data`: partial
 * data is never used. A request the caller aborts rejects with the abort itself.
 */
export function createIndexerClient({
  url,
  fetchImpl = (...args) => fetch(...args),
  timeoutMs = 15_000,
}: CreateIndexerClientOptions): IndexerClient {
  return {
    async query<T>(
      document: string,
      variables?: Record<string, unknown>,
      opts?: { signal?: AbortSignal },
    ): Promise<T> {
      const callerSignal = opts?.signal;
      callerSignal?.throwIfAborted();
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      const onCallerAbort = () => controller.abort(callerSignal?.reason);
      callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
      try {
        let response: Response;
        try {
          response = await fetchImpl(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'omit',
            body: JSON.stringify({
              query: document,
              variables: variables ?? {},
            }),
            signal: controller.signal,
          });
        } catch (e) {
          if (callerSignal?.aborted) throw callerSignal.reason ?? e;
          if (timedOut) {
            throw new IndexerError(
              'Timeout',
              `The indexer did not answer within ${timeoutMs} ms.`,
            );
          }
          if (isAbort(e)) throw e;
          throw new IndexerError(
            'Unreachable',
            `The indexer could not be reached: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
        if (!response.ok) {
          throw new IndexerError(
            'Http',
            `The indexer answered HTTP ${response.status}.`,
            response.status,
          );
        }
        let body: unknown;
        try {
          body = await response.json();
        } catch (e) {
          if (callerSignal?.aborted) throw callerSignal.reason ?? e;
          if (timedOut) {
            throw new IndexerError(
              'Timeout',
              `The indexer did not answer within ${timeoutMs} ms.`,
            );
          }
          throw new IndexerError(
            'Malformed',
            'The indexer answered with something that is not JSON.',
          );
        }
        const { data, errors } = (body ?? {}) as {
          data?: unknown;
          errors?: unknown;
        };
        if (Array.isArray(errors) && errors.length > 0) {
          const first = errors[0] as { message?: unknown };
          throw new IndexerError(
            'GraphQL',
            typeof first?.message === 'string'
              ? first.message
              : 'The indexer refused the query.',
          );
        }
        if (data === null || data === undefined || typeof data !== 'object') {
          throw new IndexerError(
            'Malformed',
            'The indexer answered without data.',
          );
        }
        return data as T;
      } finally {
        clearTimeout(timer);
        callerSignal?.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}
