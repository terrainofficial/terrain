import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/archivo/wdth.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/shell.css';
import './styles/chat.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';

import { installTelemetry } from './lib/telemetry';
import { initTheme } from './lib/theme';
installTelemetry();
initTheme();
createRoot(document.getElementById('root')!).render(<App />);

// Debug hooks for visual verification only (no effect in production behaviour).
if (import.meta.env.DEV) {
  const q = new URLSearchParams(location.search);
  (window as unknown as Record<string, unknown>).__debugQuery = q.toString();
}
