/** Light/dark mode plus OpenCode's colour themes, applied as CSS variables on <html>. */
type Value = string | number | { dark: Value; light: Value };
interface ThemeFile { defs?: Record<string, Value>; theme: Record<string, Value> }
export type Mode = 'auto' | 'light' | 'dark';

const files = import.meta.glob<ThemeFile>('../themes/opencode/*.json', { eager: true, import: 'default' });
const THEMES = new Map(Object.entries(files).map(([path, t]) => [path.split('/').pop()!.replace('.json', ''), t]));

export const THEME_NAMES = ['terrain', ...[...THEMES.keys()].sort()];

/** Follows references into `defs` or other theme keys; undefined for transparent or terminal colours. */
export function resolveColor(file: ThemeFile, value: Value | undefined, mode: 'light' | 'dark', depth = 0): string | undefined {
  if (value === undefined || typeof value === 'number' || depth > 8) return undefined;
  if (typeof value === 'object') return resolveColor(file, value[mode], mode, depth + 1);
  if (value.startsWith('#')) return /^#[0-9a-f]{6}00$/i.test(value) ? undefined : value;
  return resolveColor(file, file.defs?.[value] ?? file.theme[value], mode, depth + 1);
}

export function themeVars(name: string, mode: 'light' | 'dark'): Record<string, string> {
  const file = THEMES.get(name);
  if (!file) return {};
  const c = (key: string) => resolveColor(file, file.theme[key], mode);
  const vars: Record<string, string | undefined> = {
    '--bg': c('background'), '--bg-1': c('backgroundPanel'), '--bg-2': c('backgroundPanel'), '--bg-3': c('backgroundElement'),
    '--surface': c('backgroundPanel'), '--surface-hover': c('backgroundElement'),
    '--line': c('borderSubtle'), '--line-strong': c('border'), '--input-line': c('border'), '--switch-off': c('border'),
    '--fg': c('text'), '--fg-dim': c('textMuted'), '--fg-mute': c('textMuted'),
    '--accent': c('primary'), '--accent-strong': c('primary'), '--accent-dim': c('backgroundElement'), '--accent-ink': c('background'),
    '--ink': c('primary'), '--ink-fg': c('background'),
    '--ok': c('success'), '--warn': c('warning'), '--danger': c('error'), '--info': c('info'),
    '--hl-comment': c('syntaxComment'), '--hl-string': c('syntaxString'), '--hl-number': c('syntaxNumber'), '--hl-keyword': c('syntaxKeyword'),
  };
  return Object.fromEntries(Object.entries(vars).filter((e): e is [string, string] => !!e[1]));
}

const KEY = 'terrain.theme';
let applied: string[] = [];
let current: { mode: Mode; name: string } = { mode: 'auto', name: 'terrain' };
const dark = () => window.matchMedia('(prefers-color-scheme: dark)');

function paint() {
  const mode = current.mode === 'auto' ? (dark().matches ? 'dark' : 'light') : current.mode;
  const root = document.documentElement;
  root.dataset.mode = mode;
  for (const k of applied) root.style.removeProperty(k);
  const vars = themeVars(current.name, mode);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  applied = Object.keys(vars);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars['--bg'] ?? (mode === 'dark' ? '#101114' : '#fffaeb'));
}

export function applyTheme(mode: Mode, name: string) {
  current = { mode, name };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private mode */ }
  paint();
}

/** Paints the last choice before the app loads its data, and follows the system setting. */
export function initTheme() {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as typeof current | null; if (s) current = s; } catch { /* ignore */ }
  paint();
  dark().addEventListener('change', paint);
}
