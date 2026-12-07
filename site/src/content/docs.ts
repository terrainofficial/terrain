export interface DocPage { slug: string; title: string; summary: string; body: string }

export const DOCS: DocPage[] = [
  { slug: 'getting-started', title: 'Getting started', summary: 'From zero to a first conversation.', body: `
Terrain works without an account. Everything is stored in your browser first.

## 1. Open the app

Open the app and follow the short walkthrough, or skip it. A workspace named **My workspace** is created for you.

## 2. Add a model provider

Go to **Settings → Model providers** and add one:

| Provider | Base URL | Needs a key |
|---|---|---|
| Anthropic | \`https://api.anthropic.com\` | yes |
| OpenAI-compatible | the provider's \`/v1\` URL | usually |
| Ollama | \`http://localhost:11434/v1\` | no |

Keys are stored only in this browser, encrypted with a device key. See [Security](/docs/security) for what that does and does not protect against.

## 3. Create an agent and chat

**Agents → New agent**, pick the provider and model, and choose which tools it may use. Open its chat and send a message. Replies stream in; tool calls appear inline.

## 4. Approve or deny

When an agent wants to change something, you get an approval with **Deny**, **Allow once** or **Always allow**. See [Agents and permissions](/docs/agents).
` },
  { slug: 'agents', title: 'Agents and permissions', summary: 'How agents run and how consent works.', body: `
## The loop

An agent streams a reply from your model, runs any tool calls it requested, feeds the results back, and repeats, up to 12 steps per run. Every message, tool call and result is saved as an event, so a conversation can be replayed and a run can be paused.

Only the last 80 messages are sent to the model.

## Tool categories

| Category | Examples |
|---|---|
| \`filesystem.read\` / \`filesystem.write\` | Files in a folder you connected |
| \`terminal\` | Commands (no executor is connected yet) |
| \`network\` | Outbound requests |
| \`github.read\` / \`github.write\` | Repositories, issues, pull requests |
| \`workspace\` | Workspace notes and personal context |
| \`mcp.read\` / \`mcp.write\` | Tools on connected MCP servers |

## Deciding

Rules are evaluated **deny first, then allow, then ask**. A \`terminal\` call is never allowed implicitly; it always needs an explicit rule or approval.

- **Deny** stops the call and tells the model it was refused.
- **Allow once** permits this call only.
- **Always allow** adds a rule scoped to *this agent*, such as \`github.create_issue\`. You can review rules on the agent.

Every decision appears under **Approvals**.

## States

Agents are *Running, Thinking, Waiting, Paused, Completed, Failed* or *Offline*. Tasks are *Queued, Running, Waiting, Blocked, Completed* or *Failed*. If you close the tab mid-run, the agent is marked *Paused* when you return.
` },
  { slug: 'mcp', title: 'MCP servers', summary: 'Connect, inspect and test servers.', body: `
Terrain speaks MCP over **Streamable HTTP** (JSON-RPC, with JSON or SSE replies and a session id). Stdio servers are not supported in the browser.

## Connecting

**MCP → Add server**, enter the URL and optional headers (for example a bearer token). Secrets are encrypted with the device key.

Routes:

- **Direct**: the browser calls the server. Needs CORS enabled on the MCP server.
- **Proxy**: the call goes through Terrain's server, for remote servers that don't allow CORS. Requires sign-in. The proxy refuses private and loopback addresses unless the operator sets \`TERRAIN_ALLOW_PRIVATE_MCP=1\`.
- **Auto** (default): localhost addresses go direct; others use the proxy when you are signed in.

## Using tools

Discovered tools show up to agents as \`mcp_<server>__<tool>\` and are governed by the \`mcp.read\` and \`mcp.write\` categories. You can switch individual tools off.

The **Test** action lists tools without an approval because it makes no state-changing call.
` },
  { slug: 'github', title: 'GitHub', summary: 'Scopes, the proxy, and what agents can do.', body: `
## Sign-in and scopes

Signing in with GitHub requests only \`read:user user:email\`. Repository features ask you to widen access, one step at a time:

| Level | Scopes added | Lets you |
|---|---|---|
| Sign-in | \`read:user user:email\` | identify you |
| Public repositories | \`read:org public_repo\` | browse public repos and orgs |
| Private repositories | \`read:org repo\` | also browse private repos |

You can disconnect GitHub in **Settings** at any time (unless it is your only sign-in method).

## The token never reaches your browser

It is encrypted on the server (AES-GCM) and used only by a proxy that forwards an allow-list of GitHub REST paths. GitHub itself enforces which repositories you can see. Agents use the same proxy, so their GitHub actions go through the approval model.

## Browsing

**GitHub** lists repositories by owner or organization, with README, languages, pull requests, issues, commits, branches and files for each. Add a repository to a workspace to give agents context about it.
` },
  { slug: 'sync', title: 'Sync and offline', summary: 'Local first, with versions and conflicts.', body: `
## Local first

Every change is written to IndexedDB before anything else, so Terrain works offline. Signed-out use never syncs.

## Syncing

When signed in, changes are pushed and pulled in the background. Each record has a version. If two devices change the same record:

1. If they changed **different fields**, the changes are merged.
2. If they changed the **same field**, your local value is kept and the other value is saved as a conflict.

Review conflicts in **Settings → Sync** and choose *Keep mine* or *Use other*.

## What syncs

Workspaces, agents, tasks, events, approvals, MCP server settings and preferences. Provider API keys never sync.

**Personal context is opt-in.** It syncs only if you turn it on, and you may add a passphrase so it is end-to-end encrypted (PBKDF2, 600,000 iterations, AES-GCM). The server then stores ciphertext. If you lose the passphrase, that data cannot be recovered.
` },
  { slug: 'security', title: 'Security', summary: 'What is protected, and what is not.', body: `
## Account and sessions

- OAuth authorization-code flow with PKCE and a \`state\` parameter.
- Sessions are server-side; the cookie is HttpOnly and SameSite.
- State-changing requests need a same-origin \`Origin\` and an \`X-Terrain-CSRF\` header.
- You can list and revoke sessions in **Settings**.

## Secrets

- **GitHub tokens** are encrypted at rest on the server and never sent to the browser.
- **Provider keys and MCP secrets** are encrypted in your browser with a non-extractable device key. This protects against casual reading of the database. It does **not** protect against malicious script running in the page, so keep extensions and pages you trust to a minimum.

## Proxies

The GitHub proxy rejects paths containing \`%\`, \`..\` or \`//\` and forwards only allow-listed paths and methods. The MCP proxy blocks private and loopback targets by default.

## Reporting

See [SECURITY.md](https://github.com/terrainofficial/terrain/blob/main/SECURITY.md) for how to report a vulnerability privately.
` },
  { slug: 'api', title: 'API', summary: 'Server endpoints (all under /api).', body: `
State-changing calls need the session cookie and the \`X-Terrain-CSRF\` header returned by \`GET /api/session\`. This API serves the app; it is not yet a stable public API.

| Method | Path | Notes |
|---|---|---|
| GET | \`/api/health\` | Liveness |
| GET | \`/api/session\` | Current user, linked identities, CSRF token, enabled providers |
| POST | \`/api/session/switch\` | Switch between signed-in accounts |
| POST | \`/api/auth/logout\` | \`{ all?: boolean }\` |
| GET | \`/api/sessions\` | Your signed-in devices |
| DELETE | \`/api/sessions/:id\` | Revoke one |
| DELETE | \`/api/identities/:provider\` | Disconnect; 409 \`last_identity\` if it is your only one |
| POST | \`/api/sync/push\` | Batch of record operations with base versions |
| GET | \`/api/sync/pull?since=&limit=\` | Records changed since a sequence number |
| ALL | \`/api/github/*\` | Allow-listed GitHub REST proxy; 409 \`github_not_connected\` |
| POST | \`/api/mcp/proxy\` | Forward one MCP request to a remote server |
| GET | \`/api/export\` | Everything the server holds for you |
| DELETE | \`/api/account\` | \`{ confirm: "DELETE" }\` |
| GET | \`/api/audit\` | Recent security-relevant events on your account |
| POST | \`/api/telemetry\` | Anonymous error reports, only if you opted in |

OAuth entry points live outside \`/api\`: \`/auth/{google|github}/start\` and \`/auth/{google|github}/callback\`.
` },
  { slug: 'self-hosting', title: 'Self-hosting', summary: 'Run your own Terrain.', body: `
\`\`\`bash
docker build -t terrain .
docker run -p 8787:8787 -v terrain-data:/data \\
  -e PUBLIC_URL=https://app.example.com \\
  -e TERRAIN_SECRET=<at least 32 random characters> terrain
\`\`\`

| Variable | Purpose |
|---|---|
| \`PUBLIC_URL\` | Origin users visit; OAuth redirect URIs derive from it |
| \`TERRAIN_SECRET\` | Required in production; encrypts stored tokens |
| \`DATA_DIR\` | SQLite location (mount a volume) |
| \`GOOGLE_CLIENT_ID\` / \`_SECRET\` | Enable Google sign-in |
| \`GITHUB_CLIENT_ID\` / \`_SECRET\` | Enable GitHub sign-in |
| \`TRUST_PROXY\` | \`1\` behind a reverse proxy that sets X-Forwarded-For |
| \`TERRAIN_ALLOW_PRIVATE_MCP\` | \`1\` lets the MCP proxy reach private addresses |

Callback URLs are \`PUBLIC_URL/auth/google/callback\` and \`PUBLIC_URL/auth/github/callback\`. Back up the data volume. Losing \`TERRAIN_SECRET\` makes stored GitHub tokens unreadable; users just reconnect.
` },
];

export const docBySlug = (s: string) => DOCS.find((d) => d.slug === s);
