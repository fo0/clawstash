import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { allScopes, hasScope } from './auth';
import { isAmbiguousStashIdError } from './db';
import type { ClawStashDB, TokenScope } from './db';
import { isLinkError } from './knowledge/link-store';
import { errorResult, jsonResult, textResult } from './mcp-format';
import { getOpenApiSpec } from './openapi';
import { getMcpSpecText, getMcpRefreshText, getMcpOnboardingText } from './mcp-spec';
import { getAgentSkillText, getMcpInstructionsText } from './agent-guide';
import { buildServerInfo } from './server-info';
import { isSearchRefusedError } from './search-queue';
import { getToolDef } from './tool-defs';
import type { ToolDef, ToolName } from './tool-defs';
import { checkVersion } from './version';
import { registerStashTools, stashNotFoundResult } from './mcp-tools';
import type { ToolHandler } from './mcp-tools';

/**
 * Who is calling this MCP server.
 *
 * `POST /mcp` gates on the `mcp` scope, but that scope is a TRANSPORT gate —
 * "this token may speak MCP" — not a capability grant. The scopes the caller
 * actually holds have to reach the tools, otherwise the MCP transport is a
 * privilege-escalation path around the REST scope checks: an `mcp`-only token
 * could create, update, archive and delete stashes here while every REST
 * write route rejects it for a missing `write` scope.
 *
 * Required (not optional) on purpose: a new call site cannot forget to decide
 * what its caller is allowed to do.
 */
export interface McpAuthContext {
  /**
   * Scopes granted to the caller, as resolved by `server/auth.ts`.
   *
   * `readonly` on BOTH the property and the array: `LOCAL_STDIO_AUTH` below is
   * a shared module singleton, and without the property modifier
   * `LOCAL_STDIO_AUTH.scopes = []` (or `= ['admin']`) type-checks and silently
   * re-authorizes every stdio server in the process.
   */
  readonly scopes: readonly TokenScope[];
  /** Name of the caller for the access log (`callerLabel`); the stdio server has none. */
  readonly client?: string;
  /** Aborts when the caller is gone, so that a search of its own need not be done. */
  readonly gone?: AbortSignal;
}

/**
 * Auth context for the stdio transport (`npm run mcp`, `src/server/mcp.ts`).
 *
 * stdio carries no per-request credentials: the MCP client spawns the server
 * as a local child process with the operator's own privileges and talks to it
 * over the process's stdin/stdout — there is no network boundary and no token
 * to check. It therefore keeps the full scope set it has always had; gating it
 * would break every local stdio setup without closing any attack surface.
 *
 * Deep-frozen because it is a shared module singleton: `allScopes()` hands out
 * a fresh array precisely "so callers can mutate without poisoning the shared
 * constant" (see `auth.ts`), and a full-trust constant that any importer could
 * mutate would reintroduce exactly that hazard one level up.
 *
 * NOT exported: `createLocalStdioMcpServer()` below is the only door to it, so
 * an HTTP path cannot import full local trust and hand it to `createMcpServer`
 * (BACKLOG #149).
 */
const LOCAL_STDIO_AUTH: McpAuthContext = Object.freeze({
  scopes: Object.freeze(allScopes()),
});

/**
 * The single door to a full-trust MCP server: the locally spawned stdio process.
 *
 * Takes no auth argument on purpose. While `LOCAL_STDIO_AUTH` was exported,
 * nothing mechanical stopped a future request-served module from writing
 * `createMcpServer(db, baseUrl, LOCAL_STDIO_AUTH)` and silently undoing the MCP
 * scope gate — the guard against it was a test that greps `src/app/**` for the
 * identifier. With the constant module-private, an HTTP path has no way to
 * reach full trust: it can only call `createMcpServer` and must pass the scopes
 * its own caller actually holds.
 *
 * No `baseUrl`: stdio has no request to derive one from, so `createMcpServer`
 * falls back to the local port for the spec-emitting tools, exactly as before.
 */
export function createLocalStdioMcpServer(db: ClawStashDB): McpServer {
  return createMcpServer(db, undefined, LOCAL_STDIO_AUTH);
}

/**
 * Result for a call the caller's scopes do not cover.
 *
 * Shaped like every other tool failure — a text content block plus
 * `isError: true` — so it crosses the transport as a normal MCP tool error
 * instead of an exception. Names the missing scope so an agent can act on it.
 */
function insufficientScopeResult(def: ToolDef): CallToolResult {
  return errorResult(
    `Tool "${def.name}" requires the "${def.scope}" scope. ` +
      `This token is authorized for the MCP transport (scope "mcp") but not for ` +
      `"${def.scope}" operations. The "mcp" scope only permits connecting to the MCP ` +
      `endpoint — issue a token that also carries "${def.scope}" (see GET /api/mcp-onboarding).`,
  );
}

export function createMcpServer(
  db: ClawStashDB,
  baseUrl: string | undefined,
  auth: McpAuthContext,
): McpServer {
  // Fallback used by spec-emitting tools when the MCP server is constructed
  // without a request-derived base URL (e.g. stdio transport).
  const fallbackBaseUrl = baseUrl || `http://localhost:${process.env.PORT || '3000'}`;

  // `instructions` is the MCP-native channel for guidance: clients hand it to
  // the model on `initialize` (Claude Code, Cursor and others put it into the
  // system prompt), so an agent knows how to use this instance before its
  // first tool call. Kept compact on purpose — it lives in the agent's context
  // for the whole session; the long form is the SKILL.md resource below.
  const server = new McpServer(
    {
      name: 'clawstash',
      version: '1.0.0',
      description:
        'ClawStash — persistent, searchable storage for AI agents: stashes of files (text, or binary as base64 attachments) with name, description, tags and metadata.',
    },
    { instructions: getMcpInstructionsText(fallbackBaseUrl) },
  );

  // Guides as MCP resources, for clients that surface resources to the model
  // or let the user attach them. Static URIs; the REST twins are unauthenticated.
  server.registerResource(
    'clawstash-skill',
    'clawstash://guide/skill',
    {
      title: 'ClawStash SKILL.md',
      description:
        'Compact operational guide for agents: when to store, workflow, conventions, limits, errors, maintenance. Same text as GET /api/agent-skill.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: 'text/markdown', text: getAgentSkillText(fallbackBaseUrl) },
      ],
    }),
  );
  server.registerResource(
    'clawstash-onboarding',
    'clawstash://guide/onboarding',
    {
      title: 'ClawStash MCP onboarding guide',
      description:
        'The skill plus the complete MCP specification (every tool with its JSON Schema, data types). Same text as GET /api/mcp-onboarding.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: getMcpOnboardingText(fallbackBaseUrl),
        },
      ],
    }),
  );

  /**
   * Register a tool, gated on the scope its definition declares.
   *
   * The ONLY way tools are registered here — the scope check therefore cannot
   * be forgotten by a new tool, and it cannot drift per tool either: the
   * required scope is declared once in `tool-defs.ts` (the same source of
   * truth that feeds the OpenAPI spec, the MCP spec and the frontend tool
   * list) and enforced once here, using the ladder from `server/auth.ts`.
   *
   * A stash `id` is resolved here as well, after the scope check: it may be a
   * short one, and handlers get the full ID of a stash that exists. An ID or
   * link target that does not fit is a tool error that names it, a search that
   * found no room in the queue one that says so.
   */
  const register = (name: ToolName, handler: ToolHandler): void => {
    const def = getToolDef(name);
    server.registerTool(
      def.name,
      { description: def.description, inputSchema: def.schema.shape },
      async (args: Record<string, any>) => {
        if (def.scope !== 'none' && !hasScope(auth.scopes, def.scope)) {
          return insufficientScopeResult(def);
        }
        try {
          if (typeof args.id !== 'string') return await handler(args);
          const id = db.resolveStashId(args.id);
          if (id === null) return stashNotFoundResult(args.id);
          return await handler({ ...args, id });
        } catch (err) {
          if (isAmbiguousStashIdError(err) || isLinkError(err) || isSearchRefusedError(err)) {
            return errorResult(err.message);
          }
          throw err;
        }
      },
    );
  };

  registerStashTools(register, db, auth);

  // REST API spec (OpenAPI)
  register('get_rest_api_spec', async () => jsonResult(getOpenApiSpec(fallbackBaseUrl)));

  register('get_mcp_spec', async () => textResult(getMcpSpecText(fallbackBaseUrl)));

  // Current spec for already-connected AI agents to stay up-to-date
  register('refresh_tools', async () => textResult(getMcpRefreshText(fallbackBaseUrl)));

  // Check version (current + latest from GitHub)
  register('check_version', async () => jsonResult(await checkVersion()));

  // Server info: scopes, limits, endpoints. Self-description only
  // (scope 'none'), but the build fingerprint follows the same rule as
  // /api/version and check_version: it is withheld unless the caller holds
  // `read`, so an mcp-only token learns which tools it may call, not which
  // commit is deployed.
  register('get_server_info', async () =>
    jsonResult(buildServerInfo(auth, fallbackBaseUrl, baseUrl ? 'streamable-http' : 'stdio')),
  );

  return server;
}
