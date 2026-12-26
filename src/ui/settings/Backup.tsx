import { to } from '../app/route';
import { Link } from '../app/Link';
import { useApp } from '../app/store';
import { Bars } from '../shared/Bars';
import { ago, day, useMinute } from '../shared/when';
import { rhythm, runBars, whyOf } from './backupWords';
import { BackupConnect } from './BackupConnect';
import { BackupForm } from './BackupForm';
import { BackupRuns } from './BackupRuns';
import { BackupStashes } from './BackupStashes';
import { type PageProps } from './names';
import { RunButton } from './RunButton';
import { Missing, Tile } from './Tile';
import { useRuns, useSettings, useStanding, useStatus } from './useBackup';

export function BackupLine() {
  const at = useStanding();
  return at ? at.text : null;
}

/** The inverted block: runs fail, why, and the way out. */
function Failing() {
  const { data: status } = useStatus();
  const failed = useStanding()?.failed;
  if (!failed) return null;
  const error = status?.health.lastError;
  return (
    <div className="se-ending se-failing" role="alert">
      <div>
        <p className="se-fig">
          <b>{failed}</b> <span>{failed === 1 ? 'run' : 'runs in a row'} failed</span>
        </p>
        {error && <p title={error}>{whyOf(error)}</p>}
      </div>
      <RunButton main />
    </div>
  );
}

export function BackupTile() {
  const { admin } = useApp();
  const now = useMinute();
  const status = useStatus();
  const { runs } = useRuns();
  const at = useStanding();
  const { data } = status;
  const last = data?.health.lastRunAt;
  const bars = runs && runBars(runs);
  return (
    <Tile area="backup">
      <Missing of={status} />
      {at?.failed ? <Failing /> : <p className="se-say">{at?.text}</p>}
      {data && (
        <div className="se-acts">
          {!data.configured && admin && (
            <Link to={to.settings('backup')} data-key="set-up-backup" className="t-btn main">
              Set up
            </Link>
          )}
          {data.configured && !at?.failed && <RunButton />}
          {data.configured && (
            <span className="se-quiet">
              {last
                ? `Last run ${ago(last, now)}${ago(last, now) === 'now' ? '' : ' ago'}`
                : 'No run yet'}
              , {rhythm(data)}
            </span>
          )}
        </div>
      )}
      {runs && !!bars?.length && (
        <Bars
          label="Stashes per run"
          bars={bars}
          from={day(runs[bars.length - 1]!.at, now)}
          to={day(runs[0]!.at, now)}
          numbers
          className="se-foot se-grow"
        />
      )}
    </Tile>
  );
}

export function BackupPage(_: PageProps) {
  const { admin } = useApp();
  const status = useStatus();
  const settings = useSettings();
  const { data } = settings;
  return (
    <>
      <Missing of={status} />
      <Failing />
      <div className="se-two">
        {admin && (
          <div className="se-stack">
            <Missing of={settings} />
            {data && <BackupConnect response={data} />}
            {data && (data.tokenSet || data.settings.repoOwner) && <BackupForm response={data} />}
          </div>
        )}
        <div className="se-stack">
          <BackupRuns />
          <BackupStashes />
        </div>
      </div>
    </>
  );
}
