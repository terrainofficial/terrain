import { useEffect, useState } from 'react';
import { SiteLink as Link } from './components/SiteLink';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { Faq } from './components/Faq';
import { Prompt } from './components/Prompt';
import { ListTabs, Stage } from './components/ListTabs';
import { Mark } from './components/Logo';
import { Icon } from './components/Icons';

const STORY = [
  { title: 'Meet your agents.', body: 'Create an agent, pick a model and the tools it may use. Anthropic, OpenAI-compatible and local Ollama models all work.' },
  { title: 'Say the task. They work.', body: 'Replies stream in, tool calls appear inline, and every step is saved so a run can be replayed or paused.' },
  { title: 'You decide what goes out.', body: 'Writing a file, changing GitHub or calling an MCP tool asks you first: deny, allow once, or always allow for that agent.' },
  { title: 'Bring your own tools.', body: 'Connect Streamable-HTTP MCP servers, inspect their tools and test a call before an agent ever uses it.' },
  { title: 'Know what they know.', body: 'Personal context is yours to write, edit, export and switch off. It stays on your device unless you opt in to sync.' },
];

function StoryCard({ n }: { n: number }) {
  const cards = [
    <div className="card-ui" key="0"><div className="row"><span className="tag">Agent</span><b>Release helper</b></div>
      <div className="line"><span>Model</span><span>claude · your key</span></div><div className="line"><span>Tools</span><span>GitHub, Files, 2 MCP servers</span></div><div className="line"><span>Status</span><span className="tag ok">Ready</span></div></div>,
    <div className="card-ui" key="1"><div className="row"><span className="tag">Running</span><b>Triage open issues</b></div>
      <div className="line"><span>github</span><span>list_issues · acme/web</span></div><div className="line"><span>github</span><span>get_issue #412</span></div><div className="line"><span>Thinking</span><span>Grouping by area…</span></div></div>,
    <div className="card-ui" key="2"><div className="row"><span className="tag warn">github.write</span><b>Create issue in acme/web</b></div>
      <pre>{'{ "title": "Fix flaky login test",\n  "labels": ["bug"] }'}</pre><div className="btns"><span>Deny</span><span>Allow once</span><span className="dark">Always allow</span></div></div>,
    <div className="card-ui" key="3"><div className="row"><span className="tag ok">Connected</span><b>Docs server</b></div>
      <div className="line"><span>Tool</span><span>search_docs</span></div><div className="line"><span>Tool</span><span>get_page</span></div><div className="line"><span>Route</span><span>Direct</span></div></div>,
    <div className="card-ui" key="4"><div className="row"><span className="tag">Preference</span><b>Short answers</b></div>
      <div className="line"><span>Language</span><span>Writes TypeScript</span></div><div className="line"><span>Scope</span><span>This workspace only</span></div><div className="line"><span>Sync</span><span>Off</span></div></div>,
  ];
  return <>{cards[n]}</>;
}

const TILES = ['github', 'google', 'anthropic', 'openai', 'ollama', 'mcp', 'files', 'terminal', 'approvals', 'sync', 'context', 'export', 'audit', 'workspaces', 'offline'];
const BENTO = [
  { title: 'Sign in with Google or GitHub', body: 'Minimum scopes. Repository access is asked for only when you choose a repository feature.' },
  { title: 'Your keys stay with you', body: 'Provider API keys are encrypted in your browser and are never sent to Terrain’s server.' },
  { title: 'A GitHub token you never see', body: 'It lives encrypted on the server and is used only through an allow-listed proxy.' },
  { title: 'Works offline', body: 'Everything is saved on your device first and syncs when you are back online.' },
  { title: 'Take it all with you', body: 'Export everything as JSON, disconnect any account, or delete it.' },
];
const TILE_FOR = [[0, 1], [3, 2, 4], [0, 12], [9, 14], [11, 10]];

const FAQ = [
  { q: 'What is Terrain?', a: 'A place to run AI agents against your own model keys, connect MCP servers and work with GitHub, with an approval step you control. It is open source under Apache-2.0.' },
  { q: 'Do I need an account?', a: 'No. Without one, everything stays in your browser. Sign in with Google or GitHub only if you want sync across devices or GitHub features.' },
  { q: 'Where do my API keys go?', a: 'They are encrypted in your browser and used to call your model provider directly. They are never sent to Terrain’s server. The encryption protects against casual reading of browser storage, not against malicious script in the page.' },
  { q: 'Can an agent run commands on my computer?', a: 'Not today. A terminal permission category exists, but no command runner is connected, and it would never be allowed without your explicit approval. Agents can read and write inside a single folder you connect, after you approve each action.' },
  { q: 'What does GitHub access include?', a: 'Sign-in asks only to identify you. Browsing public repositories and private ones are separate, optional steps. Terrain shows what you can already see on GitHub and nothing more.' },
  { q: 'Can I self-host it?', a: 'Yes. There is a Dockerfile and the docs list every setting. The server needs a disk for its small database.' },
];

const NUMS = [['0', 'provider API keys stored on Terrain’s server'], ['3', 'answers to every approval: deny, allow once, always allow'], ['1', 'JSON file takes everything with you']];

export function Landing() {
  const [story, setStory] = useState(0);
  const [bento, setBento] = useState(0);
  useEffect(() => { document.title = 'Terrain: control your agents, own your workflow'; }, []);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))), { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach((e) => io.observe(e)); return () => io.disconnect();
  }, []);

  return (
    <div>
      <Header />
      <main id="main">
        <section className="hero">
          <div className="hero-mark"><Mark size={26} /></div>
          <h1>Control your agents. Own your workflow.</h1>
          <p className="sub">Terrain is where AI agents work for you, and ask before they act.</p>
          <Prompt id="hero-prompt" />
          <div className="ideas">
            <Link to="/app/agents" className="pill-btn soft">Create an agent</Link>
            <Link to="/app/mcp" className="pill-btn soft">Connect MCP</Link>
            <Link to="/docs/getting-started" className="pill-btn soft">Read the docs</Link>
          </div>
        </section>

        <div className="wrap">
          <div className="proof reveal">
            <p>Works with the tools you already use.</p>
            <ul>{['Anthropic', 'OpenAI-compatible', 'Ollama', 'GitHub', 'Google sign-in', 'MCP'].map((t) => <li key={t}>{t}</li>)}</ul>
          </div>

          <section className="sec" id="product">
            <h2 className="reveal">From first prompt to merged pull request.</h2>
            <div className="story reveal">
              <ListTabs items={STORY} onChange={setStory} />
              <div><Stage><StoryCard key={story} n={story} /></Stage><p className="note">Illustration of the interface, not live data.</p></div>
            </div>
          </section>

          <section className="bento reveal" id="trust">
            <div>
              <h2>Everything an agent needs, handled.</h2>
              <ListTabs items={BENTO} onChange={setBento} dur={6} />
            </div>
            <div className="grid-ui" aria-hidden>{TILES.map((t, i) => <div key={t} className={`tile ${(TILE_FOR[bento] ?? []).includes(i) ? 'on' : ''}`}><Icon name={t} /></div>)}</div>
          </section>

          <section className="sec">
            <h2 className="reveal">Built to be trusted.</h2>
            <p className="lead reveal">Plain defaults, and claims you can check in the code.</p>
            <div className="cards">
              {[['01', 'Local first', 'Everything is written to your device before it goes anywhere. Offline is a normal state, not an error.'], ['02', 'Honest permissions', 'Deny wins over allow. Terminal access is never implied. Every decision is logged under Approvals.'], ['03', 'Yours to take', 'Export everything, disconnect any provider, revoke devices, delete your account. No dark corners.']].map(([n, t, d]) => (
                <div className="card reveal" key={n}><span className="n">{n}</span><h3>{t}</h3><p>{d}</p></div>))}
            </div>
            <div className="nums">{NUMS.map(([n, t]) => <div className="num reveal" key={t}><b>{n}</b><span>{t}</span></div>)}</div>
          </section>

          <section className="sec faq-wrap">
            <h2 className="reveal">Questions</h2>
            <Faq items={FAQ} />
          </section>

          <section className="cta reveal">
            <h2>Ready when you are.</h2>
            <Prompt id="cta-prompt" placeholder={false} />
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
