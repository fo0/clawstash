import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { isNotFoundError } from '../../api';
import type { Stash, StashVersion, StashVersionListItem } from '../../types';
import { downloadTextFile, versionedFilename } from '../../utils/download';
import { buildAllFilesText, bundleFilename } from '../../utils/stash-bundle';
import { copy } from '../shared/copy';
import { PlusMinus } from '../diff/Lines';
import { countOf } from '../diff/blocks';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { lazily } from '../shared/part';
import { Seg } from '../shared/Seg';
import { full } from '../shared/when';
import { hasPatch, NOTHING } from './comparison';
import { Compare, copyPatch } from './Compare';
import { ShowAs, useChangePages } from './useChangePages';
import {
  moment,
  restore,
  useComparison,
  useVersion,
  writerOf,
  type useVersions,
} from './useVersions';

const WholeVersion = lazily(() => import('./WholeVersion').then((it) => it.WholeVersion));

export type Mode = 'changes' | 'whole';

interface Props {
  stash: Stash;
  versions: ReturnType<typeof useVersions>;
  list: readonly StashVersionListItem[];
  complete: boolean;
  at: number;
  /** The older side the reader chose; 0 = the version before. */
  from: number;
  mode: Mode;
  onMode: (mode: Mode) => void;
  onFrom: (version: number, isDefault: boolean) => void;
  /** Only where the version lies over the list. */
  onClose?: () => void;
  /** True once a version was opened from the list: its heading takes the focus. */
  focus: RefObject<boolean>;
}

/** One version: what it changed, or all its files. */
export function VersionPane(props: Props) {
  const { stash, versions, list, complete, at, from, mode, onMode, onFrom, onClose, focus } = props;
  const place = list.findIndex((it) => it.version === at);
  const item = list[place];
  const older = list.slice(place + 1);
  const before = older[0]?.version ?? 0;
  // The first version came out of nothing; the one before the oldest kept is gone.
  const alone = !!item && !before && (complete || at === 1);
  const cut = alone && at > 1;
  const shown: Mode = cut ? 'whole' : mode;
  const base = from || before;

  const now = useVersion(versions, at);
  const old = useVersion(versions, shown === 'changes' ? base : 0);
  const what = useComparison(
    shown === 'changes' ? (alone ? NOTHING : old.data) : undefined,
    now.data,
  );
  const pages = useChangePages(what);
  const count = useMemo(() => what && countOf(what.files.flatMap((file) => file.blocks)), [what]);
  const failed = !now.data ? now : shown === 'changes' && base && !old.data ? old : null;
  const patched = what?.files.filter(hasPatch) ?? [];

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus.current && onClose) heading.current?.focus({ preventScroll: true });
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const body = () => {
    if (failed?.error) {
      const gone = isNotFoundError(failed.error);
      return (
        <div className="t-none" role="alert">
          <span>{gone ? 'This version is no longer kept' : failed.error.message}</span>
          {!gone && (
            <button type="button" className="t-btn" onClick={failed.reload}>
              Try again
            </button>
          )}
        </div>
      );
    }
    if (shown === 'whole') {
      return now.data && <WholeVersion version={now.data} newest={versions.newest} />;
    }
    return what && pages && <Compare what={what} pages={pages} />;
  };

  const start = item?.started_at;
  return (
    <section className="sv-pane" aria-label={`Version ${at}`}>
      <header className="sv-head">
        {onClose && (
          <button
            type="button"
            className="t-ib"
            aria-label="All versions"
            title="All versions (Esc)"
            onClick={onClose}
          >
            <Icon name="back" size={17} />
          </button>
        )}
        <h2 ref={heading} tabIndex={-1}>
          v{at}
        </h2>
        {item && (
          <span className="sv-meta t-cut" title={start ? full(start) : undefined}>
            {[start && moment(start), writerOf(item)].filter(Boolean).join(', ')}
          </span>
        )}
        {shown === 'changes' && (
          <span className="sv-against">
            {base > 0 && (
              <From
                list={older}
                at={base}
                before={before}
                onPick={(n) => onFrom(n, n === before)}
              />
            )}
            <PlusMinus count={count} />
            <ShowAs what={what} />
          </span>
        )}
        <span className="sv-tools">
          <Seg
            small
            label="Show"
            value={shown}
            onChange={onMode}
            options={[
              {
                value: 'changes',
                label: 'Changes',
                disabled: cut,
                title: cut ? 'The version before it is no longer kept' : undefined,
              },
              { value: 'whole', label: 'Whole version' },
            ]}
          />
          {at === stash.version ? (
            <span className="sv-current">Current</span>
          ) : (
            <Restore key={at} id={stash.id} version={at} disabled={!now.data} />
          )}
        </span>
        <More
          stash={stash}
          version={now.data}
          onDiff={patched.length > 0 ? () => copyPatch(patched, 'the diff') : undefined}
        />
      </header>
      <div
        key={`${at} ${base} ${shown}`}
        className="sv-scroll t-scroll"
        data-scroll="version"
        role="region"
        aria-label={shown === 'whole' ? 'Files' : 'Changes'}
        aria-busy={!failed?.error && (shown === 'whole' ? !now.data : !pages)}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrolls by keyboard
        tabIndex={0}
      >
        {body()}
      </div>
    </section>
  );
}

interface FromProps {
  list: readonly StashVersionListItem[];
  at: number;
  before: number;
  onPick: (version: number) => void;
}

/** The older side of the comparison: the version before, or any other. */
function From({ list, at, before, onPick }: FromProps) {
  return (
    <Menu
      label={`Compared with v${at}`}
      worded
      button={(props) => (
        <button {...props} className="t-btn ghost sv-from" title="Compare with another version">
          since v{at} <Icon name="down" size={14} />
        </button>
      )}
    >
      {list.map(({ version, started_at: start }) => (
        <MenuItem
          key={version}
          on={version === at}
          hint={version === before ? 'the one before' : start ? moment(start) : undefined}
          onSelect={() => onPick(version)}
        >
          v{version}
        </MenuItem>
      ))}
    </Menu>
  );
}

interface RestoreProps {
  id: string;
  version: number;
  disabled: boolean;
}

function Restore({ id, version, disabled }: RestoreProps) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="t-btn sv-restore"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      title={`Write v${version} as the newest version`}
      onClick={() => {
        setBusy(true);
        void restore(id, version).finally(() => setBusy(false));
      }}
    >
      Restore
    </button>
  );
}

interface MoreProps {
  stash: Stash;
  version: StashVersion | undefined;
  onDiff?: () => void;
}

/** What one can take along of the whole version. */
function More({ stash, version, onDiff }: MoreProps) {
  const n = version?.version ?? 0;
  const files = version?.files ?? [];
  const words = `${files.length} files`;
  return (
    <Menu
      label="More for this version"
      side="right"
      button={(props) => (
        <button {...props} className="t-ib" disabled={!version}>
          <Icon name="dots" size={15} />
        </button>
      )}
    >
      {onDiff && <MenuItem onSelect={onDiff}>Copy diff</MenuItem>}
      <MenuItem
        hint={files.length === 1 ? <bdi>{files[0]!.filename}</bdi> : words}
        onSelect={() =>
          files.length === 1
            ? copy(files[0]!.content, `${files[0]!.filename} of v${n}`)
            : copy(buildAllFilesText(files), `${words} of v${n}`)
        }
      >
        Copy version
      </MenuItem>
      <MenuItem
        hint="one text file"
        onSelect={() =>
          downloadTextFile(
            versionedFilename(bundleFilename({ id: stash.id, name: version!.name }), n),
            buildAllFilesText(files),
          )
        }
      >
        Download version
      </MenuItem>
    </Menu>
  );
}
