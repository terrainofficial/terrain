import type { ContextItem, ContextKind, SettingsDoc } from '@terrain/shared';
import type { Doc, Store } from '../data/store';
import type { LlmDriver } from './drivers';

export const CONTEXT_KINDS: { id: ContextKind; label: string; hint: string }[] = [
  { id: 'preference', label: 'Preferences', hint: 'How you like answers: tone, length, format.' },
  { id: 'language', label: 'Languages', hint: 'Programming and natural languages you use.' },
  { id: 'tool', label: 'Tools', hint: 'Editors, frameworks, services you rely on.' },
  { id: 'pattern', label: 'Coding patterns', hint: 'Conventions and styles you follow.' },
  { id: 'workflow', label: 'Workflows', hint: 'How you work: review habits, release steps.' },
  { id: 'project', label: 'Project knowledge', hint: 'Facts about your projects.' },
];

/** Items an agent may see: none when the master switch is off. */
export function activeContext(store: Store): (ContextItem & Doc)[] {
  const s = store.get<SettingsDoc & Doc>('settings', 'settings');
  return s?.contextEnabled === false ? [] : store.list<ContextItem & Doc>('context');
}

export interface Suggestion { kind: ContextKind; text: string }

/** Pull a JSON array of {kind,text} out of a model reply, tolerating fences and prose; drops anything malformed. */
export function parseSuggestions(reply: string): Suggestion[] {
  const kinds = new Set<string>(CONTEXT_KINDS.map((k) => k.id));
  const start = reply.indexOf('['), end = reply.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let arr: unknown; try { arr = JSON.parse(reply.slice(start, end + 1)); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const out: Suggestion[] = [];
  for (const x of arr) {
    const o = x as { kind?: unknown; text?: unknown };
    if (typeof o?.text === 'string' && o.text.trim() && typeof o.kind === 'string' && kinds.has(o.kind) && !out.some((y) => y.text.toLowerCase() === (o.text as string).trim().toLowerCase())) out.push({ kind: o.kind as ContextKind, text: o.text.trim().slice(0, 300) });
    if (out.length >= 8) break;
  }
  return out;
}

export const SUGGEST_SYSTEM = 'You extract durable user preferences from messages a user sent to AI assistants. Only include things the user clearly stated or consistently showed; never guess, never include secrets, personal identifiers, or one-off task details. Reply with ONLY a JSON array of objects {"kind": one of preference|language|tool|pattern|workflow|project, "text": a short third-person statement}. Reply [] if nothing qualifies.';

export async function suggestContext(driver: LlmDriver, model: string, userMessages: string[], existing: string[], signal: AbortSignal): Promise<Suggestion[]> {
  const prompt = `Messages:\n${userMessages.map((m, i) => `${i + 1}. ${m.slice(0, 600)}`).join('\n')}\n\nAlready saved (do not repeat):\n${existing.map((e) => `- ${e}`).join('\n') || '(none)'}`;
  let text = '';
  for await (const e of driver.stream({ model, system: SUGGEST_SYSTEM, messages: [{ role: 'user', content: prompt }], tools: [], maxTokens: 800 }, signal)) if (e.type === 'text') text += e.delta;
  const seen = new Set(existing.map((e) => e.toLowerCase()));
  return parseSuggestions(text).filter((s) => !seen.has(s.text.toLowerCase()));
}
