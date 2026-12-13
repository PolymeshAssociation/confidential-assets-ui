import { Table } from '@mantine/core';
import type { ReactNode } from 'react';

/** One party of a settled transfer: who, a second column (role or leg), the new balance. */
export interface PartyBalanceRow {
  key: string;
  party: ReactNode;
  detail: ReactNode;
  balance: ReactNode;
}

/** Who has which new balance after a settlement this browser saw through. */
export function PartyBalancesTable({
  headings,
  rows,
}: {
  /** The party, detail and balance column headings. */
  headings: readonly [string, string, string];
  rows: readonly PartyBalanceRow[];
}) {
  const [party, detail, balance] = headings;
  return (
    <Table.ScrollContainer minWidth={360}>
      <Table verticalSpacing={4} fz="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{party}</Table.Th>
            <Table.Th>{detail}</Table.Th>
            <Table.Th ta="right">{balance}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <Table.Tr key={row.key}>
              <Table.Td>{row.party}</Table.Td>
              <Table.Td>{row.detail}</Table.Td>
              <Table.Td ta="right">{row.balance}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}
