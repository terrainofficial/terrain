# Terrain

A calm, local-first control environment for AI agents, MCP servers and GitHub workflows.
You bring your own model keys; Terrain runs the agents, asks before anything consequential, and keeps your data on your device unless you choose otherwise.

> Status: pre-1.0. Everything listed under **What works** was exercised against mock model and MCP servers; see **Not built yet** before relying on it.

## What works

- **Chat workspace and agent runtime:** streaming conversations, multi-step tool use, Anthropic and OpenAI-compatible providers (including local Ollama), tasks that queue, wait and resume.
- **Permissions:** every consequential tool call is a category (filesystem, terminal, network, GitHub, workspace, MCP). Policy is deny > allow > ask; the dialog offers *Deny*, *Allow once*, *Always allow* (scoped to one agent). Terminal access is never implicitly allowed.
- **MCP control center:** connect Streamable-HTTP MCP servers directly or through the server proxy; per-tool enable and approval.
- **GitHub:** browse repositories, PRs, issues, commits, branches and files. The token stays on the server; the browser never sees it.
- **Personal context:** items you write or accept, per workspace, with a master switch, export, and opt-in sync with optional end-to-end encryption.
- **Offline-first sync:** IndexedDB first, per-record versions, field-level three-way merge, conflicts kept for review.
- **Sign-in:** Google and GitHub OAuth (code flow + PKCE) with minimum scopes; widen GitHub access only when you ask.
- **Uploaded repo:** upload a zip; it stays in the browser, and agents can list, search, read and edit it. Download it to get changes back.
- **Run code:** Python (Pyodide, in a sandboxed frame) and Node.js/npm (StackBlitz WebContainers: free for personal and non-commercial use, otherwise needs a licence; not in Safari). Each run asks first.
- **Web pages:** agents can read the text of public https pages through the server.
- **Server-routed models:** for APIs that block browsers, such as NVIDIA. The key passes through the server and is not stored.
- **Marketing site** in [`site/`](site), deployable to Vercel on its own.

## Not built yet

- A terminal bridge (the terminal category exists in the permission model; no executor is wired).
- Shared organization workspaces.
- Docs and legal pages on the site (legal text needs counsel).

## Quick start

Requires Node >= 22.13.

```bash
npm ci
cp .env.example .env     # optional in development
npm run dev              # server on :8787, app on http://localhost:5173
```

With no OAuth keys the app runs in local mode: no account, data stays in the browser.
To enable sign-in, follow [docs/OAUTH_SETUP.md](docs/OAUTH_SETUP.md).

## Layout

| Path | What |
|---|---|
| `apps/web` | React app (Vite). Agent runtime, local database, sync engine, pages |
| `apps/server` | Hono + SQLite: OAuth, sessions, sync, GitHub and MCP proxies |
| `packages/shared` | Types, permission evaluation, merge logic shared by both |
| `site` | Marketing site (own Vite project, reuses the app's UI) |
| `e2e` | Playwright smoke tests |

## Scripts

```bash
npm run check        # typecheck + unit tests
npm run build        # web + server
npm run e2e          # builds, starts the server on a temp database, runs Playwright
npm run dev:site     # the marketing site
```

## Deploy

```bash
docker build -t terrain .
docker run -p 8787:8787 -v terrain-data:/data \
  -e PUBLIC_URL=https://app.example.com -e TERRAIN_SECRET=<32+ random chars> terrain
```

Put it behind TLS and set `TRUST_PROXY=1` if the proxy sets `X-Forwarded-For`. The CSP `connect-src` already allows any https origin (needed for model providers and MCP servers); tighten it in `apps/server/src/security.ts` if you only use known providers. Back up the `/data` volume; losing `TERRAIN_SECRET` makes stored GitHub tokens unreadable (users simply reconnect).
For the site, set the Vercel project root to `site` and `VITE_APP_URL` to the app's URL.

## Privacy and honest limits

- Provider API keys and MCP secrets are encrypted in IndexedDB with a non-extractable device key. This is casual at-rest protection, not defence against script running in the page.
- Conversation history sent to a model is truncated to the last 80 messages.
- MCP "test connection" actions bypass approvals because they only list tools.
- Synced personal context is only unreadable to the server if you turn on end-to-end encryption; lose the passphrase and it is gone.

## License

Apache-2.0, see [LICENSE](LICENSE).
