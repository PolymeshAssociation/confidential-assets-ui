/**
 * The recovery dialog: "Recover balances" and "Verify state". It says what it will read before
 * it reads it, runs only on a click (it needs the password), and stays open on its result: every
 * asset's four lines (where it started, the updates replayed, the final check, the result), with
 * what each step read. Copy from `recoveryCopy.ts`; the run from `useStateRecovery`.
 */

import { ChainRows } from '@/components/chain/ChainRows';
import { InlineConfirm } from '@/components/common/InlineConfirm';
import { SectionLabel } from '@/components/common/SectionLabel';
import { useAccountName } from '@/components/settlement/draft/useDraftSubmit';
import { useAsset } from '@/hooks/useAsset';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useIndexer } from '@/hooks/useIndexer';
import type { AssetRecoveryView } from '@/hooks/useStateRecovery';
import { useStateRecovery } from '@/hooks/useStateRecovery';
import { getAccountAssetState } from '@/services/storage/assetStorage';
import { formatAmount } from '@/utils/tokenAmount';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Collapse,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Switch,
  Text,
  UnstyledButton,
} from '@mantine/core';
import {
  IconChevronDown,
  IconChevronRight,
  IconRestore,
} from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { RecoveryMode, ResultCopy, StepLine } from './recoveryCopy';
import {
  CHAIN_ONLY_SWITCH,
  RECOVERY_INTRO,
  RECOVERY_TITLE,
  checkLine,
  foundResult,
  notFoundResult,
  progressLine,
  recoveredChainRows,
  registrationLine,
  sourceLines,
  transfersLines,
  updatesLine,
} from './recoveryCopy';

export interface RecoveryModalProps {
  opened: boolean;
  onClose: () => void;
  mode: RecoveryMode;
  assetIds: string[];
}

const TONE_COLOR: Record<ResultCopy['tone'], string> = {
  green: 'green',
  yellow: 'yellow',
  red: 'red',
  gray: 'gray',
};

function Line({ line, index }: { line: StepLine; index: number }) {
  return (
    <Stack gap={2}>
      <Group gap={6} wrap="nowrap" align="flex-start">
        <Text size="sm" fw={600} c="dimmed" w={16}>
          {index}
        </Text>
        <Text size="sm">{line.text}</Text>
      </Group>
      {line.captions.map((caption) => (
        <Text key={caption} size="xs" c="dimmed" pl={22}>
          {caption}
        </Text>
      ))}
    </Stack>
  );
}

function AssetResult({
  asset,
  mode,
  name,
  decimals,
  busy,
  onContinue,
  onConfirm,
  onRecover,
}: {
  asset: AssetRecoveryView;
  mode: RecoveryMode;
  name: string;
  decimals: number;
  busy: boolean;
  onContinue: () => void;
  onConfirm: () => void;
  onRecover: () => void;
}) {
  const [showChain, setShowChain] = useState(false);
  const { selectedKey } = useConfidentialKey();
  const nameOf = useAccountName();
  // A held update that is a proof handed to another submitter (`pendingTx.handedOver`).
  const given = selectedKey
    ? getAccountAssetState(selectedKey.publicKey, asset.assetId)?.pendingTx
        ?.handedOver
    : undefined;
  const handedOverTo = given ? nameOf(given.submitter) : undefined;
  const finding = asset.finding;
  const found = finding?.kind === 'found' ? finding : undefined;
  let result: ResultCopy | undefined;
  if (finding?.kind === 'found') {
    result = foundResult(
      finding,
      asset.apply,
      mode,
      formatAmount(BigInt(finding.balance), decimals),
      handedOverTo,
    );
  } else if (finding) {
    result = notFoundResult(finding);
  }

  return (
    <Paper
      withBorder
      radius="md"
      p="md"
      data-testid={`recovery-asset-${asset.assetId}`}
    >
      <Stack gap="sm">
        <Group justify="space-between" gap="xs">
          <Text fw={600}>{name}</Text>
          {asset.status === 'running' && <Loader size="xs" />}
          {result && (
            <Badge
              color={TONE_COLOR[result.tone]}
              style={{ flexShrink: 0, maxWidth: 'none' }}
            >
              {result.label}
            </Badge>
          )}
          {asset.status === 'error' && <Badge color="red">Error</Badge>}
        </Group>

        {asset.status === 'running' && (
          <Text size="sm" c="dimmed">
            {progressLine(asset)}
          </Text>
        )}
        {asset.status === 'error' && (
          <Text size="sm" c="red.7">
            {asset.error}
          </Text>
        )}

        {found && (
          <Stack gap="xs">
            <Line index={1} line={registrationLine(found)} />
            <Line index={2} line={updatesLine(found)} />
            <Line index={3} line={checkLine(found)} />
          </Stack>
        )}

        {result && (
          <Alert
            color={TONE_COLOR[result.tone]}
            p="sm"
            title={found ? '4. Result' : undefined}
          >
            <Stack gap="xs">
              <Text size="sm">{result.message}</Text>
              {result.confirm && asset.apply?.kind === 'needs-confirmation' && (
                <InlineConfirm
                  layout="block"
                  text={result.confirm.text}
                  confirmLabel="Replace"
                  color={result.confirm.danger ? 'red' : 'yellow'}
                  disabled={busy}
                  onConfirm={onConfirm}
                />
              )}
              {result.offerRecover && (
                <Group>
                  <Button
                    size="xs"
                    leftSection={<IconRestore size={14} />}
                    onClick={onRecover}
                    disabled={busy}
                  >
                    Recover
                  </Button>
                </Group>
              )}
              {result.resumable && (
                <Group>
                  <Button size="xs" onClick={onContinue} disabled={busy}>
                    Continue
                  </Button>
                </Group>
              )}
            </Stack>
          </Alert>
        )}

        {found && (
          <div>
            <UnstyledButton onClick={() => setShowChain((s) => !s)}>
              <Group gap={4}>
                {showChain ? (
                  <IconChevronDown size={14} />
                ) : (
                  <IconChevronRight size={14} />
                )}
                <SectionLabel>What the chain sees</SectionLabel>
              </Group>
            </UnstyledButton>
            <Collapse in={showChain}>
              <Paper withBorder radius="sm" p="sm" mt="xs">
                <ChainRows rows={recoveredChainRows(found)} size="xs" />
              </Paper>
            </Collapse>
          </div>
        )}
      </Stack>
    </Paper>
  );
}

export function RecoveryModal({
  opened,
  onClose,
  mode: initialMode,
  assetIds: initialAssetIds,
}: RecoveryModalProps) {
  const { status } = useIndexer();
  const { assetDetailsMap } = useAsset();
  const { view, start, continueAsset, confirm, cancel, reset, retryTransfers } =
    useStateRecovery();
  const [chainOnly, setChainOnly] = useState(false);
  const [mode, setMode] = useState<RecoveryMode>(initialMode);
  const [assetIds, setAssetIds] = useState<string[]>(initialAssetIds);

  // A new opening starts clean.
  useEffect(() => {
    if (opened) {
      setMode(initialMode);
      setAssetIds(initialAssetIds);
    } else {
      reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const indexerReady = status.state === 'ready';
  const lines = sourceLines({
    indexerReady,
    chainOnly,
    blocksBehind: status.state === 'ready' ? status.blocksBehind : undefined,
  });
  const running = view?.running ?? false;
  const nameOf = (id: string) => {
    const d = assetDetailsMap.get(id);
    return d ? `${d.name} (${d.symbol}) · #${id}` : `Asset #${id}`;
  };
  const decimalsOf = (id: string) => assetDetailsMap.get(id)?.decimals ?? 0;

  const run = (ids: string[], m: RecoveryMode) =>
    void start({
      assetIds: ids,
      mode: m,
      useIndexer: indexerReady && !chainOnly,
    });

  const close = () => {
    cancel();
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={RECOVERY_TITLE[view?.mode ?? mode]}
      size="lg"
      closeOnClickOutside={!running}
    >
      <Stack gap="md">
        <Text size="sm">{RECOVERY_INTRO[view?.mode ?? mode]}</Text>

        <Stack gap={6}>
          {lines.map((line) => (
            <Text key={line} size="sm" c="dimmed">
              {line}
            </Text>
          ))}
          {indexerReady && (
            <Switch
              size="sm"
              label={CHAIN_ONLY_SWITCH}
              checked={chainOnly}
              disabled={running}
              onChange={(e) => setChainOnly(e.currentTarget.checked)}
            />
          )}
        </Stack>

        {!view && (
          <Stack gap="xs">
            {assetIds.map((id) => (
              <Text key={id} size="sm">
                {nameOf(id)}
              </Text>
            ))}
            {assetIds.length === 0 && (
              <Text size="sm" c="dimmed">
                The chain lists no asset registration for this account.
              </Text>
            )}
            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={close}>
                Close
              </Button>
              <Button
                leftSection={<IconRestore size={16} />}
                disabled={assetIds.length === 0}
                onClick={() => run(assetIds, mode)}
              >
                {mode === 'recover' ? 'Recover' : 'Verify'}
              </Button>
            </Group>
          </Stack>
        )}

        {view && (
          <Stack gap="sm">
            {view.error && <Alert color="red">{view.error}</Alert>}
            {view.assets.map((asset) => (
              <AssetResult
                key={asset.assetId}
                asset={asset}
                mode={view.mode}
                name={nameOf(asset.assetId)}
                decimals={decimalsOf(asset.assetId)}
                busy={running}
                onContinue={() => void continueAsset(asset.assetId)}
                onConfirm={() => void confirm(asset.assetId)}
                onRecover={() => {
                  setMode('recover');
                  setAssetIds([asset.assetId]);
                  run([asset.assetId], 'recover');
                }}
              />
            ))}
            {view.transfers && (
              <Paper withBorder radius="md" p="md">
                <Stack gap={4}>
                  <Text size="sm" fw={600}>
                    Transfers
                  </Text>
                  {transfersLines(view.transfers).map((line, i) => (
                    <Text
                      key={line}
                      size={i === 0 ? 'sm' : 'xs'}
                      c={i === 0 ? undefined : 'dimmed'}
                    >
                      {line}
                    </Text>
                  ))}
                  <Anchor
                    component={Link}
                    to="/settlements"
                    size="sm"
                    onClick={close}
                  >
                    Open the Transfers page
                  </Anchor>
                </Stack>
              </Paper>
            )}
            {view.transfersError && (
              <Alert color="yellow">
                <Stack gap="xs">
                  <Text size="sm">
                    Looking for open transfers failed: {view.transfersError}.
                    The recovered states are not affected.
                  </Text>
                  <Group>
                    <Button
                      size="xs"
                      variant="light"
                      disabled={running}
                      onClick={() => void retryTransfers()}
                    >
                      Try again
                    </Button>
                  </Group>
                </Stack>
              </Alert>
            )}
            <Group justify="flex-end">
              {running ? (
                <Button variant="default" onClick={cancel}>
                  Cancel
                </Button>
              ) : (
                <Button variant="default" onClick={close}>
                  Close
                </Button>
              )}
            </Group>
          </Stack>
        )}
      </Stack>
    </Modal>
  );
}
