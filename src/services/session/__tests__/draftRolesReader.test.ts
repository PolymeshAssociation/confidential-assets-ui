import type { DraftLegRole } from '@/services/confidential/settlement';
import { fakeUnlockSource } from '@/test/fakeWorker';
import { describe, expect, it } from 'vitest';
import type { ReadDraftRoles } from '../draftRolesReader';
import { createDraftRolesReader } from '../draftRolesReader';

const ME = '0xaa';
const OTHER = '0xbb';
const ROLES = [{ legId: 0, role: 'receiver' }] as unknown as DraftLegRole[];

/** A keyed read: `before` runs before its last step, `after` once the last step returned. */
const keyedRead =
  (opts: { before?: () => void; after?: () => void } = {}): ReadDraftRoles =>
  async (lastStep) => {
    opts.before?.();
    const out = lastStep(ROLES);
    opts.after?.();
    return out;
  };

function mounted(worker: ReturnType<typeof fakeUnlockSource>) {
  const reader = createDraftRolesReader(worker);
  reader.subscribe(() => {});
  reader.reset(ME);
  return reader;
}

describe('draft roles reader', () => {
  it('shows the legs read, and a lock clears them', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    expect(await reader.read(ME, keyedRead())).toBe(ROLES);
    expect(reader.getSnapshot().walk).toBe(ROLES);
    worker.set(null);
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
  });

  it('another key unlocked clears them', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    await reader.read(ME, keyedRead());
    worker.set(OTHER);
    expect(reader.getSnapshot().walk).toBeNull();
  });

  it('shows nothing when locked before the last step', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const read = keyedRead({ before: () => worker.set(null) });
    expect(await reader.read(ME, read)).toBeNull();
    expect(reader.getSnapshot().walk).toBeNull();
  });

  it('shows a one-operation unlock’s own result, locked after its last step', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const read = keyedRead({ after: () => worker.set(null) });
    expect(await reader.read(ME, read)).toBe(ROLES);
    expect(reader.getSnapshot().walk).toBe(ROLES);
  });

  it('another key or draft (reset) drops a read still running', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const read = keyedRead({ before: () => reader.reset(ME) });
    expect(await reader.read(ME, read)).toBeNull();
    expect(reader.getSnapshot().walk).toBeNull();
  });

  it('a failed read shows nothing, rejects, and allows another read', async () => {
    const worker = fakeUnlockSource(ME);
    const reader = mounted(worker);
    const failing: ReadDraftRoles = async () => {
      throw new Error('Locked');
    };
    await expect(reader.read(ME, failing)).rejects.toThrow('Locked');
    expect(reader.getSnapshot()).toMatchObject({ walk: null, state: 'idle' });
    expect(await reader.read(ME, keyedRead())).toBe(ROLES);
  });
});
