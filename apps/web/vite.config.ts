/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the Vite server proxies API and socket traffic to the API dev server
// (set VITE_PROXY_TARGET=http://localhost:8080 to use the Docker load balancer instead),
// so the browser sees one origin, the same as in Docker.
const apiTarget = process.env.VITE_PROXY_TARGET ?? 'http://localhost:3100';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Trailing slash: the app's own /api-keys page must not go to the API.
      '/api/': apiTarget,
      '/healthz': apiTarget,
      '/readyz': apiTarget,
      '/socket.io': { target: apiTarget, ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
