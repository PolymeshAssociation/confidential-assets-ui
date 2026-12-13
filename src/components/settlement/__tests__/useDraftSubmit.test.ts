import { BundleRefusedLocallyError } from '@/services/confidential/settlement';
import { describe, expect, it } from 'vitest';
import { draftStatus, submitErrorNotice } from '../draft/useDraftSubmit';

describe('draftStatus', () => {
  const now = 1_000_000;
  it('is Settled when the chain says Finalized', () => {
    expect(
      draftStatus({ onChain: 'Finalized', expiresAtMs: null }, now),
    ).toEqual({ label: 'Settled', color: 'green' });
  });
  it('shows another chain status as is', () => {
    expect(
      draftStatus({ onChain: 'Rejected', expiresAtMs: '2000000' }, now).label,
    ).toBe('On chain: Rejected');
  });
  it('is Expired past the root age, or when the root is gone', () => {
    expect(
      draftStatus({ onChain: 'absent', expiresAtMs: '999999' }, now).label,
    ).toBe('Expired');
    expect(
      draftStatus({ onChain: 'absent', expiresAtMs: null }, now).label,
    ).toBe('Expired');
  });
  it('is Open before then', () => {
    expect(
      draftStatus({ onChain: 'absent', expiresAtMs: '1000001' }, now).label,
    ).toBe('Open');
  });
});

describe('submitErrorNotice', () => {
  it('names the party whose state is spent (item 29)', () => {
    const notice = submitErrorNotice(
      new BundleRefusedLocallyError('partyStateSpent', {
        legId: 1,
        role: 'receiver',
      }),
    );
    expect(notice).toEqual({
      color: 'yellow',
      title: 'Nothing sent',
      message:
        'The party of leg ID 1 (receiver) has already updated that balance. Ask them for a new proof.',
    });
  });
  it('says the draft is too old and that it is on chain (item 29)', () => {
    expect(
      submitErrorNotice(new BundleRefusedLocallyError('expired')).message,
    ).toBe(
      'This draft’s proof is too old to submit (older than 24 hours). Create it again.',
    );
    expect(
      submitErrorNotice(new BundleRefusedLocallyError('alreadyOnChain'))
        .message,
    ).toBe('This transfer is already on chain.');
  });
  it('falls back to the error message', () => {
    expect(submitErrorNotice(new Error('boom'))).toEqual({
      color: 'red',
      title: 'Not sent',
      message: 'boom',
    });
  });
});
