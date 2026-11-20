import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Read the single .env file at the repository root (only VITE_* vars reach the browser).
  envDir: '../../',
  server: {
    port: 5173,
    strictPort: true,
    // From Level 4: browser calls to /api/... are forwarded to the backend,
    // so the frontend and API appear to be on the same origin during development.
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
});
