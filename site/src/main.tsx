import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/archivo/wdth.css';
import '@web/styles/tokens.css';
import '@web/styles/base.css';
import '@web/styles/ui.css';
import '@web/styles/shell.css';
import '@web/styles/chat.css';
import './site.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
