import react from '@vitejs/plugin-react';
import { defineConfig, type PluginOption } from 'vite';

const api = process.env.TERRAIN_API ?? 'http://localhost:8787';

export default defineConfig({
  // plugin-react resolves its own vite copy; the runtime contract is identical.
  plugins: [react() as unknown as PluginOption],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/auth': { target: api, changeOrigin: false },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: { three: ['three'], react: ['react', 'react-dom', 'react-router-dom'] },
      },
    },
  },
});
