import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API serves the built app at /admin (apps/api/src/server.ts), so assets are prefixed with /admin/.
// In `npm run dev` the app runs on its own port and proxies /api to the local API.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    proxy: { '/api': 'http://localhost:4000' },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
