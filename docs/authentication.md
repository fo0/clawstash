# Authentication

ClawStash supports two authentication modes:

- **Open mode** (default) — no `ADMIN_PASSWORD` set, all features accessible without login
- **Protected mode** — `ADMIN_PASSWORD` set, login required for web GUI and tokens for API/MCP

## Quick Setup

Set `ADMIN_PASSWORD` in your environment or `.env` file:

```bash
ADMIN_PASSWORD=your-secret-password
ADMIN_SESSION_HOURS=24  # Session duration (0 = no expiration)
```

## Admin Login (Web GUI)

1. Open ClawStash in your browser
2. Enter the admin password on the login screen
3. A session token is created and stored in your browser (localStorage)
4. The session expires after `ADMIN_SESSION_HOURS` hours
5. Changing `ADMIN_PASSWORD` ends every session that was started with the old password, on all devices — sign in again with the new one

A browser that has logged in before is recognised by a cookie, so that a login limit used up by others does not keep it out ([deployment.md](deployment.md#environment-variables)). The password is needed all the same.

## API Tokens

API tokens authenticate REST API and MCP requests. Create them in the web GUI.

### Create a Token

1. Log in as admin
2. Go to **Settings → Tokens** and click **New token**
3. Enter a label and select scopes (`read` and `mcp` are preselected)
4. Pick a lifetime under **Ends after**: 7, 30, 90 days (preselected), 1 year or **No end**
5. Click **Create**
6. **Copy the token immediately** — it is only shown once. **Copy prompt for agent** copies it together with the addresses and the first steps

From 14 days before its end the top bar names a token. **Renew** creates a new one with the same label, scopes and term; the old one keeps working until you revoke it or it ends.

### Token Scopes

| Scope   | Access                                                                        |
| ------- | ----------------------------------------------------------------------------- |
| `read`  | Read stashes and data                                                         |
| `write` | Read + write (implies read)                                                   |
| `admin` | Full access including token management (implies all)                          |
| `mcp`   | **Transport gate only** — permits connecting to `/mcp`, grants no data access |

| Scope   | REST routes                                                                                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read`  | Every `GET` under `/api/stashes`, `/api/overview`, `/api/seen`, `/api/backup/status`, `/api/backup/log`                                                                                   |
| `write` | `POST`, `PATCH`, `DELETE` under `/api/stashes`, restoring a version, `PUT /api/seen`, `POST /api/backup/sync`                                                                             |
| `admin` | `/api/tokens`, `/api/admin/export`, `/api/admin/import`, every other route under `/api/backup`                                                                                            |
| none    | `/api/health`, `/api/version`, `/api/openapi`, `/api/mcp-spec`, `/api/mcp-onboarding`, `/api/mcp-tools`, `/api/agent-skill`, `/llms.txt`, login, session check and `/api/tokens/validate` |

`read`, `write` and `admin` form a ladder (`admin` implies everything, `write` implies
`read`). `mcp` sits outside it: it decides whether a token may speak MCP at all, not what
it may do once connected.

### The `mcp` scope is not a capability

Every MCP tool requires the same scope its REST equivalent does — `read` for the tools
that read stash data, `write` for `create_stash`, `update_stash`, `archive_stash` and
`delete_stash`. A token holding only `mcp` can connect and ask the server to describe
itself (`get_mcp_spec`, `get_rest_api_spec`, `get_server_info`, `refresh_tools`), nothing else. A call its
scopes do not cover returns a normal MCP tool error (`isError: true`) naming the missing
scope.

A token for full agent use therefore carries **`read`, `write` and `mcp`** — the
combination `/api/mcp-onboarding` and [docs/openclaw-onboarding-prompt.md](openclaw-onboarding-prompt.md)
have always recommended.

### Token Expiry

A token can carry an optional lifetime. It is set when the token is created and cannot be
changed afterwards — to extend access, create a new token and delete the old one.

- **Default: no expiry.** A token created without a lifetime never expires. Tokens created
  before this feature existed are of that kind and keep working unchanged.
- **Over REST**, `POST /api/tokens` takes `expiresInDays`: a whole number of days from `1`
  to `3650`, counted from the moment of creation on the server's clock. Leave it out (or
  send `null`) for a token that never expires. Anything else — `0`, a negative number, a
  fraction, a string, a date — is rejected with `400`. A relative number of days was chosen
  over an absolute date so that the expiry never depends on the client's clock or time zone.
- The create response and `GET /api/tokens` report the result as `expiresAt` (ISO 8601
  timestamp, or `null` for "never"); the token list in the web GUI shows it per token.
- **An expired token is rejected exactly like an unknown or deleted one**, on every path:
  `403` from the REST routes, `401` from `/mcp`, `{"valid": false, "scopes": []}` from
  `/api/tokens/validate`. Nothing in the response says that the token _was_ valid once.
- An expired token is not removed automatically. It stays in the list, marked **Ended** with its date,
  until an admin deletes it — so it is visible why a client stopped working.

```bash
# A token for a CI job that stops working after 30 days
curl -X POST http://localhost:3000/api/tokens \
  -H "Authorization: Bearer cs_your_admin_token" \
  -H "Content-Type: application/json" \
  -d '{"label": "CI", "scopes": ["read", "write"], "expiresInDays": 30}'
```

### Use a Token

```bash
# REST API
curl -H "Authorization: Bearer cs_your_token" \
  http://localhost:3000/api/stashes

# Validate token
curl -X POST -H "Authorization: Bearer cs_your_token" \
  http://localhost:3000/api/tokens/validate
```

For MCP, include the token in the `Authorization` header of your MCP client config:

```json
{
  "mcpServers": {
    "clawstash": {
      "type": "streamable-http",
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer cs_your_mcp_token"
      }
    }
  }
}
```

## Token Format

| Prefix | Type          | Example               |
| ------ | ------------- | --------------------- |
| `cs_`  | API token     | `cs_a1b2c3d4e5f6...`  |
| `csa_` | Admin session | `csa_f6e5d4c3b2a1...` |

Tokens are stored as SHA-256 hashes in the database — the plain token is only shown once at creation.

## What Is Logged

Every read and write of a single stash, over REST, MCP or the web GUI, leaves an entry in its access log: time, action, and the **label** of the token that called. REST and web entries also hold the user agent and, with `TRUST_PROXY` on, the IP address; MCP entries do not. Lists and searches are not logged. The newest 20,000 or so entries are kept, those of a deleted stash go with it, and an import empties the log. The deletion itself is kept in the database table `deletion_audit`, and every export and import writes an `[audit]` line to the server's output.

Anyone with `read` sees the labels, in the access log of a stash and in `/api/stashes/activity`. Name a token after the program that uses it and put nothing confidential in the label.

## Security Notes

- Tokens are hashed (SHA-256) before storage — they cannot be retrieved
- Admin sessions expire based on `ADMIN_SESSION_HOURS`
- API tokens never expire unless they were created with a lifetime (see [Token Expiry](#token-expiry)) — give tokens for temporary or third-party access one, and delete tokens that are no longer needed
- An admin session is bound to the password it was issued under: after a change of `ADMIN_PASSWORD` it is rejected, including sessions without an expiry (`ADMIN_SESSION_HOURS=0`). Rotate the password to sign out every admin session at once. API tokens are not affected — revoke those under **Settings → Tokens**
- Without `ADMIN_PASSWORD`, the instance is fully open — suitable for local development only
- Use HTTPS in production to protect tokens in transit
- The `admin` scope implies all other scopes
- The `write` scope implies `read`
- The `mcp` scope is a transport gate, not a capability — MCP tools are authorized by
  `read` / `write` exactly like the REST routes
- `/api/health` and `/api/version` always answer `200` so uptime probes work without
  credentials, but once auth is enabled they withhold their detail fields from
  unauthorised callers: `health` omits the stash/file counts, `version` returns
  `current: null` / `latest: null` and skips the outbound GitHub update check
