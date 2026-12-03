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
      'metadata',
      'name',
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
    expect(schema.properties.name.description).toMatch(/name\/title/);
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
