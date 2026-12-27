// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { rollOf } from '../spots';

it.each(['long', 'html'])('finds what scrolls around a file of kind %s', (kind) => {
  const view = document.createElement('div');
  view.innerHTML = `<section data-part="${kind}"><div data-file="a"></div></section>`;
  const file = view.querySelector('[data-file]');
  view.dataset.mode = 'pages';
  expect(rollOf(file)).toBe(view.firstElementChild);
  // In one column the sheet is as high as its text: nothing scrolls but the view.
  view.dataset.mode = 'roll';
  expect(rollOf(file)).toBe(view);
});
