/**
 * The guided demo on the Guides page: the banner (D2), part 1 "Set the stage" with its steps
 * ticking off, and part 2 "Follow one transfer", W1 to W8. The actions are the controller's;
 * this only shows the store and the demo record.
 */

import { OBSERVER_COPY } from '@/components/observer/observerCopy';
import { usePolymesh } from '@/hooks/usePolymesh';
import { restoreAccountAssetState } from '@/services/confidential/helpers';
import { getAccountAssetState } from '@/services/storage/assetStorage';
import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconCheck,
  IconCircleDashed,
  IconLoader2,
  IconPlayerSkipForward,
  IconX,
} from '@tabler/icons-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { DEMO_ACTORS } from './actors';
import { loadDemoRecord } from './browserEnv';
import {
  LOOK_AS,
  lookAs,
  resetTheDemo,
  runAnother,
  setStage,
  walkAction,
} from './demoController';
import {
  ACTOR_NAME,
  DEMO_COPY,
  SETUP_NOTES,
  SETUP_TITLES,
  WALK_ACTIONS,
  WALK_TITLES,
  demoAmount,
  observerLook,
} from './demoCopy';
import type { StepStatus } from './demoStore';
import { demoStore, useDemoState } from './demoStore';
import { SETUP_STEPS, issueDone } from './plan';
import { DEMO_AMOUNTS, DEMO_ASSET } from './runner';
import type { WalkStep } from './walk';
import { WALK_STEPS } from './walk';

const amount = demoAmount;

function StatusIcon({ status }: { status: StepStatus | undefined }) {
  switch (status) {
    case 'done':
      return (
        <ThemeIcon size="sm" color="green" radius="xl">
          <IconCheck size={12} />
        </ThemeIcon>
      );
    case 'skipped':
      return (
        <ThemeIcon size="sm" color="gray" variant="light" radius="xl">
          <IconPlayerSkipForward size={12} />
        </ThemeIcon>
      );
    case 'running':
      return (
        <ThemeIcon size="sm" color="blue" variant="light" radius="xl">
          <IconLoader2 size={12} />
        </ThemeIcon>
      );
    case 'failed':
      return (
        <ThemeIcon size="sm" color="red" radius="xl">
          <IconX size={12} />
        </ThemeIcon>
      );
    default:
      return (
        <ThemeIcon size="sm" color="gray" variant="light" radius="xl">
          <IconCircleDashed size={12} />
        </ThemeIcon>
      );
  }
}

/** The demo record, read again whenever the demo's store changes. */
function useDemoRecord(genesisHash: string | null) {
  const version = useSyncExternalStore(
    demoStore.subscribe,
    demoStore.get,
    demoStore.get,
  );
  const [record, setRecord] = useState(() =>
    genesisHash ? loadDemoRecord(genesisHash) : null,
  );
  useEffect(() => {
    setRecord(genesisHash ? loadDemoRecord(genesisHash) : null);
  }, [genesisHash, version]);
  return record;
}

/** A saved balance as a decimal string (never kept as a bigint in state). */
function savedBalanceText(
  role: keyof typeof DEMO_ACTORS,
  assetId: number,
): string | null {
  const record = getAccountAssetState(
    DEMO_ACTORS[role].publicKeys.accountPublicKey,
    String(assetId),
  );
  if (!record) return null;
  const state = restoreAccountAssetState(record.stateBytes);
  try {
    return amount(state.balance());
  } finally {
    state.free();
  }
}

function useLegBytes(settlementId: string | null): number | null {
  const { polkadotApi } = usePolymesh();
  const [bytes, setBytes] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    if (!polkadotApi || !settlementId) return;
    let live = true;
    void polkadotApi.query.confidentialAssets
      .settlementLegs(settlementId, 0)
      .then((leg) => {
        if (live && leg.isSome) {
          setBytes({ id: settlementId, n: leg.unwrap().toU8a(true).length });
        }
      });
    return () => {
      live = false;
    };
  }, [polkadotApi, settlementId]);
  return bytes?.id === settlementId ? bytes.n : null;
}

function stepSentence(step: WalkStep, legBytes: number | null): string | null {
  switch (step) {
    case 'W1':
      return DEMO_COPY.createTransfer;
    case 'W2':
      return observerLook(legBytes);
    case 'W3':
      return DEMO_COPY.auditor;
    case 'W4':
      return DEMO_COPY.senderAffirmed;
    case 'W7':
      return OBSERVER_COPY.finished;
    case 'W8':
      return DEMO_COPY.finished;
    default:
      return null;
  }
}

function Comparison({ assetId }: { assetId: number }) {
  const a = savedBalanceText('investorA', assetId);
  const b = savedBalanceText('investorB', assetId);
  const sent = amount(DEMO_AMOUNTS.transfer);
  const rows: [string, string, string, string][] = [
    [
      'Asset',
      'Encrypted',
      `${DEMO_ASSET.name} (${DEMO_ASSET.symbol})`,
      `${DEMO_ASSET.name} (${DEMO_ASSET.symbol})`,
    ],
    ['Amount', 'Encrypted', sent, sent],
    ['Sender', 'Encrypted', ACTOR_NAME.investorA, ACTOR_NAME.investorA],
    ['Receiver', 'Encrypted', ACTOR_NAME.investorB, ACTOR_NAME.investorB],
    ['Memo', 'Demo transfer', 'Demo transfer', 'Demo transfer'],
    [
      'Balances',
      'Not on chain',
      'Not on chain',
      `Investor A: ${a ?? 'unknown'}; Investor B: ${b ?? 'unknown'}`,
    ],
  ];
  return (
    <Table withTableBorder data-testid="demo-comparison">
      <Table.Thead>
        <Table.Tr>
          <Table.Th />
          <Table.Th>Observer (no key)</Table.Th>
          <Table.Th>Auditor</Table.Th>
          <Table.Th>Party (from its saved state)</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map(([label, ...cells]) => (
          <Table.Tr key={label}>
            <Table.Td fw={600}>{label}</Table.Td>
            {cells.map((c, i) => (
              <Table.Td key={i}>{c}</Table.Td>
            ))}
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

export function DemoWalkthrough() {
  const { genesisHash } = usePolymesh();
  const state = useDemoState();
  const record = useDemoRecord(genesisHash);
  const legBytes = useLegBytes(record?.settlementId ?? null);
  const [confirmReset, setConfirmReset] = useState(false);
  // A walk position with no transfer behind it (the record was reset): start the walk over.
  // Read from storage, not from `record`: that copy trails the store by one render.
  useEffect(() => {
    if (!genesisHash || state.walkStep === 'W1') return;
    const fresh = loadDemoRecord(genesisHash);
    if (fresh !== null && !fresh.settlementId) {
      demoStore.update({ walkStep: 'W1', walkDone: [] });
    }
  }, [genesisHash, state.walkStep]);
  const ready =
    record !== null &&
    record.assetId !== null &&
    record.done.includes(issueDone(record.assetId));

  return (
    <Stack gap="md" data-testid="demo-walkthrough">
      <Alert
        color="yellow"
        icon={<IconAlertTriangle size={16} />}
        data-testid="demo-banner"
      >
        <Text size="sm">{DEMO_COPY.banner}</Text>
      </Alert>
      <Text>{DEMO_COPY.intro}</Text>
      {state.notice && <Alert color="blue">{state.notice}</Alert>}
      {state.otherTab && <Alert color="orange">{DEMO_COPY.otherTab}</Alert>}

      <Paper withBorder p="md" radius="md">
        <Stack gap="sm">
          <Group justify="space-between">
            <Title order={4}>1. {DEMO_COPY.setStage}</Title>
            <Button
              onClick={() => void setStage()}
              loading={state.running}
              data-testid="demo-set-stage"
            >
              {ready ? 'Check again' : DEMO_COPY.setStage}
            </Button>
          </Group>
          <Stack gap={6}>
            {SETUP_STEPS.map((step) => (
              <Group key={step} gap="sm" wrap="nowrap" align="flex-start">
                <StatusIcon status={state.setup[step]} />
                <Stack gap={0}>
                  <Text size="sm">
                    {step}. {SETUP_TITLES[step]}
                  </Text>
                  {SETUP_NOTES[step] && (
                    <Text size="xs" c="dimmed">
                      {SETUP_NOTES[step]}
                    </Text>
                  )}
                  {step === 'S2' &&
                    state.setupLines.map((line) => (
                      <Text key={line} size="xs" c="dimmed">
                        {line}
                      </Text>
                    ))}
                </Stack>
              </Group>
            ))}
          </Stack>
          {ready && !state.running && (
            <Badge color="green">{DEMO_COPY.stageReady}</Badge>
          )}
        </Stack>
      </Paper>

      {state.error && (
        <Alert color="red" data-testid="demo-error">
          <Stack gap="xs">
            <Text size="sm">
              {state.error.step}: {state.error.message}
            </Text>
            <Group>
              <Button
                size="xs"
                color="red"
                variant="light"
                onClick={() =>
                  void (state.error!.step.startsWith('S') ||
                  state.error!.step === 'setup'
                    ? setStage()
                    : walkAction(state.walkStep))
                }
              >
                {DEMO_COPY.retry}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}

      <Paper withBorder p="md" radius="md">
        <Stack gap="sm">
          <Title order={4}>2. {DEMO_COPY.followTransfer}</Title>
          <Text size="sm" c="dimmed">
            {amount(DEMO_AMOUNTS.transfer)} {DEMO_ASSET.symbol} from{' '}
            {ACTOR_NAME.investorA} to {ACTOR_NAME.investorB}, memo “Demo
            transfer”.
          </Text>
          {!ready && (
            <Text size="sm" c="dimmed">
              Set the stage first.
            </Text>
          )}
          {ready &&
            WALK_STEPS.map((step) => {
              const current = step === state.walkStep;
              const done = state.walkDone.includes(step);
              const sentence = stepSentence(step, legBytes);
              const look = LOOK_AS[step];
              return (
                <Paper
                  key={step}
                  p="sm"
                  withBorder
                  radius="sm"
                  bg={current ? 'var(--mantine-color-blue-light)' : undefined}
                  data-testid={`demo-step-${step}`}
                >
                  <Group gap="sm" wrap="nowrap" align="flex-start">
                    <StatusIcon status={done ? 'done' : undefined} />
                    <Stack gap={4} style={{ flex: 1 }}>
                      <Text size="sm" fw={600}>
                        {step}. {WALK_TITLES[step]}
                      </Text>
                      {sentence && (current || done) && (
                        <Text size="sm" c="dimmed">
                          {sentence}
                        </Text>
                      )}
                      {step === 'W8' && current && record?.assetId != null && (
                        <Comparison assetId={record.assetId} />
                      )}
                      {current && (
                        <Group gap="xs">
                          {look && step !== 'W3' && (
                            <Button
                              size="xs"
                              variant="light"
                              loading={state.running}
                              onClick={() => void lookAs(look)}
                            >
                              Look as {ACTOR_NAME[look]}
                            </Button>
                          )}
                          {step !== 'W8' && (
                            <Button
                              size="xs"
                              loading={state.running}
                              onClick={() => void walkAction(step)}
                              data-testid={`demo-action-${step}`}
                            >
                              {WALK_ACTIONS[step]}
                            </Button>
                          )}
                        </Group>
                      )}
                      {(step === 'W4' || step === 'W7') && done && (
                        <Button
                          size="xs"
                          variant="subtle"
                          component={Link}
                          to={`/observer?view=public&settlement=${record?.settlementId ?? ''}`}
                          data-testid={`demo-look-${step}`}
                        >
                          Look as an observer
                        </Button>
                      )}
                      {step === 'W7' && done && (
                        <Button
                          size="xs"
                          variant="subtle"
                          component={Link}
                          to="/assets"
                        >
                          Party view: balances on the Assets page
                        </Button>
                      )}
                    </Stack>
                  </Group>
                </Paper>
              );
            })}
          {ready && (
            <Group>
              <Button
                variant="light"
                loading={state.running}
                onClick={() => void runAnother()}
              >
                {DEMO_COPY.runAnother}
              </Button>
              {!confirmReset ? (
                <Button
                  variant="subtle"
                  color="red"
                  onClick={() => setConfirmReset(true)}
                >
                  {DEMO_COPY.reset}
                </Button>
              ) : null}
            </Group>
          )}
          {confirmReset && (
            <Alert color="red">
              <Stack gap="xs">
                <Text size="sm">{DEMO_COPY.resetConfirm}</Text>
                <Group>
                  <Button
                    size="xs"
                    color="red"
                    onClick={() => {
                      setConfirmReset(false);
                      void resetTheDemo();
                    }}
                  >
                    {DEMO_COPY.reset}
                  </Button>
                  <Button
                    size="xs"
                    variant="subtle"
                    onClick={() => setConfirmReset(false)}
                  >
                    Cancel
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
