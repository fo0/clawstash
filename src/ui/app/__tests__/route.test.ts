import { describe, expect, it } from 'vitest';
import { AREAS, format, parse, screenKey, TABS, to, type Route } from '../route';

const ID = '1b2c3d4e-0000-4000-8000-000000000001';
const read = (url: string) => {
  const { pathname, search } = new URL(url, 'http://localhost');
  return parse(pathname, search);
};

/** Every address of the plan, and what it is. These stay as they are. */
const KEPT: [string, Route][] = [
  ['/', to.start()],
  ['/?view=map', to.start({ view: 'map' })],
  ['/?view=table', to.start({ view: 'table' })],
  ['/?only=changed', to.start({ only: 'changed' })],
  ['/?view=table&only=fav', to.start({ view: 'table', only: 'fav' })],
  ['/?only=archived', to.start({ only: 'archived' })],
  ['/?only=ended', to.start({ only: 'ended' })],
  ['/?tag=proxy', to.start({ tag: 'proxy' })],
  ['/?tag=c%2B%2B+%26+more', to.start({ tag: 'c++ & more' })],
  ['/?view=table&sort=size&dir=desc', to.start({ view: 'table', sort: 'size', dir: 'desc' })],
  [`/stash/${ID}`, to.stash(ID)],
  ['/stash/1b2c3d4e', to.stash('1b2c3d4e')],
  ...TABS.filter((tab) => tab !== 'page').map((tab): [string, Route] => [
    `/stash/${ID}?tab=${tab}`,
    to.stash(ID, { tab }),
  ]),
  [
    `/stash/${ID}?tab=source&file=docker%2Fcompose.yml&line=12`,
    to.stash(ID, { tab: 'source', file: 'docker/compose.yml', line: 12 }),
  ],
  [`/stash/${ID}?tab=versions&v=7`, to.stash(ID, { tab: 'versions', v: '7' })],
  [`/stash/${ID}?tab=versions&v=5-7`, to.stash(ID, { tab: 'versions', v: '5-7' })],
  [`/stash/${ID}/edit`, to.edit(ID)],
  [`/stash/${ID}/edit?file=a+b.md&line=12`, to.edit(ID, { file: 'a b.md', line: 12 })],
  ['/new', to.fresh()],
  [`/new?from=${ID}`, to.fresh({ from: ID })],
  ['/new?as=file', to.fresh({ as: 'file' })],
  ['/new?as=clipboard', to.fresh({ as: 'clipboard' })],
  ['/search', to.search()],
  ['/search?q=192.0.2.7', to.search('192.0.2.7')],
  ['/search?q=%22two+words%22+%2350%25', to.search('"two words" #50%')],
  ['/search?q=tools&view=map', to.search('tools', { view: 'map' })],
  [
    '/search?q=tools&view=map&tag=c%2B%2B&days=30',
    to.search('tools', { view: 'map', tag: 'c++', days: '30' }),
  ],
  ['/search?q=tools&tag=home', to.search('tools', { tag: 'home' })],
  ['/settings', to.settings()],
  ...AREAS.map((area): [string, Route] => [`/settings/${area}`, to.settings(area)]),
];

/** Addresses of today, and mistyped ones, that become another. */
const MOVED: [string, string][] = [
  [`/stash/${ID}/graph`, `/stash/${ID}`],
  ['/graph', '/?view=map'],
  ['/settings/api', '/settings/tokens'],
  ['/settings/nonsense', '/settings'],
  ['/?ui=new', '/'],
  ['/?ui=old', '/'],
  ['/settings/api?ui=old', '/settings/tokens'],
  ['/settings/welcome', '/settings'],
  [`/stash/${ID}?ui=new&tab=details`, `/stash/${ID}?tab=details`],
  [`/stash/${ID}?tab=page`, `/stash/${ID}`],
  [`/stash/${ID}?tab=nonsense&line=-3&v=x`, `/stash/${ID}`],
  [`/stash/${ID}/`, `/stash/${ID}`],
  [`/stash/${ID}/edit?line=1.5&tab=page`, `/stash/${ID}/edit`],
  ['/?view=cards&only=x&sort=a1&dir=up', '/'],
  ['/stash', '/'],
  ['/stash/..%2F..', '/'],
  ['/stash/%E0%A4%A', '/'],
  ['/somewhere/else', '/'],
  ['/new?from=<b>&as=x', '/new'],
  ['/search?q=a&view=table&days=31&only=x', '/search?q=a'],
  ['/search?q=a&view=list&days=all', '/search?q=a'],
  ['/search?days=7&tag=x&view=map&q=a', '/search?q=a&view=map&tag=x&days=7'],
];

describe('route', () => {
  it.each(KEPT)('reads and writes %s', (url, route) => {
    expect(read(url)).toEqual(route);
    expect(format(route)).toBe(url);
  });

  it.each(MOVED)('replaces %s by %s', (url, now) => {
    expect(format(read(url))).toBe(now);
    expect(format(read(now))).toBe(now);
  });

  it('keeps a screen mounted across its filters, tabs and letters, not across stashes', () => {
    expect(screenKey(to.stash(ID, { tab: 'source' }))).toBe(screenKey(to.stash(ID)));
    expect(screenKey(to.search('a'))).toBe(screenKey(to.search('ab')));
    expect(screenKey(to.search('a', { view: 'map' }))).toBe(screenKey(to.search('a')));
    expect(screenKey(to.settings('tokens'))).toBe(screenKey(to.settings()));
    expect(screenKey(to.stash('1b2c3d4e'))).not.toBe(screenKey(to.stash(ID)));
    expect(screenKey(to.edit(ID))).not.toBe(screenKey(to.stash(ID)));
  });
});
