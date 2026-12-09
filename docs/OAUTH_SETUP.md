# OAuth app setup

Terrain signs users in with **Google** and **GitHub**. Both are optional: without them the app runs fully local. This is everything you need to fill in on each provider's console.

Throughout, `PUBLIC_URL` is the origin users open Terrain on, with no trailing slash and no path.

| Environment | `PUBLIC_URL` |
| --- | --- |
| Local development | `http://localhost:5173` |
| Production (Fly.io, per `fly.toml`) | `https://theaiterrain.fly.dev` — or your custom domain if you add one (then update `PUBLIC_URL` in `fly.toml` and the OAuth consoles) |

> In development the Vite dev server (port 5173) proxies `/api` to the Terrain server (port 8787). OAuth redirects must point at **5173**, not 8787, so the session cookie is set on the origin the browser is using.

## Redirect URIs (exact)

| Provider | Redirect / callback URI |
| --- | --- |
| Google | `{PUBLIC_URL}/api/auth/google/callback` |
| GitHub | `{PUBLIC_URL}/api/auth/github/callback` |

Register **both** the dev and production URIs (Google allows several; for GitHub create one OAuth App per environment, because a GitHub OAuth App accepts a single callback URL):

```
http://localhost:5173/api/auth/google/callback
https://<your-domain>/api/auth/google/callback
http://localhost:5173/api/auth/github/callback      (separate "Terrain (dev)" GitHub OAuth App)
https://<your-domain>/api/auth/github/callback      (production GitHub OAuth App)
```

---

## Google

Console: <https://console.cloud.google.com/> → APIs & Services.

1. **OAuth consent screen** (Google Auth Platform → Branding / Audience)
   - App name: `Terrain`
   - User support email: *your support address*
   - App logo: `web/public/icon-128.png` (must be square, ≤ 1 MB; 120×120 minimum is satisfied by 128/192/256)
   - Application home page: `{PUBLIC_URL}/`
   - Privacy policy: `{PUBLIC_URL}/legal/privacy`
   - Terms of service: `{PUBLIC_URL}/legal/terms`
   - Authorized domains: the registrable domain of `PUBLIC_URL` (e.g. `example.com`). Not needed for `localhost`.
   - Developer contact email: *your address*
   - Audience: **External**. Leave in *Testing* while developing (add your Google account under *Test users*); publish to *In production* when ready. No verification is needed because only non-sensitive scopes are used.
2. **Data access / scopes** — add only:
   - `openid`
   - `.../auth/userinfo.profile` (shown as `profile`)

   Terrain does **not** request `email`, any Drive/Gmail/Calendar scope, or offline access (no refresh token).
3. **Clients → Create client**
   - Application type: **Web application**
   - Name: `Terrain web`
   - **Authorized JavaScript origins:** `{PUBLIC_URL}` (e.g. `http://localhost:5173` and `https://<your-domain>`). Terrain redirects server-side so this is not strictly used, but register it anyway.
   - **Authorized redirect URIs:** the two `…/api/auth/google/callback` URIs above.
4. Copy the **Client ID** and **Client secret** into `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.

Flow details: authorization code with **PKCE (S256)**, `state` and `nonce`, `prompt=select_account` (so users can add a second account), `access_type=online`. The ID token is verified (issuer, audience, nonce, expiry). Terrain stores the Google subject id, display name and picture URL — **no email** — and discards the access token.

## GitHub

Console: <https://github.com/settings/developers> → **OAuth Apps → New OAuth App** (or the same page under an organisation, so the app is owned by `terrainofficial`).

| Field | Value |
| --- | --- |
| Application name | `Terrain` (dev: `Terrain (dev)`) |
| Homepage URL | `{PUBLIC_URL}` |
| Application description | Control environment for MCP and coding agents. |
| Authorization callback URL | `{PUBLIC_URL}/api/auth/github/callback` |
| Enable Device Flow | off |

Then **Generate a new client secret** and copy it with the Client ID into `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`. Upload `web/public/github-avatar.png` as the application logo.

Scopes are requested per user choice (GitHub page in the app):

| Tier | Scopes | Why |
| --- | --- | --- |
| Identity / Public | `read:user` | Login and avatar. Public data needs no scope. |
| Organisations | `read:user read:org` | List the user's organisations. |
| Private repositories | `read:user read:org repo` | GitHub OAuth Apps have no read-only private scope; `repo` includes write. Terrain only writes after the user approves an agent action. |

Flow details: authorization code with PKCE and `state`. The access token is encrypted (AES-256-GCM) at rest, never sent to the browser, and revoked on disconnect or account deletion.

> **Organisation access:** organisations can restrict third-party OAuth apps. Org owners must approve Terrain (Organisation settings → Third-party access) before its private repositories appear. Terrain shows GitHub's error text if access is denied.

> **Why an OAuth App and not a GitHub App?** OAuth Apps are simpler for a user-driven BYO-token model. A GitHub App (fine-grained, per-repository install, short-lived tokens) would be the better long-term fit and is the recommended next step; the server's `github.ts` proxy is the only code that would change.

---

## Server environment

```bash
PUBLIC_URL=https://terrain.example.com     # origin, no trailing slash
TERRAIN_SECRET=<openssl rand -base64 48>   # required in production; encrypts cookies and tokens at rest
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
DATA_DIR=/var/lib/terrain                  # SQLite database lives here
TRUST_PROXY=1                              # when behind a reverse proxy that sets X-Forwarded-*
WEB_DIST=web/dist                          # optional: serve the built SPA from the same process
```

Changing `TERRAIN_SECRET` invalidates all sessions **and** makes stored GitHub tokens unreadable (users must reconnect).

## Checking it works

```bash
curl -s http://localhost:5173/api/auth/session
# {"user":null,"accounts":[],"csrf":null,"providers":{"google":true,"github":true},"cloud":{"sync":true}}
```

`providers.google` / `providers.github` are `true` only when credentials are configured. Then open `/app` → Settings → Account.

Troubleshooting: `redirect_uri_mismatch` → the URI in the console is not byte-identical to `{PUBLIC_URL}/api/auth/<provider>/callback` (scheme, host, port). `state_mismatch` → cookies blocked, or the callback was opened on a different origin than the one that started sign-in.

## Deploying on Fly.io

```bash
fly volume create terrain_data --region syd --size 1
fly secrets set TERRAIN_SECRET=$(openssl rand -base64 48) GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... GITHUB_CLIENT_ID=... GITHUB_CLIENT_SECRET=...
fly deploy
```

Register `https://theaiterrain.fly.dev/api/auth/google/callback` and `https://theaiterrain.fly.dev/api/auth/github/callback`. The app auto-stops when idle; SQLite lives on the `terrain_data` volume, so run a single machine.
