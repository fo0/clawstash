import { describe, expect, it } from 'vitest';
import { attachmentTypeHint, isAttachmentFile, isBinaryFile } from '../attachment';

describe('isAttachmentFile', () => {
  it('is true for flagged files and for any base64 file', () => {
    expect(isAttachmentFile({ filename: 'a', attachment: true, encoding: 'utf8' })).toBe(true);
    expect(isAttachmentFile({ filename: 'a', attachment: false, encoding: 'base64' })).toBe(true);
    expect(isAttachmentFile({ filename: 'a', attachment: false, encoding: 'utf8' })).toBe(false);
    expect(isAttachmentFile({ filename: 'a' })).toBe(false);
  });
});

describe('isBinaryFile', () => {
  it('follows the encoding', () => {
    expect(isBinaryFile({ encoding: 'base64' })).toBe(true);
    expect(isBinaryFile({ encoding: 'utf8' })).toBe(false);
  });
});

describe('attachmentTypeHint', () => {
  it('names the extension and the data kind', () => {
    expect(attachmentTypeHint({ filename: 'logo.png', encoding: 'base64' })).toBe('PNG · binary');
    expect(attachmentTypeHint({ filename: 'run.log', encoding: 'utf8' })).toBe('LOG · text');
  });

  it('falls back to the kind alone', () => {
    expect(attachmentTypeHint({ filename: 'blob', encoding: 'base64' })).toBe('binary');
    expect(attachmentTypeHint({ filename: '.env', encoding: 'utf8' })).toBe('text');
    expect(attachmentTypeHint({ filename: 'trailing.', encoding: 'utf8' })).toBe('text');
  });
});
