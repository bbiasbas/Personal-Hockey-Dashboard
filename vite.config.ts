import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// WEB_PORT / API_PORT let a second checkout run alongside (defaults 5173 / 3001).
export default defineConfig({
  root: 'web',
  plugins: [react()],
  server: { port: Number(process.env.WEB_PORT) || 5173, proxy: { '/api': `http://127.0.0.1:${process.env.API_PORT || 3001}` } },
});
