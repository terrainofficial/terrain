import { describe, expect, it } from 'vitest';
import { chatModels, isNvidia } from './models';

describe('nvidia models', () => {
  it('drops models an agent cannot use and keeps preferred ones first', () => {
    const ids = ['z-ai/glm', 'nvidia/embed-qa-4', 'nvidia/nvclip', 'a/chat', 'nvidia/x-safety-guard', 'moonshotai/kimi'];
    expect(chatModels(ids, ['moonshotai/kimi', 'gone/model'])).toEqual(['moonshotai/kimi', 'a/chat', 'z-ai/glm']);
  });
  it('only matches the NVIDIA host', () => {
    expect(isNvidia('https://integrate.api.nvidia.com/v1')).toBe(true);
    expect(isNvidia('https://integrate.api.nvidia.com.evil.test/v1')).toBe(false);
  });
});
