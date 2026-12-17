import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev proxy: the FastAPI backend runs on http://127.0.0.1:8000 by default
// (desktop_server.py / uvicorn). Same-origin in dev, so the session cookie
// (SameSite=Strict, Path: /api) is sent and CSRF checks pass.
// For a LAN shop server, set VITE_API_BASE_URL instead (see .env.example)
// and add the dev origin to the backend's CORS_ORIGINS.
//
// IMPORTANT for the tajir-com Vercel deploy: the Build Command runs
// `npm run build` from frontend/client and then copies `../dist`
// (repo-root frontend/dist) into the backend, so the build MUST output
// to frontend/dist, not the default frontend/client/dist.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});
