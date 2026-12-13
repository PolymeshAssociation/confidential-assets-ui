import type { ConfidentialKey } from '@/context/confidential-key/types';
import { describe, expect, it } from 'vitest';
import { prunePicks, registrationOption } from '../registrationOptions';

const key = (
  n: string,
  status: Pick<ConfidentialKey, 'registeredDid' | 'registrationCheckFailed'>,
): ConfidentialKey => ({
  alias: n,
  publicKey: `0xacc${n}`,
  encryptionPublicKey: `0xenc${n}`,
  createdAt: 0,
  account: 0,
  legacy: false,
  ...status,
});

const registered = key('R', { registeredDid: '0xd1d' });
const unregistered = key('U', { registeredDid: null });
const failed = key('F', { registeredDid: null, registrationCheckFailed: true });
const unknown = key('K', {});

describe('registrationOption', () => {
  it('enables only a registered key and names the reason for the others', () => {
    expect(registrationOption(registered, true)).toEqual({
      disabled: false,
      reason: '',
    });
    expect(registrationOption(unregistered, true).reason).toBe(
      'not registered on chain',
    );
    expect(registrationOption(failed, true).reason).toBe(
      'could not check registration',
    );
    expect(registrationOption(unknown, false).reason).toBe(
      'checking registration…',
    );
  });

  it('keeps a key registered whose later lookup failed', () => {
    const stale = key('S', {
      registeredDid: '0xd1d',
      registrationCheckFailed: true,
    });
    expect(registrationOption(stale, true).disabled).toBe(false);
  });
});

describe('prunePicks', () => {
  it('drops only keys confirmed unregistered, never one whose lookup failed', () => {
    const keys = [registered, unregistered, failed, unknown];
    const { kept, removed } = prunePicks(
      ['0xencR', '0xencU', '0xencF', '0xencK', '0xmanual'],
      keys,
    );
    expect(kept).toEqual(['0xencR', '0xencF', '0xencK', '0xmanual']);
    expect(removed.map((k) => k.alias)).toEqual(['U']);
  });
});
