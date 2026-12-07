export interface LegalPage { slug: string; title: string; body: string }

const DRAFT = `> **Draft.** This text describes how Terrain behaves today. It has not been reviewed by a lawyer and must be before it is relied on. Operators of a hosted instance are responsible for completing and adapting it, including their legal entity and contact details.\n\n`;

export const LEGAL: LegalPage[] = [
  { slug: 'privacy', title: 'Privacy', body: DRAFT + `
## Where your data lives

By default everything you create (workspaces, agents, conversations, settings) is stored in your browser on your device. Without an account, nothing is sent to Terrain.

## If you sign in

The server stores: your name, email and avatar from Google or GitHub; the provider's account id; an encrypted GitHub access token if you connect GitHub; session records (device description and last-used time); the records you sync; and a short audit log of security events on your account (sign-ins, exports, revocations).

Personal context is not synced unless you turn that on. With end-to-end encryption the server stores only ciphertext.

## Model providers and MCP servers

When you chat, your browser sends the conversation to the model provider **you configured**, using **your** key. Terrain does not see it unless you route an MCP request through the proxy, in which case the request passes through the server and is not stored. Those providers have their own privacy terms.

## Optional error reports

Off by default. If you turn them on, uncaught errors send the page path (without query), a short message and the app name. No account id, IP address, cookies or content is stored.

## Your controls

Export everything (locally or from the server), disconnect GitHub or Google, revoke sessions, and delete your account in **Settings**. Deleting an account removes server-side records and revokes Terrain's GitHub authorization.

## Contact

[Operator contact details to be added.]
` },
  { slug: 'terms', title: 'Terms', body: DRAFT + `
[Terms of service to be drafted by counsel. A hosted operator should cover: acceptable use, account responsibility, third-party services (model providers, GitHub, Google), your responsibility for actions you approve agents to take, availability, liability and governing law.]

The software itself is licensed under Apache-2.0; see the repository.
` },
  { slug: 'cookies', title: 'Cookies', body: DRAFT + `
Terrain sets one cookie, when you sign in: a session cookie that is HttpOnly and SameSite. It is strictly necessary and is removed when you sign out. During sign-in a short-lived cookie holds the OAuth state.

The app uses your browser's local storage and IndexedDB to keep your data and a few preferences on your device. There are no advertising or analytics cookies.
` },
  { slug: 'oauth', title: 'OAuth disclosures', body: DRAFT + `
## Google

Scopes: \`openid\`, \`email\`, \`profile\`. Used only to create and identify your account. Terrain does not read your Gmail, Drive or other Google data.

## GitHub

Sign-in requests \`read:user\` and \`user:email\`. If you choose repository features, Terrain asks for more: \`read:org\` and \`public_repo\` (public repositories), or \`read:org\` and \`repo\` (private repositories). The token is stored encrypted on the server and used only to make GitHub requests on your behalf, either when you browse or when an agent you approved acts.

You can revoke access at any time in Terrain **Settings** or at github.com/settings/applications.
` },
];
export const legalBySlug = (s: string) => LEGAL.find((l) => l.slug === s);
