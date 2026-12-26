import { useRef, useState } from 'react';
import { isNotFoundError } from '../../api';
import { back, getHere } from '../app/nav';
import { format, type StashRoute } from '../app/route';
import { useApp } from '../app/store';
import { useLayer } from '../app/layers';
import { go, replace } from '../app/useRoute';
import { useSettled } from '../search/useSettled';
import { Foot } from './Foot';
import { fileOf, type TabProps } from './useStash';
import { pickOf, useVersionList, useVersions } from './useVersions';
import { VersionList } from './VersionList';
import { VersionPane, type Mode } from './VersionPane';
import './versions.css';
import './versions-pane.css';

/** An arrow key held down runs through the list; only where it rests a version is loaded. */
const REST_MS = 120;

/** All versions on the left, the chosen one on the right; on the phone one after the other. */
export function VersionsTab({ stash, route }: TabProps) {
  const phone = useApp().width === 'phone';
  const picked = pickOf(route.v);
  const { list, complete, more, error, reload } = useVersionList(stash, picked.at);
  const versions = useVersions(stash);
  const [mode, setMode] = useState<Mode>('changes');
  const settled = pickOf(useSettled(route.v || '0', REST_MS));
  const rest = phone ? picked : settled;

  /** On the phone: a version lies over the list. */
  const over = phone && picked.at > 0;
  const [closed, setClosed] = useState(0);
  const routeOf = (v: string): StashRoute => ({ ...route, v });
  const opened = useRef(false);
  const close = () => {
    // The entry this version was opened from is the list, with its place and focus.
    if (getHere().from === format(routeOf(''))) return back();
    setClosed(picked.at);
    replace(routeOf(''));
  };
  useLayer(over, close);

  const open = (version: number) => {
    if (!phone) return replace(routeOf(String(version)));
    opened.current = true;
    setClosed(0);
    go(routeOf(String(version)));
  };

  if (!list) {
    return error ? (
      <div className="t-none" role="alert">
        <span>{isNotFoundError(error) ? 'This stash was deleted' : error.message}</span>
        <button type="button" className="t-btn" onClick={reload}>
          Try again
        </button>
      </div>
    ) : null;
  }

  const newest = list[0]?.version ?? stash.version;
  const at = rest.at || newest;
  const from = rest.at === at ? rest.from : 0;
  return (
    <div className="sv">
      <div className="sv-main sv-two">
        {!over && (
          <VersionList
            list={list}
            complete={complete}
            at={picked.at || (phone ? 0 : newest)}
            back={closed}
            hrefOf={(version) => routeOf(String(version))}
            onOpen={open}
            beside={!phone}
            onMore={more}
          />
        )}
        {(!phone || over) && (
          <VersionPane
            stash={stash}
            versions={versions}
            list={list}
            complete={complete}
            at={at}
            from={from}
            mode={mode}
            onMode={setMode}
            onFrom={(version, isDefault) =>
              replace(routeOf(isDefault ? String(at) : `${version}-${at}`))
            }
            onClose={over ? close : undefined}
            focus={opened}
          />
        )}
      </div>
      <Foot
        pages={null}
        phone={phone}
        id={stash.id}
        // The button copies the file of today; here the file heads have their own.
        front={phone ? undefined : fileOf(stash, route)}
      >
        {null}
      </Foot>
    </div>
  );
}
