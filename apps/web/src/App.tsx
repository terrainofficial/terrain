import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from './session';
import { SyncProvider } from './data/syncContext';
import { WorldProvider } from './world/WorldProvider';
import { ToastProvider } from './ui';
import { Shell } from './app/Shell';
import { Overview } from './app/pages/Overview';
import { Workspaces } from './app/pages/Workspaces';
import { SignIn } from './app/pages/SignIn';
import { NotBuilt } from './app/pages/NotBuilt';
import { Agents } from './app/pages/Agents';
import { Chat } from './app/pages/Chat';
import { Approvals } from './app/pages/Approvals';
import { Settings } from './app/pages/Settings';
import { Mcp, McpDetail } from './app/pages/Mcp';
import { Tasks, TaskDetail } from './app/pages/Tasks';
import { Activity } from './app/pages/Activity';
import { PersonalContext } from './app/pages/PersonalContext';
import { GitHubHome, GitHubRepo } from './app/pages/GitHub';
import { RuntimeProvider } from './agent/RuntimeProvider';

const NB = (name: string) => <NotBuilt name={name} />;

function Gate({ children }: { children: React.ReactNode }) {
  const { store, status } = useSession();
  if (status !== 'ready' || !store) return <div style={{ display: 'grid', placeItems: 'center', height: '100dvh' }} role="status"><span className="mono dim">Loading your workspace…</span></div>;
  return <>{children}</>;
}

function Inner() {
  const loc = useLocation();
  const mode = 'app' as const;
  void loc;
  void lazy; void Suspense;
  return (
    <WorldProvider mode={mode}>
      <Routes>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/app" element={<Gate><RuntimeProvider><Shell /></RuntimeProvider></Gate>}>
          <Route index element={<Overview />} />
          <Route path="agents" element={<Agents />} />
          <Route path="agents/:id" element={<Chat />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="tasks/:id" element={<TaskDetail />} />
          <Route path="mcp" element={<Mcp />} />
          <Route path="mcp/:id" element={<McpDetail />} />
          <Route path="workspaces" element={<Workspaces />} />
          <Route path="github" element={<GitHubHome />} />
          <Route path="github/:owner/:repo" element={<GitHubRepo />} />
          <Route path="activity" element={<Activity />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="context" element={<PersonalContext />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </WorldProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <SessionProvider>
          <SyncProvider><Inner /></SyncProvider>
        </SessionProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
