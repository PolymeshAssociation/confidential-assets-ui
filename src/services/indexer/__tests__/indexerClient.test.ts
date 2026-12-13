import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IndexerError,
  createIndexerClient,
  isIndexerError,
  isTransportFailure,
  resolveIndexerUrl,
} from '../indexerClient';

const URL_ = 'http://localhost:3001/graphql';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e,
  );
  expect(isIndexerError(e)).toBe(true);
  return (e as IndexerError).code;
}

describe('resolveIndexerUrl', () => {
  it.each([
    undefined,
    '',
    '  ',
    'VITE_SUBQUERY_URL_NOT_SET',
    '__VITE_SUBQUERY_URL__',
    '${VITE_SUBQUERY_URL}',
    'ftp://x',
    'not a url',
  ])('%j is no URL', (raw) => {
    expect(resolveIndexerUrl(raw)).toBeNull();
  });

  it('returns an http or https URL unchanged', () => {
    expect(resolveIndexerUrl(URL_)).toBe(URL_);
    expect(resolveIndexerUrl('https://testnet-graphql.polymesh.live')).toBe(
      'https://testnet-graphql.polymesh.live',
    );
  });
});

describe('createIndexerClient', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('posts the query and variables as JSON, with no credentials', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: { a: 1 } }));
    const client = createIndexerClient({ url: URL_, fetchImpl });
    await expect(
      client.query('query Q($x: Int) { a }', { x: 2 }),
    ).resolves.toEqual({ a: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(URL_);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual({
      query: 'query Q($x: Int) { a }',
      variables: { x: 2 },
    });
  });

  it('fails Unreachable when fetch throws', async () => {
    const client = createIndexerClient({
      url: URL_,
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(await codeOf(client.query('{ a }'))).toBe('Unreachable');
  });

  it('fails Http with the status on a non-2xx answer', async () => {
    const client = createIndexerClient({
      url: URL_,
      fetchImpl: async () => new Response('bad gateway', { status: 502 }),
    });
    const e = await client.query('{ a }').catch((e: unknown) => e);
    expect(e).toBeInstanceOf(IndexerError);
    expect((e as IndexerError).code).toBe('Http');
    expect((e as IndexerError).status).toBe(502);
    expect(isTransportFailure(e)).toBe(true);
  });

  it('fails GraphQL on an errors array, also next to data', async () => {
    const errorsOnly = createIndexerClient({
      url: URL_,
      fetchImpl: async () =>
        jsonResponse({ errors: [{ message: 'Cannot query field "x"' }] }),
    });
    const e = await errorsOnly.query('{ x }').catch((e: unknown) => e);
    expect((e as IndexerError).code).toBe('GraphQL');
    expect((e as IndexerError).message).toBe('Cannot query field "x"');
    expect(isTransportFailure(e)).toBe(false);

    const partial = createIndexerClient({
      url: URL_,
      fetchImpl: async () =>
        jsonResponse({ data: { a: 1 }, errors: [{ message: 'partial' }] }),
    });
    expect(await codeOf(partial.query('{ a }'))).toBe('GraphQL');
  });

  it('fails Malformed without data', async () => {
    const client = createIndexerClient({
      url: URL_,
      fetchImpl: async () => jsonResponse({}),
    });
    expect(await codeOf(client.query('{ a }'))).toBe('Malformed');
    const notJson = createIndexerClient({
      url: URL_,
      fetchImpl: async () => new Response('<html>', { status: 200 }),
    });
    expect(await codeOf(notJson.query('{ a }'))).toBe('Malformed');
  });

  it('fails Timeout when no answer comes within timeoutMs', async () => {
    vi.useFakeTimers();
    const fetchImpl = (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });
    const client = createIndexerClient({
      url: URL_,
      fetchImpl,
      timeoutMs: 1000,
    });
    const pending = codeOf(client.query('{ a }'));
    await vi.advanceTimersByTimeAsync(1001);
    expect(await pending).toBe('Timeout');
  });

  it("rejects with the caller's abort, not an IndexerError", async () => {
    const fetchImpl = (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });
    const client = createIndexerClient({ url: URL_, fetchImpl });
    const controller = new AbortController();
    const pending = client
      .query('{ a }', {}, { signal: controller.signal })
      .catch((e: unknown) => e);
    const reason = new DOMException('user left', 'AbortError');
    controller.abort(reason);
    const e = await pending;
    expect(isIndexerError(e)).toBe(false);
    expect(e).toBe(reason);

    // Already aborted: nothing is sent.
    const spy = vi.fn(fetchImpl);
    const again = createIndexerClient({ url: URL_, fetchImpl: spy });
    await expect(
      again.query('{ a }', {}, { signal: controller.signal }),
    ).rejects.toBe(reason);
    expect(spy).not.toHaveBeenCalled();
  });
});
