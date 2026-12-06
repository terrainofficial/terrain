import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { WorldProvider } from '@web/world/WorldProvider';
import { ToastProvider } from '@web/ui';
import { Landing } from './Landing';

function ScrollTop() { const { pathname } = useLocation(); useEffect(() => { scrollTo(0, 0); }, [pathname]); return null; }

export function App() {
  return (
    <BrowserRouter>
      <ScrollTop />
      <ToastProvider>
        <WorldProvider mode="landing">
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </WorldProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
