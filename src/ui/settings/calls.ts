/**
 * The calls of the REST API, read from the OpenAPI answer of this server, and
 * the cURL command of each. Nothing about a call is written down here.
 */
interface Schema {
  $ref?: string;
  type?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
  default?: unknown;
  minimum?: number;
  format?: string;
}
interface Operation {
  summary?: string;
  tags?: string[];
  security?: unknown[];
  parameters?: { name: string; in: string; required?: boolean }[];
  requestBody?: { content?: Record<string, { schema?: Schema }> };
}
export interface Spec {
  paths?: Record<string, Record<string, Operation>>;
  components?: { schemas?: Record<string, Schema> };
}
export interface Call {
  method: string;
  path: string;
  summary: string;
  operation: Operation;
}

/** All calls under the first tag of each, both in the order of the spec. */
export function callsOf(spec: Spec): { tag: string; calls: Call[] }[] {
  const groups = new Map<string, Call[]>();
  for (const [path, methods] of Object.entries(spec.paths ?? {})) {
    for (const [method, operation] of Object.entries(methods)) {
      const tag = operation.tags?.[0] ?? 'Other';
      const call = {
        method: method.toUpperCase(),
        path,
        summary: operation.summary ?? '',
        operation,
      };
      groups.set(tag, [...(groups.get(tag) ?? []), call]);
    }
  }
  return [...groups].map(([tag, calls]) => ({ tag, calls }));
}

const DEEP = 4;
/** stashId -> STASH_ID: stands where the reader puts a value of their own. */
const blank = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();

/** A body to start from: what is required, and the first three of what is not. */
function example(schema: Schema | undefined, spec: Spec, name: string, depth = 0): unknown {
  if (schema?.$ref) {
    const known = spec.components?.schemas?.[schema.$ref.split('/').at(-1) ?? ''];
    return depth > DEEP ? {} : example(known, spec, name, depth + 1);
  }
  if (!schema || depth > DEEP) return {};
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(schema.properties ?? {})
          .filter(([key], at) => at < 3 || schema.required?.includes(key))
          .map(([key, value]) => [key, example(value, spec, key, depth + 1)]),
      );
    case 'array':
      return [example(schema.items, spec, name.replace(/s$/, ''), depth + 1)];
    case 'integer':
    case 'number':
      return schema.minimum ?? 1;
    case 'boolean':
      return false;
    default:
      return blank(name);
  }
}

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** A command that runs once `CLAWSTASH_TOKEN` is set and the words in capitals are filled in. */
export function curlOf(call: Call, spec: Spec, origin: string): string {
  const { method, path, operation } = call;
  // Braces are a pattern for cURL.
  const filled = path.replace(/\{(\w+)\}/g, (_, name: string) => blank(name));
  const query = (operation.parameters ?? [])
    .filter((it) => it.in === 'query' && it.required)
    .map(({ name }) => `${name}=${blank(name)}`)
    .join('&');
  const parts = [`curl -X ${method} ${quote(`${origin}${filled}${query && `?${query}`}`)}`];
  // `security: []` is the spec's word for "open to everybody".
  if (operation.security?.length !== 0) parts.push('-H "Authorization: Bearer $CLAWSTASH_TOKEN"');
  const body = operation.requestBody?.content ?? {};
  const json = body['application/json'];
  const form = body['multipart/form-data']?.schema?.properties;
  if (json) {
    parts.push("-H 'Content-Type: application/json'");
    parts.push(`-d ${quote(JSON.stringify(example(json.schema, spec, 'value'), null, 2))}`);
  } else if (form) {
    for (const name of Object.keys(form)) parts.push(`-F '${name}=@${blank(name)}'`);
  }
  if (path === '/api/admin/export') parts.push('-o clawstash-export.zip');
  return parts.join(' \\\n  ');
}
