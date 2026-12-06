import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from './session';
import { SyncProvider } from './data/syncContext';
import { WorldProvider } from './world/WorldProvider';
import { ToastProvider } from './ui';
import { Shell } from './app/Shell';
import { Landing } from './app/Landing';
import { Overview } from './app/pages/Overview';
import { Workspaces } from './app/pages/Workspaces';
import { SignIn } from './app/pages/SignIn';
import { NotBuilt } from './app/pages/NotBuilt';

const NB = (name: string) => <NotBuilt name={name} />;

function Gate({ children }: { children: React.ReactNode }) {
  const { store, status } = useSession();
  if (status !== 'ready' || !store) return <div style={{ position: 'relative', zIndex: 1, display: 'grid', placeItems: 'center', height: '100dvh' }} role="status"><span className="mono dim">Loading your workspace…</span></div>;
  return <>{children}</>;
}

function Inner() {
  const loc = useLocation();
  const mode = loc.pathname === '/' ? 'landing' : 'app';
  void lazy; void Suspense;
  return (
    <WorldProvider mode={mode}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/app" element={<Gate><Shell /></Gate>}>
          <Route index element={<Overview />} />
          <Route path="agents/*" element={NB('Agents')} />
          <Route path="tasks/*" element={NB('Tasks')} />
          <Route path="mcp/*" element={NB('MCP')} />
          <Route path="workspaces" element={<Workspaces />} />
          <Route path="github/*" element={NB('GitHub')} />
          <Route path="activity" element={NB('Activity')} />
          <Route path="approvals" element={NB('Approvals')} />
          <Route path="context" element={NB('Personal Context')} />
          <Route path="settings" element={NB('Settings')} />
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
