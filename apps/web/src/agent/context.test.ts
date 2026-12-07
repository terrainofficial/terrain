import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { activeContext, parseSuggestions, suggestContext } from './context';
import { Store, type Doc } from '../data/store';
import type { ContextItem } from '@terrain/shared';

describe('parseSuggestions', () => {
  it('reads fenced JSON, drops invalid kinds, blanks and duplicates', () => {
    const r = parseSuggestions('Sure!\n```json\n[{"kind":"language","text":"Writes TypeScript"},{"kind":"bogus","text":"x"},{"kind":"tool","text":"  "},{"kind":"language","text":"writes typescript"},{"kind":"workflow","text":"Reviews PRs in the morning"}]\n```');
    expect(r).toEqual([{ kind: 'language', text: 'Writes TypeScript' }, { kind: 'workflow', text: 'Reviews PRs in the morning' }]);
  });
  it('returns nothing for prose or broken JSON', () => { expect(parseSuggestions('I found nothing')).toEqual([]); expect(parseSuggestions('[{"kind":')).toEqual([]); });
});
describe('suggestContext', () => {
  it('sends only the given messages and filters ones already saved', async () => {
    let sent = '';
    const driver = { async *stream(req: { messages: { content?: string }[] }) { sent = req.messages[0]!.content ?? ''; yield { type: 'text' as const, delta: '[{"kind":"tool","text":"Uses Vim"},{"kind":"tool","text":"Uses Docker"}]' }; } };
    const r = await suggestContext(driver as never, 'm', ['I use vim'], ['Uses Docker'], new AbortController().signal);
    expect(r).toEqual([{ kind: 'tool', text: 'Uses Vim' }]);
    expect(sent).toContain('I use vim'); expect(sent).toContain('Uses Docker');
  });
});
describe('activeContext', () => {
  it('hides everything when the master switch is off', async () => {
    const s = await Store.open(`ctx${Date.now()}`);
    s.put('context', { id: 'c1', createdAt: 1, updatedAt: 1, kind: 'tool', text: 'x', source: 'user', enabled: true } as ContextItem & Doc);
    expect(activeContext(s)).toHaveLength(1);
    s.put('settings', { id: 'settings', createdAt: 1, updatedAt: 1, theme: 'auto', quality: 'auto', reduceMotion: false, timeOverride: 'auto', contextEnabled: false } as never);
    expect(activeContext(s)).toHaveLength(0);
  });
});
