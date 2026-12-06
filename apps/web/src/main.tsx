import { World } from './world/world';

const canvas = document.createElement('canvas');
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block';
const wrap = document.createElement('div');
wrap.style.cssText = 'position:fixed;inset:0';
wrap.appendChild(canvas);
document.body.appendChild(wrap);
const q = new URLSearchParams(location.search);
const world = new World({ canvas, quality: (q.get('q') as any) ?? 'balanced', reduceMotion: false, onStats: (s) => ((window as any).__stats = s), onEnvironment: (e) => ((window as any).__env = e) });
world.setTimeOverride((q.get('t') as any) ?? 'auto');
world.setScroll(Number(q.get('p') ?? 0));
world.setStoryNight(Number(q.get('n') ?? 0));
(window as any).__world = world;

world.lookYaw = Number(q.get('yaw') ?? 0) * Math.PI / 180;

if (q.get('time')) world.setFixedTime(new Date(q.get('time')!));
