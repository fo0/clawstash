import dynamic from 'next/dynamic';
import { useState } from 'react';
import {
  buildAgentOnboardingPrompt,
  buildMcpStdioConfig,
  buildMcpStreamableConfig,
  MCP_STDIO_CWD_PLACEHOLDER,
} from '../../components/api/api-data';
import { api } from '../../api';
import { useLoad } from '../app/useLoad';
import { Seg } from '../shared/Seg';
import { copy } from '../shared/copy';
import { some, type PageProps } from './names';
import { CopyField, Missing, Tile } from './Tile';

const Content = dynamic(() => import('../content/Content').then((it) => it.Content), {
  ssr: false,
});

const useTools = () => useLoad('mcp-tools', () => api.getMcpTools());
const configOf = (way: 'http' | 'stdio') =>
  JSON.stringify(
    way === 'http' ? buildMcpStreamableConfig(location.origin) : buildMcpStdioConfig(),
    null,
    2,
  );
const copyPrompt = () => copy(buildAgentOnboardingPrompt(location.origin), 'prompt');
const PROMPT_TIP =
  'What an agent needs to connect and start. Put a token in place of YOUR_API_TOKEN; a new token brings the prompt with its value in it.';

export function McpLine() {
  const { data } = useTools();
  return data ? some(data.length, 'tool') : null;
}

export function McpTile() {
  const tools = useTools();
  return (
    <Tile area="mcp" note={<McpLine />}>
      <CopyField text={`${location.origin}/mcp`} show={`${location.host}/mcp`} what="address" />
      <Missing of={tools} />
      <div className="se-acts se-foot">
        <button type="button" className="t-btn" onClick={() => copy(configOf('http'), 'config')}>
          Copy config
        </button>
        <button type="button" className="t-btn" title={PROMPT_TIP} onClick={copyPrompt}>
          Copy prompt
        </button>
      </div>
    </Tile>
  );
}

export function McpPage({ active }: PageProps) {
  const tools = useTools();
  const spec = useLoad(active ? 'mcp-spec' : null, () => api.getMcpSpec());
  const [way, setWay] = useState<'http' | 'stdio'>('http');
  const config = configOf(way);
  return (
    <div className="se-two">
      <section className="se-form" aria-label="Connect">
        <h2>Connect</h2>
        <div className="se-row">
          <span>Address</span>
          <CopyField text={`${location.origin}/mcp`} what="address" />
        </div>
        <div className="se-row">
          <span>Transport</span>
          <Seg
            label="Transport"
            value={way}
            onChange={setWay}
            options={[
              { value: 'http', label: 'Streamable HTTP' },
              {
                value: 'stdio',
                label: 'stdio',
                title: `Without a server, from a checkout on this machine. Put its path in place of ${MCP_STDIO_CWD_PLACEHOLDER}.`,
              },
            ]}
          />
        </div>
        <div className="se-code">
          <Content
            file={{ filename: 'config.json', content: config, language: 'json' }}
            mode="source"
            wrap
            numbers
          />
        </div>
        <div className="se-acts">
          <button type="button" className="t-btn" onClick={() => copy(config, 'config')}>
            Copy config
          </button>
          <button type="button" className="t-btn" title={PROMPT_TIP} onClick={copyPrompt}>
            Copy prompt for agent
          </button>
          <button
            type="button"
            className="t-btn"
            title="All tools with their parameters as one text"
            disabled={!spec.data}
            onClick={() => spec.data && copy(spec.data, 'spec')}
          >
            Copy spec
          </button>
          <a
            className="t-btn"
            href="/api/agent-skill"
            target="_blank"
            rel="noopener noreferrer"
            title="What this server tells agents about itself (new tab)"
          >
            SKILL.md
          </a>
        </div>
        <Missing of={spec} />
      </section>
      <section aria-label="Tools">
        <h2>Tools</h2>
        <Missing of={tools} />
        <ul className="se-tools">
          {tools.data?.map(({ name, description }) => (
            <li key={name} title={description}>
              {name}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
