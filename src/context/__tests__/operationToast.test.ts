import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startOperationToast } from '../operationToast';

const mantine = vi.hoisted(() => ({
  show: vi.fn(),
  update: vi.fn(),
  hide: vi.fn(),
}));
vi.mock('@mantine/notifications', () => ({ notifications: mantine }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  mantine.show.mockClear();
  mantine.update.mockClear();
  mantine.hide.mockClear();
});
afterEach(() => vi.useRealTimers());

const ID = 'op-1700000000000';

function start(silent?: boolean) {
  return startOperationToast({
    idPrefix: 'op',
    title: 'Doing it',
    message: 'Starting...',
    ...(silent !== undefined ? { silent } : {}),
  });
}

describe('startOperationToast', () => {
  it('shows a loading toast that stays open, under a timestamped id', () => {
    const toast = start();
    expect(toast.id).toBe(ID);
    expect(mantine.show).toHaveBeenCalledExactlyOnceWith({
      id: ID,
      loading: true,
      title: 'Doing it',
      message: 'Starting...',
      autoClose: false,
    });
  });

  it('updates the message of a step, and the title only when given', () => {
    const toast = start();
    toast.progress('Step one...');
    toast.progress('Step two...', 'New title');
    expect(mantine.update.mock.calls).toEqual([
      [{ id: ID, message: 'Step one...' }],
      [{ id: ID, title: 'New title', message: 'Step two...' }],
    ]);
    expect(mantine.update.mock.calls[0][0]).not.toHaveProperty('title');
  });

  it('succeeds green, closing after 5 s, unless told otherwise', () => {
    const toast = start();
    toast.succeed({ title: 'Done', message: 'It worked' });
    toast.succeed({
      title: 'Partly',
      message: 'Some of it',
      color: 'yellow',
      autoClose: 10000,
    });
    expect(mantine.update.mock.calls).toEqual([
      [
        {
          id: ID,
          loading: false,
          title: 'Done',
          message: 'It worked',
          color: 'green',
          autoClose: 5000,
        },
      ],
      [
        {
          id: ID,
          loading: false,
          title: 'Partly',
          message: 'Some of it',
          color: 'yellow',
          autoClose: 10000,
        },
      ],
    ]);
  });

  it('fails with the notice, staying open unless it sets autoClose', () => {
    const toast = start();
    toast.fail({ title: 'Failed', message: 'Boom', color: 'red' });
    toast.fail({
      title: 'Already there',
      message: 'Nothing to do',
      color: 'blue',
      autoClose: 8000,
    });
    expect(mantine.update.mock.calls).toEqual([
      [
        {
          id: ID,
          loading: false,
          title: 'Failed',
          message: 'Boom',
          color: 'red',
          autoClose: false,
        },
      ],
      [
        {
          id: ID,
          loading: false,
          title: 'Already there',
          message: 'Nothing to do',
          color: 'blue',
          autoClose: 8000,
        },
      ],
    ]);
  });

  it('passes only the notice fields on', () => {
    const toast = start();
    toast.fail({
      title: 'T',
      message: 'M',
      color: 'red',
      effect: 'none',
    } as Parameters<typeof toast.fail>[0]);
    expect(Object.keys(mantine.update.mock.calls[0][0]).sort()).toEqual([
      'autoClose',
      'color',
      'id',
      'loading',
      'message',
      'title',
    ]);
  });

  it('hides the toast on a cancelled prompt', () => {
    const toast = start();
    toast.cancel();
    expect(mantine.hide).toHaveBeenCalledExactlyOnceWith(ID);
  });

  it('shows and updates nothing when silent, and still hides on cancel', () => {
    const toast = start(true);
    toast.progress('Step');
    toast.succeed({ title: 'Done', message: 'ok' });
    toast.fail({ title: 'Failed', message: 'no', color: 'red' });
    toast.cancel();
    expect(mantine.show).not.toHaveBeenCalled();
    expect(mantine.update).not.toHaveBeenCalled();
    expect(mantine.hide).toHaveBeenCalledExactlyOnceWith(ID);
  });
});
