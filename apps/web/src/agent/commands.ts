/** OpenCode-style input: `/name` runs an app command and `!cmd` runs a shell command. */
export const COMMANDS = [
  { name: 'help', args: '', desc: 'List commands' },
  { name: 'new', args: '', desc: 'Clear this conversation' },
  { name: 'init', args: '', desc: 'Study the repo and write AGENTS.md' },
  { name: 'plan', args: '', desc: 'Switch to Plan mode (read and search only)' },
  { name: 'build', args: '', desc: 'Switch to Build mode' },
  { name: 'models', args: '[id]', desc: 'Show models, or switch to one' },
  { name: 'effort', args: '[level]', desc: 'Set reasoning effort' },
  { name: 'themes', args: '[name]', desc: 'Show colour themes, or switch to one' },
  { name: 'mode', args: 'light|dark|auto', desc: 'Light or dark' },
  { name: 'export', args: '', desc: 'Download this conversation' },
  { name: 'download', args: '', desc: 'Download the repo as a zip' },
] as const;

export type Parsed = { kind: 'message' } | { kind: 'shell'; command: string } | { kind: 'command'; name: string; arg: string };

export function parseInput(input: string): Parsed {
  const t = input.trim();
  if (t.startsWith('!') && t.length > 1) return { kind: 'shell', command: t.slice(1).trim() };
  // A path such as /usr/bin is an ordinary message.
  const m = /^\/([a-z]*)(?:\s+([\s\S]*))?$/i.exec(t);
  return m ? { kind: 'command', name: (m[1] || 'help').toLowerCase(), arg: (m[2] ?? '').trim() } : { kind: 'message' };
}

export const suggest = (input: string) => (/^\/[a-z]*$/i.test(input) ? COMMANDS.filter((c) => c.name.startsWith(input.slice(1).toLowerCase())) : []);

export const helpText = () => [...COMMANDS.map((c) => `/${c.name}${c.args ? ` ${c.args}` : ''}  ${c.desc}`), '!<command>  Run a shell command in the repo, e.g. !ls or !npm test'].join('\n');

export const INIT_PROMPT = 'Look through the uploaded repository and create or improve AGENTS.md at its root: what the project is, how to build, test and run it, how the code is laid out, and the conventions to follow. Keep it short and specific to this repo.';
