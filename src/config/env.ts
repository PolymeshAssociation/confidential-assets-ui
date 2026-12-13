/** Build-time settings read from the environment (`.env`, the Docker image's placeholders). */

/** The chain node the app connects to (`VITE_POLYMESH_NODE_URL`); `''` when unset. */
export const NODE_URL: string = import.meta.env.VITE_POLYMESH_NODE_URL ?? '';

/**
 * `VITE_SUBQUERY_URL` as given. `resolveIndexerUrl` (services/indexer/indexerClient.ts) decides
 * whether it names a usable indexer.
 */
export const SUBQUERY_URL_RAW: string | undefined = import.meta.env
  .VITE_SUBQUERY_URL;
