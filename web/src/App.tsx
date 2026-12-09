import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ServicesProvider } from './app/services';
import { World } from './app/World';
import { Shell } from './app/Shell';
import { Overview } from './app/Overview';
import { AgentDetail, AgentsPage } from './app/Agents';
import { TaskDetail, TasksPage } from './app/Tasks';
import { McpPage } from './app/Mcp';
import { WorkspacesPage } from './app/Workspaces';
import { GitHubPage } from './app/GitHubPage';
import { ActivityPage } from './app/Activity';
import { ApprovalsPage } from './app/Approvals';
import { ContextPage } from './app/Context';
import { SettingsPage } from './app/Settings';
import { Landing } from './site/Landing';
import { Docs, Legal } from './site/Docs';
import { useSettings } from './lib/store';
import { setTelemetry } from './lib/telemetry';
import type { WorldMode } from './world/WorldRenderer';

function Inner() {
  const loc = useLocation(); const s = useSettings();
  const mode: WorldMode = loc.pathname.startsWith('/app') ? 'app' : loc.pathname.startsWith('/docs') || loc.pathname.startsWith('/legal') ? 'docs' : 'story';
  useEffect(() => { setTelemetry(s.telemetry); }, [s.telemetry]);
  useEffect(() => { if (mode !== 'story') window.scrollTo(0, 0); }, [mode, loc.pathname]);
  return <>
    <a href="#main" className="btn" style={{ position: 'fixed', left: 8, top: -60, zIndex: 300 }} onFocus={(e) => (e.currentTarget.style.top = '8px')} onBlur={(e) => (e.currentTarget.style.top = '-60px')}>Skip to content</a>
    <World mode={mode} quality={s.quality} location={s.approximateLocation} reducedMotion={s.reducedMotion} blur={s.backgroundBlur ?? 'soft'} />
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/docs" element={<Docs />} /><Route path="/docs/:slug" element={<Docs />} />
      <Route path="/legal" element={<Legal />} /><Route path="/legal/:page" element={<Legal />} />
      <Route path="/app" element={<Shell />}>
        <Route index element={<Overview />} /><Route path="agents" element={<AgentsPage />} /><Route path="agents/:id" element={<AgentDetail />} />
        <Route path="tasks" element={<TasksPage />} /><Route path="tasks/:id" element={<TaskDetail />} /><Route path="mcp" element={<McpPage />} /><Route path="workspaces" element={<WorkspacesPage />} />
        <Route path="github" element={<GitHubPage />} /><Route path="activity" element={<ActivityPage />} /><Route path="approvals" element={<ApprovalsPage />} /><Route path="context" element={<ContextPage />} /><Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </>;
}
export function App() { return <ServicesProvider><Inner /></ServicesProvider>; }
void lazy; void Suspense;
