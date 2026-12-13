import { useModal } from '@/hooks/useModal';
import { usePolymesh } from '@/hooks/usePolymesh';
import { shortenHex } from '@/utils/shortenHex';
import { Button, Group, Loader, Stack, Text } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { Identicon } from './Identicon';

export function SigningKeySelectionButton() {
  const { selectedAccount, accountBalance, isAccountLoading } = usePolymesh();
  const { openKeySelectionModal } = useModal();

  return (
    <>
      {!selectedAccount ? (
        <Button
          onClick={openKeySelectionModal}
          variant="subtle"
          color="gray"
          p="xs"
          styles={{
            root: { height: 'auto' },
          }}
        >
          Select a key
        </Button>
      ) : (
        <Button
          onClick={openKeySelectionModal}
          variant="subtle"
          color="gray"
          p="xs"
          styles={{
            root: { height: 'auto' },
          }}
        >
          <Group gap="xs" wrap="nowrap">
            <Stack gap={0} align="flex-end" visibleFrom="sm" maw={200} miw={0}>
              <Text
                size="xs"
                c="dimmed"
                fw={700}
                style={{ maxWidth: '100%' }}
                truncate="end"
              >
                {isAccountLoading ? (
                  <Loader size="xs" />
                ) : accountBalance ? (
                  `${accountBalance.free.toFormat(2)} POLYX`
                ) : (
                  '0.00 POLYX'
                )}
              </Text>
              <Text
                size="sm"
                fw={500}
                lh={1}
                style={{ maxWidth: '100%' }}
                truncate="end"
              >
                {selectedAccount.name ||
                  shortenHex(selectedAccount.address, { head: 6, tail: 4 })}
              </Text>
            </Stack>
            <Identicon address={selectedAccount.address} size="32px" />
            <IconChevronDown size="1rem" style={{ opacity: 0.5 }} />
          </Group>
        </Button>
      )}
    </>
  );
}
