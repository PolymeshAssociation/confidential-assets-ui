import { stubLocalStorage } from '@/test/memoryStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteRegistrationLeaf,
  deleteRegistrationLeavesOfAccount,
  loadRegistrationLeaf,
  saveRegistrationLeaf,
} from '../registrationLeafStorage';

describe('registrationLeafStorage', () => {
  beforeEach(() => {
    stubLocalStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps one leaf index per network, account and asset', () => {
    saveRegistrationLeaf('0xg1', '0xacc', '7', 12n);
    saveRegistrationLeaf('0xg2', '0xacc', '7', '40');
    saveRegistrationLeaf('0xg1', '0xacc', '8', 3n);
    expect(loadRegistrationLeaf('0xg1', '0xacc', '7')).toBe(12n);
    expect(loadRegistrationLeaf('0xg2', '0xacc', '7')).toBe(40n);
    expect(loadRegistrationLeaf('0xg1', '0xacc', '8')).toBe(3n);
    expect(loadRegistrationLeaf('0xg1', '0xother', '7')).toBeNull();
    deleteRegistrationLeaf('0xg1', '0xacc', '8');
    expect(loadRegistrationLeaf('0xg1', '0xacc', '8')).toBeNull();
  });

  it('ignores a value that is not a whole number', () => {
    localStorage.setItem('polymesh_registration_leaf_0xg1_7_0xacc', '-1');
    expect(loadRegistrationLeaf('0xg1', '0xacc', '7')).toBeNull();
    localStorage.setItem('polymesh_registration_leaf_0xg1_7_0xacc', '1e3');
    expect(loadRegistrationLeaf('0xg1', '0xacc', '7')).toBeNull();
  });

  it('removes every leaf of an account with its key, on every network', () => {
    saveRegistrationLeaf('0xg1', '0xacc', '7', 12n);
    saveRegistrationLeaf('0xg2', '0xacc', '9', 4n);
    saveRegistrationLeaf('0xg1', '0xother', '7', 5n);
    deleteRegistrationLeavesOfAccount('0xacc');
    expect(loadRegistrationLeaf('0xg1', '0xacc', '7')).toBeNull();
    expect(loadRegistrationLeaf('0xg2', '0xacc', '9')).toBeNull();
    expect(loadRegistrationLeaf('0xg1', '0xother', '7')).toBe(5n);
  });
});
