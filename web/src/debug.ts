// Dev-only harness: /debug.html?t=2025-06-21T09:00:00Z&lat=51.5&lon=-0.1&q=balanced&mode=story&p=0.1
import { WorldRenderer } from './world/WorldRenderer';
const q = new URLSearchParams(location.search);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const w = new WorldRenderer({
  canvas, quality: (q.get('q') as 'balanced') ?? 'balanced', mode: (q.get('mode') as 'story') ?? 'story',
  geo: { lat: parseFloat(q.get('lat') ?? '51.5'), lon: parseFloat(q.get('lon') ?? '-0.1') },
  timeOverride: q.get('t') ? new Date(q.get('t')!) : null,
});
w.setProgress(parseFloat(q.get('p') ?? '0'));
w.snap(parseFloat(q.get('p') ?? '0'));
(window as unknown as Record<string, unknown>).__world = w;
const frames = parseInt(q.get('frames') ?? '0', 10);
if (frames) { w.renderFrames(frames); (window as unknown as Record<string, unknown>).__done = true; } else { w.start(); (window as unknown as Record<string, unknown>).__done = true; }
