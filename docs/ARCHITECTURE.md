# Architecture and status

## Principle: nothing fake
Every control is backed by real state. Where a capability cannot be built in a browser (or is not built yet) the UI says so and the code sits behind an explicit interface.

## Components
- **web** — React 19 + react-router, no CSS framework (one design-system stylesheet), `three` used directly for the world (no React wrapper), `lenis` for the landing-page scroll, `@modelcontextprotocol/sdk` for MCP, `marked` for docs. Motion libraries are deliberately not used.
- **server** — Hono on Node, `node:sqlite`, `jose` for ID-token verification. Single process serves the API and (optionally) the built SPA.
- **shared** — one source of truth for types, validation, permission evaluation, merge and astronomy.

## Data flow
```
browser ── IndexedDB (Store) ── SyncEngine ── /api/sync ── SQLite (per-user, seq + revs)
   │                                   └── context: AES-GCM(PBKDF2 passphrase) before upload
   ├── AgentRuntime ── Provider (Anthropic / OpenAI-compatible, user key, direct)
   │        ├── builtin tools (fs via File System Access, GitHub via /api/github)
   │        └── McpManager ── MCP servers (Streamable HTTP / SSE)
   └── World (WebGL2): sun/moon/stars from shared/astro, user timezone or opt-in approximate location
```

## Sync model
Per-record `{rev, base, dirty, deleted, conflict}`. Pull applies remote changes unless the local record is dirty; then a field-level three-way merge runs, and unresolved fields park the record as a conflict that is never pushed until the user chooses. Server enforces per-user scoping, optimistic `rev` checks, size/quota limits and refuses plaintext context.

## What is real, and what is a boundary

| Area | Status |
| --- | --- |
| Local-first store, offline indicator, export, delete | Implemented, tested |
| Cloud sync with versions and conflicts | Implemented; merge logic unit-tested, **no browser-level multi-device test** |
| E2EE personal context | Implemented (WebCrypto); passphrase loss is unrecoverable by design |
| Google / GitHub OAuth | Implemented; needs your credentials ([OAUTH_SETUP](OAUTH_SETUP.md)); **not exercised against live providers in CI** |
| Agent runtime, approvals, policy | Implemented, tested with a mocked provider; **not run against a live model in this repo's tests** |
| Provider calls | Non-streaming; Anthropic + OpenAI-compatible |
| MCP | Real SDK client; remote HTTP/SSE only; **stdio and terminal need a local "Terrain Bridge" that does not exist yet** |
| GitHub | Read/browse + create issue/comment; no PR creation, merges or pushes |
| Agent execution | In the browser tab only — no background/server-side agents |
| World renderer | WebGL2. **WebGPU is detected but not implemented** (boundary: `world/quality.ts`). Star catalogue is ≈90 bright stars + procedural faint ones, not a full catalogue |
| Multi-user / org sharing, roles | Not implemented; records are strictly per-user |
| Rate limiter / DB | Single instance; swap the limiter and storage behind their small interfaces to scale out |
| Legal pages | Accurate descriptions of behaviour with `[PLACEHOLDER]`s; **require counsel review** |
| License | Apache-2.0 chosen by default — confirm |

## Extension points
`server/src/rateLimit.ts` (shared store), `server/src/db.ts` (Postgres), `web/src/lib/providers.ts` (more providers / streaming), `web/src/lib/tools.ts` (new tools declare a capability), `web/src/world/quality.ts` (WebGPU path).
