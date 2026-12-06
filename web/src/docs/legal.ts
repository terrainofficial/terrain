import type { DocPage } from './content';
export const LEGAL_NOTICE = 'DRAFT FOR LEGAL REVIEW — This text describes how Terrain actually behaves, but it has not been reviewed by counsel and is not legal advice. Every [PLACEHOLDER] must be completed by the operator before launch.';
export const LEGAL: DocPage[] = [
{ slug: 'terms', title: 'Terms of Service', group: 'Legal', body: `
# Terms of Service

**Operator:** [PLACEHOLDER: legal entity name and address] · **Effective:** [PLACEHOLDER: date] · **Governing law and venue:** [PLACEHOLDER]

## 1. The service
Terrain is open-source software (Apache-2.0) that runs in your browser, with an optional hosted sync server. [PLACEHOLDER: hosted-service terms, fees, availability commitments.]

## 2. Your content and agents
You own your data. Agents you run act on your behalf using **your** model-provider key and **your** connected accounts; you are responsible for what they are allowed to do and for the terms of those providers. Terrain asks for approval before sensitive actions according to the policy you configure.

## 3. Acceptable use
[PLACEHOLDER: acceptable-use policy.]

## 4. Warranty and liability
[PLACEHOLDER: disclaimers and limitation of liability, as advised by counsel.]

## 5. Changes and termination
You can delete your account at any time in Settings → Your data. [PLACEHOLDER: termination and change-notice terms.]
` },
{ slug: 'privacy', title: 'Privacy Policy', group: 'Legal', body: `
# Privacy Policy

**Controller:** [PLACEHOLDER] · **Contact:** [PLACEHOLDER: privacy contact] · **Retention periods, lawful bases, international transfers, regional rights (GDPR/UK/CCPA):** [PLACEHOLDER]

## What stays on your device
Workspaces, agents, conversations, tasks, personal context, model-provider keys (encrypted), MCP header values (encrypted), folder handles and approximate location are stored in your browser. Without an account, **nothing** is sent to Terrain's server.

## What the server stores if you sign in
- **Account:** a random user id, display name and avatar URL from your provider, provider handle(s). Google: only \`openid profile\` — **no email address**.
- **GitHub token:** if you connect GitHub, encrypted at rest; revoked on disconnect or account deletion.
- **Sync records:** workspaces, agents, tasks, messages, MCP server settings (header names only) and settings. Personal context is stored only as ciphertext you encrypt with a passphrase we never see.
- **Sessions and security log:** hashed session tokens, user-agent, timestamps; account actions (sign-in, GitHub writes, export, deletion).

## Third parties
Your browser sends prompts directly to the model provider you configure (Anthropic, OpenAI or a compatible endpoint) and to MCP servers you add. Terrain does not see that traffic. Google and GitHub process sign-in.

## Diagnostics
Off by default. If enabled: anonymous error text, route, app version and timing. No identifiers or content.

## Your rights
Export (Settings → Your data), delete local data, delete cloud data, delete account.
` },
{ slug: 'cookies', title: 'Cookies and storage', group: 'Legal', body: `
# Cookies and local storage

- **Session cookie** (\`terrain_s\` / \`__Host-terrain_s\`): strictly necessary, set only when you sign in. HttpOnly, Secure over HTTPS, SameSite=Lax.
- **OAuth state cookie:** short-lived, set during sign-in only.
- **IndexedDB / localStorage:** your local data, device id, onboarding state.

Terrain sets **no advertising or analytics cookies**. [PLACEHOLDER: confirm whether consent banners are required in your jurisdictions; with the above, none should be.]
` },
{ slug: 'security', title: 'Security', group: 'Legal', body: `
# Security

## Reporting
Report vulnerabilities privately: [PLACEHOLDER: security contact or GitHub private advisories link]. Please do not open public issues for vulnerabilities. See \`SECURITY.md\`.

## What is implemented
- OAuth authorization code with PKCE, state and nonce; sealed (AES-GCM) transient cookie.
- Opaque, hashed, revocable sessions with idle and absolute expiry; \`__Host-\` cookie over HTTPS.
- CSRF: same-origin check plus per-session HMAC token on mutating requests.
- Rate limiting, input validation (zod), size and quota limits, security headers (CSP, HSTS, frame, referrer).
- GitHub tokens encrypted at rest and never exposed to the browser; server-side per-user authorisation on every record.
- Audit log of sensitive account actions.
- Browser-held secrets encrypted with a non-extractable key (protects against disk inspection, **not** against script running in the page).

## Known limits
- Rate limiter and database are single-instance.
- No multi-user sharing or roles yet.
- No independent security audit has been performed. [PLACEHOLDER]
` },
{ slug: 'oauth', title: 'OAuth and GitHub disclosures', group: 'Legal', body: `
# OAuth and GitHub disclosures

## Google
Scopes: \`openid\`, \`profile\`. Terrain stores your Google subject id, name and picture URL. It does not request your email address or offline access, and discards the access token after reading your profile.

## GitHub
You choose the scope tier. \`repo\` (private repositories) grants GitHub's full repository scope, which includes write access; Terrain performs writes only after an approval you grant. The token is encrypted on the server. Disconnecting or deleting your account revokes the grant. Organisations may restrict OAuth apps; Terrain shows GitHub's error if so.

## Not affiliated
Terrain is an independent project and is not endorsed by Google or GitHub. [PLACEHOLDER: trademark notices.]
` },
{ slug: 'licenses', title: 'Open-source licences', group: 'Legal', body: `
# Open-source licences

Terrain is licensed under **Apache-2.0** [PLACEHOLDER: confirm the licence choice]. Third-party packages are listed in \`licenses.json\`, generated by \`npm run licenses\` from the installed dependency tree.
` },
{ slug: 'data', title: 'Data export and deletion', group: 'Legal', body: `
# Data export and deletion

In the app: **Settings → Your data**.

- **Export** local data or the data the server holds for you (JSON).
- **Delete local data:** wipes this browser's Terrain data, keys and folder links.
- **Delete cloud data:** removes all synced records.
- **Delete account:** removes the account, sessions and synced data, and revokes the GitHub grant.

Server backups and logs: [PLACEHOLDER: retention for backups].
` },
];
