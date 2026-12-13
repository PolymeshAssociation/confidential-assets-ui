import { CopyIconButton } from '@/components/common/CopyIconButton';
import { shortenHex } from '@/utils/shortenHex';
import {
  ActionIcon,
  Code,
  Collapse,
  Group,
  Text,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import { useState } from 'react';

interface TruncatedKeyProps {
  value: string;
  label?: string;
  showCopy?: boolean;
}

/**
 * Component to display a truncated public key with expand/collapse and copy functionality
 */
export function TruncatedKey({
  value,
  label,
  showCopy = true,
}: TruncatedKeyProps) {
  const [expanded, setExpanded] = useState(false);
  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded(!expanded);
  };

  return (
    <div>
      <Group gap="xs" wrap="nowrap">
        {label && (
          <Text size="sm" fw={500} style={{ minWidth: '120px' }}>
            {label}:
          </Text>
        )}
        {/* The short form never shrinks: CSS clipping would cut it to a useless "0x2…" */}
        <Code style={{ flex: 1, overflow: 'hidden', minWidth: 'min-content' }}>
          <Collapse in={!expanded}>
            <Text size="xs" style={{ whiteSpace: 'nowrap' }}>
              {shortenHex(value)}
            </Text>
          </Collapse>
          <Collapse in={expanded}>
            <Text size="xs" style={{ wordBreak: 'break-all' }}>
              {value}
            </Text>
          </Collapse>
        </Code>
        <Tooltip label={expanded ? 'Collapse' : 'Expand'}>
          <ActionIcon
            variant="subtle"
            color="gray"
            onClick={handleToggle}
            size="sm"
          >
            {expanded ? (
              <IconChevronUp size={16} />
            ) : (
              <IconChevronDown size={16} />
            )}
          </ActionIcon>
        </Tooltip>
        {showCopy && (
          <CopyIconButton
            value={value}
            label="Copy to clipboard"
            size="sm"
            timeout={2000}
            onCopied={() =>
              notifications.show({
                title: 'Copied!',
                message: `${label || 'Key'} copied to clipboard`,
                color: 'green',
                icon: <IconCheck size={16} />,
                autoClose: 2000,
              })
            }
          />
        )}
      </Group>
    </div>
  );
}
