import { useState, type ComponentType } from 'react';
import { useLayer } from '../app/layers';
import { Link } from '../app/Link';
import { go } from '../app/nav';
import { AREAS, to, type Area, type SettingsRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { useApp } from '../app/store';
import { Icon } from '../shared/icons';
import { AboutLine, AboutPage, AboutTile } from './About';
import { AgentsLine, AgentsPage, AgentsTile } from './Agents';
import { BackupLine, BackupPage, BackupTile } from './Backup';
import { GeneralLine, GeneralPage, GeneralTile } from './General';
import { McpLine, McpPage, McpTile } from './Mcp';
import { AREA_NAMES, type PageProps } from './names';
import { RestLine, RestPage, RestTile } from './Rest';
import { StorageLine, StoragePage, StorageTile } from './Storage';
import { TokenDesk, useTokenDesk } from './TokenDesk';
import { TokensLine, TokensPage, TokensTile } from './Tokens';
import './board.css';
import './parts.css';
import './settings.css';
import './pages.css';
import './charts.css';
import './areas.css';

/**
 * The parts of an area. They load what they need themselves (`useLoad` shares
 * the answers), so the board hands them nothing.
 */
interface Parts {
  /** The state in a few words: text only, for the strip and under the heading. */
  Line: ComponentType;
  /** On the board, in a `Tile`. */
  Tile: ComponentType;
  /** The open area, below its heading. */
  Page: ComponentType<PageProps>;
}
const PARTS: Record<Area, Parts> = {
  tokens: { Line: TokensLine, Tile: TokensTile, Page: TokensPage },
  backup: { Line: BackupLine, Tile: BackupTile, Page: BackupPage },
  agents: { Line: AgentsLine, Tile: AgentsTile, Page: AgentsPage },
  storage: { Line: StorageLine, Tile: StorageTile, Page: StoragePage },
  mcp: { Line: McpLine, Tile: McpTile, Page: McpPage },
  rest: { Line: RestLine, Tile: RestTile, Page: RestPage },
  general: { Line: GeneralLine, Tile: GeneralTile, Page: GeneralPage },
  about: { Line: AboutLine, Tile: AboutTile, Page: AboutPage },
};

function Strip({ area }: { area: Area }) {
  const { admin } = useApp();
  return (
    <nav className="se-strip t-scroll" aria-label="Areas">
      {AREAS.filter((it) => admin || it !== 'tokens').map((it) => {
        const { Line } = PARTS[it];
        return (
          // `instead`: Back closes the settings, however many areas were looked at.
          <Link
            key={it}
            to={to.settings(it)}
            instead
            data-key={`strip-${it}`}
            className={it === area ? 'se-other on' : 'se-other'}
            aria-current={it === area ? 'page' : undefined}
          >
            <b>{AREA_NAMES[it]}</b>
            <span>
              <Line />
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function Sheet({ area, active }: { area: Area; active: boolean }) {
  const { Line, Page } = PARTS[area];
  return (
    <div className="se-page t-scroll" data-scroll={`area-${area}`} hidden={!active}>
      <div className="se-column">
        {/* The heading for screen readers is the one of the screen. */}
        <p className="se-title" aria-hidden="true">
          {AREA_NAMES[area]}
        </p>
        <p className="se-sub">
          <Line />
        </p>
        <Page active={active} />
      </div>
    </div>
  );
}

function Areas({ area }: { area: Area | '' }) {
  const { making, stop } = useTokenDesk();
  // Once open they stay mounted: what was typed or runs in one is not lost by
  // a look at another.
  const [opened, setOpened] = useState<readonly Area[]>([]);
  if (area && !opened.includes(area)) setOpened([...opened, area]);
  // Both here, so the form is above the area in any case and Esc closes it first.
  useLayer(!!area, () => go(to.settings(), { instead: true }));
  useLayer(area === 'tokens' && making, stop);
  return (
    <>
      {!area && (
        <div className="se-board t-scroll" data-scroll="board">
          {AREAS.map((it) => {
            const { Tile } = PARTS[it];
            return <Tile key={it} />;
          })}
        </div>
      )}
      <div className="se-open" hidden={!area}>
        {area && <Strip area={area} />}
        <div className="se-sheet">
          {opened.map((it) => (
            <Sheet key={it} area={it} active={it === area} />
          ))}
          <Link
            to={to.settings()}
            instead
            data-key="all-settings"
            className="t-ib se-corner"
            aria-label="All settings"
            title="All settings"
          >
            <Icon name="min" />
          </Link>
        </div>
      </div>
    </>
  );
}

/** Settings: a board that says how things stand; a click opens one area in its place. */
export function SettingsScreen({ route: { area } }: { route: SettingsRoute }) {
  return (
    <Screen title={area ? AREA_NAMES[area] : 'Settings'} className="se-screen">
      <TokenDesk>
        <Areas area={area} />
      </TokenDesk>
    </Screen>
  );
}
