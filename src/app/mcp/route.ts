import { NextRequest, NextResponse } from 'next/server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createMcpServer } from '@/server/mcp-server';
import { getDb } from '@/server/singleton';
import { callerLabel, requireScopeAuth } from '@/server/auth';
import { isBodyRefusal, readBody } from '@/server/request-body';
import { getBaseUrl, bearerChallenge, refusalHeaders, refuseCaller } from '@/app/api/_helpers';

function jsonRpcError(
  code: number,
  message: string,
  status: number,
  headers?: Record<string, string>,
) {
  return NextResponse.json(
    { jsonrpc: '2.0', error: { code, message }, id: null },
    { status, headers },
  );
}

// POST /mcp — Streamable HTTP MCP endpoint (stateless)
export async function POST(req: NextRequest) {
  const db = getDb();

  // Auth check
  const auth = requireScopeAuth(db, req, 'mcp');
  if (!auth) {
    // A 401 must carry a WWW-Authenticate challenge (RFC 9110 §15.5.2); the
    // Bearer form is RFC 6750 §3. `requireScopeAuth` collapses "no token" and
    // "token without the mcp scope" into one null, so the bare challenge (no
    // `error=` parameter) is the accurate one here.
    return refuseCaller(
      req,
      jsonRpcError(-32000, 'Authentication required. Provide a Bearer token with MCP scope.', 401, {
        'WWW-Authenticate': bearerChallenge(),
      }),
    );
  }

  // Read here, not by the transport, so that MCP and REST have the same limit
  // (the transport's own is 4 MiB) and share the memory for large requests.
  let message: unknown;
  try {
    const body = await readBody(req);
    if (isBodyRefusal(body)) {
      return jsonRpcError(-32000, body.message, body.status, refusalHeaders(body));
    }
    message = JSON.parse(body.text);
  } catch {
    return jsonRpcError(-32700, 'Parse error: Invalid JSON', 400);
  }

  const baseUrl = getBaseUrl(req);
  // The `mcp` scope checked above is a TRANSPORT gate — it says the token may
  // speak MCP, not that it may do anything through it. Hand the caller's real
  // scopes to the server so every tool is authorized individually (write tools
  // need `write`, read tools need `read`); without this the MCP endpoint would
  // be a privilege-escalation path around the REST scope checks.
  const mcpServer = createMcpServer(db, baseUrl, {
    scopes: auth.scopes,
    client: callerLabel(db, auth),
    gone: req.signal,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    // Connect server to transport
    await mcpServer.connect(transport);

    // Handle the request using Web Standard API (NextRequest extends Request)
    const response = await transport.handleRequest(req, { parsedBody: message });

    return response;
  } catch (err) {
    console.error('MCP error:', err);
    // Map common SDK / transport error shapes to proper JSON-RPC codes
    // instead of collapsing everything to -32603/500. Falls back to the
    // generic internal-error code for anything we cannot classify.
    // Reference: https://www.jsonrpc.org/specification#error_object
    const reason = err instanceof Error ? err.message.toLowerCase() : '';
    if (
      err instanceof SyntaxError ||
      reason.includes('parse error') ||
      reason.includes('json') ||
      reason.includes('unexpected token')
    ) {
      return jsonRpcError(-32700, 'Parse error', 400);
    }
    if (
      reason.includes('invalid request') ||
      reason.includes('invalid jsonrpc') ||
      reason.includes('missing method')
    ) {
      return jsonRpcError(-32600, 'Invalid Request', 400);
    }
    return jsonRpcError(-32603, 'Internal MCP error', 500);
  } finally {
    // Always tear both halves down — previously, if `transport.close()` threw,
    // `mcpServer.close()` was never reached, leaking server-side state across
    // requests in the stateless flow. We swallow cleanup errors per-handle so
    // a half-broken transport does not also block the McpServer release.
    try {
      await transport.close();
    } catch (closeErr) {
      console.error('MCP transport close error:', closeErr);
    }
    try {
      await mcpServer.close();
    } catch (closeErr) {
      console.error('MCP server close error:', closeErr);
    }
  }
}

// RFC 9110 §15.5.6: "The origin server MUST generate an Allow header field in
// a 405 response containing a list of the target resource's currently supported
// methods." Without it a client is told *no* and not *what instead*, and a
// generic HTTP client cannot discover the endpoint's shape. OPTIONS is included
// because middleware.ts answers the CORS preflight for /mcp.
const MCP_ALLOWED_METHODS = { Allow: 'POST, OPTIONS' };

// GET /mcp — Not allowed (stateless mode)
export async function GET() {
  return jsonRpcError(
    -32000,
    'Method not allowed. Use POST for stateless MCP.',
    405,
    MCP_ALLOWED_METHODS,
  );
}

// DELETE /mcp — Not allowed (stateless mode)
export async function DELETE() {
  return jsonRpcError(
    -32000,
    'Method not allowed. Stateless mode - no sessions to delete.',
    405,
    MCP_ALLOWED_METHODS,
  );
}
