import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '^/api(?:/|\\?|$)': { target: 'http://localhost:5000', ws: true },
    },
  },
  preview: { proxy: {} },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.js'],
  },
});
