import type { LegStatus } from '@/types/settlement';
import { describe, expect, it } from 'vitest';
import {
  finalizationText,
  sortedMediators,
  stepLabel,
} from '../settlementStatusText';

describe('finalizationText', () => {
  it('speaks of claims and counter updates only once the transfer executed', () => {
    expect(finalizationText('Executed', 2).badge).toBe(
      'Awaiting claim / counter update (2)',
    );
    for (const status of ['Pending', 'Rejected', undefined]) {
      const text = finalizationText(status, 1);
      expect(text.badge).toBe('Pending finalization (1)');
      expect(text.short).not.toMatch(/claim/);
      expect(text.rowLabel).not.toMatch(/claim/);
    }
  });
});

describe('sortedMediators', () => {
  it('lists mediators by index whatever the map order', () => {
    const map = new Map<number, LegStatus>([
      [2, 'Pending'],
      [0, 'Affirmed'],
      [1, 'Rejected'],
    ]);
    expect(sortedMediators(map).map(([i]) => i)).toEqual([0, 1, 2]);
  });
});

describe('stepLabel', () => {
  it('shortens both outcomes on a phone', () => {
    expect(stepLabel('unknown', true)).toBe('Unknown');
    expect(stepLabel('unknown', false)).toBe('Outcome unknown');
    expect(stepLabel('done', true)).toBe('Done');
    expect(stepLabel('done', false)).toBe('Complete');
  });
});
