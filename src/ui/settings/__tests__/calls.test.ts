import { describe, expect, it } from 'vitest';
import { getOpenApiSpec } from '../../../server/openapi';
import { callsOf, curlOf, type Spec } from '../calls';

const AT = 'https://stash.example.com';
const spec: Spec = {
  paths: {
    '/api/things/{thingId}': {
      get: {
        summary: 'One thing',
        tags: ['Things'],
        parameters: [
          { name: 'thingId', in: 'path', required: true },
          { name: 'since', in: 'query', required: true },
          { name: 'limit', in: 'query' },
        ],
      },
      patch: {
        tags: ['Things'],
        requestBody: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } },
        },
      },
    },
    '/api/health': { get: { security: [] } },
    '/api/load': {
      post: {
        requestBody: {
          content: {
            'multipart/form-data': { schema: { type: 'object', properties: { file: {} } } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Thing: {
        type: 'object',
        required: ['last'],
        properties: {
          name: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          kind: { type: 'string', enum: ["it's", 'other'] },
          skipped: { type: 'string' },
          last: { type: 'boolean' },
          self: { $ref: '#/components/schemas/Thing' },
        },
      },
    },
  },
};
const curl = (method: string, path: string) =>
  curlOf(
    callsOf(spec)
      .flatMap((group) => group.calls)
      .find((call) => call.method === method && call.path === path)!,
    spec,
    AT,
  );

describe('the cURL of a call', () => {
  it('fills the path and the needed parameters with words to replace', () => {
    expect(curl('GET', '/api/things/{thingId}')).toBe(
      `curl -X GET '${AT}/api/things/THING_ID?since=SINCE' \\\n  -H "Authorization: Bearer $CLAWSTASH_TOKEN"`,
    );
  });

  it('brings a body with what is required, safe to paste into a shell', () => {
    const command = curl('PATCH', '/api/things/{thingId}');
    const body = command.match(/-d '([\s\S]*)'$/)![1].replaceAll("'\\''", "'");
    expect(JSON.parse(body)).toEqual({ name: 'NAME', tags: ['TAG'], kind: "it's", last: false });
  });

  it('sends a file as a form, and no token where none is needed', () => {
    expect(curl('POST', '/api/load')).toContain("-F 'file=@FILE'");
    expect(curl('GET', '/api/health')).toBe(`curl -X GET '${AT}/api/health'`);
  });
});

it('lists every call of the real spec, each with a command', () => {
  const real = getOpenApiSpec(AT) as unknown as Spec;
  const calls = callsOf(real).flatMap((group) => group.calls);
  const all = Object.values(real.paths ?? {}).flatMap((methods) => Object.keys(methods));
  expect(calls).toHaveLength(all.length);
  for (const call of calls) {
    expect(call.summary, `${call.method} ${call.path}`).not.toBe('');
    expect(curlOf(call, real, AT)).not.toMatch(/[{]\w+[}]|undefined/);
  }
});
