import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatTime } from '../formatDate';

// A fixed instant; the expectations are built with the same locale and the process's time zone,
// so the test does not depend on where it runs.
const AT = Date.UTC(2026, 11, 10, 14, 5, 9);

describe('formatDate helpers', () => {
  it('formatDate is the date alone, month as a word', () => {
    expect(formatDate(AT)).toBe(
      new Date(AT).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }),
    );
    expect(formatDate(AT)).not.toMatch(/:/);
  });

  it('formatTime is hour and minute, without seconds', () => {
    expect(formatTime(AT)).toMatch(/^\d{2}:\d{2} (AM|PM)$/);
    expect(formatTime(AT, { locale: 'en-GB' })).toMatch(/^\d{2}:\d{2}$/);
  });

  it('formatDateTime is the date, then the time, with no seconds', () => {
    expect(formatDateTime(AT)).toBe(`${formatDate(AT)}, ${formatTime(AT)}`);
    expect(formatDateTime(AT)).not.toMatch(/:\d{2}:/);
  });
});
