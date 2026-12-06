export interface NavGroup { label: string; items: { to: string; title: string; desc: string }[] }
export const NAV_GROUPS: NavGroup[] = [
  { label: 'Product', items: [
    { to: '/app/agents', title: 'Agents', desc: 'Run, supervise and pause AI agents.' },
    { to: '/app/mcp', title: 'MCP control center', desc: 'Connect, inspect and test MCP servers.' },
    { to: '/app/workspaces', title: 'Workspaces', desc: 'Repos, tools and context in one place.' },
    { to: '/app/approvals', title: 'Approvals', desc: 'Allow once, always allow, or deny.' },
  ] },
  { label: 'Developers', items: [
    { to: '/docs', title: 'Documentation', desc: 'Guides for agents, MCP, GitHub and sync.' },
    { to: '/docs/api', title: 'API', desc: 'Sync and proxy endpoints.' },
    { to: 'https://github.com/terrainofficial/terrain', title: 'Open source', desc: 'Read the code, contribute.' },
  ] },
  { label: 'Company', items: [
    { to: '/docs/security', title: 'Security', desc: 'How data is protected.' },
    { to: '/legal/privacy', title: 'Privacy', desc: 'What stays on your device.' },
    { to: '/legal/terms', title: 'Terms', desc: 'The rules of the road.' },
  ] },
];
