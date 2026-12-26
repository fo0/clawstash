import { describe, it, expect } from 'vitest';
import { getMcpSpecText, getMcpOnboardingText, getMcpRefreshText } from '../mcp-spec';
import { TOOL_DEFS } from '../tool-defs';
import { MAX_FILES, MAX_TAGS } from '../validation';

/**
 * Characterization tests for the memoizeByBaseUrl helper (Round 2/3 — refs #131).
 *
 * The three spec generators share a single-entry cache keyed by baseUrl.
 * These tests pin the behaviour callers depend on:
 *
 * - Same baseUrl returns the cached string (referential equality).
 * - Changing baseUrl rebuilds and updates the cache.
 * - The new baseUrl is reflected in the rebuilt content.
 */
describe('mcp-spec memoizeByBaseUrl caching', () => {
  it('returns the same string instance for repeated baseUrl', () => {
    const a = getMcpSpecText('http://localhost:3000');
    const b = getMcpSpecText('http://localhost:3000');
    expect(a).toBe(b); // referential equality => single-entry cache hit
  });

  it('rebuilds when baseUrl changes and reflects the new host', () => {
    const a = getMcpSpecText('http://localhost:3000');
    const b = getMcpSpecText('https://example.com');
    expect(a).not.toBe(b);
    expect(b).toContain('https://example.com');
  });

  it('caches onboarding and refresh wrappers independently of the spec', () => {
    const onboardA = getMcpOnboardingText('http://localhost:3000');
    const onboardB = getMcpOnboardingText('http://localhost:3000');
    expect(onboardA).toBe(onboardB);

    const refreshA = getMcpRefreshText('http://localhost:3000');
    const refreshB = getMcpRefreshText('http://localhost:3000');
    expect(refreshA).toBe(refreshB);
  });
});

/**
 * The tool input schemas in the spec are generated from the Zod schemas in
 * tool-defs.ts. A converter that does not understand the installed Zod major
 * fails silently — it emits an empty or shapeless schema and the spec still
 * renders — so the generated JSON is pinned here, not just its presence.
 */
describe('mcp-spec tool input schemas', () => {
  /** The JSON block under "**Input Schema:**" of one tool section. */
  function inputSchemaOf(tool: string): Record<string, any> {
    const spec = getMcpSpecText('http://localhost:3000');
    const section = spec.slice(spec.indexOf(`### ${tool}\n`));
    const match = /\*\*Input Schema:\*\*\n```json\n([\s\S]*?)\n```/.exec(section);
    expect(match, `no input schema block for ${tool}`).not.toBeNull();
    return JSON.parse(match![1]);
  }

  it('renders create_stash with its properties, limits and required list', () => {
    const schema = inputSchemaOf('create_stash');
    expect(schema.type).toBe('object');
    expect(schema.required).toEqual(['files']);
    expect(Object.keys(schema.properties).sort()).toEqual([
      'description',
      'files',
      'links',
      'metadata',
      'name',
      'state',
      'tags',
    ]);
    expect(schema.properties.files).toMatchObject({
      type: 'array',
      minItems: 1,
      maxItems: MAX_FILES,
    });
    expect(schema.properties.files.items.required).toEqual(['filename', 'content']);
    expect(schema.properties.files.items.properties.encoding.enum).toEqual(['utf8', 'base64']);
    expect(schema.properties.tags).toMatchObject({ type: 'array', maxItems: MAX_TAGS });
    expect(schema.properties.metadata.type).toBe('object');
    expect(schema.properties.name.description).toMatch(/as a person would title it/);
  });

  /** The arguments of every tool, `!` marks a required one. A change here reaches every client. */
  it('keeps the arguments of every tool', () => {
    const signature = (tool: string) => {
      const { properties = {}, required = [] } = inputSchemaOf(tool);
      return Object.entries(properties as Record<string, { type: string }>)
        .map(([name, { type }]) => `${name}${required.includes(name) ? '!' : ''}: ${type}`)
        .join(', ');
    };
    const actual = Object.fromEntries(TOOL_DEFS.map(({ name }) => [name, signature(name)]));
    expect(actual).toEqual({
      get_overview: 'since: string',
      search_stashes: 'query!: string, tag: string, archived: boolean, limit: number, page: number',
      list_stashes:
        'since: string, tag: string, archived: boolean, search: string, page: number, limit: number',
      read_stash: 'id!: string, include_content: boolean',
      read_stash_file: 'id!: string, filename!: string, section: string, lines: string',
      create_stash:
        'name: string, description: string, state: string, files!: array, tags: array, links: array, metadata: object',
      update_stash:
        'id!: string, name: string, description: string, state: string, files: array, tags: array, links: array, metadata: object',
      archive_stash: 'id!: string, archived!: boolean',
      delete_stash: 'id!: string',
      list_tags: '',
      get_tag_graph:
        'tag: string, depth: number, min_weight: number, min_count: number, limit: number',
      get_stats: '',
      get_server_info: '',
      check_version: '',
      refresh_tools: '',
      get_mcp_spec: '',
      get_rest_api_spec: '',
    });
  });

  it('renders links with their targets and kinds', () => {
    for (const tool of ['create_stash', 'update_stash']) {
      const { links, state } = inputSchemaOf(tool).properties;
      expect(links).toMatchObject({ type: 'array', maxItems: 20 });
      expect(links.items.required).toEqual(['to', 'as']);
      expect(links.items.properties.as.enum).toEqual(['part_of', 'see', 'replaces']);
      expect(links.description).toContain('replaces the whole set');
      expect(state.maxLength).toBe(500);
    }
  });

  it('renders an object schema for every tool', () => {
    for (const tool of TOOL_DEFS) {
      const schema = inputSchemaOf(tool.name);
      expect(schema.type, tool.name).toBe('object');
      expect(Object.keys(schema.properties ?? {}).sort(), tool.name).toEqual(
        Object.keys(tool.schema.shape).sort(),
      );
    }
  });
});
