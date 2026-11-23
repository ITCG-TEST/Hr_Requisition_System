import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The single .env file lives at the repository root.
const ENV_DIR = '../../';

export default defineConfig(({ mode }) => {
  // '' = read ALL variables here (config only). The browser still only sees VITE_* ones.
  const env = loadEnv(mode, ENV_DIR, '');
  const apiPort = env['API_PORT'] || '4100';

  return {
    plugins: [react(), tailwindcss()],
    envDir: ENV_DIR,
    server: {
      port: 5173,
      strictPort: true,
      // Browser calls to /api/... are forwarded to the backend, so the frontend
      // and API appear to be on the same origin during development.
      proxy: {
        '/api': `http://localhost:${apiPort}`,
      },
    },
  };
});
