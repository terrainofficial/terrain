export interface DocPage { slug: string; title: string; group: string; body: string }
const origin = '`{PUBLIC_URL}`';
export const DOCS: DocPage[] = [
{ slug: 'getting-started', title: 'Getting started', group: 'Start', body: `
# Getting started

Terrain is a control environment for coding agents. It runs in your browser, stores data locally first, and optionally syncs through a small server you host.

## Run it

\`\`\`bash
git clone https://github.com/terrainofficial/terrain
cd terrain
npm install
npm run dev
\`\`\`

Open **http://localhost:5173/app**. No account is required.

## First steps

1. Create a **workspace** (Workspaces).
2. Add a model provider key in **Settings → Model providers**. It is encrypted and stays on this device.
3. Create an **agent** and give it a task.
4. When the agent needs permission, Terrain asks: **Deny**, **Allow once** or **Always allow**.

## What runs where

| Piece | Where | Notes |
| --- | --- | --- |
| Agent loop | Your browser tab | Closing the tab stops running agents. |
| Model calls | Browser → provider | Direct, with your key. |
| MCP servers | Browser → server (HTTP/SSE) | Server must allow CORS. |
| GitHub | Browser → Terrain server → GitHub | Token never reaches the browser. |
| Sync | Browser ⇄ Terrain server (SQLite) | Optional. |
` },
{ slug: 'agents', title: 'Agents', group: 'Concepts', body: `
# Agents

An agent is a model, instructions, a set of tools, optional MCP servers, and a permission policy.

## Statuses

| Status | Meaning |
| --- | --- |
| Running | A step or tool call is executing. |
| Thinking | Waiting for the model's response. |
| Waiting | Paused on an approval request. |
| Paused | You paused it, or it was interrupted by a reload. |
| Completed / Failed | Last task outcome. |
| Offline | Idle, or the device has no connection. |

Statuses are written by the runtime, never inferred by the UI.

## Built-in tools

Filesystem list/read/write (workspace folder only), GitHub list/read/create-issue/comment (attached repositories only). Each tool declares a capability that the permission policy checks first.

## Limits

- Agents run while the tab is open. There is no background execution.
- Terminal commands require the **Terrain Bridge**, which is not part of this build; the capability is denied by default.
- Responses are not streamed yet.
` },
{ slug: 'mcp', title: 'MCP servers', group: 'Concepts', body: `
# MCP servers

Terrain uses the official MCP SDK client over **Streamable HTTP**, falling back to **SSE**.

## Add a server

MCP → **Add server**. Provide the endpoint URL and, if needed, headers such as \`Authorization\`. Header **values** are encrypted on this device and never synced; only header names are.

## CORS

Because the client runs in a browser, the server must:

- allow \`Origin\` of your Terrain deployment,
- allow request headers \`Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version\`,
- expose the \`Mcp-Session-Id\` response header.

Terrain explains this in the error if the connection fails.

## stdio servers

Local stdio servers need a process launcher. Browsers cannot start processes, so these show **Blocked — needs Terrain Bridge**. Run the server behind an HTTP gateway meanwhile.

## Tool policy

Each tool can be **Allow**, **Ask** (default) or **Deny**. Denied tools are never offered a way around the policy.
` },
{ slug: 'github', title: 'GitHub', group: 'Concepts', body: `
# GitHub

Sign in with GitHub and choose an access level:

| Level | OAuth scopes | Notes |
| --- | --- | --- |
| Public repositories | \`read:user\` | Public data only. |
| Organisation membership | \`read:user read:org\` | Lists your organisations. |
| Private repositories | \`read:user read:org repo\` | GitHub OAuth Apps have no read-only private scope: \`repo\` includes write. Terrain writes only after you approve. |

The access token is encrypted at rest on the Terrain server and is never sent to the browser. Repositories listed are those GitHub says you can access, with your permission level shown; Terrain never assumes ownership.

Attach repositories to a workspace to let agents use them. Agent GitHub tools only reach attached repositories.
` },
{ slug: 'workspaces', title: 'Workspaces', group: 'Concepts', body: `
# Workspaces

A workspace groups agents, MCP servers, repositories, a local folder and non-secret environment variables.

**Local folder.** In Chromium-based browsers you can attach a folder through the File System Access API. Agents can only reach paths inside it (no absolute paths, no \`..\`), and still ask before each read or write. The folder handle stays on the device.

**Isolation.** On the server every record is scoped to the signed-in user. Workspaces are not shared between users in this version.
` },
{ slug: 'permissions', title: 'Permissions', group: 'Concepts', body: `
# Permissions

Capabilities: \`fs.read\`, \`fs.write\`, \`terminal.exec\`, \`network.fetch\`, \`github.read\`, \`github.write\`, \`mcp.tool\`, \`external.api\`.

Evaluation order: **deny rule → allow rule → ask rule → capability default**. Defaults: GitHub read allow; terminal deny; everything else ask.

An approval dialog offers **DENY**, **ALLOW ONCE** and **ALWAYS ALLOW**. *Always allow* stores a rule for that resource on the agent; remove it under Agents → Permissions. Approvals pending when you reload the page are cancelled, and their tasks marked Blocked.
` },
{ slug: 'offline-sync', title: 'Offline & sync', group: 'Data', body: `
# Offline and sync

Data is stored in IndexedDB. When offline the status bar reads *Offline — changes saved locally*, and running agents wait for the connection.

## Sync

When signed in, changes are pushed to the server with per-record revisions. If a record changed on both sides, Terrain does a field-level three-way merge; if the same field changed on both, the record is held as a **conflict**, never uploaded, and you pick *Keep mine* or *Use cloud version* in Settings → Sync.

## Never synced

API keys, MCP header values, folder handles, approximate location, agent run status.

## Personal context

Uploaded only if you opt in, as AES-256-GCM ciphertext with a key derived (PBKDF2-SHA256, 600k iterations) from a passphrase that never leaves your device. If you lose the passphrase the cloud copy cannot be recovered; you can delete it.
` },
{ slug: 'auth', title: 'Authentication', group: 'Data', body: `
# Authentication

Google and GitHub OAuth (authorization code + PKCE, state and nonce checks). Sessions are opaque random tokens stored hashed on the server, in an HttpOnly, SameSite=Lax, Secure cookie (\`__Host-\` prefixed over HTTPS). Mutating requests require a same-origin \`Origin\` and a per-session CSRF token.

Google requests only \`openid profile\` — no email, no offline access. See \`docs/OAUTH_SETUP.md\` in the repository for the exact redirect URIs (${origin}\`/api/auth/google/callback\` and \`/github/callback\`).

You can link both providers, hold several signed-in accounts and switch between them, list and revoke sessions, and delete the account (which revokes the GitHub grant).
` },
{ slug: 'api', title: 'API & SDK', group: 'Reference', body: `
# API and SDK

The server exposes a JSON API under \`/api\`. Shared TypeScript types and zod schemas live in the \`@terrain/shared\` package.

| Route | Purpose |
| --- | --- |
| \`GET /api/auth/session\` | Current user, accounts, CSRF token. |
| \`GET /api/sync/pull?since=N\` | Records changed after cursor N. |
| \`POST /api/sync/push\` | Upload records with base revisions. |
| \`GET /api/github/*\` | GitHub proxy (read). |
| \`GET /api/account/export\` | Everything the server holds for you. |
| \`GET /api/health\`, \`/api/ready\` | Liveness and readiness. |

**SDK.** There is no published SDK yet. \`@terrain/shared\` is the contract; a client package is a planned extension point and the runtime in \`web/src/lib\` is written without React dependencies where possible.
` },
{ slug: 'self-hosting', title: 'Self-hosting', group: 'Reference', body: `
# Self-hosting

\`\`\`bash
npm run build
PUBLIC_URL=https://terrain.example.com TERRAIN_SECRET=$(openssl rand -hex 32) npm start
\`\`\`

The server serves the built app and the API on one origin. Set \`TRUST_PROXY=1\` behind a reverse proxy, put \`DATA_DIR\` on persistent storage, and configure OAuth credentials (see \`docs/OAUTH_SETUP.md\`).

The rate limiter and SQLite database are single-instance. Running several instances needs a shared store; the storage interface is the extension point.
` },
{ slug: 'contributing', title: 'Contributing', group: 'Reference', body: `
# Contributing

\`\`\`bash
npm run typecheck && npm test
\`\`\`

Pull requests should keep the project's rule: **no fake functionality**. Every control must be backed by real state, and anything not implemented must say so in the UI.
` },
];
