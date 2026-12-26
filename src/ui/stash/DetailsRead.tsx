import { Link } from '../app/Link';
import { to } from '../app/useRoute';
import type { Stash } from '../../types';
import { Content } from '../content/Content';
import { copy } from '../shared/copy';
import { Icon } from '../shared/icons';
import { stateSource } from './access';
import { useAccessLog } from './AccessPanel';
import { CopyButton, Fact, Part, useRow } from './DetailsParts';

const asText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** What people and agents wrote about it. */
export function About({ stash }: { stash: Stash }) {
  const row = useRow(stash.id);
  const { data: log = [] } = useAccessLog(stash.id);
  const own = stash.state?.trim();
  const state = own || row?.state;
  const source = own ? stateSource(log) : 'First sentence of the page';
  // A state that is a text stands above.
  const metadata = Object.entries(stash.metadata).filter(
    ([key, value]) => key !== 'state' || typeof value !== 'string',
  );
  return (
    <div className="sd-column">
      {state && (
        <Part title="How it stands" more={<span className="t-quiet">{source}</span>}>
          <p className={own ? 'sd-state' : 'sd-state dim'} dir="auto">
            {state}
          </p>
        </Part>
      )}
      {stash.description.trim() && (
        <Part title="Description">
          <Content
            file={{ filename: 'description.md', content: stash.description, language: 'markdown' }}
            mode="page"
            wrap
            numbers={false}
            idPrefix="about-"
          />
        </Part>
      )}
      {stash.tags.length > 0 && (
        <Part title="Tags">
          <div className="sd-tags">
            {stash.tags.map((tag) => (
              <Link
                key={tag}
                className="t-chip sd-tag"
                to={to.start({ view: 'table', tag })}
                title={`All stashes tagged ${tag}`}
              >
                <span className="t-cut" dir="auto">
                  {tag}
                </span>
              </Link>
            ))}
          </div>
        </Part>
      )}
      {metadata.length > 0 && (
        <Part
          title="Metadata"
          more={
            <button
              type="button"
              className="t-btn ghost sd-json"
              title="Copy all metadata as JSON"
              onClick={() => copy(JSON.stringify(stash.metadata, null, 2), 'metadata as JSON')}
            >
              <Icon name="copy" /> JSON
            </button>
          }
        >
          <dl className="sd-facts-list">
            {metadata.map(([key, value]) => (
              <Fact key={key} label={key} act={<CopyButton text={asText(value)} what={key} />}>
                <bdi>{asText(value)}</bdi>
              </Fact>
            ))}
          </dl>
        </Part>
      )}
    </div>
  );
}
