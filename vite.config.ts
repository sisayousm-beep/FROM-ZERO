import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: {
    include: ['tests/**/*.test.ts'],
    // FZ_FAULT=<id> switches one injected fault on for the whole run (scripts/mutation.mjs)
    setupFiles: ['tests/setup-faults.ts'],
    testTimeout: 120000,
    hookTimeout: 120000,
  },
} as any);
