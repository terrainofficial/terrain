import { describe, expect, it } from 'vitest';
import { THEME_NAMES, themeVars } from './theme';

describe('opencode themes', () => {
  it('resolves every theme to readable text and a primary colour in both modes', () => {
    expect(THEME_NAMES.length).toBeGreaterThan(30);
    for (const name of THEME_NAMES.slice(1)) for (const mode of ['light', 'dark'] as const) {
      const v = themeVars(name, mode);
      expect(v['--fg'], `${name} ${mode}`).toMatch(/^#/);
      expect(v['--accent'], `${name} ${mode}`).toMatch(/^#/);
    }
  });
  it('matches the source values', () => {
    expect(themeVars('nord', 'dark')['--bg']).toBe('#2E3440');
    expect(themeVars('nord', 'light')['--accent']).toBe('#5E81AC');
  });
});
