import { TruncatedKey } from '@/components/TruncatedKey';
import { formatDate, formatDateTime } from '@/utils/formatDate';
import { Box, Group, Table, Text, Tooltip } from '@mantine/core';
import { KeyActions } from './KeyActions';
import { KeyDerivation } from './KeyDerivation';
import { KeyStatusBadges } from './KeyStatusBadges';
import classes from './KeyTable.module.css';
import {
  LEGACY_OPACITY,
  selectable,
  type KeyListHandlers,
  type KeyListItem,
} from './keyListItem';

/** The keys as a table: a click on a row selects its key. */
export function KeyTable({
  items,
  handlers,
}: {
  items: readonly KeyListItem[];
  handlers: KeyListHandlers;
}) {
  return (
    <Box style={{ overflowX: 'auto' }}>
      <Table striped highlightOnHover withTableBorder withColumnBorders>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Alias</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th>Registered to</Table.Th>
            <Table.Th>Account public key</Table.Th>
            <Table.Th>Encryption public key</Table.Th>
            <Table.Th>Created</Table.Th>
            <Table.Th
              className={classes.actions}
              style={{ textAlign: 'right' }}
            >
              Actions
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((item, i) => (
            <KeyTableRow
              key={item.key.publicKey}
              item={item}
              striped={i % 2 === 0}
              handlers={handlers}
            />
          ))}
        </Table.Tbody>
      </Table>
    </Box>
  );
}

function KeyTableRow({
  item,
  striped,
  handlers,
}: {
  item: KeyListItem;
  /** Mantine stripes the odd rows (the 1st, 3rd…): the pinned Actions cell matches. */
  striped: boolean;
  handlers: KeyListHandlers;
}) {
  const { key, selected } = item;
  const rowBg = selected
    ? 'var(--mantine-primary-color-light)'
    : striped
      ? 'var(--table-striped-color)'
      : undefined;
  return (
    <Table.Tr
      bg={selected ? 'var(--mantine-primary-color-light)' : undefined}
      data-selected={selected || undefined}
      style={{
        ...(rowBg ? { '--key-row-bg': rowBg } : {}),
        cursor: selectable(item) ? 'pointer' : 'default',
        opacity: key.legacy ? LEGACY_OPACITY : undefined,
      }}
      onClick={() => {
        if (!selected) handlers.select(key);
      }}
    >
      <Table.Td>
        <Text fw={600} size="sm">
          {key.alias}
        </Text>
        {!key.legacy && <KeyDerivation account={key.account} compact />}
      </Table.Td>
      <Table.Td>
        <Group gap={4}>
          <KeyStatusBadges item={item} compact />
        </Group>
      </Table.Td>
      <Table.Td>
        {key.registeredDid ? (
          <TruncatedKey value={key.registeredDid} />
        ) : key.registrationCheckFailed || key.registeredDid === undefined ? (
          // A failed lookup, or none yet: not known to be unregistered.
          <Text size="sm" c="dimmed">
            Not checked
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            Not registered
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <TruncatedKey value={key.publicKey} />
      </Table.Td>
      <Table.Td>
        {key.encryptionPublicKey ? (
          <TruncatedKey value={key.encryptionPublicKey} />
        ) : (
          <Text size="sm" c="dimmed">
            N/A
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Tooltip label={formatDateTime(key.createdAt)}>
          <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
            {formatDate(key.createdAt)}
          </Text>
        </Tooltip>
      </Table.Td>
      <Table.Td className={classes.actions}>
        <KeyActions item={item} handlers={handlers} variant="subtle" />
      </Table.Td>
    </Table.Tr>
  );
}
