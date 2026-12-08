# Contributing

1. `npm ci`, then `npm run dev`.
2. Before opening a PR run `npm run check`; for UI or API changes also `npm run e2e`.
3. Keep PRs small and focused. Add a test when behaviour changes, preferring real outcomes over mocks of internals.

## Ground rules

- **No fake functionality.** If something can't be built, ship the real interface plus a clearly marked TODO boundary and say so in the UI and README.
- Never log or store secrets; never send user content to a service the user didn't configure.
- Anything an agent can do that changes state goes through the permission model in `packages/shared/src/permissions.ts`.
- UI follows the tokens in `apps/web/src/styles/tokens.css`: light grey page, white rounded panels, pill buttons, one blue accent.

By contributing you agree your work is licensed under Apache-2.0.
