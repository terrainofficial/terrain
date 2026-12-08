export interface NavGroup { label: string; items: { to: string; title: string; desc: string }[] }
export const NAV_GROUPS: NavGroup[] = [
  { label: 'Product', items: [
    { to: '/app/agents', title: 'Agents', desc: 'Run, supervise and pause AI agents.' },
    { to: '/app/mcp', title: 'MCP control center', desc: 'Connect, inspect and test MCP servers.' },
    { to: '/app/workspaces', title: 'Workspaces', desc: 'Repos, tools and context in one place.' },
    { to: '/app/approvals', title: 'Approvals', desc: 'Allow once, always allow, or deny.' },
    { to: '/app/context', title: 'Personal context', desc: 'What your agents know about you.' },
  ] },
  { label: 'Developers', items: [
    { to: '/docs/getting-started', title: 'Documentation', desc: 'Guides for agents, MCP, GitHub and sync.' },
    { to: '/docs/api', title: 'API', desc: 'Sync and proxy endpoints.' },
    { to: '/docs/self-hosting', title: 'Self-hosting', desc: 'Run your own Terrain.' },
    { to: 'https://github.com/terrainofficial/terrain', title: 'Open source', desc: 'Read the code, contribute.' },
  ] },
  { label: 'Legal', items: [
    { to: '/legal/privacy', title: 'Privacy', desc: 'What stays on your device.' },
    { to: '/legal/terms', title: 'Terms', desc: 'The rules of the road.' },
    { to: '/legal/oauth', title: 'OAuth disclosures', desc: 'Exactly what we ask Google and GitHub for.' },
  ] },
];
