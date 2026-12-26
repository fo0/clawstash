import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getOpenApiSpec } from '../openapi';
import type { Operation } from '../openapi-parts';

const spec = getOpenApiSpec('https://example.com');
const APP = path.join(__dirname, '../../app');

/** Routes that are not in the document. */
const NOT_LISTED = new Set([
  // JSON-RPC, described by the MCP specification (`/api/mcp-spec`).
  '/mcp',
]);

/** Routes where the code and the document do not follow the rule "a check in the code, or open". */
const TOKEN_OPTIONAL = [{ bearerAuth: [] }, {}];
const EXCEPTIONS: Record<string, unknown> = {
  // Answers every probe; `read` only adds the number of stashes and files.
  'GET /api/health': [],
  // Answers everybody; build details need `read`.
  'GET /api/version': TOKEN_OPTIONAL,
  // Their answer is about the token sent, so a bad one is no error.
  'GET /api/admin/session': TOKEN_OPTIONAL,
  'POST /api/tokens/validate': TOKEN_OPTIONAL,
  // Takes a session only and checks it itself: 401 for all else, never 403.
  'POST /api/admin/logout': [{ bearerAuth: [] }],
};

/** Each exported method of each `route.ts`, with the scope its code asks for. */
const routes = fs
  .readdirSync(APP, { recursive: true, encoding: 'utf8' })
  .filter((file) => path.basename(file) === 'route.ts')
  .flatMap((file) => {
    const route = `/${path.dirname(file).split(path.sep).join('/')}`.replace(/\[(\w+)\]/g, '{$1}');
    const code = fs.readFileSync(path.join(APP, file), 'utf8');
    return code
      .split(/^export (?=(?:async )?(?:function|const) (?:GET|POST|PUT|PATCH|DELETE)\b)/m)
      .slice(1)
      .map((body) => ({
        call: `${body.match(/(?:function|const) (\w+)/)![1]} ${route}`,
        route,
        scope: /\bcheckAdmin\(/.test(body)
          ? 'admin'
          : body.match(/\bcheckScope\(\s*req,\s*'(\w+)'/)?.[1],
      }));
  })
  .filter(({ route }) => !NOT_LISTED.has(route));

const operations = new Map<string, Operation>(
  Object.entries(spec.paths).flatMap(([route, methods]) =>
    Object.entries(methods).map(
      ([method, operation]) => [`${method.toUpperCase()} ${route}`, operation] as const,
    ),
  ),
);

it('has every method of every route, and no other', () => {
  expect(routes.length).toBeGreaterThan(40);
  expect([...operations.keys()].sort()).toEqual(routes.map(({ call }) => call).sort());
});

describe('who may call a route', () => {
  it.each(routes.filter(({ call }) => !(call in EXCEPTIONS)))('$call', ({ call, scope }) => {
    const { security, responses, description } = operations.get(call)!;
    if (!scope) {
      expect(security).toEqual([]);
      return;
    }
    expect(security).toEqual([{ bearerAuth: [] }]);
    expect(description).toMatch(new RegExp(`^Requires ${scope} scope\\.`));
    expect(responses).toHaveProperty('401');
    expect(responses).toHaveProperty('403');
  });

  it.each(Object.entries(EXCEPTIONS))('%s, an exception', (call, security) => {
    expect(operations.get(call)?.security).toEqual(security);
  });
});

it('says what the access log leaves empty', () => {
  const { properties } = spec.components.schemas.AccessLogEntry as {
    properties: Record<string, { nullable?: boolean }>;
  };
  // MCP writes neither, a request without `TRUST_PROXY` no address.
  for (const field of ['ip', 'user_agent', 'client']) {
    expect(properties[field].nullable, field).toBe(true);
  }
});

it('says what a login answers without an admin password', () => {
  const answer = operations.get('POST /api/admin/auth') as unknown as Record<string, any>;
  const { properties } = answer.responses[200].content['application/json'].schema;
  expect(Object.keys(properties).sort()).toEqual(['expiresAt', 'message', 'token']);
});

it('refers only to parts it has', () => {
  const refs = [...JSON.stringify(spec).matchAll(/"\$ref":"([^"]+)"/g)].map(([, to]) => to);
  expect(refs.length).toBeGreaterThan(0);
  for (const to of refs) {
    const [, group, name] = to.match(/^#\/components\/(schemas|responses)\/(\w+)$/)!;
    expect(spec.components[group as 'schemas' | 'responses'], to).toHaveProperty(name);
  }
});
