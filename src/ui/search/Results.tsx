import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { isNotFoundError } from '../../api';
import { isModifiedClick } from '../../utils/link-click';
import { recordRecentSearch } from '../../utils/recent-searches';
import { getHere } from '../app/nav';
import { Screen } from '../app/Screen';
import { useApp } from '../app/store';
import { useMinute } from '../shared/when';
import { answerKey, AnswerRows } from './AnswerRows';
import { Bar } from './Bar';
import { HitList, isOver } from './HitList';
import { hitKey } from './HitRow';
import { leave, leftAt } from './left';
import { Failed, Nothing } from './Nothing';
import { isSame, type Place, type Spot } from './spots';
import { Reader } from './Reader';
import { useReading } from './useReading';
import { useSearch } from './useSearch';
import { useWalk } from './useWalk';

/** What the reader chose; it holds for one search. */
interface Choice {
  words: string;
  /** '' as long as nothing was chosen: that is the first hit. */
  at: string;
  /** Null: the best place. */
  place: Spot | null;
  all: boolean;
}
const NONE: readonly Spot[] = [];

export function Results({ asked, tag }: { asked: string; tag: string }) {
  const { width } = useApp();
  const phone = width === 'phone';
  const now = useMinute();
  // On the way back, and from the map, everything stands as it was left.
  const [start] = useState(() => {
    const { how, mount } = getHere();
    const left = leftAt(asked, tag);
    return {
      ...{ words: asked, at: '', place: null, count: 0, top: 0 },
      ...((how !== 'go' || left?.mount === mount) && left),
    };
  });
  const { hits, settled, error, more, reload } = useSearch(
    asked,
    tag,
    asked === start.words ? start.count : 0,
  );
  const words = hits?.query ?? '';

  const [choice, setChoice] = useState<Choice>({
    words: start.words,
    at: start.at,
    place: start.place,
    all: false,
  });
  const mine = choice.words === words ? choice : { words, at: '', place: null, all: false };

  const { keys, first, byKey } = useMemo(() => {
    const live = (hits?.stashes ?? []).filter((hit) => !isOver(hit));
    const stashes = [...live, ...(hits?.stashes ?? []).filter(isOver)];
    const byHit = new Map(stashes.map((hit) => [hitKey(hit.id), hit]));
    const rows = (hits?.rows ?? []).map((_, i) => answerKey(i));
    return { keys: [...rows, ...byHit.keys()], first: [...byHit.keys()][0] ?? '', byKey: byHit };
  }, [hits]);
  const at = keys.includes(mine.at) ? mine.at : first;
  const hit = byKey.get(at);
  const row = hits?.rows.find((_, i) => answerKey(i) === at);
  const id = hit?.id ?? row?.id ?? '';

  const rowSpot = useMemo(() => (row ? [{ file: row.file, line: row.line }] : NONE), [row]);
  const known = hit ? (hit.places ?? NONE) : rowSpot;
  const {
    spot,
    places,
    stash,
    reading,
    late,
    error: unread,
    reload: reread,
  } = useReading({ id, words, known, spot: at === mine.at ? mine.place : null }, !phone);

  // Counted once the stash was there; the search itself names three at most.
  const [counts, setCounts] = useState<{ words: string; of: Map<string, number> }>({
    words,
    of: new Map(),
  });
  const counted = counts.words === words ? counts.of : new Map<string, number>();
  if (places && id && counted.get(id) !== places.length) {
    setCounts({ words, of: new Map(counted).set(id, places.length) });
  }

  const choose = (key: string) => setChoice({ words, at: key, place: null, all: false });
  const setPlace = (place: Spot) => setChoice({ ...mine, words, at, place });
  const opened = () => recordRecentSearch(words);

  const [waiting, setWaiting] = useState('');
  const walk = useWalk({
    keys,
    at,
    choose,
    side: (step) => {
      const index = places?.findIndex((place) => isSame(place, spot)) ?? -1;
      const next = places?.[index + step];
      if (next) setPlace(next);
    },
    // Typed faster than the answer: it opens what will come.
    enter: () => (settled ? walk.link(at)?.click() : setWaiting(asked)),
  });
  const { link } = walk;
  /** The first click shows a stash beside the list, one on the chosen row opens it. */
  const latest = useRef({ at, phone, pick: walk.pick, opened });
  useEffect(() => {
    latest.current = { at, phone, pick: walk.pick, opened };
  });
  const onClick = useCallback((event: MouseEvent, key: string) => {
    const { at, phone, pick, opened } = latest.current;
    if (isModifiedClick(event)) return;
    if (phone || key === at) return void opened();
    event.preventDefault();
    pick(key);
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  }, []);
  // After `latest` is set: the click goes through `onClick`.
  useEffect(() => {
    if (!waiting || (!settled && !error)) return;
    setWaiting('');
    if (settled && waiting === asked) link(at)?.click();
  }, [waiting, settled, error, asked, at, link]);

  const onPlace = (event: MouseEvent, place: Spot) => {
    if (isModifiedClick(event)) return;
    if (isSame(place, spot)) return void opened();
    event.preventDefault();
    setPlace(place);
  };

  const top = useRef(start.top);
  const count = hits?.stashes.length ?? 0;
  const { place } = mine;
  useEffect(() => {
    const { mount } = getHere();
    const keep = () => {
      if (words && words === asked)
        leave(words, tag, { at, place, count, top: top.current, mount });
    };
    keep();
    window.addEventListener('pagehide', keep);
    return () => {
      window.removeEventListener('pagehide', keep);
      keep();
    };
  }, [words, asked, tag, at, place, count]);

  const answers = hits && hits.rows.length > 0 && (
    <AnswerRows rows={hits.rows} words={words} at={at} now={now} onClick={onClick} />
  );
  const shown: readonly Place[] = places ?? known.filter(({ line }) => line > 0);
  return (
    <Screen title="Search" ready={!!hits || !!error} className="sr-screen">
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- arrows of the links in it */}
      <div className="sr-side" ref={walk.box} onKeyDown={walk.onKeyDown}>
        <Bar hits={hits} tag={tag} />
        {!phone && answers}
        {hits?.total === 0 && !error ? (
          <Nothing hits={hits} />
        ) : (
          <div className="sr-list t-scroll" data-scroll="hits" aria-busy={!settled}>
            {phone && answers}
            {hits && (
              <HitList
                stashes={hits.stashes}
                words={words}
                at={at}
                marks={!phone || !!mine.at}
                chosen={phone ? undefined : { stash, places: shown, spot }}
                counts={counted}
                all={mine.all}
                onAll={(all) => setChoice({ ...mine, words, at, all })}
                onClick={onClick}
                onPlace={onPlace}
                more={hits.next && !error ? more : undefined}
              />
            )}
          </div>
        )}
        {error && <Failed what="Search failed" error={error} onAgain={reload} />}
      </div>
      {!phone && id && (
        <div className="sr-beside">
          {unread && (
            <Failed
              what={isNotFoundError(unread) ? 'This stash is gone' : 'Could not open the stash'}
              error={unread}
              onAgain={reread}
            />
          )}
          {reading && !unread && (
            <Reader
              reading={reading}
              late={late}
              now={now}
              onSpot={setPlace}
              onOpen={opened}
              start={start.top}
              onScroll={(y) => void (top.current = y)}
            />
          )}
        </div>
      )}
    </Screen>
  );
}
