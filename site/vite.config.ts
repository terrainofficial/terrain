import react from '@vitejs/plugin-react';
import { defineConfig, type PluginOption } from 'vite';
import { fileURLToPath } from 'node:url';

// The site is standalone except for the small markdown renderer it shares with the app.
// On Vercel keep "Include source files outside of the Root Directory" enabled (the default).
export default defineConfig({
  plugins: [react() as unknown as PluginOption],
  resolve: { alias: { '@web': fileURLToPath(new URL('../apps/web/src', import.meta.url)) } },
  server: { port: 5174, fs: { allow: ['..'] } },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 900, rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom', 'react-router-dom'] } } } },
});
