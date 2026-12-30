import { defineConfig } from 'vite';

export default defineConfig({
  base: '/macrovault/',
  appType: 'spa',
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
