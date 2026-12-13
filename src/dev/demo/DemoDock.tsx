/**
 * A small fixed panel on every page while the demo is active: where the visitor is, a way back
 * to the guide, and the current step's action, so a step can be read on the observer page.
 */

import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { Link, useLocation } from 'react-router-dom';
import { LOOK_AS, closeDemo, lookAs, walkAction } from './demoController';
import { ACTOR_NAME, DEMO_COPY, WALK_ACTIONS, WALK_TITLES } from './demoCopy';
import { useDemoState } from './demoStore';
import { WALK_STEPS } from './walk';

export const DEMO_GUIDE_PATH = '/guides#guided-demo';

export function DemoDock() {
  const state = useDemoState();
  const location = useLocation();
  if (!state.active || location.pathname === '/guides') return null;
  const step = state.walkStep;
  const n = WALK_STEPS.indexOf(step) + 1;
  const look = LOOK_AS[step];
  return (
    <Paper
      withBorder
      shadow="md"
      p="sm"
      radius="md"
      data-testid="demo-dock"
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 300,
        maxWidth: 340,
      }}
    >
      <Stack gap={6}>
        <Text size="xs" c="dimmed">
          {DEMO_COPY.title} · step {n} of {WALK_STEPS.length}
        </Text>
        <Text size="sm" fw={600}>
          {WALK_TITLES[step]}
        </Text>
        {state.error && (
          <Text size="xs" c="red">
            {state.error.message}
          </Text>
        )}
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
          <Button
            size="xs"
            loading={state.running}
            onClick={() => void walkAction(step)}
          >
            {WALK_ACTIONS[step]}
          </Button>
        </Group>
        <Group gap="xs">
          <Button
            component={Link}
            to={DEMO_GUIDE_PATH}
            size="xs"
            variant="subtle"
          >
            {DEMO_COPY.backToGuide}
          </Button>
          <Button size="xs" variant="subtle" color="gray" onClick={closeDemo}>
            Close
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
