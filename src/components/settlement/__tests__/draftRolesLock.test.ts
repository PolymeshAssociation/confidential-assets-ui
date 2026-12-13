/**
 * `SettlementDraftModal` wired to the draft roles reader over a fake worker: the legs "Check my
 * part" decrypts (amount, asset, sender and receiver) go when the keys are locked, when the
 * worker crashes, and when another key is selected, and never render for the other key. A key
 * that already built its proofs can still read its legs. Mantine renders only element children
 * (no host elements); each `Text` and `Button` records what it shows.
 */

import type { DraftLegRole } from '@/services/confidential/settlement';
import { createHostlessRoot } from '@/test/hostlessRoot';
import type { ReactNode } from 'react';
import {
  act,
  Children,
  Fragment,
  createElement as h,
  isValidElement,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALREADY_ANSWERED, MY_LEGS_AGAIN, PROOFS_IN_DRAFT } from '../draftCopy';

const KEY_A = { publicKey: '0x' + 'aa'.repeat(32), alias: 'A' };
const KEY_B = { publicKey: '0x' + 'bb'.repeat(32), alias: 'B' };

const ROLE: DraftLegRole = {
  legId: 0,
  role: 'receiver',
  leg: {
    assetId: '7',
    amount: '25',
    senderEncryptionKey: '0x' + 'cc'.repeat(32),
    receiverEncryptionKey: '0x' + 'dd'.repeat(32),
  } as DraftLegRole['leg'],
};
/** What the dialog shows for `ROLE` (`roleLine`), with its parties under it. */
const ROLE_TEXT = 'Leg ID 0: you receive 25 ABC.';
/** What the `LegParties` stand-in shows for `ROLE`'s parties. */
const PARTIES_TEXT = `parties ${'0x' + 'cc'.repeat(32)} -> ${'0x' + 'dd'.repeat(32)}`;

/** The texts of the last render, every render's texts, and the buttons by test ID. */
const seen = vi.hoisted(() => ({
  texts: [] as string[],
  renders: [] as string[][],
  buttons: new Map<string, { onClick?: () => unknown; disabled?: boolean }>(),
}));
/** The draft's status label (`draftStatus`). */
const status = vi.hoisted(() => ({ label: 'Open' }));
/** This key's stored answer (`answerOf`): null until a test sets one. */
const answer = vi.hoisted(() => ({ stored: null as unknown }));
const key = vi.hoisted(() => ({
  selected: null as { publicKey: string; alias: string } | null,
}));
/** The keyed read: `lastStep` runs inside it; `during` after it (a one-operation lock). */
const read = vi.hoisted(() => ({ during: () => {} }));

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
    // The root: a new render of the dialog starts here.
    seen.texts = [];
    seen.renders.push(seen.texts);
    return box(props);
  };
  const Text = ({ children }: { children?: ReactNode }) => {
    seen.texts.push(textOf(children));
    return null;
  };
  const Button = (props: {
    children?: ReactNode;
    onClick?: () => unknown;
    'data-testid'?: string;
  }) => {
    if (props['data-testid']) seen.buttons.set(props['data-testid'], props);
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
    Button,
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
  DraftFileActions: () => null,
  DraftFileBox: () => null,
}));
vi.mock('../draft/DraftProofTable', () => ({ DraftProofTable: () => null }));
vi.mock('../details/LegParties', () => ({
  LegParties: (p: {
    senderEncryptionKey: string | null;
    receiverEncryptionKey: string | null;
  }) => {
    seen.texts.push(
      `parties ${p.senderEncryptionKey} -> ${p.receiverEncryptionKey}`,
    );
    return null;
  },
}));
vi.mock('../draft/DraftLegMediators', () => ({
  DraftLegMediators: (p: { mediators: { state: string; value?: unknown } }) => {
    seen.texts.push(`mediators ${JSON.stringify(p.mediators)}`);
    return null;
  },
}));
vi.mock('@/hooks/useAssetMediators', () => ({
  useAssetMediators: (ids: string[]) => ({
    lookup:
      ids.length === 0
        ? { state: 'idle' }
        : {
            state: 'ready',
            value: new Map([
              ['7', [{ accountKey: '0x01', encryptionKey: null }]],
            ]),
          },
    retry: () => {},
  }),
}));
vi.mock('@/hooks/useLegParties', () => ({
  useLegParties: () => ({
    partyOf: () => ({ kind: 'hidden' }),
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
vi.mock('@/hooks/useConfidentialKey', () => ({
  useConfidentialKey: () => ({ selectedKey: key.selected }),
}));
vi.mock('@/hooks/usePolymesh', () => ({
  usePolymesh: () => ({ selectedAccount: null }),
}));
vi.mock('@/hooks/useAsset', () => ({
  useAsset: () => ({
    registeredAssets: [{ assetId: '7', symbol: 'ABC', decimals: 0 }],
    getAssetDetails: async () => null,
  }),
}));
vi.mock('@/hooks/useSettlement', () => ({
  useSettlement: () => ({ submitDraft: async () => {} }),
}));
const OPENED = { legs: [new Uint8Array(3)], onChain: 'absent', expiresAtMs: 0 };
const drafts = vi.hoisted(() => ({
  openDraft: async (_draft: unknown, record: unknown) => ({
    opened: OPENED,
    record,
  }),
  checkMyPart: async <T>(
    _opened: unknown,
    lastStep?: (roles: DraftLegRole[]) => T,
  ): Promise<T | DraftLegRole[]> => {
    const out = lastStep ? lastStep([ROLE]) : [ROLE];
    read.during();
    return out;
  },
  answerOf: (): unknown => answer.stored,
  checkAnswer: async () => ({ live: true }),
  buildBundle: async () => null,
  refreshDrafts: () => {},
}));
vi.mock('@/hooks/useSettlementDraft', () => ({
  useSettlementDraft: () => drafts,
}));

const RECORD = {
  draft: {
    submitter: 'Submitter',
    settlementRef: '0x01',
    legCount: 1,
    settlementProof: '0x00',
  },
  received: [],
};

type Worker = { set(account: string | null): void };

describe('draft dialog: the legs "Check my part" decrypted', () => {
  let worker: Worker;
  let root: Awaited<ReturnType<typeof createHostlessRoot>>;
  let Modal: typeof import('../draft/SettlementDraftModal').SettlementDraftModal;

  const render = (record: object = RECORD) =>
    root.render(
      h(Modal, {
        opened: true,
        onClose: () => {},
        record: record as never,
      }),
    );
  const shown = () => seen.texts.includes(ROLE_TEXT);
  const partiesShown = () => seen.texts.includes(PARTIES_TEXT);
  const checkMyPart = () =>
    act(async () => {
      await seen.buttons.get('draft-check-my-part')!.onClick!();
    });

  beforeEach(async () => {
    seen.renders = [];
    seen.buttons.clear();
    read.during = () => {};
    answer.stored = null;
    status.label = 'Open';
    key.selected = KEY_A;
    worker = (await import('@/services/confidential/dartWorkerClient'))
      .dartWorker as unknown as Worker;
    worker.set(KEY_A.publicKey);
    ({ SettlementDraftModal: Modal } = await import(
      '../draft/SettlementDraftModal'
    ));
    root = await createHostlessRoot();
    await render();
  });
  afterEach(async () => {
    await root.unmount();
    vi.unstubAllGlobals();
  });

  it('shows the legs while the keys are unlocked; a Lock or a worker crash clears them', async () => {
    await checkMyPart();
    expect(shown()).toBe(true);
    expect(partiesShown()).toBe(true);
    // The leg's asset's mediators, from the chain.
    expect(seen.texts).toContain(
      `mediators ${JSON.stringify({ state: 'ready', value: [{ accountKey: '0x01', encryptionKey: null }] })}`,
    );
    await act(async () => worker.set(null));
    expect(shown()).toBe(false);
    expect(partiesShown()).toBe(false);
    // "Check my part" is offered again. (A crash forgets the session the same way: no
    // account unlocked, and the listeners told.)
    expect(seen.texts).toContain('Your legs, after “Check my part”.');
  });

  it('another key unlocked clears them', async () => {
    await checkMyPart();
    await act(async () => worker.set(KEY_B.publicKey));
    expect(shown()).toBe(false);
  });

  it('a one-operation unlock shows its own legs', async () => {
    read.during = () => worker.set(null);
    await checkMyPart();
    expect(shown()).toBe(true);
  });

  it('another key selected: no render shows the earlier key’s legs', async () => {
    await checkMyPart();
    expect(shown()).toBe(true);
    const before = seen.renders.length;
    key.selected = KEY_B;
    await render();
    const after = seen.renders.slice(before);
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((texts) => texts.includes(ROLE_TEXT))).toBe(false);
  });

  describe('a key that already built its proofs', () => {
    const PROOF = { legId: 0, role: 'receiver', proof: '0xab' };
    const answered = async (record: object) => {
      answer.stored = { proofs: [PROOF] };
      await render(record);
      // The stored answer is checked against the chain first.
      await act(async () => {});
    };

    it('offers its proofs file and can still read its legs and their parties', async () => {
      await answered(RECORD);
      expect(seen.texts).toContain(ALREADY_ANSWERED);
      expect(seen.buttons.has('draft-check-my-part')).toBe(true);
      await checkMyPart();
      expect(shown()).toBe(true);
      expect(partiesShown()).toBe(true);
      // Still answered: nothing to build again.
      expect(seen.texts).toContain(ALREADY_ANSWERED);
    });

    it('a Lock clears the legs; "Check my part" is offered again', async () => {
      await answered(RECORD);
      await checkMyPart();
      seen.buttons.clear();
      await act(async () => worker.set(null));
      expect(shown()).toBe(false);
      expect(seen.buttons.has('draft-check-my-part')).toBe(true);
    });

    it('says where its proofs are when they were added to this draft', async () => {
      await answered({
        ...RECORD,
        mediatorCounts: [0],
        received: [{ ...PROOF, legId: 0 }],
      });
      expect(seen.texts).toContain(PROOFS_IN_DRAFT);
      expect(seen.texts).not.toContain(ALREADY_ANSWERED);
    });
  });

  it('a closed draft: its legs can be read, and nothing is offered to build', async () => {
    status.label = 'Expired';
    seen.buttons.clear();
    await render();
    expect(seen.texts).toContain(MY_LEGS_AGAIN);
    expect(seen.buttons.get('draft-check-my-part')!.disabled).toBe(false);
    await checkMyPart();
    expect(shown()).toBe(true);
    expect(partiesShown()).toBe(true);
    expect(seen.buttons.has('draft-build-proofs')).toBe(false);
  });
});
