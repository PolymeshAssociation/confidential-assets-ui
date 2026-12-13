// The observer page renders with no wallet and no confidential key: only the chain connection
// (and an indexer that is not configured). Rendered to a string, with the app's contexts
// replaced by minimal values.
import { renderWithApp } from '@/test/render';
import { createElement as h } from 'react';
import { describe, expect, it } from 'vitest';
import { ObserverPage } from '../ObserverPage';

const render = (url: string): string => renderWithApp(h(ObserverPage), { url });

describe('ObserverPage', () => {
  it('renders with no wallet and no key', () => {
    const html = render('/observer');
    expect(html).toContain('data-testid="observer-page"');
    expect(html).toContain('This is the public record');
    expect(html).toContain('data-testid="observer-trees"');
    expect(html).toContain('data-testid="observer-transfers"');
    // No indexer: the note, and opening a transfer by its ID still works.
    expect(html).toContain('data-feature="observer"');
    expect(html).toContain('data-testid="observer-open-by-id"');
    expect(html).toContain('data-testid="observer-assets"');
    // Observer mode, with the key option disabled and a link to the picker.
    expect(html).toContain('data-testid="viewing-as"');
    expect(html).toContain('Select a confidential account to compare');
    expect(html).not.toContain('data-testid="decrypted-value"');
  });

  it('stays in observer mode for view=key when no key is selected', () => {
    const html = render(`/observer?view=key&settlement=0x${'11'.repeat(32)}`);
    expect(html).not.toContain('observer-role-badge');
    expect(html).toContain('Select a confidential account to compare');
  });
});
