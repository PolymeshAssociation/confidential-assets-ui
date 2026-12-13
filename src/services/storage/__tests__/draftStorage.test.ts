import type { SettlementDraftV1 } from '@/services/confidential/settlement/draftFormat';
import { DRAFT_TYPE } from '@/services/confidential/settlement/draftFormat';
import { memoryStorage, stubLocalStorage } from '@/test/memoryStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettlementDraftRecord } from '../draftStorage';
import {
  DraftStorageFullError,
  deleteDraftRecord,
  getDraftRecord,
  listDraftRecords,
  parseDraftRecord,
  recordForOpen,
  saveDraftRecord,
  serializeDraftRecord,
} from '../draftStorage';

const GENESIS = '0x' + 'ab'.repeat(32);
const REF = '0x' + '77'.repeat(32);
const draft: SettlementDraftV1 = {
  type: DRAFT_TYPE,
  version: 1,
  genesisHash: GENESIS,
  submitter: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
  settlementRef: REF,
  settlementProof: '0xaa',
  legCount: 1,
  rootBlock: 5,
  createdAt: 10,
};
const RECORD: SettlementDraftRecord = {
  version: 1,
  draft,
  label: 'Rent',
  mediatorCounts: [1],
  received: [{ role: 'mediator', legId: 0, mediatorIndex: 0, proof: '0x01' }],
  answers: [
    {
      accountPublicKey: '0x' + '11'.repeat(32),
      proofs: [{ role: 'sender', legId: 0, proof: '0x02' }],
      at: 3,
    },
  ],
  submitted: { txHash: '0xbb', blockNumber: 9 },
  savedAt: 1,
};

describe('draftStorage', () => {
  beforeEach(() => {
    stubLocalStorage();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('round-trips a record, lists it for its chain only, and deletes it', () => {
    saveDraftRecord(RECORD);
    const got = getDraftRecord(GENESIS, REF);
    expect(got).toEqual({ ...RECORD, savedAt: got!.savedAt });
    expect(listDraftRecords(GENESIS)).toHaveLength(1);
    expect(listDraftRecords('0x' + 'cd'.repeat(32))).toEqual([]);
    deleteDraftRecord(GENESIS, REF);
    expect(getDraftRecord(GENESIS, REF)).toBeNull();
  });

  it('writes only the known fields', () => {
    const json = serializeDraftRecord({
      ...RECORD,
      amount: 5,
      draft: { ...draft, secret: 'x' },
    } as never);
    expect(json).not.toContain('amount');
    expect(json).not.toContain('secret');
  });

  it('drops a malformed entry', () => {
    expect(parseDraftRecord('{nope')).toBeNull();
    const good = JSON.parse(serializeDraftRecord(RECORD));
    expect(
      parseDraftRecord(JSON.stringify({ ...good, version: 2 })),
    ).toBeNull();
    expect(
      parseDraftRecord(
        JSON.stringify({ ...good, received: [{ role: 'x', legId: 0 }] }),
      ),
    ).toBeNull();
    expect(
      parseDraftRecord(JSON.stringify({ ...good, mediatorCounts: [1, 2] })),
    ).toBeNull();
    // One bad entry doesn't break the list.
    localStorage.setItem(`polymesh_settlement_draft_${GENESIS}_0xbad`, '{');
    saveDraftRecord(RECORD);
    expect(listDraftRecords(GENESIS)).toHaveLength(1);
  });

  it('surfaces a full storage as DraftStorageFullError', () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    };
    vi.stubGlobal('localStorage', storage);
    expect(() => saveDraftRecord(RECORD)).toThrow(DraftStorageFullError);
    expect(() => saveDraftRecord(RECORD)).toThrow(
      "This browser's storage is full. Download the file to keep it.",
    );
  });

  describe('recordForOpen (storage full at creation)', () => {
    it('keeps the in-memory record whole when nothing is stored', () => {
      const storage = memoryStorage();
      storage.setItem = () => {
        throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      };
      vi.stubGlobal('localStorage', storage);
      expect(() => saveDraftRecord(RECORD)).toThrow(DraftStorageFullError);
      const got = recordForOpen(draft, RECORD);
      expect(got).toBe(RECORD);
      expect(got.mediatorCounts).toEqual([1]);
      expect(got.received).toHaveLength(1);
    });

    it('prefers the stored record', () => {
      saveDraftRecord({ ...RECORD, label: 'Stored' });
      expect(recordForOpen(draft, RECORD).label).toBe('Stored');
    });

    it('ignores an in-memory record of another draft or chain', () => {
      const other = {
        ...RECORD,
        draft: { ...draft, settlementRef: '0x' + '88'.repeat(32) },
      };
      const opened = recordForOpen(draft, other);
      expect(opened.mediatorCounts).toBeUndefined();
      expect(opened.received).toEqual([]);
      const otherChain = {
        ...RECORD,
        draft: { ...draft, genesisHash: '0x' + 'cd'.repeat(32) },
      };
      expect(recordForOpen(draft, otherChain).mediatorCounts).toBeUndefined();
    });

    it('is a new, empty record without either', () => {
      const opened = recordForOpen(draft);
      expect(opened).toMatchObject({ draft, received: [], answers: [] });
      expect(opened.mediatorCounts).toBeUndefined();
    });
  });
});
