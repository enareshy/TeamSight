/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    // BusinessView uses 5173, so both apps can run side by side.
    proxy: {
      '/api': { target: 'http://localhost:4100', changeOrigin: false, xfwd: true },
      '/p/': { target: 'http://localhost:4100', changeOrigin: false, xfwd: true },
    },
  },
  test: { environment: 'jsdom', setupFiles: ['./src/test-setup.ts'] },
});
