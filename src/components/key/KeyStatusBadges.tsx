import { DemoKeyBadge } from '@/components/demo/DemoKeyBadge';
import { KeyRoleBadges } from '@/components/roles';
import { Badge, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconShieldCheck } from '@tabler/icons-react';
import type { KeyListItem } from './keyListItem';

/** Badge styles for the table: show the whole label instead of an ellipsis. */
const NO_CLIP = { label: { overflow: 'visible' } } as const;

/**
 * A key's badges, in order: unsupported (legacy), demo key, selected, unlocked, registered with
 * its role badges, or "Not checked" when the registration lookup failed.
 */
export function KeyStatusBadges({
  item: { key, selected, unlocked, refused, roleRequirements, roleLookup },
  compact = false,
}: {
  item: KeyListItem;
  /** The table's look: whole labels, and no icon on "Registered". */
  compact?: boolean;
}) {
  const styles = compact ? NO_CLIP : undefined;
  return (
    <>
      {key.legacy && <LegacyBadge styles={styles} />}
      <DemoKeyBadge publicKey={key.publicKey} refused={refused} />
      {selected && (
        <Badge color="green" styles={styles}>
          Selected
        </Badge>
      )}
      {unlocked && (
        <Badge color="orange" styles={styles}>
          Unlocked
        </Badge>
      )}
      {key.registeredDid && (
        <Badge
          color="blue"
          styles={styles}
          leftSection={compact ? undefined : <IconShieldCheck size={12} />}
        >
          Registered
        </Badge>
      )}
      {key.registeredDid && (
        <KeyRoleBadges requirements={roleRequirements} lookup={roleLookup} />
      )}
      {!key.registeredDid && key.registrationCheckFailed && <NotCheckedBadge />}
    </>
  );
}

/** The registration lookup failed: the key may or may not be registered. */
function NotCheckedBadge() {
  return (
    <Tooltip
      multiline
      w={260}
      label="The registration lookup failed, so this key may or may not be registered on chain."
    >
      <Badge
        color="yellow"
        styles={NO_CLIP}
        leftSection={<IconAlertTriangle size={12} />}
      >
        Not checked
      </Badge>
    </Tooltip>
  );
}

function LegacyBadge({ styles }: { styles?: typeof NO_CLIP }) {
  return (
    <Tooltip
      multiline
      w={280}
      label="This key was created before DART v1. DART v1 can't use keys from earlier versions: create or import a new key. You can still rename or delete this one."
    >
      <Badge
        color="gray"
        styles={styles}
        leftSection={<IconAlertTriangle size={12} />}
      >
        Unsupported (pre-v1 key)
      </Badge>
    </Tooltip>
  );
}
