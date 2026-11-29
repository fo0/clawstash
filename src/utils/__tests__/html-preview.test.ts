import { describe, expect, it } from 'vitest';
import { buildHtmlPreview } from '../html-preview';

const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';

describe('buildHtmlPreview', () => {
  it('wraps a fragment in a full, readable document', () => {
    const doc = buildHtmlPreview('<p>Hi</p>');
    expect(doc.startsWith('<!DOCTYPE html><html><head><meta charset="utf-8">')).toBe(true);
    expect(doc).toContain(VIEWPORT);
    expect(doc).toContain('font-size:16px');
    expect(doc).toContain('line-height:1.6');
    expect(doc.endsWith('<body><p>Hi</p></body></html>')).toBe(true);
  });

  it('leaves a complete document alone', () => {
    const full = `<!DOCTYPE html><html><head><meta charset="utf-8">${VIEWPORT}<title>t</title></head><body>x</body></html>`;
    expect(buildHtmlPreview(full)).toBe(full);
  });

  it('adds the missing charset and viewport right after <head>', () => {
    const doc = buildHtmlPreview(
      '<!doctype html><html lang="en"><head><title>t</title></head></html>',
    );
    expect(doc).toBe(
      `<!doctype html><html lang="en"><head><meta charset="utf-8">${VIEWPORT}<title>t</title></head></html>`,
    );
  });

  it('adds a doctype to a document that lacks one, keeping its charset', () => {
    const doc = buildHtmlPreview('<html><head><meta charset="latin1"></head><body>x</body></html>');
    expect(doc).toBe(
      `<!DOCTYPE html><html><head>${VIEWPORT}<meta charset="latin1"></head><body>x</body></html>`,
    );
  });

  it('creates a head when the document has none', () => {
    expect(buildHtmlPreview('<html><body>x</body></html>')).toBe(
      `<!DOCTYPE html><html><head><meta charset="utf-8">${VIEWPORT}</head><body>x</body></html>`,
    );
  });

  it('does not mistake <header> for <head>', () => {
    const doc = buildHtmlPreview('<html><body><header>h</header></body></html>');
    expect(doc).toContain('<html><head><meta charset="utf-8">');
    expect(doc).toContain('<header>h</header>');
  });

  it('treats text that merely mentions <html> as a fragment', () => {
    expect(buildHtmlPreview('Use the <html> tag').startsWith('<!DOCTYPE html><html><head>')).toBe(
      true,
    );
  });
});
