# Freedcamp MCP Server

![](./ClaudeDesktop.png)

MCP Server for the [Freedcamp](https://freedcamp.com) API, enabling project management, task tracking, time logging, CRM, and more through Claude and other MCP clients.

📚 **Documentation: [mcp-docs.freedcamp.top](https://mcp-docs.freedcamp.top)** — setup guides for Claude Desktop, Claude Code, Cursor, Codex CLI, and ChatGPT, plus the full tool reference.

> Prefer not to run anything yourself? A hosted instance with OAuth sign-in is
> available at `https://mcp.freedcamp.com/mcp` — point any MCP client at
> that URL and sign in with your Freedcamp account in the browser (no API key needed).
> See [mcp-docs.freedcamp.top](https://mcp-docs.freedcamp.top) for per-client
> instructions.

## Setup

Requires Node.js 18 or newer.

### API Credentials

1. Log in to your Freedcamp account
2. Go to **Settings → API** to generate your API key and secret
3. Set the environment variables:

```bash
export FREEDCAMP_API_KEY=your_api_key
export FREEDCAMP_API_SECRET=your_api_secret
```

### Usage with Claude Desktop

Add the following to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "freedcamp": {
      "command": "npx",
      "args": ["-y", "freedcamp-mcp-server"],
      "env": {
        "FREEDCAMP_API_KEY": "<YOUR_API_KEY>",
        "FREEDCAMP_API_SECRET": "<YOUR_API_SECRET>"
      }
    }
  }
}
```

### Usage with VS Code

Add to your User Settings (JSON) or `.vscode/mcp.json`:

```json
{
  "mcp": {
    "inputs": [
      { "type": "promptString", "id": "fc_key", "description": "Freedcamp API Key", "password": true },
      { "type": "promptString", "id": "fc_secret", "description": "Freedcamp API Secret", "password": true }
    ],
    "servers": {
      "freedcamp": {
        "command": "npx",
        "args": ["-y", "freedcamp-mcp-server"],
        "env": {
          "FREEDCAMP_API_KEY": "${input:fc_key}",
          "FREEDCAMP_API_SECRET": "${input:fc_secret}"
        }
      }
    }
  }
}
```

---

## HTTP transport with OAuth (remote / multi-user)

> Already hosted for you at `https://mcp.freedcamp.com/mcp` — see
> [mcp-docs.freedcamp.top](https://mcp-docs.freedcamp.top) for client setup.
> The rest of this section covers running your **own** instance.

By default the server speaks stdio and authenticates with a single
`FREEDCAMP_API_KEY`/`FREEDCAMP_API_SECRET` pair. To let **many users** connect
to one hosted instance — each with their own Freedcamp account — run the
server over HTTP with OAuth instead:

```bash
MCP_TRANSPORT=http \
PORT=3000 \
HOST=0.0.0.0 \
MCP_PUBLIC_URL=https://mcp.example.com \
OAUTH_TOKEN_SECRET=<random-64-char-hex> \
npx freedcamp-mcp-server
```

Then point any MCP client that supports remote (Streamable HTTP) servers at
`https://mcp.example.com/mcp`.

### Sign-in flow

Users sign in on Freedcamp's own consent screen (the `fc_mcp` OAuth flow). No
API key or secret is entered anywhere.

1. The MCP client opens `/authorize` on this server (OAuth 2.1 with PKCE and
   dynamic client registration, as before).
2. The server redirects the browser to
   `https://freedcamp.com/oauth/authorize` (`client_id=fc_mcp`, `scope=API`),
   after a confirmation page that names the application. A redirect
   destination that is not a known MCP client or a local app also gets a
   warning there.
3. Freedcamp sends the user back to the **callback URL** with a code. The
   server exchanges it at `https://freedcamp.com/oauth/token` for a Freedcamp
   access token and refresh token.
4. The MCP client receives its own authorization code and exchanges it at
   `/token` for an MCP access token and refresh token.
5. Tool calls reach the Freedcamp API with `Authorization: Bearer <token>` and
   `X-APP-VERSION: fc_mcp_<version>`.

If the user clicks **Deny**, the MCP client gets a standard
`error=access_denied` redirect.

**Callback URL:** `<MCP_PUBLIC_URL>/oauth/callback`, for example
`https://mcp.freedcamp.com/oauth/callback`. This exact string is sent to
Freedcamp as `redirect_uri`, so `MCP_PUBLIC_URL` must be the public HTTPS URL
users reach, and Freedcamp must accept that callback for `fc_mcp`.

**Tokens and storage:** nothing is written to disk and there is no database.

- The MCP access token carries the user's Freedcamp access token; the MCP
  refresh token carries the Freedcamp refresh token. Both are encrypted with
  AES-256-GCM under `OAUTH_TOKEN_SECRET`.
- The MCP access token expires just before the Freedcamp token (about 30
  days). The client then uses its refresh token, and the server refreshes the
  Freedcamp tokens at that moment.
- If Freedcamp rejects an access token early (for example the user revoked
  access), the server answers `401` so the client refreshes or signs in again.
- Sign-ins in progress (10 minutes at most) are kept in memory, so a restart
  only interrupts someone who is on the consent screen at that moment.
- Bearer tokens issued by older versions (they embed an API key/secret) keep
  working until they expire, 30 days at most. Change `OAUTH_TOKEN_SECRET` to
  end them at once.

| Variable | Default | Description |
|----------|---------|-------------|
| `MCP_TRANSPORT` | `stdio` | Set to `http` to enable the HTTP + OAuth server |
| `PORT` | `3000` | Port the HTTP server listens on |
| `HOST` | `127.0.0.1` | Interface to bind; use `0.0.0.0` behind a proxy |
| `MCP_PUBLIC_URL` | `http://<host>:<port>` | Public base URL advertised in OAuth metadata, and the base of the Freedcamp callback URL (`<MCP_PUBLIC_URL>/oauth/callback`) — set to your external HTTPS URL in production |
| `OAUTH_TOKEN_SECRET` | random per boot | Secret used to encrypt bearer and refresh tokens. Set a stable random value so tokens survive restarts |
| `OAUTH_ALLOWED_REDIRECT_HOSTS` | — | Optional comma-separated allowlist of web hosts MCP clients may redirect to. Loopback and custom-scheme redirects are always allowed |
| `FREEDCAMP_OAUTH_URL` | `https://freedcamp.com/oauth` | Base URL of Freedcamp's OAuth endpoints (`/authorize`, `/token`). Only change it for testing |
| `FREEDCAMP_API_KEY` / `FREEDCAMP_API_SECRET` | — | Only required in `stdio` mode; ignored in `http` mode (each user signs in with Freedcamp) |
| `FREEDCAMP_ENABLE_ACCOUNT_TOOLS` | off | Set to `1` to expose account-admin tools (marked † below). `stdio` mode only: in `http` mode they are always hidden |
| `FREEDCAMP_MCP_CHARACTER_LIMIT` | `25000` | Max characters of JSON in a tool's text result; longer results are cut with a note (structured content stays complete) |

> **Note:** Freedcamp's OAuth has no PKCE, client secret, or dynamic client
> registration, which MCP clients need. So this server stays the OAuth
> authorization server that MCP clients talk to, and uses Freedcamp's `fc_mcp`
> flow behind it for the actual sign-in.

---

## Tools

All tools are prefixed with `fc_`.

### Projects

| Tool | Description |
|------|-------------|
| `fc_fetch_projects` | List all projects |
| `fc_fetch_project` | Get a single project (`project_id`) |
| `fc_fetch_recent_project_ids` | Get recently accessed project IDs |
| `fc_add_project` | Create a project (`project_name`, optional: `project_description`, `project_color`, `group_id`) |
| `fc_edit_project` | Edit a project (`project_id`, optional: `project_name`, `project_color`, `group_id`) |
| `fc_set_project_app` | Turn one app on or off in an existing project (`project_id`, `app_id`, `enabled`) |
| `fc_leave_project` | Leave a project (`project_id`) |
| `fc_delete_project` | Delete a project (`project_id`) |
| `fc_add_favorite_project` | Add project to favorites (`project_id`) |
| `fc_delete_favorite_project` | Remove project from favorites (`project_id`) |
| `fc_fetch_overview` | Get project overview (`project_id`) |

### Tasks

| Tool | Description |
|------|-------------|
| `fc_fetch_task` | Get a task by ID (`task_id`, optional: `comments_limit`, default 20 newest) |
| `fc_fetch_subtasks` | List a task's direct subtasks (`task_id`, optional: `max_scan`) |
| `fc_search_items` | Find tasks/issues/discussions/wikis/milestones in a project by words (`project_id`, `query`, optional: `apps`, `max_scan`, `max_results`) |
| `fc_fetch_tasks` | List tasks (`project_id`, optional: `limit`, `offset`, `filters`) |
| `fc_add_task` | Create a task (`title`, `project_id`, optional: `description`, `task_group_id`, `priority`, `assigned_to_id`, `due_date`, `status`, `h_parent_id` to create a subtask) |
| `fc_update_task` | Update a task (`task_id`, optional: `title`, `description`, `status`, `priority`, `assigned_to_id`, `due_date`, `h_parent_id`) |
| `fc_delete_task` | Delete a task (`task_id`) |

**Task filters** (passed inside `filters` object):
- `status`: array of `STATUS_NOT_STARTED`, `STATUS_COMPLETED`, `STATUS_IN_PROGRESS`, `STATUS_INVALID`, `STATUS_REVIEW`
- `assigned_to_id`: array of user IDs
- `due_date_from` / `due_date_to`: date strings
- `created_date_from` / `created_date_to`: date strings

### Lists

| Tool | Description |
|------|-------------|
| `fc_fetch_lists` | Get lists for a project (`project_id`, optional: `app_id`) |
| `fc_add_list` | Create a list (`project_id`, `title`, optional: `app_id`, `description`) |
| `fc_edit_list` | Edit a list (`list_id`, `title`, optional: `app_id`, `description`) |
| `fc_delete_list` | Delete a list (`list_id`, optional: `app_id`) |

### Comments

| Tool | Description |
|------|-------------|
| `fc_add_comment` | Add a comment (`item_id`, `app_id`, `description`, optional: `attached_ids`) |
| `fc_edit_comment` | Edit a comment (`comment_id`, `description`) |
| `fc_delete_comment` | Delete a comment (`comment_id`) |

### Calendar Events

| Tool | Description |
|------|-------------|
| `fc_fetch_events` | List events (optional: `project_id`, `from_date`, `to_date`, `limit`, `offset`) |
| `fc_fetch_event` | Get an event (`event_id`) |
| `fc_add_event` | Create an event (`project_id`, `title`, `start_date`, optional: `description`, `f_all_day`, `end_date`, `r_rule`, `mixed_users`) |
| `fc_edit_event` | Edit an event (`event_id`, optional fields) |
| `fc_delete_event` | Delete an event (`event_id`) |
| `fc_fetch_calendar_items` | List calendar items for a project (optional: `project_id`) |

### Discussions

| Tool | Description |
|------|-------------|
| `fc_fetch_discussions` | List discussions with excerpts (`project_id`, optional: `limit`, `offset`, `include_content`) |
| `fc_fetch_discussion` | Get a discussion (`discussion_id`) |
| `fc_add_discussion` | Create a discussion (`title`, `project_id`, optional: `description`, `list_id`, `f_sticky`, `f_private`) |
| `fc_edit_discussion` | Edit a discussion (`discussion_id`, optional fields) |
| `fc_delete_discussion` | Delete a discussion (`discussion_id`) |

### Issues

| Tool | Description |
|------|-------------|
| `fc_fetch_issues` | List issues (`project_id`, optional: `status`, `priority`, `type`, `assigned_to_id`, `due_date_from`, `due_date_to`, `order_due_date`, `limit`, `offset`) |
| `fc_fetch_issue` | Get an issue (`issue_id`) |
| `fc_add_issue` | Create an issue (`title`, `project_id`, optional: `description`, `priority`, `status`, `type`, `assigned_to_id`, `due_date`) |
| `fc_edit_issue` | Edit an issue (`issue_id`, optional fields) |
| `fc_delete_issue` | Delete an issue (`issue_id`) |

### Milestones

| Tool | Description |
|------|-------------|
| `fc_fetch_milestones` | List milestones (`project_id`, optional: `limit`, `offset`) |
| `fc_fetch_milestone` | Get a milestone (`milestone_id`) |
| `fc_add_milestone` | Create a milestone (`title`, `project_id`, optional: `description`, `priority`, `assigned_to_id`, `due_date`, `start_date`) |
| `fc_edit_milestone` | Edit a milestone (`milestone_id`, optional fields) |
| `fc_delete_milestone` | Delete a milestone (`milestone_id`) |

### Time Tracking

| Tool | Description |
|------|-------------|
| `fc_fetch_times` | List time entries, newest first (`project_id`, optional: `assigned_to_id`, `date_from`, `date_to`, `order_date`, `limit`, `offset`) |
| `fc_fetch_time` | Get a time entry (`time_id`) |
| `fc_add_time` | Log time (`project_id`, `date`, `minutes_count`, optional: `description`, `assigned_to_id` (defaults to the authenticated user; fails if it cannot be determined), `f_started` (1/true to start the timer), `f_billed`). If `f_started` is set but the entry comes back with `started_ts` null, the call fails with `isError` rather than a false success. |
| `fc_edit_time` | Edit a time entry (`time_id`, optional fields) |
| `fc_delete_time` | Delete a time entry (`time_id`) |
| `fc_time_action` | Perform action on a timer (`time_id`, `action`: `start`/`stop`/`bill`/`unbill`). The entry's state is compared before and after; if nothing actually changed (e.g. starting an already-running timer), the call fails with `isError: true` instead of a false success. |

### Wikis

| Tool | Description |
|------|-------------|
| `fc_fetch_wikis` | List wikis with excerpts (`project_id`, optional: `limit`, `offset`, `order_title`, `include_content`) |
| `fc_fetch_wiki` | Get a wiki (`wiki_id`) |
| `fc_add_wiki` | Create a wiki (`title`, `project_id`, optional: `description`, `list_id`, `f_private`, `f_public`) |
| `fc_edit_wiki` | Edit a wiki (`wiki_id`, optional fields) |
| `fc_delete_wiki` | Delete a wiki (`wiki_id`) |
| `fc_add_wiki_version` | Add a wiki version (`wiki_id`, optional: `title`, `description`) |

### CRM Tasks

| Tool | Description |
|------|-------------|
| `fc_fetch_crm_tasks` | List CRM tasks (`group_id`, optional: `limit`, `offset`) |
| `fc_fetch_crm_task` | Get a CRM task (`crm_task_id`) |
| `fc_add_crm_task` | Create a CRM task (`title`, `group_id`, optional: `description`, `type`, `assigned_to_id`, `due_date`) |
| `fc_edit_crm_task` | Edit a CRM task (`crm_task_id`, optional fields) |
| `fc_delete_crm_task` | Delete a CRM task (`crm_task_id`) |

### CRM Calls

| Tool | Description |
|------|-------------|
| `fc_fetch_crm_calls` | List CRM calls (`group_id`, optional: `limit`, `offset`) |
| `fc_fetch_crm_call` | Get a CRM call (`crm_call_id`) |
| `fc_add_crm_call` | Create a CRM call (`title`, `group_id`, optional: `description`, `f_inbound`, `assigned_to_id`, `due_date`, `duration`) |
| `fc_edit_crm_call` | Edit a CRM call (`crm_call_id`, optional fields) |
| `fc_delete_crm_call` | Delete a CRM call (`crm_call_id`) |

### Users & Account

† Hidden unless `FREEDCAMP_ENABLE_ACCOUNT_TOOLS=1` (`stdio` mode only; always hidden in `http` mode).

| Tool | Description |
|------|-------------|
| `fc_fetch_users` | List all users |
| `fc_fetch_current_user` | Get the authenticated user |
| `fc_fetch_user` | Get a user by ID (`user_id`) |
| `fc_update_current_user` | Update profile (`first_name`, `last_name`, `email`, `timezone`, `password`) |
| `fc_register_user` † | Register a new user (`email`, `password`, `first_name`, `last_name`) |
| `fc_delete_avatar` | Delete current user avatar |
| `fc_delete_account` † | Delete the account (`password`) |
| `fc_request_password_reset` † | Request password reset email (`email`) |
| `fc_apply_password_reset` † | Apply password reset (`reset_key`, `password`) |
| `fc_validate_email` | Validate an email address (`email`) |

### Groups & Notifications

| Tool | Description |
|------|-------------|
| `fc_fetch_groups` | List all groups |
| `fc_fetch_notifications` | Get recent notifications |
| `fc_fetch_notifications_by_project` | Get notifications for a project (`project_id`) |
| `fc_update_notification_read` | Mark notification as read (optional: `uid`) |
| `fc_edit_notifications` | Bulk update notification state (`items`, optional: `new_state`) |

### Files

| Tool | Description |
|------|-------------|
| `fc_fetch_file` | Get file metadata (`file_id`) |
| `fc_add_file_meta` | Create a file metadata record (optional: `project_id`, `group_id`, `application_id`, `item_id`, `comment_id`, `temporary`) |
| `fc_upload_file` | Upload a file (`file_path` or `content_base64`; optional: `filename`, `mime_type`, `project_id`, `item_id`, …) |
| `fc_delete_file` | Delete a file (`file_id`) |
| `fc_upload_avatar` | Upload an avatar for the current user (`file_path` or `content_base64`) |

### Miscellaneous

| Tool | Description |
|------|-------------|
| `fc_fetch_cf_templates` | List custom field templates (optional: `module_id`) |
| `fc_fetch_linked_items` | Get linked items (`app_id`, `item_id`) |
| `fc_add_linked_items` | Link items together (`app_id`, `item_id`, `links`) |
| `fc_fetch_current_session` | Get current session info |
| `fc_fetch_invitations` | List pending invitations |
| `fc_respond_invitation` | Respond to an invitation (`invitation_id`, optional: `action`, `response`) |
| `fc_fetch_timezones` | List available timezones |
| `fc_fetch_backups` | List account backups |

---

## Releasing

After committing your changes, run:

```bash
./scripts/release.js          # patch: 2.2.0 -> 2.2.1
./scripts/release.js minor    # 2.2.0 -> 2.3.0
./scripts/release.js major    # 2.2.0 -> 3.0.0
```

It bumps the version in `package.json` and `common/version.js`, commits, tags `vX.Y.Z`, and pushes. The push to `master` triggers the deploy workflow; check the live version at `https://mcp.freedcamp.com/mcp/health`.

## Links

- **Documentation:** [mcp-docs.freedcamp.top](https://mcp-docs.freedcamp.top)
- **Hosted endpoint (OAuth):** `https://mcp.freedcamp.com/mcp`
- **Freedcamp API credentials:** [freedcamp.com/manage/account#api](https://freedcamp.com/manage/account#api)

## License

MIT
