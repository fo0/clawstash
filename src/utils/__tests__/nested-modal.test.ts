// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { containsAppModal } from '../nested-modal';

function fragment(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe('containsAppModal', () => {
  it('finds an app-owned match among the descendants', () => {
    const root = fragment('<div><div role="dialog"></div></div>');
    expect(containsAppModal(root, '[role="dialog"]')).toBe(true);
  });

  it('never matches the container itself', () => {
    const root = fragment('');
    root.setAttribute('role', 'dialog');
    expect(containsAppModal(root, '[role="dialog"]')).toBe(false);
  });

  it('skips matches inside rendered Markdown', () => {
    const root = fragment(
      '<div class="markdown-body"><p><span aria-modal="true"></span></p></div>',
    );
    expect(containsAppModal(root, '[aria-modal="true"]')).toBe(false);
  });

  it('still finds an app-owned match next to a user-authored one', () => {
    const root = fragment(
      '<div class="markdown-body"><div role="dialog"></div></div><div role="dialog"></div>',
    );
    expect(containsAppModal(root, '[role="dialog"]')).toBe(true);
  });
});
