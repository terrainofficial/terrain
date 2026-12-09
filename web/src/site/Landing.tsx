import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Lenis from 'lenis';
import { Footer, SiteNav } from './Chrome';
import { worldRef, onWorld } from '../app/World';
import { ServicesProvider, makeServices } from '../app/services';
import { Overview } from '../app/Overview';
import { Icon, LogoMark, Status } from '../ui';
import { defaultPolicy } from '@terrain/shared';
import { useSyncExternalStore } from 'react';

function Section({ n, tag, title, children, side = 'left', tall = false }: { n: number; tag: string; title: string; children: React.ReactNode; side?: 'left' | 'right'; tall?: boolean }) {
  return <section className={`story-section ${tall ? 'tall' : ''}`} aria-labelledby={`s${n}`}><div className="inner">
    <div className="sec-tag"><span>{String(n).padStart(2, '0')}</span><span>{tag}</span></div>
    <div className={side === 'left' ? 's-left' : 's-right'}><h2 className="h-sec" id={`s${n}`}>{title}</h2><div style={{ height: 18 }} />{children}</div>
  </div></section>;
}
const Illustration = ({ label, children, side = 'right' }: { label: string; children: React.ReactNode; side?: 'left' | 'right' }) => <div className={side === 'right' ? 's-right' : 's-left'} style={{ alignSelf: 'center' }}><div className="diagram"><div className="tag">{label}</div><div style={{ padding: 14 }}>{children}</div></div></div>;

function demoServices() {
  const s = makeServices({ persist: false, demo: true });
  const ws = s.store.create('workspaces', { name: 'Demo workspace', description: 'Sample data — not your workspace', repos: [{ owner: 'example', name: 'api' }], env: {} });
  s.store.saveSettings({ activeWorkspaceId: ws.id, onboarded: true });
  const mk = (name: string, status: 'Running' | 'Waiting' | 'Completed', detail: string) => s.store.create('agents', { workspaceId: ws.id, name, icon: 'agents', provider: 'anthropic', model: 'claude-sonnet-5-5', instructions: '', mcpServerIds: [], tools: [], permissions: defaultPolicy(), status, statusDetail: detail, tokens: { input: 18200, output: 3100 } });
  const a = mk('Reviewer', 'Running', 'Reading pull request'); const b = mk('Migrator', 'Waiting', 'Waiting for approval'); mk('Docs', 'Completed', '');
  s.store.create('tasks', { workspaceId: ws.id, agentId: a.id, title: 'Review open pull requests', description: '', status: 'Running', toolsUsed: [], files: [] });
  s.store.create('tasks', { workspaceId: ws.id, agentId: b.id, title: 'Plan schema migration', description: '', status: 'Waiting', toolsUsed: [], files: [] });
  for (const m of ['Agent “Reviewer” created', 'Task created: Review open pull requests', 'Reviewer started: Review open pull requests', 'Approval requested: GitHub: write — example/api']) s.store.create('activity', { workspaceId: ws.id, type: 'system', message: m });
  return s;
}

export function Landing() {
  const [progress, setProgress] = useState(0);
  const world = useSyncExternalStore(onWorld, () => worldRef.current);
  const demo = useMemo(demoServices, []);
  const raf = useRef(0);
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let lenis: Lenis | null = null;
    const upd = () => { const max = document.documentElement.scrollHeight - innerHeight; const p = max > 0 ? scrollY / max : 0; setProgress(p); worldRef.current?.setProgress(p); };
    if (!reduce) { lenis = new Lenis({ lerp: 0.075, smoothWheel: true }); lenis.on('scroll', upd); const loop = (t: number) => { lenis!.raf(t); raf.current = requestAnimationFrame(loop); }; raf.current = requestAnimationFrame(loop); }
    else addEventListener('scroll', upd, { passive: true });
    upd();
    return () => { cancelAnimationFrame(raf.current); lenis?.destroy(); removeEventListener('scroll', upd); };
  }, []);
  useEffect(() => { worldRef.current?.setProgress(progress); }, [world]); // eslint-disable-line react-hooks/exhaustive-deps
  const sky = world?.getSky();
  return <>
    <SiteNav />
    <main id="main">
      <section className="story-section" style={{ minHeight: '100svh' }} aria-labelledby="hero"><div className="inner" style={{ alignContent: 'center' }}>
        <div className="s-left"><div className="sec-tag"><span>01</span><span>Control environment</span></div>
          <h1 className="h-hero" id="hero">Coding agents,<br />under your control.</h1><div style={{ height: 22 }} />
          <p className="lede">Terrain is an open-source workspace for running AI coding agents, connecting MCP servers and GitHub, and approving every risky action. Local-first: it works offline and keeps your data on your device until you choose to sync.</p>
          <div className="hero-actions"><Link className="btn primary lg" to="/app">Open Terrain</Link><Link className="btn lg" to="/docs">Read the docs</Link></div></div>
        <div className="scroll-cue"><span>Scroll</span><Icon name="chevron" className="" /></div></div></section>

      <Section n={2} tag="The problem" title="Agents act. Someone has to stay in charge.">
        <p className="lede">Agents now read your code, call tools and open pull requests. Terrain puts a boundary around that: each agent has a workspace, a model, tools, and a permission policy you can read in one screen.</p></Section>

      <Section n={3} tag="Agents" title="Every agent has a clear state." side="left">
        <p className="lede">Running, Thinking, Waiting, Paused, Completed, Failed or Offline — always backed by what the runtime is actually doing. Conversations show each tool call and result.</p>
        <Link to="/docs/agents" className="btn" style={{ marginTop: 18 }}>How agents work</Link>
        <Illustration label="Illustration — states the app really uses">{['Running', 'Thinking', 'Waiting', 'Paused', 'Completed', 'Failed', 'Offline'].map((s) => <div key={s} className="split" style={{ height: 28 }}><Status status={s} /></div>)}</Illustration></Section>

      <Section n={4} tag="MCP" title="Bring your own tools." side="right">
        <p className="lede">Connect remote MCP servers over Streamable HTTP or SSE. Terrain inspects tools, resources and prompts, shows logs and diagnostics, and lets you set Allow, Ask or Deny per tool. Local stdio servers need a bridge that isn’t built yet — the app says so rather than pretending.</p></Section>

      <Section n={5} tag="GitHub" title="Repositories you can reach — not ones we assume." side="left">
        <p className="lede">Sign in with GitHub, pick the access level (public, organisations, or private), browse pull requests, issues, branches, commits and files, and attach repositories to a workspace. The token lives on the server, encrypted; your browser never sees it.</p></Section>

      <Section n={6} tag="Permissions" title="Deny. Allow once. Always allow." side="right">
        <p className="lede">Before an agent reads a file, writes one, uses the network or calls an MCP tool, Terrain checks the policy. If the answer is “ask”, the agent waits — visibly — until you decide. Terminal commands are denied by default.</p>
        <Illustration label="Illustration — the real dialog buttons" side="left"><div className="pre" style={{ marginBottom: 12 }}>Builder wants to: GitHub: write — example/api</div><div className="row"><span className="btn danger">DENY</span><span className="btn">ALLOW ONCE</span><span className="btn primary">ALWAYS ALLOW</span></div></Illustration></Section>

      <Section n={7} tag="Local-first" title="Offline is a normal state." side="left">
        <p className="lede">Everything is stored in your browser first. Lose the connection and you keep working; the status bar says “Offline — changes saved locally” and agents pause until the network returns.</p></Section>

      <Section n={8} tag="Sync & privacy" title="Sync that never overwrites you." side="right">
        <p className="lede">Optional cloud sync is versioned. If the same record changed in two places, Terrain keeps your local copy, holds the conflict, and asks you. Personal Context is visible, editable and deletable — and only ever uploaded encrypted with a passphrase that never leaves your device.</p></Section>

      <Section n={9} tag="Open" title="Open source, auditable, honest about limits." side="left">
        <p className="lede">Apache-2.0. The docs list what is real and what is not: no WebGPU renderer yet, no local stdio bridge, no multi-user collaboration. Security issues are handled through a published policy.</p>
        <div className="hero-actions"><a className="btn" href="https://github.com/terrainofficial/terrain" target="_blank" rel="noreferrer">View on GitHub</a><Link className="btn" to="/legal/security">Security</Link></div></Section>

      <section className="story-section tall" aria-labelledby="s10"><div className="inner" style={{ alignContent: 'start' }}>
        <div className="sec-tag"><span>10</span><span>Tonight</span></div>
        <div className="s-wide"><h2 className="h-sec" id="s10">Your workspace, after dark.</h2><div style={{ height: 14 }} />
          <p className="lede">{sky ? `The sky is computed from the date and your location, not a recording. Right now: ${sky.period}.` : 'The sky behind this page is computed from the date and your location.'}</p><div style={{ height: 26 }} /></div>
        <div className="s-wide demo-wrap"><div className="demo-banner" role="note">Demo data — an in-memory sample, not your workspace. Nothing here is saved.</div>
          <div style={{ background: 'rgba(22,20,14,.78)', backdropFilter: 'blur(14px)', padding: 14, maxHeight: 640, overflow: 'hidden', pointerEvents: 'none' }} aria-hidden="true"><ServicesProvider services={demo} demo><div className="page"><Overview /></div></ServicesProvider></div></div>
        <div className="s-wide hero-actions" style={{ justifyContent: 'center', marginTop: 36 }}><Link className="btn primary lg" to="/app">Open Terrain</Link><Link className="btn lg" to="/docs">Documentation</Link></div></div></section>
    </main>
    <Footer />
    {sky && progress < 0.96 && <div className="hud" aria-label="Sky information"><div className="head"><span>Sky · live</span><LogoMark size={10} mono /></div><div>Sun alt <b>{sky.sunAlt.toFixed(0)}°</b> · Moon alt <b>{sky.moonAlt.toFixed(0)}°</b></div><div>Moon <b>{sky.moon.name}</b> · {(sky.moon.illumination * 100).toFixed(0)}% lit</div></div>}
  </>;
}
