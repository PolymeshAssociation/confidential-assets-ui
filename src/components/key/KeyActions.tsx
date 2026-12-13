import type { ConfidentialKey } from '@/context/confidential-key/types';
import { ActionIcon, Button, Group, Tooltip } from '@mantine/core';
import {
  IconDownload,
  IconEdit,
  IconLock,
  IconShieldCheck,
  IconTrash,
  IconUsersPlus,
} from '@tabler/icons-react';
import type { MouseEvent, ReactNode } from 'react';
import {
  ADD_ACCOUNT_ACTION,
  ADD_ACCOUNT_BUTTON,
  NO_PATH_ACTION_TOOLTIP,
} from './addAccountCopy';
import type { KeyListHandlers, KeyListItem } from './keyListItem';

/**
 * A key's action icons: lock (the unlocked key), export, add account (table only; the card has
 * a button), rename, change password, delete. Legacy keys can only be renamed or deleted. A
 * click never reaches the row or card (which would select the key).
 */
export function KeyActions({
  item: { key, unlocked },
  handlers,
  variant,
}: {
  item: KeyListItem;
  handlers: KeyListHandlers;
  /** `light` on the cards; `subtle` in the table, which also shows "Add account". */
  variant: 'light' | 'subtle';
}) {
  const inTable = variant === 'subtle';
  const icon = (
    label: string,
    color: string,
    children: ReactNode,
    onClick: () => void,
  ) => (
    <Tooltip label={label}>
      <ActionIcon
        variant={variant}
        color={color}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
      >
        {children}
      </ActionIcon>
    </Tooltip>
  );
  return (
    <Group
      gap="xs"
      justify={inTable ? 'flex-end' : undefined}
      wrap={inTable ? 'nowrap' : undefined}
    >
      {unlocked &&
        icon('Lock key', 'orange', <IconLock size={18} />, handlers.lock)}
      {!key.legacy &&
        icon('Export key file', 'blue', <IconDownload size={18} />, () =>
          handlers.exportKey(key),
        )}
      {inTable && !key.legacy && (
        <AddAccountAction
          keyItem={key}
          compact
          onOpen={() => handlers.addAccount(key)}
        />
      )}
      {icon('Rename', 'gray', <IconEdit size={18} />, () =>
        handlers.rename(key),
      )}
      {!key.legacy &&
        icon('Change password', 'gray', <IconShieldCheck size={18} />, () =>
          handlers.changePassword(key),
        )}
      {icon('Delete', 'red', <IconTrash size={18} />, () =>
        handlers.delete(key),
      )}
    </Group>
  );
}

/**
 * "Add account from this recovery phrase", on a key's card (a button) or table row (an icon).
 * Disabled, with the reason, for a key with no account number on record.
 */
export function AddAccountAction({
  keyItem,
  compact = false,
  onOpen,
}: {
  keyItem: ConfidentialKey;
  compact?: boolean;
  onOpen: () => void;
}) {
  const disabled = keyItem.account === null;
  const label = disabled ? NO_PATH_ACTION_TOOLTIP : ADD_ACCOUNT_ACTION;
  const open = (e: MouseEvent) => {
    e.stopPropagation();
    if (!disabled) onOpen();
  };
  return (
    <Tooltip
      label={label}
      multiline
      w={disabled ? 300 : undefined}
      withinPortal
    >
      {compact ? (
        <ActionIcon
          variant="subtle"
          color="teal"
          aria-label={ADD_ACCOUNT_ACTION}
          data-disabled={disabled ? true : undefined}
          aria-disabled={disabled}
          onClick={open}
          data-testid="add-account-action"
        >
          <IconUsersPlus size={18} />
        </ActionIcon>
      ) : (
        <Button
          size="xs"
          variant="light"
          color="teal"
          leftSection={<IconUsersPlus size={14} />}
          data-disabled={disabled ? true : undefined}
          aria-disabled={disabled}
          onClick={open}
          data-testid="add-account-action"
        >
          {ADD_ACCOUNT_BUTTON}
        </Button>
      )}
    </Tooltip>
  );
}
