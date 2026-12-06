import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': { target: 'http://localhost:8787', changeOrigin: false } } },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks: { three: ['three'], mcp: ['@modelcontextprotocol/sdk/client/index.js', '@modelcontextprotocol/sdk/client/streamableHttp.js', '@modelcontextprotocol/sdk/client/sse.js'] } } } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
