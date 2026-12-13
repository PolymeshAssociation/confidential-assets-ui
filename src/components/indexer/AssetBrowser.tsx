/**
 * The network's confidential assets, as the indexer lists them: public data only. Registering
 * opens the usual modal, which reads the asset from the chain; nothing from a row reaches a
 * proof.
 */

import { useIndexer } from '@/hooks/useIndexer';
import { ASSET_PAGE_SIZE, useIndexerAssets } from '@/hooks/useIndexerAssets';
import { formatDate } from '@/utils/formatDate';
import { formatBlock } from '@/utils/formatText';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Pagination,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { IconInfoCircle, IconSearch } from '@tabler/icons-react';
import { useState } from 'react';
import { BOUNDARY } from './indexerCopy';
import { IndexerLagNote } from './IndexerLagNote';
import { IndexerUnavailableNote } from './IndexerUnavailableNote';

export function AssetBrowser({
  registeredAssetIds = new Set<string>(),
  onRegister,
  readOnly = false,
  boundary = BOUNDARY.browse,
}: {
  registeredAssetIds?: ReadonlySet<string>;
  onRegister?: (asset: { assetId: string; assetName?: string }) => void;
  /** No Register column (the observer view, which offers no action). */
  readOnly?: boolean;
  /** The boundary line; `BOUNDARY.browse` by default. */
  boundary?: string;
}) {
  const { client, status, refresh } = useIndexer();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { rows, totalCount, loading, error, reload } = useIndexerAssets({
    search,
    page,
  });

  if (!client) {
    return (
      <Stack data-testid="asset-browser">
        <IndexerUnavailableNote
          status={status}
          feature="browse"
          onRetry={() => void refresh()}
        />
      </Stack>
    );
  }

  const pages = Math.max(1, Math.ceil(totalCount / ASSET_PAGE_SIZE));

  return (
    <Card shadow="sm" padding="lg" radius="md" withBorder>
      <Stack gap="md" data-testid="asset-browser">
        <Alert
          color="blue"
          icon={<IconInfoCircle size={16} />}
          data-testid="browse-boundary"
        >
          <Text size="sm">{boundary}</Text>
        </Alert>
        <IndexerLagNote status={status} />
        <TextInput
          placeholder="Name, symbol or asset ID"
          aria-label="Search assets"
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(1);
          }}
          rightSection={loading ? <Loader size={14} /> : null}
          data-testid="asset-browser-search"
        />
        {error ? (
          <Alert color="red" title="The indexer did not answer">
            <Text size="sm">
              The asset list could not be loaded ({error}). You can still
              register with an asset ID.
            </Text>
            <Button size="xs" variant="default" mt="xs" onClick={reload}>
              Retry
            </Button>
          </Alert>
        ) : !loading && rows.length === 0 ? (
          <Text c="dimmed" ta="center" py="lg">
            No confidential asset matches.
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table striped highlightOnHover verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>ID</Table.Th>
                  <Table.Th>Name</Table.Th>
                  <Table.Th>Symbol</Table.Th>
                  <Table.Th>Decimals</Table.Th>
                  <Table.Th>Total supply</Table.Th>
                  <Table.Th>Registered accounts</Table.Th>
                  <Table.Th>Mediators</Table.Th>
                  <Table.Th>Created</Table.Th>
                  {!readOnly && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((row) => {
                  const id = String(row.assetId);
                  const registered = registeredAssetIds.has(id);
                  return (
                    <Table.Tr key={id} data-testid={`browse-row-${id}`}>
                      <Table.Td>
                        <Text size="sm" ff="monospace">
                          {id}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" lineClamp={1} maw={220}>
                          {row.name || '(no name)'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{row.symbol || '–'}</Text>
                      </Table.Td>
                      <Table.Td>{row.decimals}</Table.Td>
                      <Table.Td>
                        {formatAmount(row.totalSupply, row.decimals)}
                      </Table.Td>
                      <Table.Td>{row.holderCount}</Table.Td>
                      <Table.Td>{row.mediatorCount}</Table.Td>
                      <Table.Td>
                        <Tooltip
                          label={`Block ${formatBlock(row.createdBlock)}`}
                        >
                          <Text size="sm">{formatDate(row.createdAtMs)}</Text>
                        </Tooltip>
                      </Table.Td>
                      {!readOnly && (
                        <Table.Td>
                          {registered ? (
                            <Badge color="teal">Registered</Badge>
                          ) : (
                            <Button
                              size="xs"
                              variant="light"
                              onClick={() =>
                                onRegister?.({
                                  assetId: id,
                                  assetName: row.name ?? undefined,
                                })
                              }
                              data-testid={`browse-register-${id}`}
                            >
                              Register
                            </Button>
                          )}
                        </Table.Td>
                      )}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        <Group justify="space-between" wrap="wrap">
          <Text size="xs" c="dimmed">
            {BOUNDARY.browseNames}
          </Text>
          {pages > 1 && (
            <Pagination
              total={pages}
              value={page}
              onChange={setPage}
              size="sm"
            />
          )}
        </Group>
      </Stack>
    </Card>
  );
}
