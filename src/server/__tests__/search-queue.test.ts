import { describe, expect, it, vi } from 'vitest';
import { isSearchRefusedError, MAX_WAITING_SEARCHES, SearchQueue } from '../search-queue';

/** A search that lasts until `end` is called. */
function held() {
  let end = () => {};
  const done = new Promise<void>((resolve) => (end = resolve));
  return { search: vi.fn(() => done), end: () => end() };
}
const outcome = (asked: Promise<unknown>) =>
  asked.then(
    (answer) => answer,
    (err: unknown) => (isSearchRefusedError(err) ? 'refused' : err),
  );
const fill = (queue: SearchQueue, search = () => 'done') =>
  Array.from({ length: MAX_WAITING_SEARCHES }, () => outcome(queue.inTurn(search)));

describe('SearchQueue', () => {
  it('does one search after the other, in order, with others in between', async () => {
    const queue = new SearchQueue();
    const events: string[] = [];
    const ask = async (name: string) => {
      await queue.inTurn(async () => {
        events.push(`${name} begins`);
        await new Promise(setImmediate);
        events.push(`${name} ends`);
      });
      setImmediate(() => events.push('others'));
    };
    await Promise.all(['a', 'b'].map(ask));
    expect(events).toEqual(['a begins', 'a ends', 'others', 'b begins', 'b ends']);
  });

  it('lets a fixed number wait and refuses the next one until there is room', async () => {
    const queue = new SearchQueue();
    const first = held();
    const atWork = queue.inTurn(first.search);
    await vi.waitFor(() => expect(first.search).toHaveBeenCalled());

    const waiting = fill(queue);
    const search = vi.fn();
    await expect(queue.inTurn(search)).rejects.toThrow(/Try again in a few seconds/);
    expect(search).not.toHaveBeenCalled();

    first.end();
    await atWork;
    expect(new Set(await Promise.all(waiting))).toEqual(new Set(['done']));
    expect(await queue.inTurn(() => 'room')).toBe('room');
  });

  it('counts requests that come together, before the first search holds them up', async () => {
    const queue = new SearchQueue();
    const all = [...fill(queue), ...fill(queue)];
    const answers = await Promise.all(all);
    expect(answers.filter((it) => it === 'done')).toHaveLength(MAX_WAITING_SEARCHES);
    expect(answers.filter((it) => it === 'refused')).toHaveLength(MAX_WAITING_SEARCHES);
  });

  it('leaves out a search whose caller is gone, and gives its place away', async () => {
    const queue = new SearchQueue();
    const first = held();
    const atWork = queue.inTurn(first.search);
    const caller = new AbortController();
    const search = vi.fn();
    const left = outcome(queue.inTurn(search, caller.signal));
    const waiting = fill(queue).slice(0, -1);
    expect(await outcome(queue.inTurn(search))).toBe('refused');

    caller.abort();
    expect(await left).toBe('refused');
    const next = queue.inTurn(() => 'next');
    first.end();
    await Promise.all([atWork, ...waiting]);
    expect(await next).toBe('next');
    expect(await outcome(queue.inTurn(search, caller.signal))).toBe('refused');
    expect(search).not.toHaveBeenCalled();
  });

  it('goes on after a search that failed', async () => {
    const queue = new SearchQueue();
    const failed = queue.inTurn(() => {
      throw new Error('disk I/O error');
    });
    const next = queue.inTurn(() => 'next');
    await expect(failed).rejects.toThrow('disk I/O error');
    expect(await next).toBe('next');
  });

  it('keeps a shared search for as long as one of its callers is there', async () => {
    const queue = new SearchQueue();
    const [one, other] = [new AbortController(), new AbortController()];
    const search = vi.fn(async () => 'found');
    const ask = (caller: AbortController) => queue.inSharedTurn('key', search, caller.signal);

    const shared = [ask(one), ask(other)];
    one.abort();
    expect(await Promise.all(shared)).toEqual(['found', 'found']);
    expect(search).toHaveBeenCalledTimes(1);

    const [third, fourth] = [new AbortController(), new AbortController()];
    const left = [ask(third), ask(fourth)].map(outcome);
    third.abort();
    fourth.abort();
    expect(await Promise.all(left)).toEqual(['refused', 'refused']);
    expect(search).toHaveBeenCalledTimes(1);
    expect(await queue.inSharedTurn('key', search)).toBe('found');
  });
});
