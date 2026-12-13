import type { ExplorerUrlParams } from '@/utils/explorerUtils';
import { buildExplorerUrl } from '@/utils/explorerUtils';
import { Button } from '@mantine/core';
import { IconExternalLink } from '@tabler/icons-react';

/**
 * "View on explorer" (or `label`), or nothing when no explorer is configured
 * (`VITE_EXPLORER_URL`).
 */
export function ExplorerLink({
  label = 'View on explorer',
  ...params
}: ExplorerUrlParams & { label?: string }) {
  const url = buildExplorerUrl(params);
  if (!url) return null;
  return (
    <Button
      component="a"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      size="xs"
      variant="subtle"
      leftSection={<IconExternalLink size={14} />}
    >
      {label}
    </Button>
  );
}
