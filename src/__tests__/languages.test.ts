import { expect, it } from 'vitest';
import { LANGUAGE_NAME_SUGGESTIONS, resolvePrismLanguage } from '../languages';

it('suggests only language names that resolve to a grammar', () => {
  expect(LANGUAGE_NAME_SUGGESTIONS).toEqual(expect.arrayContaining(['python', 'yaml']));
  for (const name of LANGUAGE_NAME_SUGGESTIONS) {
    // `text` / `plain` are the deliberate "no highlighting" choice.
    if (name === 'text' || name === 'plain') continue;
    expect(resolvePrismLanguage(name)).not.toBe('text');
  }
});
