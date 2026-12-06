# OAuth setup

Terrain's server (apps/server) runs the OAuth code flow itself, so it needs **web application** clients.
Redirect URIs are `{PUBLIC_URL}/auth/{google|github}/callback`, where `PUBLIC_URL` is the origin that serves the app.

| | Development | Production |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:5173` | `https://app.<your-domain>` |
| Google redirect URI | `http://localhost:5173/auth/google/callback` | `https://app.<your-domain>/auth/google/callback` |
| GitHub callback URL | `http://localhost:5173/auth/github/callback` | `https://app.<your-domain>/auth/github/callback` |

## Google (Google Auth Platform → Clients → Create client)
- Application type: **Web application** (not Desktop: a Desktop client has no custom redirect URI and will not work).
- Authorized JavaScript origins: the `PUBLIC_URL` origin.
- Authorized redirect URIs: the Google redirect URI above.
- Data access scopes: `openid`, `email`, `profile` (all non-sensitive).
- Environment: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

## GitHub (Organization settings → Developer settings → OAuth Apps → New)
- Homepage URL: the marketing site (or `PUBLIC_URL`).
- Authorization callback URL: the GitHub callback URL above (single URI, wildcard matching **off**).
- Enable Device Flow: off. Expire user access tokens: off (Terrain does not implement refresh yet).
- Environment: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`.
- Scopes are requested in tiers: sign-in, public repos, private repos (only when the user opts in).
- Organizations that restrict third-party apps must approve Terrain before members can grant access to org repos.

Never commit client secrets. Put them in the host's environment (see `.env.example`).
