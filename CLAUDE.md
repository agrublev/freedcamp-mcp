# Freedcamp MCP Server

MCP server that exposes the Freedcamp REST API (v1) as callable tools for Claude and other MCP clients.

## Stack

- **Language:** JavaScript (ES modules, `"type": "module"`). No TypeScript.
- **Runtime:** Node.js
- **MCP SDK:** `@modelcontextprotocol/sdk` ^1.30.0
- **HTTP client:** axios (with HMAC-SHA1 auth interceptor, 401 auto-refresh, 429 exponential backoff)
- **Validation:** zod + zod-to-json-schema (schemas define both tool input shapes and runtime validation)
- **Transport:** stdio by default (stdin/stdout JSON-RPC); optional Streamable HTTP + OAuth via `MCP_TRANSPORT=http`

## Commands

```bash
npm install             # install dependencies
npm run build           # chmod +x index.js (that's all the "build" is)
node client.js          # smoke-test: connects as MCP client, lists tools, calls fc_fetch_projects
node scripts/release.js [patch|minor|major]   # bump version, commit, tag, push, npm publish
```

## Required Environment

```
FREEDCAMP_API_KEY=...
FREEDCAMP_API_SECRET=...
```

Server exits immediately if either is missing (in the default `stdio` mode).
In `http` mode (`MCP_TRANSPORT=http`) these are not required — each user
signs in on Freedcamp's consent screen (the `fc_mcp` OAuth flow).

## Architecture

```
index.js                 # MCP server entry — buildServer(fc, { accountTools }) factory,
                         # generic CallTool dispatch, transport selection
tools/
  index.js               # ALL_TOOLS, selectTools(), annotations/titles, JSON Schema conversion
  work.js                # tool defs: tasks, lists, comments, events, discussions, issues, milestones
  projects.js            # tool defs: time, wikis, projects, CRM
  account.js             # tool defs: users, notifications, files, misc, name-based helpers
http.js                  # Streamable HTTP transport + OAuth router (MCP_TRANSPORT=http)
oauth.js                 # FreedcampOAuthProvider — OAuthServerProvider whose /authorize
                         # redirects to Freedcamp's consent screen (fc_mcp); handles
                         # /oauth/callback and token refresh
common/oauth-pages.js    # HTML for the sign-in confirmation and error pages
operations/fc-oauth.js   # FreedcampOAuthClient — authorize URL, code exchange, refresh
operations/
  fc-handler.js          # FreedcampHandler core — auth, axios client, request(), session mgmt
  handler/*.js           # API methods per domain, mixed into FreedcampHandler.prototype
  schemas.js             # Shared Zod helpers (Opt, PaginationSchema)
  constants.js           # App IDs, status/priority enums, filter mappings
  tasks.js               # Zod schemas for task tools
  lists.js               # Zod schemas for list tools
  comments.js            # ...
  events.js              # Calendar events
  discussions.js
  issues.js
  milestones.js
  times.js
  wikis.js
  projects.js
  crm.js                 # CRM tasks + calls
  users.js
  notifications.js
  misc.js                # CF templates, linked items, overview, invitations, calendar items, favorites, timezones, backups
common/
  types.js               # Response-shape Zod schemas (TaskSchema, ProjectSchema, etc.)
  version.js             # VERSION constant (single source, updated by release script)
client.js                # Test client for manual smoke-testing
scripts/
  release.js             # Semver bump + git tag + npm publish
```

### How it works

1. `index.js` picks a transport from `MCP_TRANSPORT` (`stdio` default, `http` for OAuth).
2. stdio: builds one `FreedcampHandler` from env credentials and one MCP server.
   http: `http.js` runs `mcpAuthRouter` (OAuth endpoints) + a bearer-authed `/mcp`.
   Each sign-in maps to a lazily created `FreedcampHandler` (using the Freedcamp
   access token carried inside the bearer token) and its own MCP server via
   `buildServer(fc)`, so one process serves many Freedcamp accounts.
3. Registers ~75 tools (CRUD for tasks, lists, comments, events, discussions, issues, milestones, times, wikis, projects, CRM, users, notifications, misc)
4. Each `CallTool` request: parse args with the tool's Zod schema -> call the matching `fc.*` method -> return JSON
5. Auth: HMAC-SHA1 signature on every request (apiKey + timestamp hashed with apiSecret). Session token auth as fallback with auto-refresh on 401. In http mode requests use `Authorization: Bearer <Freedcamp access token>` + `X-APP-VERSION: fc_mcp_<version>` instead; Freedcamp tokens are refreshed only in the MCP refresh grant (`oauth.js`).

### Key patterns

- **Two transports:** `stdio` (single user, env credentials) is the default; `http` (multi-user, OAuth) is opt-in via `MCP_TRANSPORT=http`. All OAuth/HTTP code lives in `oauth.js` + `http.js`; `index.js` exposes a `buildServer(fc)` factory so both share the same tool registry.
- **Tool naming:** `fc_<verb>_<entity>` (e.g., `fc_fetch_tasks`, `fc_add_task`, `fc_edit_issue`)
- **Zod schemas** in each `operations/*.js` define tool inputs; `common/types.js` defines response shapes
- **`Opt(schema)`** helper wraps `schema.optional().nullable()` — use for optional fields
- **FreedcampHandler.request()** strips null/undefined from params and data before sending
- **Rate limiting:** 429 responses retried up to 4 times with exponential backoff (honors Retry-After header)

### App IDs (Freedcamp internal)

| ID | Name | Key |
|----|------|-----|
| 2 | Tasks | TODOS |
| 3 | Discussions | DISCUSSIONS |
| 4 | Milestones | MILESTONES |
| 5 | Time | TIME |
| 6 | Files | FILES |
| 13 | Issue Tracker | BUGTRACKER |
| 14 | Wikis | WIKI |
| 16 | CRM | CRM |
| 19 | Calendar | CALENDAR |

## Development Constraints

- Keep it JS-only. No TypeScript, no transpilation step.
- All API access goes through `FreedcampHandler` — tool handlers never call axios directly.
- Adding a new tool: add Zod schema in `operations/<entity>.js`, add a `{ name, description, schema, handler }` entry in the matching `tools/*.js` file, add the API method in `operations/handler/<entity>.js`, and add a row to `test/tools-coverage.data.js`. Descriptions should say when to use the tool and which tool provides the IDs it needs.
- Account-admin tools (`restricted: true`) are hidden unless `FREEDCAMP_ENABLE_ACCOUNT_TOOLS=1`. In `http` mode they are always hidden, whatever the env var says.
- `http` mode builds servers with `{ hosted: true }`: `tools/hosted.js` (`forHostedClient`) removes `file_path` and password inputs and trims `fc_fetch_current_session`. stdio keeps the full inputs and its own instructions text.
- `ok()` (`common/tool-result.js`) drops duplicate fields (`description_processed`, `thumb_url`) from structuredContent, adds `meta.next_offset` when `meta.has_more` is true, and caps the text block at `FREEDCAMP_MCP_CHARACTER_LIMIT` (25000). Clients like claude.ai show structuredContent, so cut size in the data (`common/slim.js`), not just the text.
- Freedcamp has no search or parent-task filter: `fc_search_items` and `fc_fetch_subtasks` page through list endpoints (bounded by `max_scan`).
- Version lives in two places: `package.json` and `common/version.js` — always use `scripts/release.js` to bump both.
- The `session.json` file at repo root is runtime state (auth token cache), not source. Don't commit it.

## Commit, Push, Release

When asked to commit, push, or release changes:

1. Commit **all** changed and untracked files (respecting `.gitignore`; never `session.json`, `.env`, or other secrets).
2. Group related changes into separate commits, one per logical change. Follow the repo's message style: `[AREA] type short description` (e.g. `[TASKS] fix normalize null filters`, `[HTTP] feat add /mcp/health version endpoint`).
3. Push to the current branch.
4. Run `./scripts/release.js` (patch by default; `minor`/`major` only if asked). It bumps the version, commits, tags, and pushes — the push to `master` triggers the deploy workflow.
5. Never hand-edit the version in `package.json` or `common/version.js`; leave that to the release script.
