import { useMemo } from 'react';
import { getRestConfigText } from '../../components/api/api-data';
import { api } from '../../api';
import { useLoad } from '../app/useLoad';
import { Icon } from '../shared/icons';
import { callsOf, curlOf, type Call, type Spec } from './calls';
import { copy } from '../shared/copy';
import { some } from '../shared/count';
import { CopyField, Missing, Tile } from './Tile';

function useSpec() {
  const loaded = useLoad('openapi', () => api.getOpenApiSchema() as Promise<Spec>);
  const spec = loaded.data;
  const groups = useMemo(() => spec && callsOf(spec), [spec]);
  return { loaded, spec, groups, all: groups?.flatMap(({ calls }) => calls) };
}

const copySpec = (spec: Spec) =>
  copy(getRestConfigText(location.origin, JSON.stringify(spec, null, 2)), 'spec');

/** The whole reference as one text, for an agent that cannot read addresses. */
function CopySpec({ spec }: { spec: Spec | undefined }) {
  return (
    <button
      type="button"
      className="t-btn"
      title="All calls and the OpenAPI document as one text"
      disabled={!spec}
      onClick={() => spec && copySpec(spec)}
    >
      Copy spec
    </button>
  );
}

export function RestLine() {
  return `${location.host}/api`;
}

export function RestTile() {
  const { loaded, spec, all } = useSpec();
  const list = all?.find(({ method, path }) => method === 'GET' && path === '/api/stashes');
  return (
    <Tile area="rest" note={all && some(all.length, 'call')}>
      <CopyField text={`${location.origin}/api`} show={`${location.host}/api`} what="address" />
      <Missing of={loaded} />
      <div className="se-acts se-foot">
        <button
          type="button"
          className="t-btn"
          title="Lists the stashes"
          disabled={!spec || !list}
          onClick={() => spec && list && copy(curlOf(list, spec, location.origin), 'cURL')}
        >
          Copy cURL
        </button>
        <CopySpec spec={spec} />
      </div>
    </Tile>
  );
}

function CallRow({ call, spec }: { call: Call; spec: Spec }) {
  const { method, path, summary } = call;
  return (
    <li>
      <button
        type="button"
        className={method === 'GET' ? 'se-call' : 'se-call hot'}
        title={`${summary}\nCopy cURL`}
        onClick={() => copy(curlOf(call, spec, location.origin), 'cURL')}
      >
        <b>{method}</b>
        <span className="se-path">{path}</span>
        <span className="se-what">{summary}</span>
        <Icon name="copy" size={14} />
      </button>
    </li>
  );
}

export function RestPage() {
  const { loaded, spec, groups } = useSpec();
  return (
    <div className="se-stack">
      <div className="se-form">
        <div className="se-row">
          <span>Address</span>
          <CopyField text={`${location.origin}/api`} what="address" />
        </div>
      </div>
      <div className="se-acts">
        <CopySpec spec={spec} />
        <a className="t-btn" href="/api/openapi" download="clawstash-openapi.json">
          Download OpenAPI
        </a>
      </div>
      <Missing of={loaded} />
      {spec &&
        groups?.map(({ tag, calls }) => (
          <section key={tag} className="se-calls" aria-label={tag}>
            <h2>{tag}</h2>
            <ul>
              {calls.map((call) => (
                <CallRow key={`${call.method} ${call.path}`} call={call} spec={spec} />
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}
