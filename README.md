# Terrain

A control environment for MCP and coding agents. Run agents, connect MCP servers and GitHub, approve every risky action. Local-first, open source (Apache-2.0).

```bash
npm install
npm run dev          # web on http://localhost:5173, API on :8787
npm run typecheck && npm test && npm run build
```

Requires Node 22+ (the server uses the built-in `node:sqlite`). Open <http://localhost:5173> for the site and `/app` for the app. No account needed.

- **OAuth setup (Google, GitHub, redirect URIs):** [docs/OAUTH_SETUP.md](docs/OAUTH_SETUP.md)
- **Architecture and honest status:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Security:** [SECURITY.md](SECURITY.md)
- Copy [.env.example](.env.example) to `.env` for server settings; `Dockerfile` builds a single-container deployment.

## Layout

| Path | What |
| --- | --- |
| `shared/` | Domain types, zod API schemas, permission policy, 3-way merge, astronomy (sun/moon/stars maths). |
| `server/` | Hono API: OAuth, sessions, CSRF, rate limits, GitHub proxy, sync, export/delete, telemetry. SQLite. |
| `web/` | React app and marketing site, WebGL2 world renderer, local-first store, sync client, MCP client, agent runtime. |
| `scripts/` | Icon generation, licence listing. |
