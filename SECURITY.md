# Security policy

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability). Include steps to reproduce and the affected version or commit. We aim to acknowledge within 3 working days.

## Scope and design notes

- OAuth uses the authorization-code flow with PKCE and `state`; sessions are server-side, cookies are HttpOnly and SameSite.
- State-changing API calls require a same-origin `Origin` and an `X-Terrain-CSRF` header.
- GitHub tokens are AES-GCM encrypted at rest and only used by an allow-listed server proxy; paths with `%`, `..` or `//` are rejected.
- The MCP proxy blocks private and loopback addresses unless `TERRAIN_ALLOW_PRIVATE_MCP=1`.
- Provider keys live only in the user's browser, encrypted with a non-extractable device key. This does not protect against XSS; treat it as at-rest protection only.

Reports on any of the above, or on anything that lets one user reach another's data, are especially welcome.
