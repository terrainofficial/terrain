/**
 * NVIDIA's model list is public but blocks browser calls, so it is read through the Terrain server.
 * Every hosted model on an NVIDIA developer key is a free, rate-limited trial endpoint: there is no paid tier to label.
 */
import { api } from '../lib/api';

export const isNvidia = (baseUrl: string) => baseUrl.trim().startsWith('https://integrate.api.nvidia.com/');

/** Embedding, safety, translation and base-completion models cannot drive an agent. */
const NOT_CHAT = /embed|guard|safety|nvclip|detector|gliner|translate|retriever|decider|calibration|starcoder/i;

export function chatModels(ids: string[], first: string[]): string[] {
  const all = [...new Set(ids.filter((id) => !NOT_CHAT.test(id)))].sort();
  return [...first.filter((m) => all.includes(m)), ...all.filter((m) => !first.includes(m))];
}

/** Models where NVIDIA documents its own `reasoning_effort` values. The first value is the fastest. */
const DOCUMENTED: Record<string, string[]> = {
  'moonshotai/kimi-k3.1-pro': ['low', 'high', 'max'],
  'z-ai/glm-5.3-flash': ['low', 'high', 'max'],
  'stepfun-ai/step-5-preview': ['low', 'medium', 'high'],
  'nvidia/nemotron-3-ultra-550b-a55b': ['none', 'medium', 'high'],
};
const documented = (baseUrl: string, model: string) => (isNvidia(baseUrl) ? DOCUMENTED[model.trim()] : undefined);

/** Every model can be given an effort; the drivers resend without it if the model refuses. */
export const effortsFor = (baseUrl: string, model: string): string[] => documented(baseUrl, model) ?? ['low', 'medium', 'high'];

/** The chosen effort if offered, else the fastest for documented models, else nothing (the model's own default). */
export function effortToSend(baseUrl: string, model: string, chosen?: string): string | undefined {
  return chosen && effortsFor(baseUrl, model).includes(chosen) ? chosen : documented(baseUrl, model)?.[0];
}

export async function nvidiaModels(first: string[]): Promise<string[]> {
  const page = await api<{ status: number; text: string }>('/api/web/read', { method: 'POST', json: { url: 'https://integrate.api.nvidia.com/v1/models' } });
  if (page.status !== 200) throw new Error(`NVIDIA returned ${page.status}`);
  const list = JSON.parse(page.text) as { data?: { id?: unknown }[] };
  return chatModels((list.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string'), first);
}
