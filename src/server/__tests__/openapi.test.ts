import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { getOpenApiSpec } from '../openapi';

const spec = getOpenApiSpec('https://example.com');
const API = path.join(__dirname, '../../app');

it('names only routes and methods that exist', () => {
  for (const [route, methods] of Object.entries(spec.paths)) {
    const file = path.join(API, route.replace(/\{(\w+)\}/g, '[$1]'), 'route.ts');
    expect(fs.existsSync(file), route).toBe(true);
    const code = fs.readFileSync(file, 'utf8');
    for (const method of Object.keys(methods as object)) {
      expect(code, `${method} ${route}`).toMatch(
        new RegExp(`export (async )?function ${method.toUpperCase()}\\b`),
      );
    }
  }
});

it('refers only to schemas it has', () => {
  const refs = [...JSON.stringify(spec).matchAll(/"#\/components\/schemas\/(\w+)"/g)];
  for (const [, name] of refs) expect(spec.components.schemas).toHaveProperty(name);
});
