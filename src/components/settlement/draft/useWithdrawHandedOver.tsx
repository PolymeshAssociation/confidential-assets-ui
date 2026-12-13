import { confirmAction } from '@/components/common/confirmAction';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useSettlement } from '@/hooks/useSettlement';
import type { HandedOverView } from '@/types/asset';
import { getErrorMessage } from '@/utils/error';
import { Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useCallback } from 'react';
import { WITHDRAWN, withdrawConfirm } from '../draftCopy';
import { useAccountName } from './useDraftSubmit';

/**
 * "Withdraw proof" for a state handed over for someone else's bundle: confirm (item 19), then free
 * the balance here (`withdrawHandedOver`). The proof itself is not revoked.
 */
export function useWithdrawHandedOver() {
  const { selectedKey } = useConfidentialKey();
  const { withdrawHandedOver } = useSettlement();
  const nameOf = useAccountName();

  return useCallback(
    (assetId: string, handedOver: HandedOverView) => {
      if (!selectedKey) return;
      const accountPublicKey = selectedKey.publicKey;
      confirmAction({
        title: 'Withdraw proof',
        body: (
          <Text size="sm" data-testid="withdraw-confirm">
            {withdrawConfirm(nameOf(handedOver.submitter))}
          </Text>
        ),
        confirmLabel: 'Withdraw',
        cancelLabel: 'Keep it handed over',
        confirmColor: 'orange',
        onConfirm: () => {
          withdrawHandedOver({ accountPublicKey, assetId })
            .then(() =>
              notifications.show({
                title: 'Proof withdrawn',
                message: WITHDRAWN,
                color: 'blue',
                autoClose: 12000,
              }),
            )
            .catch((err: unknown) => {
              console.error('[Settlement drafts] Withdraw failed:', err);
              notifications.show({
                title: 'Not withdrawn',
                message: getErrorMessage(err),
                color: 'red',
              });
            });
        },
      });
    },
    [nameOf, selectedKey, withdrawHandedOver],
  );
}
