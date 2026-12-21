import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev, Vite runs on 5173 and forwards /api and /ws to the Express server,
// so the browser code uses the same relative URLs as in production.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/ws': { target: 'ws://localhost:4000', ws: true },
    },
  },
});
