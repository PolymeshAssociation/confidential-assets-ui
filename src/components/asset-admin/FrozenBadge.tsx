import { useAsset } from '@/hooks/useAsset';
import { useAssetRootMaxAgeMs } from '@/hooks/useChainLimits';
import type { FreezeOrigin } from '@/services/confidential/setAssetFrozen';
import { Badge, Tooltip } from '@mantine/core';
import { IconSnowflake } from '@tabler/icons-react';
import { freezeBadge } from './assetAdminView';

/**
 * "Frozen", with who froze the asset in the tooltip. Nothing when the asset is not frozen, or
 * while that is not known. `frozenBy` given: shown as is; otherwise the live freeze state of
 * `assetId` (`freezeStates`).
 */
export function FrozenBadge({
  assetId,
  frozenBy,
}: {
  assetId: string;
  frozenBy?: FreezeOrigin | null;
}) {
  const { freezeStates } = useAsset();
  const rootMaxAgeMs = useAssetRootMaxAgeMs();
  const badge = freezeBadge(
    frozenBy !== undefined ? frozenBy : freezeStates.get(assetId),
    rootMaxAgeMs,
  );
  if (!badge) return null;
  return (
    <Tooltip label={badge.tooltip} multiline w={280} withArrow>
      <Badge
        data-testid="frozen-badge"
        color={badge.color}
        leftSection={<IconSnowflake size={12} />}
      >
        {badge.label}
      </Badge>
    </Tooltip>
  );
}
