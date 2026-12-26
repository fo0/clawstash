import { useEffect, useMemo, useRef } from 'react';
import { api, isNotFoundError } from '../../api';
import { useLoad } from '../app/useLoad';
import { PlusMinus } from '../diff/Lines';
import { countOf } from '../diff/blocks';
import { Icon } from '../shared/icons';
import { Values } from '../shared/Values';
import { day, since } from '../shared/when';
import { useApp } from '../app/store';
import { Compare, copyPatch } from './Compare';
import { hasPatch, type Comparison, type FileChange } from './comparison';
import { Foot } from './Foot';
import { Steps } from './Steps';
import { fileOf, type TabProps } from './useStash';
import { ShowAs, showAs, useChangePages } from './useChangePages';
import { useComparison, useVersion, useVersions } from './useVersions';
import './versions.css';

const totalOf = ({ files }: Comparison) => countOf(files.flatMap((file) => file.blocks));

/** What is new since the reader last looked, else what the last version brought. */
export function ChangesTab({ stash, route, wish }: TabProps) {
  const phone = useApp().width === 'phone';
  // The same answer as `context`; here it matters whether it is still on its way.
  const around = useLoad(`stash/${stash.id}/related`, () => api.getRelated(stash.id));
  const seen = useLoad('seen', () => api.getSeen()).data?.since;
  const changed = around.data?.changed ?? null;
  const known = !!around.data || !!around.error;

  const first = stash.version <= 1;
  const from = changed?.from && changed.from < stash.version ? changed.from : 0;
  const versions = useVersions(stash);
  const old = useVersion(versions, !known || first ? 0 : from || stash.version - 1);
  const what = useComparison(old.data, versions.newest);
  const pages = useChangePages(what);

  const box = useRef<HTMLDivElement>(null);
  // The file of the address, once it is there and each time another one is chosen.
  const moved = useRef(false);
  const ready = !!pages;
  useEffect(() => {
    if (!ready) return;
    const parts = [...(box.current?.querySelectorAll<HTMLElement>('[data-file]') ?? [])];
    const part = parts.find((it) => it.dataset.file === route.file);
    // On arrival the fields above the first file are to be seen.
    if (part && (moved.current || part !== parts[0])) part.scrollIntoView({ block: 'start' });
    moved.current = true;
  }, [ready, route.file, wish]);

  const total = useMemo(() => what && totalOf(what), [what]);
  const stopsIn = (file: FileChange) => pages?.get(file)?.stops ?? file.blocks.length;
  const count = what
    ? what.fields.length + what.files.reduce((sum, file) => sum + stopsIn(file), 0)
    : 0;
  const as = showAs.use();
  const front = fileOf(stash, route);
  const values = from ? changed!.values : [];
  const patched = what?.files.filter(hasPatch) ?? [];

  const body = () => {
    if (first) return <p className="t-none">Only one version so far</p>;
    if (old.error && !old.data) {
      return (
        <div className="t-none" role="alert">
          <span>
            {isNotFoundError(old.error)
              ? 'The version before this one is no longer kept'
              : old.error.message}
          </span>
          {!isNotFoundError(old.error) && (
            <button type="button" className="t-btn" onClick={old.reload}>
              Try again
            </button>
          )}
        </div>
      );
    }
    return (
      <>
        <header className="sv-bar">
          <span className="sv-span">
            {from ? (seen ? since(seen) : 'since you looked') : day(stash.updated_at)}
            {old.data && `, v${old.data.version} → v${stash.version}`}
          </span>
          <PlusMinus count={total} />
          {values.length > 0 && (
            <span className="sv-values">
              <Values values={values} />
              {changed!.more > 0 && <span className="t-quiet">+{changed!.more}</span>}
            </span>
          )}
          <span className="t-icons t-end">
            {pages && <Steps key={`${old.data?.version} ${as}`} box={box} count={count} />}
            {patched.length > 0 && (
              <button
                type="button"
                className="t-ib sv-all"
                aria-label="Copy the whole diff"
                title="Copy the whole diff"
                onClick={() => copyPatch(patched, 'the diff')}
              >
                <Icon name="copy" size={15} />
              </button>
            )}
          </span>
          <ShowAs what={what} />
        </header>
        <div
          ref={box}
          className="sv-scroll t-scroll"
          data-scroll="changes"
          role="region"
          aria-label="Changes"
          aria-busy={!pages}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrolls by keyboard
          tabIndex={0}
        >
          {what && pages && <Compare what={what} pages={pages} asked={route.file} />}
        </div>
      </>
    );
  };
  return (
    <div className="sv">
      <div className="sv-main">{body()}</div>
      <Foot pages={null} phone={phone} id={stash.id} front={front}>
        {null}
      </Foot>
    </div>
  );
}
