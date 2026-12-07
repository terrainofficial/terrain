import { useEffect, useRef } from 'react';
import { SiteLink as Link } from './components/SiteLink';
import { Badge, Button } from '@web/ui';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { useWorld } from '@web/world/WorldProvider';

const PRODUCTS = [
  { n: '01', t: 'Agents', d: 'Run agents against the model you choose. Every message, tool call and file change is recorded and can be paused.', tags: ['Anthropic', 'OpenAI-compatible', 'Ollama'], to: '/app/agents' },
  { n: '02', t: 'MCP control center', d: 'Connect Streamable-HTTP MCP servers, inspect tools, resources and prompts, test a call, read the logs.', tags: ['Direct', 'Proxy', 'Per-tool rules'], to: '/app/mcp' },
  { n: '03', t: 'Workspaces', d: 'A workspace binds repositories, environment, context and tools so an agent starts with the right setting.', tags: ['Repos', 'Context'], to: '/app/workspaces' },
  { n: '04', t: 'Approvals', d: 'Deny, allow once or always allow. Terminal access is never implied. Decisions are logged.', tags: ['Policies', 'Audit'], to: '/app/approvals' },
  { n: '05', t: 'Personal Context', d: 'Preferences your agents may use. Visible, editable, exportable, off by default for sync, optionally end-to-end encrypted.', tags: ['Private', 'E2E optional'], to: '/app/context' },
];

const PRINCIPLES = [
  ['Local first', 'Everything is written to IndexedDB before it goes anywhere. Offline is a normal state, not an error.'],
  ['Honest permissions', 'Agents ask before they act. GitHub scopes are requested incrementally and only when you choose a repository feature.'],
  ['Yours to take', 'Export everything as JSON, disconnect any provider, delete your account. No dark corners.'],
];

export function Landing() {
  const slot = useRef<HTMLDivElement>(null);
  const { registerSlot, env } = useWorld();
  useEffect(() => { registerSlot(slot.current); return () => registerSlot(null); }, [registerSlot]);
  useEffect(() => {
    const els = document.querySelectorAll('.reveal');
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))), { threshold: 0.12 });
    els.forEach((e) => io.observe(e)); return () => io.disconnect();
  }, []);

  return (
    <div className="site">
      <Header />
      <main>
        <section className="hero wrapx">
          <div className="eyebrow">Agent control, local first</div>
          <h1 style={{ marginTop: 24 }}>Control your agents. <em>Own</em> your workflow.</h1>
          <p className="lede">Terrain is where you run AI agents, connect MCP servers and work with GitHub, with a permission step you actually control and data that stays yours.</p>
          <div className="ctas"><Link to="/app"><Button variant="primary" className="lg">Open the app</Button></Link><Link to="/docs"><Button className="lg">Read the docs</Button></Link></div>
          <div className="figure" ref={slot}>
            <div className="cap"><span>The sky above you, computed live from your clock</span><span>{env ? `${env.label} · moon ${Math.round(env.moonIllumination * 100)}%` : ''}</span></div>
          </div>
        </section>

        <section className="sec wrapx" id="product">
          <div className="sec-h reveal"><h2>One place for the whole loop.</h2><p>From the first prompt to the merged pull request, each step is visible and each risky step asks first.</p></div>
          {PRODUCTS.map((p) => (
            <Link key={p.n} to={p.to} className="list-row reveal">
              <span className="n">{p.n}</span>
              <h3>{p.t}</h3>
              <div><p>{p.d}</p><div className="tags">{p.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div></div>
              <span className="arr">→</span>
            </Link>
          ))}
        </section>

        <section className="sec wrapx">
          <div className="sec-h reveal"><h2>Every risky step asks first.</h2><p>You see exactly what an agent wants to change, and you decide.</p></div>
          <div className="demo reveal">
            <div className="demo-card" role="img" aria-label="Example of the approval dialog">
              <div className="row"><Badge tone="warn">github.write</Badge><span className="mono mute">Example</span></div>
              <strong>Create issue in acme/web</strong>
              <pre className="mono">{`{\n  "title": "Fix flaky login test",\n  "labels": ["bug"]\n}`}</pre>
              <div className="row wrap"><Button size="sm">Deny</Button><Button size="sm">Allow once</Button><Button size="sm" variant="primary">Always allow for this agent</Button></div>
            </div>
            <ul className="demo-list">
              <li><b>Deny first.</b> A deny rule always wins over an allow rule.</li>
              <li><b>Terminal is never implicit.</b> Commands need an explicit rule or approval.</li>
              <li><b>Everything is logged.</b> Review every decision under Approvals.</li>
            </ul>
          </div>
        </section>

        <section className="sec wrapx">
          <div className="sec-h reveal"><h2>Built to be trusted.</h2><p>Plain defaults and claims we can back up in the code.</p></div>
          <div className="cols-3 reveal">
            {PRINCIPLES.map(([t, d], i) => (<div key={t}><span className="eyebrow">0{i + 1}</span><h3>{t}</h3><p>{d}</p></div>))}
          </div>
        </section>

        <section className="band">
          <div className="wrapx">
            <h2>Start in a minute.</h2>
            <p>No account needed. Create a workspace, add a provider key and talk to your first agent. Sign in later to sync.</p>
            <div className="ctas" style={{ marginTop: 32, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Link to="/app"><Button variant="primary" className="lg">Open the app</Button></Link>
              <Link to="https://github.com/terrainofficial/terrain"><Button className="lg">View on GitHub</Button></Link>
            </div>
          </div>
        </section>
      </main>
      <div className="wrapx"><Footer /></div>
    </div>
  );
}
