import { LEG_FROZEN_TEXT } from '@/components/asset-admin/assetAdminView';
import type { AssetDetails } from '@/types/asset';
import type {
  LegAffirmationStatus,
  SettlementLegDetails,
  SettlementRole,
} from '@/types/settlement';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Accordion,
  ActionIcon,
  Alert,
  Button,
  Grid,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconInfoCircle, IconLock } from '@tabler/icons-react';
import type { PartyView } from '../legActions';
import { LegChainView } from '../LegChainView';
import type { LegActionsProps, SettlementSummary } from './LegActions';
import { LegActions, LegNoticeAlert } from './LegActions';
import { LegHeader } from './LegHeader';
import { LegParties } from './LegParties';

/** A leg this account decrypted, with its roles in it. */
export interface DecryptedLeg {
  details: SettlementLegDetails;
  roles: SettlementRole[];
}

/**
 * One leg of the transfer details, as an accordion item: its header, and once decrypted its
 * asset and amount, parties and actions; or why it can't be read. Then what the chain holds.
 */
export function LegCard({
  settlementId,
  legId,
  legCount,
  settlement,
  memo,
  affirmStatus,
  encryptedLeg,
  decrypted,
  failedReason,
  notInvolved,
  isDecrypting,
  asset,
  frozen,
  partyOf,
  onRetryLookup,
  onLookUpParties,
  onViewAsset,
  onRetryDecrypt,
  actions,
}: {
  settlementId: string;
  legId: number;
  /** The settlement's number of legs. */
  legCount: number;
  settlement: SettlementSummary | null;
  memo: string | null;
  affirmStatus: LegAffirmationStatus | undefined;
  encryptedLeg: string | undefined;
  decrypted: DecryptedLeg | undefined;
  /** Set when the decryption failed: the reason shown (empty for the default text). */
  failedReason: string | undefined;
  notInvolved: boolean;
  isDecrypting: boolean;
  /** The decrypted leg's asset, once its details are loaded. */
  asset: AssetDetails | undefined;
  /** The decrypted leg's asset is frozen now. */
  frozen: boolean;
  partyOf: (encryptionKey: string | null) => PartyView;
  onRetryLookup: (encryptionKey: string) => void;
  /** Asks the node about this leg's party keys (only on the user's click). */
  onLookUpParties: () => void;
  onViewAsset: (assetId: string) => void;
  /** Retries a failed decryption; absent without a selected key. */
  onRetryDecrypt: (() => void) | undefined;
  /** The action state of this leg, passed to `LegActions`. */
  actions: Omit<
    LegActionsProps,
    'legId' | 'roles' | 'affirmStatus' | 'settlement'
  >;
}) {
  const failed = failedReason !== undefined;
  const roles = decrypted?.roles ?? [];

  return (
    <Accordion.Item value={legId.toString()}>
      <Accordion.Control>
        <LegHeader
          legId={legId}
          roles={roles}
          failed={failed}
          notInvolved={notInvolved}
          affirmStatus={affirmStatus}
        />
      </Accordion.Control>

      <Accordion.Panel>
        {/* A refusal is not decrypted data: it stays when a lock has cleared the leg's values. */}
        {!decrypted && actions.notice && (
          <Stack mb="md">
            <LegNoticeAlert
              notice={actions.notice}
              disabled={
                !!actions.stateBlockReason || actions.actionLoading !== null
              }
            />
          </Stack>
        )}

        {decrypted && (
          <Stack gap="md">
            {/* Asset & Amount */}
            <Paper withBorder p="sm">
              <Grid align="center">
                <Grid.Col span={6}>
                  <Stack gap={2}>
                    <Group gap={4}>
                      <Text size="xs" c="dimmed">
                        Asset
                      </Text>
                      <Tooltip label="View details">
                        <ActionIcon
                          size={16}
                          variant="transparent"
                          c="dimmed"
                          onClick={() => onViewAsset(decrypted.details.assetId)}
                          style={{ verticalAlign: 'middle' }}
                        >
                          <IconInfoCircle size={14} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                    <Text fw={600}>{asset?.name || 'Unknown asset'}</Text>
                    <Text size="sm" c="dimmed">
                      ID: {decrypted.details.assetId}
                    </Text>
                  </Stack>
                </Grid.Col>
                <Grid.Col span={6}>
                  <Stack gap={2} align="flex-end">
                    <Text size="xs" c="dimmed">
                      Amount
                    </Text>
                    <Text fw={600} size="md">
                      {formatAmount(
                        decrypted.details.amount,
                        asset?.decimals ?? 0,
                      )}
                      <Text span c="dimmed" size="sm" ml={4}>
                        {asset
                          ? asset.symbol
                          : 'raw units (asset decimals not loaded)'}
                      </Text>
                    </Text>
                  </Stack>
                </Grid.Col>
              </Grid>
            </Paper>
            {frozen && (
              <Text size="xs" c="dimmed" mt={-8} data-testid="leg-frozen-note">
                {LEG_FROZEN_TEXT}
              </Text>
            )}

            {/* Parties */}
            <LegParties
              senderEncryptionKey={decrypted.details.senderEncryptionKey}
              receiverEncryptionKey={decrypted.details.receiverEncryptionKey}
              roles={roles}
              partyOf={partyOf}
              onRetryLookup={onRetryLookup}
              onLookUp={onLookUpParties}
            />

            {/* Auditor indicator - only show if auditor is the ONLY role */}
            {roles.includes('auditor') && roles.length === 1 && (
              <Alert icon={<IconInfoCircle size={16} />} color="violet">
                <Text size="sm">
                  You have auditor access to this leg (view only).
                </Text>
              </Alert>
            )}

            {/* Actions */}
            <Stack gap="xs">
              <LegActions
                legId={legId}
                roles={roles}
                affirmStatus={affirmStatus}
                settlement={settlement}
                {...actions}
              />
            </Stack>
          </Stack>
        )}

        {isDecrypting && (
          <Group justify="center" p="xl">
            <Loader size="sm" />
            <Text size="sm" c="dimmed">
              Decrypting leg details...
            </Text>
          </Group>
        )}

        {failed && (
          <Alert
            icon={<IconLock size={16} />}
            title="Decryption failed"
            color="red"
          >
            <Text size="sm">
              {failedReason || 'Failed to decrypt this leg.'}
            </Text>
            {onRetryDecrypt && (
              <Button
                variant="subtle"
                size="xs"
                mt="sm"
                onClick={onRetryDecrypt}
              >
                Retry decryption
              </Button>
            )}
          </Alert>
        )}

        {notInvolved && (
          <Alert
            icon={<IconInfoCircle size={16} />}
            title="Not involved"
            color="gray"
          >
            You are not a party, mediator or auditor of this leg, so it is
            unreadable to you.
          </Alert>
        )}

        {(decrypted || notInvolved || failed) && (
          <Stack mt="md">
            <LegChainView
              settlementId={settlementId}
              legId={legId}
              encryptedLeg={encryptedLeg}
              affirmStatus={affirmStatus}
              settlementStatus={settlement?.status}
              legCount={legCount}
              memo={memo}
              side={
                roles.includes('sender')
                  ? 'sender'
                  : roles.includes('receiver')
                    ? 'receiver'
                    : null
              }
            />
          </Stack>
        )}
      </Accordion.Panel>
    </Accordion.Item>
  );
}
