/**
 * Global setup for the browser tests: serve the production build (dist/,
 * made by `vite build`) with vite's preview server for the whole run.
 */
import { existsSync } from 'node:fs';
import { preview } from 'vite';

export default async function setup(): Promise<() => Promise<void>> {
  if (!existsSync('dist/index.html')) throw new Error('dist/ is missing: run `npx vite build` first (npm run test:e2e does)');
  const server = await preview({ preview: { port: 4173, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  process.env.FZ_E2E_URL = 'http://127.0.0.1:4173/';
  return async () => {
    await new Promise<void>((resolve) => server.httpServer.close(() => resolve()));
  };
}
