/**
 * `SettlementDraftModal` and a key's stored answer: it is offered again (its proofs file) only
 * after a check against the chain says it is still live, and only while the draft is open. An
 * answer withdrawn or out of date says so and is not offered; a check that fails offers it as
 * before (the chain refuses a dead proof). Mantine renders only element children (no host
 * elements); each `Text` records what it shows and each `DraftFileActions` the file it offers.
 * The mocks follow `draftRolesLock.test.ts`.
 */

import type { ReactNode } from 'react';
import {
  act,
  Children,
  Fragment,
  createElement as h,
  isValidElement,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALREADY_ANSWERED,
  ANSWER_OUT_OF_DATE,
  ANSWER_WITHDRAWN,
  STEP_CHECKING_ANSWER,
  THIRD_PARTY_SUBMITTER,
} from '../draftCopy';

const KEY_A = { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' };
const PROOF = { legId: 0, role: 'sender', proof: '0xab' };

const seen = vi.hoisted(() => ({
  texts: [] as string[],
  /** The labels of the files offered (`DraftFileActions`). */
  files: [] as string[],
  /** The labels of the file inputs shown (`DraftFileBox`). */
  boxes: [] as string[],
}));
const status = vi.hoisted(() => ({ label: 'Open' }));
/** The answer check: resolves with `next`, or waits for the test when `hold`. */
const check = vi.hoisted(() => ({
  next: { live: true } as unknown,
  fail: false,
  hold: null as null | ((v: unknown) => void),
  calls: 0,
}));

const textOf = (children: ReactNode): string =>
  Children.toArray(children)
    .map((c) => (typeof c === 'string' || typeof c === 'number' ? c : ''))
    .join('');

vi.mock('@mantine/core', () => {
  const box = ({ children }: { children?: ReactNode }) =>
    h(
      Fragment,
      null,
      ...Children.toArray(children).filter((c) => isValidElement(c)),
    );
  const Modal = (props: { children?: ReactNode }) => {
    seen.texts = [];
    seen.files = [];
    seen.boxes = [];
    return box(props);
  };
  const Text = ({ children }: { children?: ReactNode }) => {
    seen.texts.push(textOf(children));
    return null;
  };
  const Accordion = Object.assign(box, {
    Item: box,
    Control: box,
    Panel: box,
  });
  return {
    ...Object.fromEntries(
      ['Alert', 'Badge', 'Card', 'Group', 'Loader', 'SimpleGrid', 'Stack'].map(
        (name) => [name, box],
      ),
    ),
    Accordion,
    Button: () => null,
    Modal,
    Text,
  };
});
vi.mock('@tabler/icons-react', () => ({
  IconAlertCircle: () => null,
  IconTrash: () => null,
}));
vi.mock('@/components', () => ({ TruncatedKey: () => null }));
vi.mock('@/components/common/SectionLabel', () => ({
  SectionLabel: () => null,
}));
vi.mock('@/components/common/confirmAction', () => ({
  confirmAction: () => {},
}));
vi.mock('../draft/DraftFileBox', () => ({
  DraftFileActions: (p: { label: string }) => {
    seen.files.push(p.label);
    return null;
  },
  DraftFileBox: (p: { label: string }) => {
    seen.boxes.push(p.label);
    return null;
  },
}));
vi.mock('../draft/DraftProofTable', () => ({ DraftProofTable: () => null }));
vi.mock('../details/LegParties', () => ({ LegParties: () => null }));
vi.mock('../draft/DraftLegMediators', () => ({
  DraftLegMediators: () => null,
}));
vi.mock('@/hooks/useAssetMediators', () => ({
  useAssetMediators: () => ({ lookup: { state: 'idle' }, retry: () => {} }),
}));
vi.mock('@/hooks/useLegParties', () => ({
  useLegParties: () => ({
    partyOf: () => ({ kind: 'hidden' }),
    lookUp: () => {},
    retry: () => {},
  }),
}));
vi.mock('../draft/DraftSubmitResult', () => ({
  DraftSubmitResult: () => null,
}));
vi.mock('../draft/useDraftSubmit', () => ({
  draftStatus: () => ({ label: status.label, color: 'blue' }),
  useAccountName: () => () => 'Submitter',
  useDraftSubmit: () => ({ busy: false, result: null, error: null }),
}));
vi.mock('@/services/confidential/settlement', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/services/confidential/settlement')
  >()),
  draftProgress: () => ({ complete: false, missing: [] }),
}));
vi.mock('@/services/confidential/dartWorkerClient', async () => {
  const { fakeUnlockSource } = await import('@/test/fakeWorker');
  return { dartWorker: fakeUnlockSource() };
});
// The same values on every render, as the providers give.
const stable = vi.hoisted(() => ({
  key: { selectedKey: { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' } },
  polymesh: { selectedAccount: null },
  asset: { registeredAssets: [], getAssetDetails: async () => null },
  settlement: { submitDraft: async () => {} },
}));
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => stable.key,
}));
vi.mock('@/hooks/usePolymesh', () => ({ usePolymesh: () => stable.polymesh }));
vi.mock('@/hooks/useAsset', () => ({ useAsset: () => stable.asset }));
vi.mock('@/hooks/useSettlement', () => ({
  useSettlement: () => stable.settlement,
}));
const drafts = vi.hoisted(() => ({
  openDraft: async (_draft: unknown, record: unknown) => ({
    opened: { legs: [], onChain: 'absent', expiresAtMs: 0 },
    record,
  }),
  checkMyPart: async () => [],
  answerOf: () => ({
    type: 'polymesh-confidential-settlement-proofs',
    version: 1,
    proofs: [{ legId: 0, role: 'sender', proof: '0xab' }],
  }),
  checkAnswer: () => {
    check.calls++;
    if (check.fail) return Promise.reject(new Error('node gone'));
    if (check.hold) return new Promise((r) => (check.hold = r));
    return Promise.resolve(check.next);
  },
  buildBundle: async () => null,
  refreshDrafts: () => {},
}));
vi.mock('@/hooks/useSettlementDraft', () => ({
  useSettlementDraft: () => drafts,
}));

/** A draft opened here (not created here): an answer is offered as a file. */
const RECORD = {
  draft: {
    submitter: 'Submitter',
    settlementRef: '0x01',
    legCount: 1,
    settlementProof: '0x00',
  },
  received: [],
  answers: [{ accountPublicKey: KEY_A.publicKey, proofs: [PROOF], at: 1 }],
};

describe('draft dialog: a stored answer', () => {
  let root: Awaited<
    ReturnType<typeof import('@/test/hostlessRoot').createHostlessRoot>
  >;

  const render = async (record: object = RECORD) => {
    const { createHostlessRoot } = await import('@/test/hostlessRoot');
    const { SettlementDraftModal } = await import(
      '../draft/SettlementDraftModal'
    );
    root = await createHostlessRoot();
    await root.render(
      h(SettlementDraftModal, {
        opened: true,
        onClose: () => {},
        record: record as never,
      }),
    );
    // The answer check ends.
    await act(async () => {});
  };
  const offered = () => seen.files.includes('proofs');

  beforeEach(() => {
    status.label = 'Open';
    check.next = { live: true };
    check.fail = false;
    check.hold = null;
    check.calls = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(async () => {
    await root.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('still live: offered again', async () => {
    await render();
    expect(check.calls).toBe(1);
    expect(seen.texts).toContain(ALREADY_ANSWERED);
    expect(offered()).toBe(true);
  });

  it('not offered while the check runs', async () => {
    check.hold = () => {};
    await render();
    expect(seen.texts).toContain(STEP_CHECKING_ANSWER);
    expect(offered()).toBe(false);
    await act(async () => check.hold!({ live: true }));
    expect(offered()).toBe(true);
  });

  it('out of date: says so and is not offered', async () => {
    check.next = { live: false, reason: 'outOfDate' };
    await render();
    expect(seen.texts).toContain(ANSWER_OUT_OF_DATE);
    expect(seen.texts).not.toContain(ALREADY_ANSWERED);
    expect(offered()).toBe(false);
  });

  it('withdrawn: says so and is not offered', async () => {
    check.next = { live: false, reason: 'withdrawn' };
    await render();
    expect(seen.texts).toContain(ANSWER_WITHDRAWN);
    expect(offered()).toBe(false);
  });

  it('a failed check offers it as before', async () => {
    check.fail = true;
    await render();
    expect(seen.texts).toContain(ALREADY_ANSWERED);
    expect(offered()).toBe(true);
  });

  it('a closed draft: not checked, not offered', async () => {
    status.label = 'Expired';
    await render();
    expect(check.calls).toBe(0);
    expect(offered()).toBe(false);
  });

  // Created here (mediator counts known): the proofs card shows.
  const CREATED = { ...RECORD, mediatorCounts: [0] };

  it('an open draft takes more proofs', async () => {
    await render(CREATED);
    expect(seen.boxes).toContain('Add proofs');
  });

  it('an expired draft takes no more proofs and offers no submit', async () => {
    status.label = 'Expired';
    await render(CREATED);
    expect(seen.boxes).not.toContain('Add proofs');
    expect(seen.texts).not.toContain(THIRD_PARTY_SUBMITTER);
  });

  it('an open draft offers the submit card', async () => {
    await render(CREATED);
    expect(seen.texts).toContain(THIRD_PARTY_SUBMITTER);
  });
});
