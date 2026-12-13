import { TruncatedKey } from '@/components/TruncatedKey';
import { SessionChainRecords } from '@/components/chain';
import { DemoKeyRefusedNote } from '@/components/demo/DemoKeyBadge';
import { RoleRequirementNote } from '@/components/roles';
import { formatDateTime } from '@/utils/formatDate';
import {
  Anchor,
  Button,
  Card,
  Divider,
  Group,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconChecklist } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AddAccountAction, KeyActions } from './KeyActions';
import { KeyDerivation } from './KeyDerivation';
import { KeyStatusBadges } from './KeyStatusBadges';
import {
  LEGACY_OPACITY,
  selectable,
  type KeyListHandlers,
  type KeyListItem,
} from './keyListItem';

/**
 * A key as a card: a click selects it; its badges and actions; its keys and derivation; this
 * session's transactions; "Verify state" (selected key only) and "Add account".
 */
export function KeyCard({
  item,
  handlers,
  verify,
}: {
  item: KeyListItem;
  handlers: KeyListHandlers;
  verify: {
    /** The chain is connected. */
    available: boolean;
    loading: boolean;
    run: () => void;
  };
}) {
  const { key, selected, refused, roleRequirements } = item;
  return (
    <Card
      withBorder
      padding="md"
      shadow="sm"
      style={{
        borderColor: selected
          ? 'var(--mantine-primary-color-filled)'
          : undefined,
        borderWidth: selected ? 2 : undefined,
        cursor: selectable(item) ? 'pointer' : 'default',
        opacity: key.legacy ? LEGACY_OPACITY : undefined,
      }}
      onClick={() => {
        if (!selected) handlers.select(key);
      }}
    >
      <Stack gap="sm">
        {/* Header */}
        <Group justify="space-between" align="flex-start">
          <div style={{ flex: 1 }}>
            <Group gap="xs" mb={4}>
              <Text fw={600} size="lg">
                {key.alias}
              </Text>
            </Group>
            <Group gap="xs">
              <KeyStatusBadges item={item} />
            </Group>
            <DemoKeyRefusedNote publicKey={key.publicKey} refused={refused} />
            {selected && (
              <Anchor
                component={Link}
                to="/oversight"
                size="xs"
                data-testid="key-oversight-link"
                onClick={(e) => e.stopPropagation()}
              >
                Legs this key reads as an auditor or mediator
              </Anchor>
            )}
          </div>
          <KeyActions item={item} handlers={handlers} variant="light" />
        </Group>

        <Divider />

        {/* Key Details */}
        <Stack gap="xs">
          {key.registeredDid && (
            <Detail label="Registered to">
              <TruncatedKey value={key.registeredDid} />
              {selected && roleRequirements && (
                <Stack gap={6} mt={6}>
                  {(['Auditor', 'Mediator'] as const).map(
                    (role) =>
                      roleRequirements[role] && (
                        <div key={role}>
                          <Text size="xs" fw={500}>
                            {role} role
                          </Text>
                          <RoleRequirementNote
                            requirement={roleRequirements[role]}
                          />
                        </div>
                      ),
                  )}
                </Stack>
              )}
            </Detail>
          )}

          <Detail label="Account key">
            <TruncatedKey value={key.publicKey} />
          </Detail>

          {key.encryptionPublicKey && (
            <Detail label="Encryption key">
              <TruncatedKey value={key.encryptionPublicKey} />
            </Detail>
          )}

          {!key.legacy && (
            <Detail label="Derivation">
              <KeyDerivation account={key.account} />
            </Detail>
          )}
        </Stack>

        {/* Clicks in the panel open it; they don't select the key. */}
        <div onClick={(e) => e.stopPropagation()}>
          <SessionChainRecords
            scope={{ accountPublicKey: key.publicKey }}
            title="Your transactions on this account (this session)"
          />
        </div>

        <Divider />

        {!key.legacy && (
          <Group onClick={(e) => e.stopPropagation()}>
            <Tooltip
              label={
                selected
                  ? "Rebuild each asset's state from your key and the chain, and compare it with the one saved here. Nothing is changed."
                  : 'Select this account to verify its states'
              }
              multiline
              w={260}
              withinPortal
            >
              <Button
                size="xs"
                variant="light"
                leftSection={<IconChecklist size={14} />}
                loading={verify.loading && selected}
                data-disabled={
                  !selected || !verify.available ? true : undefined
                }
                aria-disabled={!selected}
                onClick={verify.run}
              >
                Verify state
              </Button>
            </Tooltip>
            <AddAccountAction
              keyItem={key}
              onOpen={() => handlers.addAccount(key)}
            />
          </Group>
        )}

        {/* Footer */}
        <Text size="xs" c="dimmed">
          Created{' '}
          {formatDateTime(key.createdAt)}
        </Text>
      </Stack>
    </Card>
  );
}

/** A small dimmed label over a value. */
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <Text size="xs" c="dimmed" fw={500} mb={2}>
        {label}
      </Text>
      {children}
    </div>
  );
}
